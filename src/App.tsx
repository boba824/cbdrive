import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  BookOpen,
  Cloud,
  Upload,
  Settings,
  Trash2,
  Sparkles,
  FolderSearch,
  RefreshCw,
  AlertCircle,
  FileArchive,
  ExternalLink,
  Link2,
  FolderOpen,
  Folder,
  ChevronRight,
  ChevronDown,
  Search,
  Layers,
  X,
  LogIn,
  LogOut,
  FileJson,
  Download,
  Pencil,
  Sun,
  Moon,
} from 'lucide-react';
import {
  ComicItem,
  ComicMetadata,
  ComicPage,
  DriveFileMetadata,
  DriveFolderContents,
  FitMode,
  FolderMetadataDocument,
  GoogleDriveConfig,
  GoogleUserProfile,
  ReadingMode,
  SavedDriveFolder,
} from './types/comic';
import { createCoverThumbnail, extractComicArchive } from './utils/archiveExtractor';
import {
  cacheComicBinary,
  getCachedComicBinary,
  getCachedFolderMetadataDoc,
  getComicMetadataOverrides,
  getGoogleDriveConfig,
  getLibraryItems,
  getReaderPreferences,
  getSavedDriveFolders,
  getStoredThemeMode,
  removeLibraryItem,
  removeSavedDriveFolder,
  saveCachedFolderMetadataDoc,
  saveComicItem,
  saveComicMetadataOverride,
  saveDriveFolder,
  saveGoogleDriveConfig,
  saveReaderPreferences,
  saveStoredThemeMode,
  ThemeMode,
  updateReadingProgress,
} from './utils/storage';
import {
  authenticateGoogleDrive,
  consumeOAuthRedirectCallback,
  crawlSharedDriveFolderRecursive,
  DeepScannedDriveComic,
  detectDriveLinkType,
  downloadDriveFileBinary,
  downloadSharedDriveLink,
  getDriveFileMetadata,
  getGoogleUserProfile,
  hasActiveToken,
  isAbortError,
  listDriveComics,
  listSharedDriveFolder,
  parseDriveOpenWithParams,
  saveMetadataJsonToGoogleDrive,
  signOutGoogleDrive,
  startGoogleOAuthRedirect,
} from './utils/googleDrive';
import {
  extractEntriesFromFileList,
  LocalFolderComicEntry,
  pickComicDirectory,
  saveMetadataJsonToLocalDirHandle,
  supportsDirectoryPicker,
} from './utils/folderScanner';
import {
  formatComicDisplayInfo,
  lookupFromFolderMetadata,
  mergeDefinedFields,
  serializeFolderMetadataJson,
  upsertComicInFolderMetadata,
} from './utils/metadataParser';
import { generateDemoCbzArchive } from './utils/demoComic';
import { getMemoryCachedEmbeddedMeta, setCachedCoverThumbnail } from './utils/coverLoader';
import { DriveConfigModal } from './components/DriveConfigModal';
import { DriveFolderPickerModal } from './components/DriveFolderPickerModal';
import { ComicReader } from './components/ComicReader';
import { ComicCoverCard, CoverDownloadOverlay } from './components/ComicCoverCard';
import { HorizontalComicShelf } from './components/HorizontalComicShelf';
import {
  EditingComicTarget,
  MetadataEditorModal,
} from './components/MetadataEditorModal';

interface BreadcrumbItem {
  id: string;
  name: string;
}

interface CardDownloadState {
  cardKey: string;
  status: string;
  percent?: number;
}

function triggerJsonDownload(filename: string, content: string) {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function App() {
  const [library, setLibrary] = useState<ComicItem[]>([]);
  const [driveConfig, setDriveConfig] = useState<GoogleDriveConfig>(getGoogleDriveConfig);
  const [isConfigOpen, setIsConfigOpen] = useState(false);
  const [isDriveFolderPickerOpen, setIsDriveFolderPickerOpen] = useState(false);
  const [isGoogleSignedIn, setIsGoogleSignedIn] = useState<boolean>(hasActiveToken);
  const [googleUser, setGoogleUser] = useState<GoogleUserProfile | null>(getGoogleUserProfile);

  // Active reader state
  const [activeComic, setActiveComic] = useState<ComicItem | null>(null);
  const [activePages, setActivePages] = useState<ComicPage[]>([]);

  // Reader preferences & UI Theme (Light / Dark mode)
  const [prefs, setPrefs] = useState(getReaderPreferences);
  const [themeMode, setThemeMode] = useState<ThemeMode>(getStoredThemeMode);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', themeMode === 'dark');
    saveStoredThemeMode(themeMode);
  }, [themeMode]);

  const toggleThemeMode = useCallback(() => {
    setThemeMode((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  // Metadata overrides & Editor modal state
  const [comicMetaOverrides, setComicMetaOverrides] = useState<Record<string, ComicMetadata>>(
    getComicMetadataOverrides
  );
  const [editingTarget, setEditingTarget] = useState<EditingComicTarget | null>(null);

  // Global (non-card) Loading & Error feedback
  const [loadingStatus, setLoadingStatus] = useState<string | null>(null);
  const [loadingPercent, setLoadingPercent] = useState<number | undefined>(undefined);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // Collapsible top panels (collapsed by default to keep focus on comics)
  const [isLocalPanelOpen, setIsLocalPanelOpen] = useState(false);
  const [isDrivePanelOpen, setIsDrivePanelOpen] = useState(false);

  // Per-card single-comic download state & cancellation controller
  const [cardDownload, setCardDownload] = useState<CardDownloadState | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const activeDownloadLockRef = useRef<boolean>(false);

  // Zero-config Method 1: Shared Google Drive Folder OR File Link
  const [shareLinkInput, setShareLinkInput] = useState('');
  const [savedDriveFolders, setSavedDriveFolders] =
    useState<SavedDriveFolder[]>(getSavedDriveFolders);
  const [activeSharedFolder, setActiveSharedFolder] = useState<DriveFolderContents | null>(null);
  const [folderBreadcrumbs, setFolderBreadcrumbs] = useState<BreadcrumbItem[]>([]);
  const [deepScannedFiles, setDeepScannedFiles] = useState<DeepScannedDriveComic[] | null>(null);
  const [isLoadingSharedFolder, setIsLoadingSharedFolder] = useState(false);
  const [sharedFolderFilter, setSharedFolderFilter] = useState('');

  // Zero-config Method 2: Attached Local / Synced Google Drive Folder
  const [attachedFolderName, setAttachedFolderName] = useState<string | null>(null);
  const [localDirHandle, setLocalDirHandle] = useState<any>(null);
  const [localFolderMetadata, setLocalFolderMetadata] = useState<
    FolderMetadataDocument | undefined
  >(undefined);
  const [folderEntries, setFolderEntries] = useState<LocalFolderComicEntry[]>([]);

  // Method 3: Google Account OAuth Drive scanned files
  const [driveFiles, setDriveFiles] = useState<DriveFileMetadata[]>([]);
  const [isScanningDrive, setIsScanningDrive] = useState(false);
  const [pendingDriveFileId, setPendingDriveFileId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderFallbackInputRef = useRef<HTMLInputElement>(null);

  const hasEnvClientId = Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID);

  useEffect(() => {
    getLibraryItems().then(setLibrary);
  }, []);

  const cleanupActivePages = useCallback((pagesToClean: ComicPage[]) => {
    pagesToClean.forEach((p) => URL.revokeObjectURL(p.url));
  }, []);

  const beginCardDownload = useCallback(
    (
      cardKey: string,
      initialStatus = 'Kapcsolódás...'
    ): { controller: AbortController; signal: AbortSignal } | null => {
      if (activeDownloadLockRef.current) {
        return null;
      }
      const controller = new AbortController();
      downloadAbortRef.current = controller;
      activeDownloadLockRef.current = true;
      setErrorMessage(null);
      setCardDownload({
        cardKey,
        status: initialStatus,
        percent: 0,
      });
      return { controller, signal: controller.signal };
    },
    []
  );

  const updateCardDownloadProgress = useCallback(
    (cardKey: string, status: string, percent?: number) => {
      setCardDownload((prev) =>
        prev && prev.cardKey === cardKey ? { ...prev, status, percent } : prev
      );
    },
    []
  );

  const finishCardDownload = useCallback((controller: AbortController) => {
    if (downloadAbortRef.current === controller) {
      downloadAbortRef.current = null;
      activeDownloadLockRef.current = false;
      setCardDownload(null);
    }
  }, []);

  const handleCancelCardDownload = useCallback(() => {
    if (downloadAbortRef.current) {
      downloadAbortRef.current.abort();
      downloadAbortRef.current = null;
    }
    activeDownloadLockRef.current = false;
    setCardDownload(null);
  }, []);

  /**
   * Resolves the effective FolderMetadataDocument for a Drive folder, combining Drive's `metadata.json`
   * with any local edits made in the browser.
   */
  const getEffectiveDriveFolderDoc = useCallback(
    (folderId?: string, driveDoc?: FolderMetadataDocument): FolderMetadataDocument | undefined => {
      if (!folderId) return driveDoc;
      const localCachedDoc = getCachedFolderMetadataDoc(folderId);
      if (driveDoc && localCachedDoc) {
        return {
          version: driveDoc.version || 1,
          folderDefaults: driveDoc.folderDefaults || localCachedDoc.folderDefaults,
          comics: {
            ...localCachedDoc.comics,
            ...driveDoc.comics, // External metadata.json on Drive is MASTER if updated on Drive
          },
        };
      }
      return driveDoc || localCachedDoc;
    },
    []
  );

  /**
   * Opens a comic from an ArrayBuffer, merging ComicInfo.xml + external master metadata.json + local overrides!
   * When `cardContext` is supplied, all progress renders directly on that comic card instead of the top banner.
   */
  const openComicFromBuffer = useCallback(
    async (
      buffer: ArrayBuffer,
      filename: string,
      options: {
        id: string;
        source: 'local' | 'drive' | 'demo';
        driveFileId?: string;
        parentFolderId?: string;
        externalMasterMeta?: ComicMetadata;
        initialPage?: number;
        cardContext?: {
          cardKey: string;
          signal: AbortSignal;
        };
      }
    ) => {
      const cardCtx = options.cardContext;
      const signal = cardCtx?.signal;

      const reportProgress = (status: string, percent?: number) => {
        if (signal?.aborted) return;
        if (cardCtx) {
          updateCardDownloadProgress(cardCtx.cardKey, status, percent);
        } else {
          setLoadingStatus(status);
          setLoadingPercent(percent);
        }
      };

      let extractedPages: ComicPage[] | null = null;

      try {
        if (signal?.aborted) return;
        setErrorMessage(null);
        reportProgress('Kicsomagolás...', cardCtx ? 95 : 10);

        const { pages, format, embeddedMetadata } = await extractComicArchive(
          buffer,
          filename,
          (status, percent) => {
            reportProgress(status, percent);
          },
          signal
        );
        extractedPages = pages;

        if (signal?.aborted) {
          cleanupActivePages(pages);
          return;
        }

        reportProgress('Borítókép készítése...', 99);
        const coverDataUrl = await createCoverThumbnail(pages[0].blob);

        if (signal?.aborted) {
          cleanupActivePages(pages);
          return;
        }

        const existingItems = await getLibraryItems();
        const existing = existingItems.find((item) => item.id === options.id);

        const latestOverrides = getComicMetadataOverrides();
        // Priority: embedded ComicInfo.xml < external metadata.json (MASTER) < in-app override
        const mergedMeta = mergeDefinedFields(
          existing?.metadata,
          embeddedMetadata,
          options.externalMasterMeta,
          latestOverrides[options.id]
        );

        const { displayTitle } = formatComicDisplayInfo(filename, mergedMeta);

        const comicItem: ComicItem = {
          id: options.id,
          filename,
          title: displayTitle,
          source: options.source,
          driveFileId: options.driveFileId,
          parentFolderId: options.parentFolderId || existing?.parentFolderId,
          size: buffer.byteLength,
          coverDataUrl,
          totalPages: pages.length,
          currentPage:
            options.initialPage !== undefined
              ? options.initialPage
              : existing
              ? Math.min(existing.currentPage, pages.length - 1)
              : 0,
          lastReadAt: Date.now(),
          format: options.source === 'demo' ? 'DEMO' : format,
          metadata: mergedMeta,
        };

        if (signal?.aborted) {
          cleanupActivePages(pages);
          return;
        }

        const updatedLibrary = await saveComicItem(comicItem);
        setLibrary(updatedLibrary);
        if (coverDataUrl || embeddedMetadata) {
          await setCachedCoverThumbnail(comicItem.id, coverDataUrl, embeddedMetadata);
        }

        await cacheComicBinary(comicItem.id, buffer);

        if (signal?.aborted) {
          cleanupActivePages(pages);
          return;
        }

        setActivePages((prev) => {
          cleanupActivePages(prev);
          return pages;
        });
        extractedPages = null;
        setActiveComic(comicItem);
      } catch (err: any) {
        if (extractedPages) {
          cleanupActivePages(extractedPages);
        }
        if (signal?.aborted || isAbortError(err)) {
          return;
        }
        setErrorMessage(err?.message || 'Hiba történt a képregény kicsomagolása közben.');
      } finally {
        if (!cardCtx) {
          setLoadingStatus(null);
          setLoadingPercent(undefined);
        }
      }
    },
    [cleanupActivePages, updateCardDownloadProgress]
  );

  /**
   * Opens a single shared Google Drive file (by URL or fileId), passing along folder master metadata if available.
   * When triggered from a comic cover card (`cardKey`), progress and cancellation happen right on that card!
   */
  const handleOpenSharedFile = useCallback(
    async (
      urlOrFileId: string,
      knownFilename?: string,
      folderContext?: {
        folderId?: string;
        externalMasterMeta?: ComicMetadata;
        initialPage?: number;
      },
      cardKey?: string,
      existingTask?: { controller: AbortController; signal: AbortSignal }
    ) => {
      if (!existingTask && activeDownloadLockRef.current) {
        return;
      }

      const task =
        existingTask || (cardKey ? beginCardDownload(cardKey, 'Kapcsolódás...') : null);
      if (cardKey && !task) {
        return;
      }

      const signal = task?.signal;
      const reportProgress = (status: string, percent?: number) => {
        if (signal?.aborted) return;
        if (cardKey) {
          updateCardDownloadProgress(cardKey, status, percent);
        } else {
          setLoadingStatus(status);
          setLoadingPercent(percent);
        }
      };

      try {
        setErrorMessage(null);

        const parsed = detectDriveLinkType(urlOrFileId);
        const candidateId = parsed ? parsed.id : urlOrFileId;

        // Fast path: if already downloaded & cached in IndexedDB, unpack directly without re-downloading!
        if (candidateId && knownFilename) {
          const cachedBuf = await getCachedComicBinary(`drive-${candidateId}`);
          if (signal?.aborted) return;
          if (cachedBuf) {
            await openComicFromBuffer(cachedBuf, knownFilename, {
              id: `drive-${candidateId}`,
              source: 'drive',
              driveFileId: candidateId,
              parentFolderId: folderContext?.folderId,
              externalMasterMeta: folderContext?.externalMasterMeta,
              initialPage: folderContext?.initialPage,
              cardContext: cardKey && signal ? { cardKey, signal } : undefined,
            });
            return;
          }
        }

        if (hasActiveToken() && driveConfig.clientId) {
          const resolvedId = candidateId;
          let finalName = knownFilename;
          if (!finalName) {
            reportProgress('Adatok lekérése...', 5);
            const meta = await getDriveFileMetadata(resolvedId, driveConfig, signal);
            finalName = meta.name;
          }
          const buffer = await downloadDriveFileBinary(
            resolvedId,
            driveConfig,
            reportProgress,
            signal
          );
          if (signal?.aborted) return;
          await openComicFromBuffer(buffer, finalName, {
            id: `drive-${resolvedId}`,
            source: 'drive',
            driveFileId: resolvedId,
            parentFolderId: folderContext?.folderId,
            externalMasterMeta: folderContext?.externalMasterMeta,
            initialPage: folderContext?.initialPage,
            cardContext: cardKey && signal ? { cardKey, signal } : undefined,
          });
          return;
        }

        reportProgress('Kapcsolódás...', 0);

        const { buffer, filename, fileId } = await downloadSharedDriveLink(
          urlOrFileId,
          reportProgress,
          knownFilename,
          signal
        );

        if (signal?.aborted) return;

        await openComicFromBuffer(buffer, filename, {
          id: `drive-${fileId}`,
          source: 'drive',
          driveFileId: fileId,
          parentFolderId: folderContext?.folderId,
          externalMasterMeta: folderContext?.externalMasterMeta,
          initialPage: folderContext?.initialPage,
          cardContext: cardKey && signal ? { cardKey, signal } : undefined,
        });
      } catch (err: any) {
        if (signal?.aborted || isAbortError(err)) {
          return;
        }
        setErrorMessage(
          err?.message || 'Nem sikerült megnyitni a megosztott Google Drive képregényt.'
        );
      } finally {
        if (task && !existingTask) {
          finishCardDownload(task.controller);
        }
        if (!cardKey) {
          setLoadingStatus(null);
          setLoadingPercent(undefined);
        }
      }
    },
    [
      beginCardDownload,
      driveConfig,
      finishCardDownload,
      openComicFromBuffer,
      updateCardDownloadProgress,
    ]
  );

  /**
   * Opens a Google Drive Folder (shared or private) and reads its metadata.json — works with ZERO Client ID!
   */
  const handleOpenSharedFolder = useCallback(
    async (
      folderUrlOrId: string,
      options?: {
        isRoot?: boolean;
        knownName?: string;
        originalUrl?: string;
        breadcrumbIndex?: number;
        silentAutoLoad?: boolean;
        forceRefresh?: boolean;
      }
    ) => {
      try {
        if (!options?.silentAutoLoad) {
          handleCancelCardDownload();
          setErrorMessage(null);
          setLoadingStatus(
            options?.forceRefresh
              ? 'Google Drive mappa frissítése...'
              : 'Google Drive mappa tartalmának betöltése...'
          );
          setLoadingPercent(35);
        }
        setIsLoadingSharedFolder(true);
        setDeepScannedFiles(null);
        setSharedFolderFilter('');

        const contents = await listSharedDriveFolder(
          folderUrlOrId,
          driveConfig,
          options?.knownName,
          { forceRefresh: options?.forceRefresh }
        );

        setIsGoogleSignedIn(hasActiveToken());
        setGoogleUser(getGoogleUserProfile());

        if (contents.folderMetadata) {
          saveCachedFolderMetadataDoc(contents.folderId, contents.folderMetadata);
        }

        setActiveSharedFolder(contents);

        if (options?.isRoot !== false && options?.breadcrumbIndex === undefined) {
          const folderUrl =
            options?.originalUrl ||
            `https://drive.google.com/drive/folders/${contents.folderId}`;
          const updatedSaved = saveDriveFolder({
            id: contents.folderId,
            name: contents.folderName,
            url: folderUrl,
            addedAt: Date.now(),
          });
          setSavedDriveFolders(updatedSaved);
          setFolderBreadcrumbs([{ id: contents.folderId, name: contents.folderName }]);
        } else if (options?.breadcrumbIndex !== undefined) {
          setFolderBreadcrumbs((prev) => prev.slice(0, options.breadcrumbIndex! + 1));
        } else {
          setFolderBreadcrumbs((prev) => [
            ...prev,
            { id: contents.folderId, name: contents.folderName },
          ]);
        }
      } catch (err: any) {
        setIsGoogleSignedIn(hasActiveToken());
        setGoogleUser(getGoogleUserProfile());
        if (err?.message === 'NOT_A_FOLDER') {
          throw err;
        }
        if (!options?.silentAutoLoad) {
          setErrorMessage(
            err?.message || 'Nem sikerült betölteni a Google Drive mappát.'
          );
        }
      } finally {
        setIsLoadingSharedFolder(false);
        setLoadingStatus(null);
        setLoadingPercent(undefined);
      }
    },
    [driveConfig, handleCancelCardDownload]
  );

  const handleDeepScanSharedFolder = async () => {
    if (!activeSharedFolder) return;
    try {
      setErrorMessage(null);
      setIsLoadingSharedFolder(true);
      setLoadingStatus('Almappák és metadata.json fájlok átvizsgálása...');
      setLoadingPercent(30);

      const allComics = await crawlSharedDriveFolderRecursive(
        activeSharedFolder.folderId,
        activeSharedFolder.folderName,
        driveConfig,
        (status) => setLoadingStatus(status)
      );

      setDeepScannedFiles(allComics);
      if (allComics.length === 0) {
        setErrorMessage('Nem találtunk .cbr vagy .cbz fájlt a mappában és almappáiban sem.');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Hiba történt az almappák kibontása közben.');
    } finally {
      setIsLoadingSharedFolder(false);
      setLoadingStatus(null);
      setLoadingPercent(undefined);
    }
  };

  const handleSubmitDriveLink = useCallback(
    async (customUrl?: string) => {
      const target = (customUrl ?? shareLinkInput).trim();
      if (!target) {
        setErrorMessage(
          'Kérlek illessz be egy Google Drive mappa- vagy fájllinket!'
        );
        return;
      }

      const detected = detectDriveLinkType(target);
      if (!detected) {
        setErrorMessage(
          'Érvénytelen Google Drive link! Másold be a mappa vagy képregényfájl linkjét.'
        );
        return;
      }

      if (detected.kind === 'folder') {
        setShareLinkInput('');
        await handleOpenSharedFolder(detected.id, {
          isRoot: true,
          originalUrl: target,
        });
        return;
      }

      if (detected.kind === 'file') {
        setShareLinkInput('');
        await handleOpenSharedFile(target);
        return;
      }

      try {
        setShareLinkInput('');
        await handleOpenSharedFolder(detected.id, {
          isRoot: true,
          originalUrl: target,
        });
      } catch {
        await handleOpenSharedFile(target);
      }
    },
    [shareLinkInput, handleOpenSharedFolder, handleOpenSharedFile]
  );

  const handleOpenDriveFileId = useCallback(
    async (fileId: string, knownName?: string, cardKey?: string) => {
      if (activeDownloadLockRef.current) return;

      if (!driveConfig.clientId) {
        try {
          await handleOpenSharedFile(fileId, knownName, undefined, cardKey);
          return;
        } catch {
          setPendingDriveFileId(fileId);
          setIsConfigOpen(true);
          return;
        }
      }

      const task = cardKey ? beginCardDownload(cardKey, 'Kapcsolódás...') : null;
      if (cardKey && !task) return;
      const signal = task?.signal;

      const reportProgress = (status: string, percent?: number) => {
        if (signal?.aborted) return;
        if (cardKey) {
          updateCardDownloadProgress(cardKey, status, percent);
        } else {
          setLoadingStatus(status);
          setLoadingPercent(percent);
        }
      };

      try {
        setErrorMessage(null);
        reportProgress('Adatok lekérése...', 5);

        if (knownName) {
          const cachedBuf = await getCachedComicBinary(`drive-${fileId}`);
          if (signal?.aborted) return;
          if (cachedBuf) {
            await openComicFromBuffer(cachedBuf, knownName, {
              id: `drive-${fileId}`,
              source: 'drive',
              driveFileId: fileId,
              cardContext: cardKey && signal ? { cardKey, signal } : undefined,
            });
            return;
          }
        }

        let filename = knownName;
        if (!filename) {
          const meta = await getDriveFileMetadata(fileId, driveConfig, signal);
          filename = meta.name;
        }

        const buffer = await downloadDriveFileBinary(
          fileId,
          driveConfig,
          reportProgress,
          signal
        );

        if (signal?.aborted) return;

        setIsGoogleSignedIn(true);
        setGoogleUser(getGoogleUserProfile());

        await openComicFromBuffer(buffer, filename, {
          id: `drive-${fileId}`,
          source: 'drive',
          driveFileId: fileId,
          cardContext: cardKey && signal ? { cardKey, signal } : undefined,
        });
      } catch (err: any) {
        if (signal?.aborted || isAbortError(err)) {
          return;
        }
        setErrorMessage(err?.message || 'Nem sikerült letölteni a fájlt a Google Drive-ról.');
      } finally {
        if (task) {
          finishCardDownload(task.controller);
        }
        if (!cardKey) {
          setLoadingStatus(null);
          setLoadingPercent(undefined);
        }
      }
    },
    [
      beginCardDownload,
      driveConfig,
      finishCardDownload,
      handleOpenSharedFile,
      openComicFromBuffer,
      updateCardDownloadProgress,
    ]
  );

  const startupHandledRef = useRef(false);

  useEffect(() => {
    if (startupHandledRef.current) return;
    startupHandledRef.current = true;

    (async () => {
      // 1. Check if returning from Google OAuth 2.0 full-page redirect (#access_token=...)
      const redirectRes = await consumeOAuthRedirectCallback();
      if (redirectRes.authenticated) {
        setIsGoogleSignedIn(true);
        setGoogleUser(getGoogleUserProfile());
        if (redirectRes.pendingFolderId) {
          handleOpenSharedFolder(redirectRes.pendingFolderId, { isRoot: true });
          return;
        }
      }

      // 2. Check query string params (?folder=..., ?url=..., ?fileId=...) or saved folders
      const { fileIds, shareUrl, folderUrl } = parseDriveOpenWithParams();
      if (folderUrl) {
        handleSubmitDriveLink(folderUrl);
      } else if (shareUrl) {
        handleSubmitDriveLink(shareUrl);
      } else if (fileIds.length > 0) {
        handleOpenDriveFileId(fileIds[0]);
      } else {
        const saved = getSavedDriveFolders();
        if (saved.length > 0) {
          handleOpenSharedFolder(saved[0].id, {
            isRoot: true,
            knownName: saved[0].name,
            originalUrl: saved[0].url,
            silentAutoLoad: true,
          });
        }
      }
    })();
  }, [handleOpenDriveFileId, handleSubmitDriveLink, handleOpenSharedFolder]);

  // Silent auto-refresh on tab focus
  useEffect(() => {
    if (!activeSharedFolder || activeComic || deepScannedFiles) return;

    const handleWindowFocus = async () => {
      try {
        const refreshed = await listSharedDriveFolder(
          activeSharedFolder.folderId,
          driveConfig,
          activeSharedFolder.folderName
        );
        if (refreshed.folderMetadata) {
          saveCachedFolderMetadataDoc(refreshed.folderId, refreshed.folderMetadata);
        }
        setActiveSharedFolder(refreshed);
      } catch {
        // ignore silent background refresh errors
      }
    };

    window.addEventListener('focus', handleWindowFocus);
    return () => window.removeEventListener('focus', handleWindowFocus);
  }, [activeSharedFolder, activeComic, deepScannedFiles, driveConfig]);

  const handleLocalFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || activeDownloadLockRef.current) return;

    const file = files[0];
    if (!/\.(cbr|cbz|rar|zip)$/i.test(file.name)) {
      setErrorMessage('Kérlek .cbr (RAR) vagy .cbz (ZIP) kiterjesztésű képregényfájlt válassz!');
      return;
    }

    setLoadingStatus(`"${file.name}" beolvasása...`);
    setLoadingPercent(5);
    const buffer = await file.arrayBuffer();
    const id = `local-${file.name}-${file.size}`;

    await openComicFromBuffer(buffer, file.name, {
      id,
      source: 'local',
    });
  };

  const handleAttachFolder = async () => {
    setErrorMessage(null);
    if (supportsDirectoryPicker()) {
      try {
        const result = await pickComicDirectory();
        if (!result) return;
        setAttachedFolderName(result.folderName);
        setLocalDirHandle(result.dirHandle);
        setLocalFolderMetadata(result.folderMetadata);
        setFolderEntries(result.entries);
        if (result.entries.length === 0) {
          setErrorMessage(
            `A(z) "${result.folderName}" mappában nem találtunk .cbr vagy .cbz fájlokat.`
          );
        }
      } catch (err: any) {
        setErrorMessage(err?.message || 'Nem sikerült megnyitni a mappát.');
      }
    } else {
      folderFallbackInputRef.current?.click();
    }
  };

  const handleFallbackFolderInput = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const result = await extractEntriesFromFileList(files);
    setAttachedFolderName(result.folderName);
    setLocalDirHandle(null);
    setLocalFolderMetadata(result.folderMetadata);
    setFolderEntries(result.entries);
    if (result.entries.length === 0) {
      setErrorMessage('A kiválasztott mappában nem található .cbr vagy .cbz fájl.');
    }
  };

  const handleOpenFolderEntry = async (entry: LocalFolderComicEntry) => {
    const cardKey = `local-${entry.id}`;
    const task = beginCardDownload(cardKey, 'Beolvasás...');
    if (!task) return;

    try {
      const file = await entry.getFile();
      if (task.signal.aborted) return;
      updateCardDownloadProgress(cardKey, 'Beolvasás...', 40);
      const buffer = await file.arrayBuffer();
      if (task.signal.aborted) return;
      const extMaster = lookupFromFolderMetadata(localFolderMetadata, entry.name);
      await openComicFromBuffer(buffer, entry.name, {
        id: entry.id,
        source: 'local',
        externalMasterMeta: extMaster,
        cardContext: { cardKey, signal: task.signal },
      });
    } catch (err: any) {
      if (task.signal.aborted || isAbortError(err)) return;
      setErrorMessage(err?.message || 'Hiba a mappában lévő fájl megnyitásakor.');
    } finally {
      finishCardDownload(task.controller);
    }
  };

  const handleOpenDemoComic = async () => {
    if (activeDownloadLockRef.current) return;
    setLoadingStatus('Bemutató képregény összeállítása...');
    setLoadingPercent(10);
    const { buffer, filename } = await generateDemoCbzArchive();
    await openComicFromBuffer(buffer, filename, {
      id: 'demo-cyber-budapest-2099',
      source: 'demo',
    });
  };

  const handleReopenFromShelf = async (item: ComicItem) => {
    const cardKey = `shelf-${item.id}`;
    const task = beginCardDownload(cardKey, 'Megnyitás...');
    if (!task) return;

    try {
      const fallbackFilename = item.filename || `${item.title}.${item.format.toLowerCase()}`;
      const cachedBuffer = await getCachedComicBinary(item.id);
      if (task.signal.aborted) return;

      if (cachedBuffer) {
        await openComicFromBuffer(cachedBuffer, fallbackFilename, {
          id: item.id,
          source: item.source,
          driveFileId: item.driveFileId,
          parentFolderId: item.parentFolderId,
          externalMasterMeta: item.metadata,
          initialPage: item.currentPage,
          cardContext: { cardKey, signal: task.signal },
        });
        return;
      }

      if (item.source === 'drive' && item.driveFileId) {
        await handleOpenSharedFile(
          item.driveFileId,
          fallbackFilename,
          {
            folderId: item.parentFolderId,
            externalMasterMeta: item.metadata,
            initialPage: item.currentPage,
          },
          cardKey,
          task
        );
        return;
      }

      if (item.source === 'demo') {
        const { buffer, filename } = await generateDemoCbzArchive();
        if (task.signal.aborted) return;
        await openComicFromBuffer(buffer, filename, {
          id: 'demo-cyber-budapest-2099',
          source: 'demo',
          cardContext: { cardKey, signal: task.signal },
        });
        return;
      }

      setErrorMessage(
        `A(z) "${item.title}" helyi fájl gyorsítótára lejárt. Kérlek válaszd ki újra a fájlt!`
      );
      fileInputRef.current?.click();
    } finally {
      finishCardDownload(task.controller);
    }
  };

  /**
   * Opens the Metadata Editor Modal for any comic (from Drive folder, Local folder, Shelf, or inside Reader!)
   */
  const openEditorForComic = (params: {
    cacheKey: string;
    filename: string;
    source: 'drive' | 'local' | 'demo';
    driveFolderId?: string;
    driveMetadataFileId?: string;
    folderDoc?: FolderMetadataDocument;
    hasLocalDir?: boolean;
    embeddedXmlMeta?: ComicMetadata;
  }) => {
    const xmlMeta = params.embeddedXmlMeta || getMemoryCachedEmbeddedMeta(params.cacheKey);
    const folderMaster = lookupFromFolderMetadata(params.folderDoc, params.filename);
    const localEdit = comicMetaOverrides[params.cacheKey];
    const savedItem = library.find((x) => x.id === params.cacheKey);

    const merged = mergeDefinedFields(
      savedItem?.metadata,
      xmlMeta,
      folderMaster,
      localEdit
    );

    setEditingTarget({
      cacheKey: params.cacheKey,
      filename: params.filename,
      source: params.source,
      driveFolderId: params.driveFolderId,
      driveMetadataFileId: params.driveMetadataFileId,
      hasLocalDirHandle: params.hasLocalDir,
      embeddedXmlMeta: xmlMeta,
      folderMasterMeta: folderMaster,
      initialMergedMeta: merged,
    });
  };

  /**
   * Applies edited metadata to in-app state, library item, activeComic, and builds the updated FolderMetadataDocument
   */
  const applyMetadataUpdateState = async (
    target: EditingComicTarget,
    updatedMeta: ComicMetadata
  ): Promise<FolderMetadataDocument> => {
    const newOverrides = saveComicMetadataOverride(target.cacheKey, updatedMeta);
    setComicMetaOverrides(newOverrides);

    // Update Library item if present
    const existingLibItem = library.find((x) => x.id === target.cacheKey);
    if (existingLibItem) {
      const merged = mergeDefinedFields(existingLibItem.metadata, updatedMeta);
      const { displayTitle } = formatComicDisplayInfo(target.filename, merged);
      const updatedItem: ComicItem = {
        ...existingLibItem,
        filename: target.filename,
        title: displayTitle,
        metadata: merged,
      };
      const newLib = await saveComicItem(updatedItem);
      setLibrary(newLib);
      if (activeComic?.id === target.cacheKey) {
        setActiveComic(updatedItem);
      }
    }

    // Build updated FolderMetadataDocument
    if (target.driveFolderId) {
      const currentDoc = getEffectiveDriveFolderDoc(
        target.driveFolderId,
        activeSharedFolder?.folderId === target.driveFolderId
          ? activeSharedFolder.folderMetadata
          : undefined
      );
      const nextDoc = upsertComicInFolderMetadata(currentDoc, target.filename, updatedMeta);
      saveCachedFolderMetadataDoc(target.driveFolderId, nextDoc);

      if (activeSharedFolder && activeSharedFolder.folderId === target.driveFolderId) {
        setActiveSharedFolder({
          ...activeSharedFolder,
          folderMetadata: nextDoc,
        });
      }
      if (deepScannedFiles) {
        setDeepScannedFiles((prev) =>
          prev
            ? prev.map((f) =>
                f.folderId === target.driveFolderId ? { ...f, folderMetadata: nextDoc } : f
              )
            : null
        );
      }
      return nextDoc;
    }

    const nextLocalDoc = upsertComicInFolderMetadata(
      localFolderMetadata,
      target.filename,
      updatedMeta
    );
    setLocalFolderMetadata(nextLocalDoc);
    return nextLocalDoc;
  };

  const handleSaveLocalAndDisk = async (
    target: EditingComicTarget,
    updatedMeta: ComicMetadata
  ) => {
    const nextDoc = await applyMetadataUpdateState(target, updatedMeta);
    if (target.hasLocalDirHandle && localDirHandle) {
      await saveMetadataJsonToLocalDirHandle(localDirHandle, nextDoc);
    }
  };

  const handleSaveToGoogleDrive = async (
    target: EditingComicTarget,
    updatedMeta: ComicMetadata
  ) => {
    if (!target.driveFolderId) {
      throw new Error('Ehhez a képregényhez nem tartozik ismert Google Drive mappa.');
    }
    if (!driveConfig.clientId) {
      setIsConfigOpen(true);
      throw new Error(
        'A közvetlen Google Drive íráshoz állítsd be az ingyenes Google OAuth Client ID-t, vagy használd a "metadata.json letöltése" gombot!'
      );
    }

    const nextDoc = await applyMetadataUpdateState(target, updatedMeta);
    const { fileId } = await saveMetadataJsonToGoogleDrive(
      target.driveFolderId,
      target.driveMetadataFileId,
      nextDoc,
      driveConfig
    );
    setIsGoogleSignedIn(true);

    if (activeSharedFolder && activeSharedFolder.folderId === target.driveFolderId) {
      setActiveSharedFolder({
        ...activeSharedFolder,
        metadataFileId: fileId,
        folderMetadata: nextDoc,
      });
    }
    setEditingTarget((prev) => (prev ? { ...prev, driveMetadataFileId: fileId } : null));
  };

  const handleDownloadMetadataJson = async (
    target: EditingComicTarget,
    updatedMeta: ComicMetadata
  ) => {
    const nextDoc = await applyMetadataUpdateState(target, updatedMeta);
    triggerJsonDownload('metadata.json', serializeFolderMetadataJson(nextDoc));
  };

  const handleExportCurrentFolderMetadataJson = () => {
    if (!activeSharedFolder) return;
    const baseDoc = getEffectiveDriveFolderDoc(
      activeSharedFolder.folderId,
      activeSharedFolder.folderMetadata
    ) || {
      version: 1,
      comics: {},
    };

    // Pre-populate entries for all files in the folder so it's super easy to view/edit too
    const enrichedComics: Record<string, ComicMetadata> = { ...baseDoc.comics };
    for (const file of activeSharedFolder.files) {
      const itemId = `drive-${file.id}`;
      const existingEntry = lookupFromFolderMetadata(baseDoc, file.name, file.id);
      const xmlMeta = getMemoryCachedEmbeddedMeta(itemId);
      const localEdit = comicMetaOverrides[itemId];
      const merged = mergeDefinedFields(xmlMeta, existingEntry, localEdit);
      enrichedComics[file.name] = merged || {
        title: file.name.replace(/\.(cbr|cbz|rar|zip)$/i, ''),
      };
    }

    const exportDoc: FolderMetadataDocument = {
      version: 1,
      updatedAt: new Date().toISOString(),
      folderDefaults: baseDoc.folderDefaults,
      comics: enrichedComics,
    };
    triggerJsonDownload('metadata.json', serializeFolderMetadataJson(exportDoc));
  };

  const handleGoogleSignIn = async (overrideConfig?: GoogleDriveConfig) => {
    const activeCfg = overrideConfig || driveConfig;
    if (!activeCfg.clientId) {
      setIsConfigOpen(true);
      return;
    }
    try {
      setErrorMessage(null);
      setIsScanningDrive(true);
      await authenticateGoogleDrive(activeCfg);
      setIsGoogleSignedIn(true);
      setGoogleUser(getGoogleUserProfile());

      if (!activeSharedFolder && savedDriveFolders.length > 0) {
        await handleOpenSharedFolder(savedDriveFolders[0].id, {
          isRoot: true,
          knownName: savedDriveFolders[0].name,
          originalUrl: savedDriveFolders[0].url,
          forceRefresh: true,
        });
      } else if (!activeSharedFolder) {
        setIsDriveFolderPickerOpen(true);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Hiba a Google-fiók csatlakoztatása közben.');
    } finally {
      setIsScanningDrive(false);
    }
  };

  const handleGoogleRedirectSignIn = () => {
    if (!driveConfig.clientId) {
      setIsConfigOpen(true);
      return;
    }
    try {
      setErrorMessage(null);
      startGoogleOAuthRedirect(driveConfig, savedDriveFolders[0]?.id);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Nem sikerült elindítani a Google OAuth átirányítást.');
    }
  };

  const handleOpenDriveFolderBrowser = async () => {
    if (!driveConfig.clientId) {
      setIsConfigOpen(true);
      return;
    }
    try {
      setErrorMessage(null);
      if (!hasActiveToken()) {
        setIsScanningDrive(true);
        await authenticateGoogleDrive(driveConfig);
        setIsGoogleSignedIn(true);
        setGoogleUser(getGoogleUserProfile());
      }
      setIsDriveFolderPickerOpen(true);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Hiba a Google-belépés során.');
    } finally {
      setIsScanningDrive(false);
    }
  };

  const handleGoogleSignInAndScan = async () => {
    if (!driveConfig.clientId) {
      setIsConfigOpen(true);
      return;
    }
    try {
      setErrorMessage(null);
      setIsScanningDrive(true);
      const files = await listDriveComics(driveConfig);
      setIsGoogleSignedIn(true);
      setGoogleUser(getGoogleUserProfile());
      setDriveFiles(files);
      if (files.length === 0) {
        setErrorMessage('Nem találtunk .cbr vagy .cbz fájlt a Google Drive fiókodban.');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Hiba a Google-fiók csatlakoztatása közben.');
    } finally {
      setIsScanningDrive(false);
    }
  };

  const handleGoogleSignOut = () => {
    signOutGoogleDrive();
    setIsGoogleSignedIn(false);
    setGoogleUser(null);
    setDriveFiles([]);
  };

  const handleSaveDriveConfig = (
    newConfig: GoogleDriveConfig,
    signInImmediately = false
  ) => {
    setDriveConfig(newConfig);
    saveGoogleDriveConfig(newConfig);
    if (pendingDriveFileId && newConfig.clientId) {
      const idToOpen = pendingDriveFileId;
      setPendingDriveFileId(null);
      setTimeout(() => handleOpenDriveFileId(idToOpen), 200);
      return;
    }
    if (signInImmediately && newConfig.clientId) {
      setTimeout(() => handleGoogleSignIn(newConfig), 150);
    }
  };

  const handleRemoveSavedFolder = (e: React.MouseEvent, folderId: string) => {
    e.stopPropagation();
    const updated = removeSavedDriveFolder(folderId);
    setSavedDriveFolders(updated);
    if (folderBreadcrumbs[0]?.id === folderId) {
      setActiveSharedFolder(null);
      setFolderBreadcrumbs([]);
      setDeepScannedFiles(null);
    }
  };

  const handlePageChange = useCallback(
    async (pageIndex: number) => {
      if (!activeComic) return;
      const updated = await updateReadingProgress(activeComic.id, pageIndex);
      setLibrary(updated);
      setActiveComic((prev) => (prev ? { ...prev, currentPage: pageIndex } : null));
    },
    [activeComic]
  );

  const handleModeChange = useCallback((readingMode: ReadingMode, fitMode: FitMode) => {
    const updated = { readingMode, fitMode };
    setPrefs(updated);
    saveReaderPreferences(updated);
  }, []);

  const handleDeleteFromLibrary = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    const updated = await removeLibraryItem(id);
    setLibrary(updated);
  };

  // Full-screen Reader View (with live Metadata Editor support!)
  if (activeComic && activePages.length > 0) {
    return (
      <>
        <ComicReader
          comic={activeComic}
          pages={activePages}
          initialMode={prefs.readingMode}
          initialFit={prefs.fitMode}
          onPageChange={handlePageChange}
          onModeChange={handleModeChange}
          onEditMetadata={() =>
            openEditorForComic({
              cacheKey: activeComic.id,
              filename:
                activeComic.filename ||
                `${activeComic.title}.${activeComic.format.toLowerCase()}`,
              source: activeComic.source,
              driveFolderId:
                activeComic.parentFolderId || activeSharedFolder?.folderId,
              driveMetadataFileId: activeSharedFolder?.metadataFileId,
              folderDoc: activeSharedFolder?.folderMetadata || localFolderMetadata,
              hasLocalDir: activeComic.source === 'local' && Boolean(localDirHandle),
              embeddedXmlMeta: getMemoryCachedEmbeddedMeta(activeComic.id),
            })
          }
          onClose={() => {
            cleanupActivePages(activePages);
            setActivePages([]);
            setActiveComic(null);
          }}
        />

        <MetadataEditorModal
          target={editingTarget}
          hasGoogleClientId={Boolean(driveConfig.clientId)}
          onClose={() => setEditingTarget(null)}
          onSaveLocalAndDisk={handleSaveLocalAndDisk}
          onSaveToGoogleDrive={handleSaveToGoogleDrive}
          onDownloadMetadataJson={handleDownloadMetadataJson}
        />

        <DriveConfigModal
          isOpen={isConfigOpen}
          onClose={() => setIsConfigOpen(false)}
          config={driveConfig}
          onSave={handleSaveDriveConfig}
        />
      </>
    );
  }

  const effectiveActiveFolderDoc = activeSharedFolder
    ? getEffectiveDriveFolderDoc(
        activeSharedFolder.folderId,
        activeSharedFolder.folderMetadata
      )
    : undefined;

  // Filter subfolders & files in activeSharedFolder (searching filename AND metadata, NFC-normalized!)
  const normalizedQuery = sharedFolderFilter.trim().toLowerCase().normalize('NFC');
  const matchesMetadataQuery = (
    filename: string,
    cacheKey: string,
    folderDoc?: FolderMetadataDocument,
    driveId?: string
  ) => {
    if (!normalizedQuery) return true;
    if (filename.normalize('NFC').toLowerCase().includes(normalizedQuery)) return true;
    const m = mergeDefinedFields(
      getMemoryCachedEmbeddedMeta(cacheKey),
      lookupFromFolderMetadata(folderDoc, filename, driveId),
      comicMetaOverrides[cacheKey]
    );
    if (!m) return false;
    return [m.title, m.series, m.writer, m.publisher, m.genre, m.summary]
      .filter(Boolean)
      .some((val) => val!.normalize('NFC').toLowerCase().includes(normalizedQuery));
  };

  const filteredSubfolders = activeSharedFolder
    ? activeSharedFolder.subfolders.filter((sf) =>
        sf.name.normalize('NFC').toLowerCase().includes(normalizedQuery)
      )
    : [];

  const filteredSharedFiles = deepScannedFiles
    ? deepScannedFiles.filter(
        (f) =>
          f.folderPath.normalize('NFC').toLowerCase().includes(normalizedQuery) ||
          matchesMetadataQuery(
            f.name,
            `drive-${f.id}`,
            getEffectiveDriveFolderDoc(f.folderId, f.folderMetadata),
            f.id
          )
      )
    : activeSharedFolder
    ? activeSharedFolder.files.filter((f) =>
        matchesMetadataQuery(f.name, `drive-${f.id}`, effectiveActiveFolderDoc, f.id)
      )
    : [];

  return (
    <div
      className="min-h-screen app-canvas text-slate-900 dark:text-zinc-100 flex flex-col transition-colors duration-200"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        handleLocalFiles(e.dataTransfer.files);
      }}
    >
      <input
        ref={folderFallbackInputRef}
        type="file"
        // @ts-expect-error webkitdirectory is standard across modern browsers
        webkitdirectory=""
        directory=""
        multiple
        className="hidden"
        onChange={(e) => handleFallbackFolderInput(e.target.files)}
      />

      {/* Top Header */}
      <header className="app-header backdrop-blur-xl sticky top-0 z-30 transition-colors">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 min-h-[4.25rem] py-2 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <img
              src={`${import.meta.env.BASE_URL}cbdrive-logo.png?v=2`}
              alt="CBdrive"
              className="w-11 h-11 sm:w-12 sm:h-12 object-contain shrink-0 drop-shadow-[0_4px_10px_rgba(14,165,233,0.25)] hover:scale-105 transition-transform duration-200"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-lg sm:text-xl tracking-tight text-slate-900 dark:text-white">
                  CBdrive
                </span>
                <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded-full bg-sky-500/12 text-sky-700 border border-sky-500/25 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30">
                  CBR &amp; CBZ
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-300 hidden sm:block truncate">
                Képregényolvasó CBR &amp; CBZ támogatással, helyi és megosztott mappa kezeléssel
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleOpenDemoComic}
              disabled={Boolean(cardDownload)}
              className="app-subcard flex items-center gap-1.5 px-3.5 py-2 rounded-xl hover:bg-slate-200/80 dark:hover:bg-[#282f40] text-slate-800 dark:text-slate-100 disabled:opacity-45 disabled:cursor-not-allowed text-xs sm:text-sm font-medium transition"
            >
              <Sparkles className="w-4 h-4 text-amber-500 dark:text-amber-400" />
              <span className="hidden xs:inline sm:inline">Demó Képregény</span>
            </button>

            {isGoogleSignedIn ? (
              <div className="flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-800 dark:bg-emerald-950/60 dark:border-emerald-500/40 dark:text-emerald-200 text-xs">
                {googleUser?.picture ? (
                  <img
                    src={googleUser.picture}
                    alt={googleUser.name || 'Google'}
                    className="w-5 h-5 rounded-full"
                    referrerPolicy="no-referrer"
                  />
                ) : null}
                <span className="hidden md:inline max-w-[150px] truncate font-medium">
                  {googleUser?.email || googleUser?.name || 'Google Fiók Aktív'}
                </span>
                <button
                  type="button"
                  onClick={handleGoogleSignOut}
                  className="p-1 rounded-lg hover:bg-rose-500/20 text-emerald-700 hover:text-rose-700 dark:text-emerald-300 dark:hover:text-rose-200 transition"
                  title="Kijelentkezés a Google Drive-ból"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : driveConfig.clientId ? (
              <button
                type="button"
                onClick={() => handleGoogleSignIn()}
                disabled={isScanningDrive}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs sm:text-sm font-semibold shadow-md shadow-sky-600/20 transition disabled:opacity-50"
              >
                <LogIn className="w-4 h-4" />
                <span className="hidden sm:inline">Belépés Google-lel</span>
              </button>
            ) : null}

            {/* Light / Dark Mode Switcher */}
            <button
              type="button"
              onClick={toggleThemeMode}
              className="app-subcard flex items-center gap-1.5 px-2.5 py-2 rounded-xl hover:bg-slate-200/80 dark:hover:bg-[#282f40] text-slate-800 dark:text-white transition"
              title={
                themeMode === 'dark'
                  ? 'Váltás világos módra (Light Mode)'
                  : 'Váltás sötét módra (Dark Mode)'
              }
              aria-label="Téma váltása (világos / sötét mód)"
            >
              {themeMode === 'dark' ? (
                <>
                  <Sun className="w-4 h-4 text-amber-400" />
                  <span className="hidden md:inline text-xs font-medium">Világos</span>
                </>
              ) : (
                <>
                  <Moon className="w-4 h-4 text-slate-700" />
                  <span className="hidden md:inline text-xs font-medium">Sötét</span>
                </>
              )}
            </button>

            {!hasEnvClientId && (
              <button
                onClick={() => setIsConfigOpen(true)}
                className="app-subcard p-2 rounded-xl hover:bg-slate-200/80 dark:hover:bg-[#282f40] text-slate-600 hover:text-slate-900 dark:text-slate-200 dark:hover:text-white transition"
                title="Haladó (opcionális): Google OAuth Client ID privát mappákhoz"
              >
                <Settings className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {errorMessage && (
          <div className="p-4 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 dark:bg-rose-950/70 dark:border-rose-500/40 dark:text-rose-200 flex items-start justify-between gap-3 shadow-md">
            <div className="flex items-center gap-3 text-sm">
              <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{errorMessage}</span>
            </div>
            <button
              onClick={() => setErrorMessage(null)}
              className="text-xs text-rose-700 hover:text-rose-950 dark:text-rose-300 dark:hover:text-white underline shrink-0 font-medium"
            >
              Bezárás
            </button>
          </div>
        )}

        {loadingStatus && (
          <div className="app-window p-5 space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-slate-800 dark:text-slate-200 flex items-center gap-2.5">
                <RefreshCw className="w-4 h-4 text-sky-600 dark:text-sky-400 animate-spin" />
                {loadingStatus}
              </span>
              {loadingPercent !== undefined && (
                <span className="font-mono text-xs text-sky-700 dark:text-sky-300">
                  {loadingPercent}%
                </span>
              )}
            </div>
            <div className="w-full h-2 bg-slate-200 dark:bg-[#0e1117] rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-sky-500 to-emerald-400 transition-all duration-200"
                style={{ width: `${loadingPercent ?? 30}%` }}
              />
            </div>
          </div>
        )}

        {/* Hidden local file input kept mounted even when top panel is collapsed */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".cbr,.cbz,.rar,.zip"
          className="hidden"
          onChange={(e) => handleLocalFiles(e.target.files)}
        />

        {/* Collapsible Top Source Panels (Collapsed by default) */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left 5 cols: Collapsible Local File or Local Folder Window */}
          <div
            className={`lg:col-span-5 app-window overflow-hidden transition-all ${
              isDragging ? '!border-sky-500 ring-4 ring-sky-500/20' : ''
            }`}
          >
            <button
              type="button"
              onClick={() => setIsLocalPanelOpen((prev) => !prev)}
              aria-expanded={isLocalPanelOpen}
              className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/90 dark:hover:bg-white/[0.03] transition"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2 rounded-xl bg-amber-500/12 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400 shrink-0">
                  <Upload className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <span className="text-sm font-bold text-slate-900 dark:text-white block truncate">
                    Helyi Fájlok &amp; Szinkronizált Mappák
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-300 block truncate">
                    {attachedFolderName
                      ? `Aktív helyi mappa: ${attachedFolderName}`
                      : 'CBR / CBZ fájl vagy helyi mappa megnyitása'}
                  </span>
                </div>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 dark:text-slate-300 shrink-0 transition-transform duration-200 ${
                  isLocalPanelOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {isLocalPanelOpen && (
              <div className="px-5 pb-5 pt-3.5 border-t border-slate-200/90 dark:border-[#2c3446] space-y-4">
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Húzz ide egy{' '}
                  <code className="font-mono text-sky-600 dark:text-sky-300">.cbr</code> /{' '}
                  <code className="font-mono text-sky-600 dark:text-sky-300">.cbz</code> fájlt,
                  vagy válassz ki egy mappát (a <code>ComicInfo.xml</code> és{' '}
                  <code>metadata.json</code> adatokat is beolvassa és szerkeszti).
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={Boolean(cardDownload)}
                    className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-semibold shadow-md shadow-sky-600/20 transition"
                  >
                    <Upload className="w-4 h-4 shrink-0" />
                    <span>Fájl Kiválasztása</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleAttachFolder}
                    className="app-subcard flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl hover:bg-slate-200/80 dark:hover:bg-[#282f40] text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-semibold transition"
                  >
                    <FolderOpen className="w-4 h-4 text-amber-500 dark:text-amber-400 shrink-0" />
                    <span>Helyi Mappa</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right 7 cols: Collapsible Shared Google Drive Folder Window */}
          <div className="lg:col-span-7 app-window overflow-hidden transition-all">
            <button
              type="button"
              onClick={() => setIsDrivePanelOpen((prev) => !prev)}
              aria-expanded={isDrivePanelOpen}
              className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/90 dark:hover:bg-white/[0.03] transition"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2 rounded-xl bg-sky-500/12 text-sky-600 dark:bg-sky-500/15 dark:text-sky-400 shrink-0">
                  <Cloud className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                      Megosztott Google Drive Mappa &amp; Fájl
                    </span>
                    {savedDriveFolders.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-sky-500/12 text-sky-700 border border-sky-500/25 dark:bg-sky-500/20 dark:text-sky-300 dark:border-sky-500/30">
                        {savedDriveFolders.length} mentett
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-300 block truncate">
                    {activeSharedFolder
                      ? `Megnyitva: ${activeSharedFolder.folderName} • Kattints más mappa csatolásához`
                      : 'Google Drive mappa vagy fájllink csatolása (Client ID nélkül)'}
                  </span>
                </div>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 dark:text-slate-300 shrink-0 transition-transform duration-200 ${
                  isDrivePanelOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {isDrivePanelOpen && (
              <div className="px-5 pb-5 pt-3.5 border-t border-slate-200/90 dark:border-[#2c3446] space-y-4">
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Oszd meg a Drive mappádat{' '}
                  <strong className="text-slate-900 dark:text-slate-200">
                    „A link birtokában bárki (Olvasó)”
                  </strong>{' '}
                  módban, illeszd be a linkjét, és máris tallózhatod az almappákat és a
                  képregényeket borító-előnézettel!
                </p>

                {/* Primary Zero-Config Action: Paste Shared Google Drive Folder or File URL */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSubmitDriveLink();
                  }}
                  className="space-y-1.5"
                >
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    Megosztott Google Drive mappa (vagy .cbr / .cbz fájl) linkje:
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={shareLinkInput}
                      onChange={(e) => setShareLinkInput(e.target.value)}
                      placeholder="https://drive.google.com/drive/folders/..."
                      className="app-input flex-1 px-3.5 py-2 rounded-xl text-xs sm:text-sm"
                    />
                    <button
                      type="submit"
                      disabled={isLoadingSharedFolder}
                      className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold shrink-0 shadow-md shadow-sky-600/25 transition"
                    >
                      Mappa Csatolása
                    </button>
                  </div>
                </form>

                {/* Saved Google Drive Folders */}
                {savedDriveFolders.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-[#2c3446]">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Mentett Google Drive Mappáid:
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {savedDriveFolders.map((folder) => {
                        const isActiveRoot = folderBreadcrumbs[0]?.id === folder.id;
                        return (
                          <div
                            key={folder.id}
                            onClick={() =>
                              handleOpenSharedFolder(folder.id, {
                                isRoot: true,
                                knownName: folder.name,
                                originalUrl: folder.url,
                              })
                            }
                            className={`cursor-pointer inline-flex items-center gap-2 pl-3 pr-1.5 py-1.5 rounded-xl text-xs font-medium border transition ${
                              isActiveRoot
                                ? 'bg-sky-500/15 border-sky-500/50 text-sky-800 dark:bg-sky-500/20 dark:border-sky-400/60 dark:text-sky-200 shadow-sm'
                                : 'app-subcard hover:bg-slate-200/70 dark:hover:bg-[#282f40] text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            <Folder className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                            <span className="truncate max-w-[180px]">{folder.name}</span>
                            <button
                              type="button"
                              onClick={(e) => handleRemoveSavedFolder(e, folder.id)}
                              className="p-1 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-300 transition"
                              title="Mappa eltávolítása a mentettek közül"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Optional Google OAuth Section — shown ONLY when a Client ID was explicitly configured */}
                {(isGoogleSignedIn || Boolean(driveConfig.clientId)) && (
                  <div className="pt-2 border-t border-slate-200 dark:border-[#2c3446]">
                    {!isGoogleSignedIn ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-slate-500 dark:text-slate-400">
                          Privát mappákhoz vagy közvetlen Drive-mentéshez:
                        </span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={handleGoogleRedirectSignIn}
                            className="text-[11px] text-slate-500 hover:text-sky-600 dark:text-slate-400 dark:hover:text-sky-300 underline"
                          >
                            Redirect belépés
                          </button>
                          <button
                            type="button"
                            onClick={() => handleGoogleSignIn()}
                            disabled={isScanningDrive}
                            className="app-subcard inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl hover:bg-slate-200/80 dark:hover:bg-[#282f40] text-slate-800 dark:text-slate-100 font-semibold transition"
                          >
                            <LogIn className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                            <span>{isScanningDrive ? 'Belépés...' : 'Belépés Google-fiókkal'}</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 dark:bg-emerald-950/35 dark:border-emerald-500/30 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {googleUser?.picture ? (
                            <img
                              src={googleUser.picture}
                              alt={googleUser.name || 'Google'}
                              className="w-7 h-7 rounded-full border border-emerald-500/40 shrink-0"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <div className="w-7 h-7 rounded-full bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 flex items-center justify-center text-xs font-bold shrink-0">
                              G
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {googleUser?.name || 'Bejelentkezve Google-fiókkal'}
                            </p>
                            <p className="text-[11px] text-emerald-700 dark:text-emerald-300/90 truncate">
                              {googleUser?.email || 'Google Drive hozzáférés aktív'}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={handleOpenDriveFolderBrowser}
                            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition shadow-sm"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            <span>Drive Tallózása</span>
                          </button>

                          <button
                            type="button"
                            onClick={handleGoogleSignInAndScan}
                            disabled={isScanningDrive}
                            className="app-subcard px-2.5 py-1.5 rounded-xl hover:bg-slate-200/80 dark:hover:bg-[#282f40] text-slate-700 dark:text-slate-200 text-xs font-medium transition"
                            title="Összes CBR/CBZ fájl keresése a teljes Drive-on"
                          >
                            <FolderSearch className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Active Shared Google Drive Folder Browser Window */}
        {activeSharedFolder && (
          <section className="app-window p-6 space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 dark:border-[#2c3446] pb-4">
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center flex-wrap gap-1 text-xs text-slate-500 dark:text-slate-400">
                  <Cloud className="w-4 h-4 text-sky-600 dark:text-sky-400 mr-1 shrink-0" />
                  {folderBreadcrumbs.map((crumb, idx) => {
                    const isLast = idx === folderBreadcrumbs.length - 1;
                    return (
                      <React.Fragment key={crumb.id}>
                        <button
                          type="button"
                          disabled={isLast && !deepScannedFiles}
                          onClick={() =>
                            handleOpenSharedFolder(crumb.id, {
                              isRoot: idx === 0,
                              knownName: crumb.name,
                              breadcrumbIndex: idx,
                            })
                          }
                          className={`px-2.5 py-0.5 rounded-lg transition ${
                            isLast && !deepScannedFiles
                              ? 'font-bold text-sky-900 bg-sky-500/15 border border-sky-500/30 dark:text-white dark:bg-sky-500/20 dark:border-sky-500/35'
                              : 'hover:bg-slate-100 hover:text-sky-700 text-slate-700 dark:hover:bg-white/10 dark:hover:text-sky-300 dark:text-slate-300'
                          }`}
                        >
                          {crumb.name}
                        </button>
                        {!isLast && (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400 dark:text-slate-600" />
                        )}
                      </React.Fragment>
                    );
                  })}

                  {activeSharedFolder.metadataFileId && (
                    <span className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                      <FileJson className="w-3 h-3" />
                      metadata.json aktív
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-500 dark:text-slate-300">
                  {deepScannedFiles
                    ? `Összesen ${deepScannedFiles.length} képregény az almappákból összegyűjtve`
                    : `${activeSharedFolder.subfolders.length} almappa • ${activeSharedFolder.files.length} képregény ebben a mappában`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-300 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={sharedFolderFilter}
                    onChange={(e) => setSharedFolderFilter(e.target.value)}
                    placeholder="Cím, sorozat, író keresése..."
                    className="app-input pl-8 pr-3 py-1.5 rounded-xl text-xs w-44 sm:w-56"
                  />
                </div>

                {activeSharedFolder.files.length > 0 && !deepScannedFiles && (
                  <button
                    type="button"
                    onClick={handleExportCurrentFolderMetadataJson}
                    className="app-subcard flex items-center gap-1.5 px-3 py-1.5 rounded-xl hover:bg-slate-200/80 dark:hover:bg-[#282f40] text-slate-700 dark:text-slate-100 text-xs font-medium transition"
                    title="A mappához tartozó metadata.json sablon / aktuális állapot letöltése"
                  >
                    <Download className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    <span className="hidden sm:inline">metadata.json</span>
                  </button>
                )}

                {activeSharedFolder.subfolders.length > 0 && !deepScannedFiles && (
                  <button
                    type="button"
                    onClick={handleDeepScanSharedFolder}
                    disabled={isLoadingSharedFolder}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-500/12 hover:bg-sky-500/20 border border-sky-500/25 text-sky-700 dark:bg-sky-500/20 dark:hover:bg-sky-500/30 dark:border-sky-400/40 dark:text-sky-200 text-xs font-semibold transition"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Almappák kibontása</span>
                  </button>
                )}

                {deepScannedFiles && (
                  <button
                    type="button"
                    onClick={() => setDeepScannedFiles(null)}
                    className="app-subcard px-3 py-1.5 rounded-xl hover:bg-slate-200/80 dark:hover:bg-[#282f40] text-slate-700 dark:text-slate-100 text-xs font-medium transition"
                  >
                    Mappa nézet
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    handleOpenSharedFolder(activeSharedFolder.folderId, {
                      knownName: activeSharedFolder.folderName,
                      breadcrumbIndex: folderBreadcrumbs.length - 1,
                      forceRefresh: true,
                    })
                  }
                  className="app-subcard p-1.5 rounded-xl hover:bg-slate-200/80 dark:hover:bg-[#282f40] text-slate-700 dark:text-slate-100 transition"
                  title="Mappa frissítése (gyorsítótár megkerülésével)"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleCancelCardDownload();
                    setActiveSharedFolder(null);
                    setFolderBreadcrumbs([]);
                    setDeepScannedFiles(null);
                  }}
                  className="app-subcard p-1.5 rounded-xl hover:bg-rose-100 text-slate-500 hover:text-rose-600 dark:hover:bg-rose-950 dark:text-slate-200 dark:hover:text-rose-300 transition"
                  title="Mappa nézet bezárása"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {!deepScannedFiles && filteredSubfolders.length > 0 && (
              <div className="space-y-2.5">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-300">
                  Almappák ({filteredSubfolders.length})
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                  {filteredSubfolders.map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() =>
                        handleOpenSharedFolder(sub.id, {
                          isRoot: false,
                          knownName: sub.name,
                        })
                      }
                      className="app-subcard flex items-center justify-between p-3.5 rounded-2xl hover:bg-sky-50/70 hover:!border-sky-400/70 dark:hover:bg-[#282f40] dark:hover:!border-sky-400/65 text-left transition group"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="p-2.5 rounded-xl bg-sky-500/12 text-sky-600 dark:bg-sky-500/20 dark:text-sky-300 shrink-0">
                          <Folder className="w-4 h-4" />
                        </div>
                        <span className="text-sm font-semibold text-slate-800 group-hover:text-sky-950 dark:text-white dark:group-hover:text-sky-200 truncate">
                          {sub.name}
                        </span>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-sky-600 dark:text-slate-300 dark:group-hover:text-sky-300 shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 5-Item Horizontal Shelves for Shared Google Drive Folder */}
            {filteredSharedFiles.length > 0 ? (
              deepScannedFiles ? (
                <div className="space-y-6">
                  {Array.from(
                    (filteredSharedFiles as DeepScannedDriveComic[]).reduce((acc, file) => {
                      const folderPath = file.folderPath || activeSharedFolder.folderName;
                      if (!acc.has(folderPath)) acc.set(folderPath, []);
                      acc.get(folderPath)!.push(file);
                      return acc;
                    }, new Map<string, DeepScannedDriveComic[]>())
                  ).map(([folderPath, groupFiles]) => (
                    <HorizontalComicShelf
                      key={folderPath}
                      itemCount={groupFiles.length}
                      title={
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-sky-300 flex items-center gap-1.5">
                          <Folder className="w-3.5 h-3.5 text-indigo-600 dark:text-sky-400 shrink-0" />
                          <span className="truncate">{folderPath}</span>
                          <span className="text-slate-500 dark:text-zinc-400 font-normal">
                            ({groupFiles.length})
                          </span>
                        </h4>
                      }
                    >
                      {groupFiles.map((file) => {
                        const sizeMb = file.size
                          ? `${(Number(file.size) / (1024 * 1024)).toFixed(1)} MB`
                          : 'Google Drive';
                        const itemId = `drive-${file.id}`;
                        const cardKey = `deep-${file.id}`;
                        const isThisDownloading = cardDownload?.cardKey === cardKey;
                        const isOtherDownloading =
                          Boolean(cardDownload) && !isThisDownloading;
                        const savedItem = library.find((x) => x.id === itemId);
                        const groupDoc = getEffectiveDriveFolderDoc(
                          file.folderId,
                          file.folderMetadata
                        );
                        const extMaster = lookupFromFolderMetadata(groupDoc, file.name, file.id);

                        return (
                          <ComicCoverCard
                            key={file.id}
                            cacheKey={itemId}
                            filename={file.name}
                            subtitle={sizeMb}
                            sourceBadge="drive"
                            driveFileId={file.id}
                            savedLibraryItem={savedItem}
                            externalMasterMeta={extMaster}
                            localOverrideMeta={comicMetaOverrides[itemId]}
                            isDownloading={isThisDownloading}
                            downloadStatus={isThisDownloading ? cardDownload?.status : undefined}
                            downloadPercent={isThisDownloading ? cardDownload?.percent : undefined}
                            isLocked={isOtherDownloading}
                            onCancelDownload={handleCancelCardDownload}
                            onEditMetadata={(xmlMeta) =>
                              openEditorForComic({
                                cacheKey: itemId,
                                filename: file.name,
                                source: 'drive',
                                driveFolderId: file.folderId,
                                driveMetadataFileId: file.metadataFileId,
                                folderDoc: groupDoc,
                                embeddedXmlMeta: xmlMeta,
                              })
                            }
                            onClick={() =>
                              handleOpenSharedFile(
                                file.id,
                                file.name,
                                {
                                  folderId: file.folderId,
                                  externalMasterMeta: extMaster,
                                },
                                cardKey
                              )
                            }
                          />
                        );
                      })}
                    </HorizontalComicShelf>
                  ))}
                </div>
              ) : (
                <HorizontalComicShelf
                  itemCount={filteredSharedFiles.length}
                  title={
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-300">
                      Képregények ebben a mappában ({filteredSharedFiles.length})
                    </h4>
                  }
                >
                  {filteredSharedFiles.map((file) => {
                    const sizeMb = file.size
                      ? `${(Number(file.size) / (1024 * 1024)).toFixed(1)} MB`
                      : 'Google Drive';
                    const itemId = `drive-${file.id}`;
                    const cardKey = `shared-${file.id}`;
                    const isThisDownloading = cardDownload?.cardKey === cardKey;
                    const isOtherDownloading = Boolean(cardDownload) && !isThisDownloading;
                    const savedItem = library.find((x) => x.id === itemId);
                    const extMaster = lookupFromFolderMetadata(
                      effectiveActiveFolderDoc,
                      file.name,
                      file.id
                    );

                    return (
                      <ComicCoverCard
                        key={file.id}
                        cacheKey={itemId}
                        filename={file.name}
                        subtitle={sizeMb}
                        sourceBadge="drive"
                        driveFileId={file.id}
                        savedLibraryItem={savedItem}
                        externalMasterMeta={extMaster}
                        localOverrideMeta={comicMetaOverrides[itemId]}
                        isDownloading={isThisDownloading}
                        downloadStatus={isThisDownloading ? cardDownload?.status : undefined}
                        downloadPercent={isThisDownloading ? cardDownload?.percent : undefined}
                        isLocked={isOtherDownloading}
                        onCancelDownload={handleCancelCardDownload}
                        onEditMetadata={(xmlMeta) =>
                          openEditorForComic({
                            cacheKey: itemId,
                            filename: file.name,
                            source: 'drive',
                            driveFolderId: activeSharedFolder.folderId,
                            driveMetadataFileId: activeSharedFolder.metadataFileId,
                            folderDoc: effectiveActiveFolderDoc,
                            embeddedXmlMeta: xmlMeta,
                          })
                        }
                        onClick={() =>
                          handleOpenSharedFile(
                            file.id,
                            file.name,
                            {
                              folderId: activeSharedFolder.folderId,
                              externalMasterMeta: extMaster,
                            },
                            cardKey
                          )
                        }
                      />
                    );
                  })}
                </HorizontalComicShelf>
              )
            ) : (
              filteredSubfolders.length === 0 && (
                <div className="text-center py-8 text-xs text-slate-500 dark:text-zinc-400">
                  Nem található <code>.cbr</code> vagy <code>.cbz</code> képregény ebben a
                  mappában.
                </div>
              )
            )}
          </section>
        )}

        {/* Attached Local Folder Window */}
        {folderEntries.length > 0 && (
          <section className="app-window p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-4">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <FolderOpen className="w-5 h-5 text-amber-500 dark:text-amber-400" />
                  Helyi Mappa:{' '}
                  <span className="text-amber-700 dark:text-amber-300">{attachedFolderName}</span> (
                  {folderEntries.length} képregény)
                </h2>
                {localFolderMetadata && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                    <FileJson className="w-3 h-3" />
                    metadata.json aktív
                  </span>
                )}
              </div>
              <button
                onClick={() => {
                  handleCancelCardDownload();
                  setFolderEntries([]);
                  setAttachedFolderName(null);
                  setLocalDirHandle(null);
                  setLocalFolderMetadata(undefined);
                }}
                className="text-xs text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white underline font-medium"
              >
                Mappa bezárása
              </button>
            </div>

            {Array.from(
              folderEntries.reduce((acc, entry) => {
                const parts = entry.relativePath.split('/');
                const dirLabel =
                  parts.length > 1
                    ? parts.slice(0, -1).join(' / ')
                    : attachedFolderName || 'Mappa';
                if (!acc.has(dirLabel)) acc.set(dirLabel, []);
                acc.get(dirLabel)!.push(entry);
                return acc;
              }, new Map<string, LocalFolderComicEntry[]>())
            ).map(([dirLabel, groupEntries]) => (
              <HorizontalComicShelf
                key={dirLabel}
                itemCount={groupEntries.length}
                title={
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300/90 flex items-center gap-1.5">
                    <Folder className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
                    <span className="truncate">{dirLabel}</span>
                    <span className="text-slate-500 dark:text-zinc-400 font-normal">
                      ({groupEntries.length})
                    </span>
                  </h4>
                }
              >
                {groupEntries.map((entry) => {
                  const sizeMb = `${(entry.size / (1024 * 1024)).toFixed(1)} MB`;
                  const cardKey = `local-${entry.id}`;
                  const isThisDownloading = cardDownload?.cardKey === cardKey;
                  const isOtherDownloading = Boolean(cardDownload) && !isThisDownloading;
                  const savedItem = library.find((x) => x.id === entry.id);
                  const extMaster = lookupFromFolderMetadata(localFolderMetadata, entry.name);
                  return (
                    <ComicCoverCard
                      key={entry.id}
                      cacheKey={entry.id}
                      filename={entry.name}
                      subtitle={sizeMb}
                      sourceBadge="local"
                      getLocalFile={entry.getFile}
                      savedLibraryItem={savedItem}
                      externalMasterMeta={extMaster}
                      localOverrideMeta={comicMetaOverrides[entry.id]}
                      isDownloading={isThisDownloading}
                      downloadStatus={isThisDownloading ? cardDownload?.status : undefined}
                      downloadPercent={isThisDownloading ? cardDownload?.percent : undefined}
                      isLocked={isOtherDownloading}
                      onCancelDownload={handleCancelCardDownload}
                      onEditMetadata={(xmlMeta) =>
                        openEditorForComic({
                          cacheKey: entry.id,
                          filename: entry.name,
                          source: 'local',
                          folderDoc: localFolderMetadata,
                          hasLocalDir: Boolean(localDirHandle),
                          embeddedXmlMeta: xmlMeta,
                        })
                      }
                      onClick={() => handleOpenFolderEntry(entry)}
                    />
                  );
                })}
              </HorizontalComicShelf>
            ))}
          </section>
        )}

        {/* Google Drive OAuth Scanned Comics Window */}
        {driveFiles.length > 0 && (
          <section className="app-window p-6 space-y-4">
            <HorizontalComicShelf
              itemCount={driveFiles.length}
              title={
                <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Cloud className="w-5 h-5 text-sky-600 dark:text-sky-400" />
                  Saját Google Drive Fiók Képregényeid ({driveFiles.length})
                </h2>
              }
              headerRight={
                <button
                  onClick={handleGoogleSignInAndScan}
                  className="text-xs text-indigo-600 dark:text-sky-400 hover:underline flex items-center gap-1 font-medium"
                >
                  <FolderSearch className="w-3.5 h-3.5" /> Újraellenőrzés
                </button>
              }
            >
              {driveFiles.map((file) => {
                const sizeMb = file.size
                  ? `${(Number(file.size) / (1024 * 1024)).toFixed(1)} MB`
                  : 'Drive fájl';
                const itemId = `drive-${file.id}`;
                const cardKey = `oauth-${file.id}`;
                const isThisDownloading = cardDownload?.cardKey === cardKey;
                const isOtherDownloading = Boolean(cardDownload) && !isThisDownloading;
                const savedItem = library.find((x) => x.id === itemId);
                return (
                  <ComicCoverCard
                    key={file.id}
                    cacheKey={itemId}
                    filename={file.name}
                    subtitle={sizeMb}
                    sourceBadge="drive"
                    driveFileId={file.id}
                    savedLibraryItem={savedItem}
                    localOverrideMeta={comicMetaOverrides[itemId]}
                    isDownloading={isThisDownloading}
                    downloadStatus={isThisDownloading ? cardDownload?.status : undefined}
                    downloadPercent={isThisDownloading ? cardDownload?.percent : undefined}
                    isLocked={isOtherDownloading}
                    onCancelDownload={handleCancelCardDownload}
                    onEditMetadata={(xmlMeta) =>
                      openEditorForComic({
                        cacheKey: itemId,
                        filename: file.name,
                        source: 'drive',
                        embeddedXmlMeta: xmlMeta,
                      })
                    }
                    onClick={() => handleOpenDriveFileId(file.id, file.name, cardKey)}
                  />
                );
              })}
            </HorizontalComicShelf>
          </section>
        )}

        {/* Saved Library Window with Auto-Extracted Covers, Metadata & Reading Progress */}
        <section className="app-window p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Saját Könyvtár &amp; Olvasási Előzmények
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Automatikusan mentett borítóképek, metaadatok és olvasási pozíció
              </p>
            </div>
          </div>

          {library.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-white/15 bg-slate-50/80 dark:bg-[#11141c] p-10 text-center space-y-3">
              <FileArchive className="w-10 h-10 text-slate-400 dark:text-zinc-600 mx-auto" />
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-slate-700 dark:text-zinc-200">
                  A könyvtárad még üres
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 max-w-md mx-auto">
                  Illessz be egy megosztott Google Drive mappa linket, nyiss meg egy helyi fájlt,
                  vagy próbáld ki az interaktív Demó képregényt!
                </p>
              </div>
              <button
                onClick={handleOpenDemoComic}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white shadow-md shadow-indigo-600/20 text-xs font-semibold transition"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Demó Képregény Megnyitása Most
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-5">
              {library.map((item) => {
                const progressPercent =
                  item.totalPages > 0
                    ? Math.round(((item.currentPage + 1) / item.totalPages) * 100)
                    : 0;
                const shelfCardKey = `shelf-${item.id}`;
                const isThisDownloading = cardDownload?.cardKey === shelfCardKey;
                const isOtherDownloading = Boolean(cardDownload) && !isThisDownloading;

                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      if (isThisDownloading || isOtherDownloading) return;
                      handleReopenFromShelf(item);
                    }}
                    title={
                      isOtherDownloading
                        ? 'Másik képregény letöltése folyamatban — várd meg vagy szakítsd meg a jelenlegi letöltést.'
                        : item.title
                    }
                    className={`rounded-2xl overflow-hidden flex flex-col transition-all ${
                      isThisDownloading
                        ? 'app-subcard !border-sky-500 dark:!border-sky-400 ring-2 ring-sky-500/35 shadow-lg cursor-default'
                        : isOtherDownloading
                        ? 'app-subcard opacity-45 saturate-50 cursor-not-allowed'
                        : 'group cursor-pointer app-subcard hover:!border-sky-500/70 dark:hover:!border-sky-400/70 hover:shadow-xl hover:shadow-sky-500/10 hover:-translate-y-1'
                    }`}
                  >
                    <div className="relative aspect-[2/3] bg-slate-200/70 dark:bg-[#0f1219] overflow-hidden border-b border-slate-200/80 dark:border-[#2f374a]">
                      {item.coverDataUrl ? (
                        <img
                          src={item.coverDataUrl}
                          alt={item.title}
                          className={`w-full h-full object-cover transition duration-300 ${
                            !isThisDownloading && !isOtherDownloading ? 'group-hover:scale-105' : ''
                          }`}
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-400 dark:text-zinc-600">
                          <BookOpen className="w-12 h-12" />
                        </div>
                      )}

                      <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-black/80 text-white backdrop-blur-sm border border-white/15">
                          {item.format}
                        </span>
                        {item.source === 'drive' && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-sky-500/90 text-white flex items-center gap-1">
                            <Cloud className="w-2.5 h-2.5" /> Drive
                          </span>
                        )}
                      </div>

                      {!isThisDownloading && !isOtherDownloading && (
                        <div className="absolute top-2.5 right-2.5 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditorForComic({
                                cacheKey: item.id,
                                filename:
                                  item.filename || `${item.title}.${item.format.toLowerCase()}`,
                                source: item.source,
                                driveFolderId: item.parentFolderId,
                                embeddedXmlMeta: getMemoryCachedEmbeddedMeta(item.id),
                              });
                            }}
                            className="p-1.5 rounded-lg bg-black/75 hover:bg-indigo-600 text-slate-200 hover:text-white transition"
                            title="Metaadatok szerkesztése"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleDeleteFromLibrary(e, item.id)}
                            className="p-1.5 rounded-lg bg-black/75 hover:bg-rose-600 text-slate-300 hover:text-white transition"
                            title="Eltávolítás a könyvtárból"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      {isThisDownloading ? (
                        <CoverDownloadOverlay
                          status={cardDownload?.status}
                          percent={cardDownload?.percent}
                          onCancel={handleCancelCardDownload}
                        />
                      ) : (
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent p-3 pt-8">
                          <div className="flex items-center justify-between text-[11px] text-slate-200 mb-1">
                            <span>
                              {item.currentPage + 1} / {item.totalPages} oldal
                            </span>
                            <span className="font-semibold text-indigo-300">
                              {progressPercent}%
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-indigo-500 rounded-full"
                              style={{ width: `${progressPercent}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="p-3.5 flex-1 flex flex-col justify-between">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white line-clamp-2 group-hover:text-sky-600 dark:group-hover:text-sky-300 transition">
                          {item.title}
                        </h3>
                        {item.metadata?.writer && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-300 truncate mt-0.5">
                            {item.metadata.writer}
                            {item.metadata.year ? ` (${item.metadata.year})` : ''}
                          </p>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-300/90 mt-1.5">
                        Folytatás a(z) {item.currentPage + 1}. oldalról
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>

      {/* In-App Metadata Editor Modal */}
      <MetadataEditorModal
        target={editingTarget}
        hasGoogleClientId={Boolean(driveConfig.clientId)}
        onClose={() => setEditingTarget(null)}
        onSaveLocalAndDisk={handleSaveLocalAndDisk}
        onSaveToGoogleDrive={handleSaveToGoogleDrive}
        onDownloadMetadataJson={handleDownloadMetadataJson}
      />

      {/* Authenticated Google Drive Folder Browser Modal (No API Key needed!) */}
      <DriveFolderPickerModal
        isOpen={isDriveFolderPickerOpen}
        config={driveConfig}
        onClose={() => setIsDriveFolderPickerOpen(false)}
        onSelectFolder={(folder) =>
          handleOpenSharedFolder(folder.id, {
            isRoot: true,
            knownName: folder.name,
            originalUrl: `https://drive.google.com/drive/folders/${folder.id}`,
          })
        }
      />

      {/* Developer Setup Modal */}
      <DriveConfigModal
        isOpen={isConfigOpen}
        onClose={() => setIsConfigOpen(false)}
        config={driveConfig}
        onSave={handleSaveDriveConfig}
      />
    </div>
  );
}
export default App;
