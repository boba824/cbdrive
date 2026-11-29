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
  Search,
  Layers,
  X,
  LogIn,
  LogOut,
  FileJson,
  Download,
  Pencil,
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
  removeLibraryItem,
  removeSavedDriveFolder,
  saveCachedFolderMetadataDoc,
  saveComicItem,
  saveComicMetadataOverride,
  saveDriveFolder,
  saveGoogleDriveConfig,
  saveReaderPreferences,
  updateReadingProgress,
} from './utils/storage';
import {
  crawlSharedDriveFolderRecursive,
  DeepScannedDriveComic,
  detectDriveLinkType,
  downloadDriveFileBinary,
  downloadSharedDriveLink,
  getDriveFileMetadata,
  hasActiveToken,
  listDriveComics,
  listSharedDriveFolder,
  openGoogleDrivePicker,
  parseDriveOpenWithParams,
  saveMetadataJsonToGoogleDrive,
  signOutGoogleDrive,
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
import { ComicReader } from './components/ComicReader';
import { ComicCoverCard } from './components/ComicCoverCard';
import { HorizontalComicShelf } from './components/HorizontalComicShelf';
import {
  EditingComicTarget,
  MetadataEditorModal,
} from './components/MetadataEditorModal';

interface BreadcrumbItem {
  id: string;
  name: string;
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
  const [isGoogleSignedIn, setIsGoogleSignedIn] = useState<boolean>(hasActiveToken);

  // Active reader state
  const [activeComic, setActiveComic] = useState<ComicItem | null>(null);
  const [activePages, setActivePages] = useState<ComicPage[]>([]);

  // Reader preferences
  const [prefs, setPrefs] = useState(getReaderPreferences);

  // Metadata overrides & Editor modal state
  const [comicMetaOverrides, setComicMetaOverrides] = useState<Record<string, ComicMetadata>>(
    getComicMetadataOverrides
  );
  const [editingTarget, setEditingTarget] = useState<EditingComicTarget | null>(null);

  // Loading & Error feedback
  const [loadingStatus, setLoadingStatus] = useState<string | null>(null);
  const [loadingPercent, setLoadingPercent] = useState<number | undefined>(undefined);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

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
      }
    ) => {
      try {
        setErrorMessage(null);
        setLoadingStatus('Archívum és metaadatok elemzése...');
        setLoadingPercent(10);

        const { pages, format, embeddedMetadata } = await extractComicArchive(
          buffer,
          filename,
          (status, percent) => {
            setLoadingStatus(status);
            setLoadingPercent(percent);
          }
        );

        setLoadingStatus('Borítókép generálása...');
        const coverDataUrl = await createCoverThumbnail(pages[0].blob);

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

        const updatedLibrary = await saveComicItem(comicItem);
        setLibrary(updatedLibrary);
        if (coverDataUrl || embeddedMetadata) {
          await setCachedCoverThumbnail(comicItem.id, coverDataUrl, embeddedMetadata);
        }

        await cacheComicBinary(comicItem.id, buffer);

        setActivePages((prev) => {
          cleanupActivePages(prev);
          return pages;
        });
        setActiveComic(comicItem);
      } catch (err: any) {
        setErrorMessage(err?.message || 'Hiba történt a képregény kicsomagolása közben.');
      } finally {
        setLoadingStatus(null);
        setLoadingPercent(undefined);
      }
    },
    [cleanupActivePages]
  );

  /**
   * Opens a single shared Google Drive file (by URL or fileId), passing along folder master metadata if available
   */
  const handleOpenSharedFile = useCallback(
    async (
      urlOrFileId: string,
      knownFilename?: string,
      folderContext?: { folderId?: string; externalMasterMeta?: ComicMetadata }
    ) => {
      try {
        setErrorMessage(null);

        if (hasActiveToken() && driveConfig.clientId) {
          const parsed = detectDriveLinkType(urlOrFileId);
          const resolvedId = parsed ? parsed.id : urlOrFileId;
          let finalName = knownFilename;
          if (!finalName) {
            const meta = await getDriveFileMetadata(resolvedId, driveConfig);
            finalName = meta.name;
          }
          const buffer = await downloadDriveFileBinary(
            resolvedId,
            driveConfig,
            (status, percent) => {
              setLoadingStatus(status);
              setLoadingPercent(percent);
            }
          );
          await openComicFromBuffer(buffer, finalName, {
            id: `drive-${resolvedId}`,
            source: 'drive',
            driveFileId: resolvedId,
            parentFolderId: folderContext?.folderId,
            externalMasterMeta: folderContext?.externalMasterMeta,
          });
          return;
        }

        setLoadingStatus('Megosztott Google Drive képregény letöltése...');
        setLoadingPercent(10);

        const { buffer, filename, fileId } = await downloadSharedDriveLink(
          urlOrFileId,
          (status, percent) => {
            setLoadingStatus(status);
            setLoadingPercent(percent);
          },
          knownFilename
        );

        await openComicFromBuffer(buffer, filename, {
          id: `drive-${fileId}`,
          source: 'drive',
          driveFileId: fileId,
          parentFolderId: folderContext?.folderId,
          externalMasterMeta: folderContext?.externalMasterMeta,
        });
      } catch (err: any) {
        setErrorMessage(
          err?.message || 'Nem sikerült megnyitni a megosztott Google Drive képregényt.'
        );
        setLoadingStatus(null);
        setLoadingPercent(undefined);
      }
    },
    [driveConfig, openComicFromBuffer]
  );

  /**
   * Opens a Shared Google Drive Folder (root folder or subfolder) and reads its metadata.json
   */
  const handleOpenSharedFolder = useCallback(
    async (
      folderUrlOrId: string,
      options?: {
        isRoot?: boolean;
        knownName?: string;
        originalUrl?: string;
        breadcrumbIndex?: number;
      }
    ) => {
      try {
        setErrorMessage(null);
        setIsLoadingSharedFolder(true);
        setDeepScannedFiles(null);
        setSharedFolderFilter('');
        setLoadingStatus('Megosztott Google Drive mappa tartalmának betöltése...');
        setLoadingPercent(35);

        const contents = await listSharedDriveFolder(
          folderUrlOrId,
          driveConfig,
          options?.knownName
        );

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
        if (err?.message === 'NOT_A_FOLDER') {
          throw err;
        }
        setErrorMessage(
          err?.message || 'Nem sikerült betölteni a megosztott Google Drive mappát.'
        );
      } finally {
        setIsLoadingSharedFolder(false);
        setLoadingStatus(null);
        setLoadingPercent(undefined);
      }
    },
    [driveConfig]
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
          'Kérlek illessz be egy megosztott Google Drive mappa- vagy fájllinket!'
        );
        return;
      }

      const detected = detectDriveLinkType(target);
      if (!detected) {
        setErrorMessage(
          'Érvénytelen Google Drive link! Másold be a mappa vagy képregényfájl megosztási linkjét.'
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
    async (fileId: string, knownName?: string) => {
      if (!driveConfig.clientId) {
        try {
          await handleOpenSharedFile(fileId, knownName);
          return;
        } catch {
          setPendingDriveFileId(fileId);
          setIsConfigOpen(true);
          return;
        }
      }

      try {
        setErrorMessage(null);
        setLoadingStatus('Google Drive fájl adatainak lekérése...');
        setLoadingPercent(5);

        let filename = knownName;
        if (!filename) {
          const meta = await getDriveFileMetadata(fileId, driveConfig);
          filename = meta.name;
        }

        const buffer = await downloadDriveFileBinary(
          fileId,
          driveConfig,
          (status, percent) => {
            setLoadingStatus(status);
            setLoadingPercent(percent);
          }
        );

        setIsGoogleSignedIn(true);

        await openComicFromBuffer(buffer, filename, {
          id: `drive-${fileId}`,
          source: 'drive',
          driveFileId: fileId,
        });
      } catch (err: any) {
        setErrorMessage(err?.message || 'Nem sikerült letölteni a fájlt a Google Drive-ról.');
        setLoadingStatus(null);
        setLoadingPercent(undefined);
      }
    },
    [driveConfig, openComicFromBuffer, handleOpenSharedFile]
  );

  const startupHandledRef = useRef(false);

  useEffect(() => {
    if (startupHandledRef.current) return;
    startupHandledRef.current = true;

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
        });
      }
    }
  }, [handleOpenDriveFileId, handleSubmitDriveLink, handleOpenSharedFolder]);

  // Silent auto-refresh on tab focus (picks up newly uploaded CBRs AND updated metadata.json!)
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
    if (!files || files.length === 0) return;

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
    try {
      setErrorMessage(null);
      setLoadingStatus(`"${entry.name}" betöltése a mappából...`);
      setLoadingPercent(10);
      const file = await entry.getFile();
      const buffer = await file.arrayBuffer();
      const extMaster = lookupFromFolderMetadata(localFolderMetadata, entry.name);
      await openComicFromBuffer(buffer, entry.name, {
        id: entry.id,
        source: 'local',
        externalMasterMeta: extMaster,
      });
    } catch (err: any) {
      setErrorMessage(err?.message || 'Hiba a mappában lévő fájl megnyitásakor.');
      setLoadingStatus(null);
    }
  };

  const handleOpenDemoComic = async () => {
    setLoadingStatus('Bemutató képregény összeállítása...');
    setLoadingPercent(10);
    const { buffer, filename } = await generateDemoCbzArchive();
    await openComicFromBuffer(buffer, filename, {
      id: 'demo-cyber-budapest-2099',
      source: 'demo',
    });
  };

  const handleReopenFromShelf = async (item: ComicItem) => {
    setErrorMessage(null);
    const fallbackFilename = item.filename || `${item.title}.${item.format.toLowerCase()}`;
    const cachedBuffer = await getCachedComicBinary(item.id);
    if (cachedBuffer) {
      await openComicFromBuffer(cachedBuffer, fallbackFilename, {
        id: item.id,
        source: item.source,
        driveFileId: item.driveFileId,
        parentFolderId: item.parentFolderId,
        externalMasterMeta: item.metadata,
        initialPage: item.currentPage,
      });
      return;
    }

    if (item.source === 'drive' && item.driveFileId) {
      await handleOpenSharedFile(item.driveFileId, fallbackFilename, {
        folderId: item.parentFolderId,
        externalMasterMeta: item.metadata,
      });
      return;
    }

    if (item.source === 'demo') {
      await handleOpenDemoComic();
      return;
    }

    setErrorMessage(
      `A(z) "${item.title}" helyi fájl gyorsítótára lejárt. Kérlek válaszd ki újra a fájlt!`
    );
    fileInputRef.current?.click();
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

  const handleLaunchDrivePicker = async () => {
    if (!driveConfig.clientId) {
      setIsConfigOpen(true);
      return;
    }
    try {
      setErrorMessage(null);
      const picked = await openGoogleDrivePicker(driveConfig);
      setIsGoogleSignedIn(true);
      if (picked) {
        await handleOpenDriveFileId(picked.id, picked.name);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Hiba a Google Drive fájlválasztó megnyitásakor.');
    }
  };

  const handleGoogleSignOut = () => {
    signOutGoogleDrive();
    setIsGoogleSignedIn(false);
    setDriveFiles([]);
  };

  const handleSaveDriveConfig = (newConfig: GoogleDriveConfig) => {
    setDriveConfig(newConfig);
    saveGoogleDriveConfig(newConfig);
    if (pendingDriveFileId && newConfig.clientId) {
      const idToOpen = pendingDriveFileId;
      setPendingDriveFileId(null);
      setTimeout(() => handleOpenDriveFileId(idToOpen), 200);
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

  // Filter subfolders & files in activeSharedFolder (searching filename AND metadata!)
  const normalizedQuery = sharedFolderFilter.trim().toLowerCase();
  const matchesMetadataQuery = (
    filename: string,
    cacheKey: string,
    folderDoc?: FolderMetadataDocument,
    driveId?: string
  ) => {
    if (!normalizedQuery) return true;
    if (filename.toLowerCase().includes(normalizedQuery)) return true;
    const m = mergeDefinedFields(
      getMemoryCachedEmbeddedMeta(cacheKey),
      lookupFromFolderMetadata(folderDoc, filename, driveId),
      comicMetaOverrides[cacheKey]
    );
    if (!m) return false;
    return [m.title, m.series, m.writer, m.publisher, m.genre, m.summary]
      .filter(Boolean)
      .some((val) => val!.toLowerCase().includes(normalizedQuery));
  };

  const filteredSubfolders = activeSharedFolder
    ? activeSharedFolder.subfolders.filter((sf) =>
        sf.name.toLowerCase().includes(normalizedQuery)
      )
    : [];

  const filteredSharedFiles = deepScannedFiles
    ? deepScannedFiles.filter(
        (f) =>
          f.folderPath.toLowerCase().includes(normalizedQuery) ||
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
      className="min-h-screen bg-slate-950 text-slate-100 flex flex-col"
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
      <header className="border-b border-slate-800/80 bg-slate-900/60 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 min-h-[4.25rem] py-2 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <img
              src="/cbdrive-logo.png"
              alt="CBdrive"
              className="w-12 h-12 sm:w-14 sm:h-14 object-contain shrink-0 drop-shadow-[0_2px_8px_rgba(0,0,0,0.5)] hover:scale-105 transition-transform duration-200"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold text-lg sm:text-xl tracking-tight text-white">
                  CBdrive
                </span>
                <span className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                  CBR &amp; CBZ
                </span>
              </div>
              <p className="text-xs text-slate-400 hidden sm:block truncate">
                Képregényolvasó CBR &amp; CBZ támogatással, helyi és megosztott mappa kezeléssel
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleOpenDemoComic}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800/90 hover:bg-slate-700 text-slate-200 text-xs sm:text-sm font-medium border border-slate-700 transition"
            >
              <Sparkles className="w-4 h-4 text-amber-400" />
              <span>Demó Képregény</span>
            </button>

            {isGoogleSignedIn ? (
              <button
                onClick={handleGoogleSignOut}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-950/50 hover:bg-rose-950/60 border border-emerald-500/40 hover:border-rose-500/40 text-emerald-300 hover:text-rose-200 text-xs sm:text-sm font-medium transition"
                title="Kijelentkezés a Google Drive-ból"
              >
                <LogOut className="w-4 h-4" />
                <span className="hidden md:inline">Google Fiók Aktív</span>
              </button>
            ) : null}

            {!hasEnvClientId && (
              <button
                onClick={() => setIsConfigOpen(true)}
                className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-slate-200 transition"
                title="Fejlesztői beállítások (Google OAuth Client ID)"
              >
                <Settings className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-10">
        {errorMessage && (
          <div className="p-4 rounded-2xl bg-rose-950/60 border border-rose-500/40 flex items-start justify-between gap-3 text-rose-200">
            <div className="flex items-center gap-3 text-sm">
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
              <span>{errorMessage}</span>
            </div>
            <button
              onClick={() => setErrorMessage(null)}
              className="text-xs text-rose-300 hover:text-white underline shrink-0"
            >
              Bezárás
            </button>
          </div>
        )}

        {loadingStatus && (
          <div className="p-6 rounded-2xl bg-indigo-950/50 border border-indigo-500/40 shadow-xl space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-indigo-200 flex items-center gap-2.5">
                <RefreshCw className="w-4 h-4 text-indigo-400 animate-spin" />
                {loadingStatus}
              </span>
              {loadingPercent !== undefined && (
                <span className="font-mono text-xs text-indigo-300">{loadingPercent}%</span>
              )}
            </div>
            <div className="w-full h-2 bg-slate-900 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-indigo-500 to-sky-400 transition-all duration-200"
                style={{ width: `${loadingPercent ?? 30}%` }}
              />
            </div>
          </div>
        )}

        {/* Top Cards Section */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left 5 cols: Local File or Local Folder */}
          <div
            className={`lg:col-span-5 rounded-3xl border-2 border-dashed p-6 transition-all flex flex-col justify-between ${
              isDragging
                ? 'border-indigo-400 bg-indigo-950/40 scale-[1.01]'
                : 'border-slate-800 hover:border-indigo-500/50 bg-slate-900/40'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".cbr,.cbz,.rar,.zip"
              className="hidden"
              onChange={(e) => handleLocalFiles(e.target.files)}
            />

            <div className="space-y-3">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-xs font-medium">
                <Upload className="w-3.5 h-3.5" />
                Helyi Fájlok &amp; Szinkronizált Mappák
              </div>

              <h2 className="text-lg font-bold text-white">
                Fájl vagy Helyi Mappa Megnyitása
              </h2>
              <p className="text-xs text-slate-400 leading-relaxed">
                Húzz ide egy <code>.cbr</code> / <code>.cbz</code> fájlt, vagy válassz ki egy
                mappát (a <code>ComicInfo.xml</code> és <code>metadata.json</code> adatokat is
                beolvassa és szerkeszti).
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-6">
              <button
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs sm:text-sm font-semibold shadow-lg shadow-indigo-600/20 transition"
              >
                <Upload className="w-4 h-4 shrink-0" />
                <span>Fájl Kiválasztása</span>
              </button>

              <button
                onClick={handleAttachFolder}
                className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs sm:text-sm font-semibold border border-slate-700 transition"
              >
                <FolderOpen className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Helyi Mappa</span>
              </button>
            </div>
          </div>

          {/* Right 7 cols: Google Drive Shared Root Folder / File Link + Google Sign-In */}
          <div className="lg:col-span-7 rounded-3xl border border-slate-800 bg-gradient-to-b from-slate-900/80 to-slate-900/40 p-6 flex flex-col justify-between space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-300 text-xs font-medium">
                  <Cloud className="w-3.5 h-3.5" />
                  Google Drive Mappa &amp; Fájl Csatolás
                </div>
                <span className="text-[11px] text-slate-400">
                  ComicInfo.xml + metadata.json támogatással
                </span>
              </div>

              <h3 className="text-lg font-bold text-white">
                Megosztott Google Drive Mappa vagy Fájl Megnyitása
              </h3>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSubmitDriveLink();
              }}
              className="space-y-2"
            >
              <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-sky-400" />
                Illeszd be a megosztott Google Drive <strong>Mappa</strong> (vagy fájl) linkjét:
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={shareLinkInput}
                  onChange={(e) => setShareLinkInput(e.target.value)}
                  placeholder="https://drive.google.com/drive/folders/... (vagy .../file/d/...)"
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700/90 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                />
                <button
                  type="submit"
                  disabled={isLoadingSharedFolder}
                  className="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold shrink-0 shadow-lg shadow-sky-600/20 transition"
                >
                  Csatolás
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Ha a mappában található <code>metadata.json</code>, az elsőbbséget élvez (master) a
                belső <code>ComicInfo.xml</code> adatokkal szemben, és a kártyák ceruza ikonjával
                szerkeszthető!
              </p>
            </form>

            {savedDriveFolders.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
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
                            ? 'bg-sky-500/20 border-sky-500/60 text-sky-200'
                            : 'bg-slate-950/80 hover:bg-slate-800 border-slate-800 text-slate-300'
                        }`}
                      >
                        <Folder className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                        <span className="truncate max-w-[180px]">{folder.name}</span>
                        <button
                          type="button"
                          onClick={(e) => handleRemoveSavedFolder(e, folder.id)}
                          className="p-1 rounded-lg hover:bg-rose-500/20 text-slate-500 hover:text-rose-300 transition"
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

            <div className="border-t border-slate-800/80 pt-3.5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-400">
                <strong className="text-slate-200 block">Google Drive Fiók &amp; Mentés</strong>
                Privát fájlok elérése és közvetlen <code>metadata.json</code> írás a Drive-ra
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleGoogleSignInAndScan}
                  disabled={isScanningDrive}
                  className="flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-900 text-xs font-semibold shadow transition disabled:opacity-50"
                >
                  <LogIn className="w-3.5 h-3.5 text-indigo-600" />
                  <span>
                    {isScanningDrive
                      ? 'Betöltés...'
                      : isGoogleSignedIn
                      ? 'Drive Frissítése'
                      : 'Belépés Google-lel'}
                  </span>
                </button>

                {driveConfig.clientId && (
                  <button
                    type="button"
                    onClick={handleLaunchDrivePicker}
                    className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
                    title="Google Drive Fájlválasztó ablak"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Active Shared Google Drive Folder Browser */}
        {activeSharedFolder && (
          <section className="rounded-3xl border border-sky-500/30 bg-slate-900/50 p-6 space-y-5 shadow-xl">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center flex-wrap gap-1 text-xs text-slate-400">
                  <Cloud className="w-4 h-4 text-sky-400 mr-1 shrink-0" />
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
                          className={`px-2 py-0.5 rounded-lg transition ${
                            isLast && !deepScannedFiles
                              ? 'font-bold text-white bg-sky-500/20 border border-sky-500/30'
                              : 'hover:bg-slate-800 hover:text-sky-300 text-slate-300'
                          }`}
                        >
                          {crumb.name}
                        </button>
                        {!isLast && <ChevronRight className="w-3.5 h-3.5 text-slate-600" />}
                      </React.Fragment>
                    );
                  })}

                  {activeSharedFolder.metadataFileId && (
                    <span className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-medium text-emerald-300">
                      <FileJson className="w-3 h-3" />
                      metadata.json aktív
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-400">
                  {deepScannedFiles
                    ? `Összesen ${deepScannedFiles.length} képregény az almappákból összegyűjtve`
                    : `${activeSharedFolder.subfolders.length} almappa • ${activeSharedFolder.files.length} képregény ebben a mappában`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={sharedFolderFilter}
                    onChange={(e) => setSharedFolderFilter(e.target.value)}
                    placeholder="Cím, sorozat, író keresése..."
                    className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500 w-44 sm:w-56"
                  />
                </div>

                {activeSharedFolder.files.length > 0 && !deepScannedFiles && (
                  <button
                    type="button"
                    onClick={handleExportCurrentFolderMetadataJson}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium transition"
                    title="A mappához tartozó metadata.json sablon / aktuális állapot letöltése"
                  >
                    <Download className="w-3.5 h-3.5 text-sky-400" />
                    <span className="hidden sm:inline">metadata.json</span>
                  </button>
                )}

                {activeSharedFolder.subfolders.length > 0 && !deepScannedFiles && (
                  <button
                    type="button"
                    onClick={handleDeepScanSharedFolder}
                    disabled={isLoadingSharedFolder}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 text-xs font-medium transition"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Almappák kibontása</span>
                  </button>
                )}

                {deepScannedFiles && (
                  <button
                    type="button"
                    onClick={() => setDeepScannedFiles(null)}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition"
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
                    })
                  }
                  className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition"
                  title="Mappa frissítése"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveSharedFolder(null);
                    setFolderBreadcrumbs([]);
                    setDeepScannedFiles(null);
                  }}
                  className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-950 text-slate-400 hover:text-rose-300 transition"
                  title="Mappa nézet bezárása"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {!deepScannedFiles && filteredSubfolders.length > 0 && (
              <div className="space-y-2.5">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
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
                      className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-950/70 hover:bg-slate-800 border border-slate-800 hover:border-sky-500/50 text-left transition group"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="p-2.5 rounded-xl bg-sky-500/15 text-sky-400 shrink-0">
                          <Folder className="w-4 h-4" />
                        </div>
                        <span className="text-sm font-medium text-slate-200 group-hover:text-white truncate">
                          {sub.name}
                        </span>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-sky-400 shrink-0" />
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
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                          <Folder className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          <span className="truncate">{folderPath}</span>
                          <span className="text-slate-400 font-normal">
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
                              handleOpenSharedFile(file.id, file.name, {
                                folderId: file.folderId,
                                externalMasterMeta: extMaster,
                              })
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
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Képregények ebben a mappában ({filteredSharedFiles.length})
                    </h4>
                  }
                >
                  {filteredSharedFiles.map((file) => {
                    const sizeMb = file.size
                      ? `${(Number(file.size) / (1024 * 1024)).toFixed(1)} MB`
                      : 'Google Drive';
                    const itemId = `drive-${file.id}`;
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
                          handleOpenSharedFile(file.id, file.name, {
                            folderId: activeSharedFolder.folderId,
                            externalMasterMeta: extMaster,
                          })
                        }
                      />
                    );
                  })}
                </HorizontalComicShelf>
              )
            ) : (
              filteredSubfolders.length === 0 && (
                <div className="text-center py-8 text-xs text-slate-400">
                  Nem található <code>.cbr</code> vagy <code>.cbz</code> képregény ebben a
                  mappában.
                </div>
              )
            )}
          </section>
        )}

        {/* Attached Local Folder Section */}
        {folderEntries.length > 0 && (
          <section className="space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <FolderOpen className="w-5 h-5 text-amber-400" />
                  Helyi Mappa: <span className="text-amber-300">{attachedFolderName}</span> (
                  {folderEntries.length} képregény)
                </h2>
                {localFolderMetadata && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-medium text-emerald-300">
                    <FileJson className="w-3 h-3" />
                    metadata.json aktív
                  </span>
                )}
              </div>
              <button
                onClick={() => {
                  setFolderEntries([]);
                  setAttachedFolderName(null);
                  setLocalDirHandle(null);
                  setLocalFolderMetadata(undefined);
                }}
                className="text-xs text-slate-400 hover:text-white underline"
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
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-amber-300/90 flex items-center gap-1.5">
                    <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="truncate">{dirLabel}</span>
                    <span className="text-slate-400 font-normal">
                      ({groupEntries.length})
                    </span>
                  </h4>
                }
              >
                {groupEntries.map((entry) => {
                  const sizeMb = `${(entry.size / (1024 * 1024)).toFixed(1)} MB`;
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

        {/* Google Drive OAuth Scanned Comics Section */}
        {driveFiles.length > 0 && (
          <section className="space-y-4">
            <HorizontalComicShelf
              itemCount={driveFiles.length}
              title={
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <Cloud className="w-5 h-5 text-sky-400" />
                  Saját Google Drive Fiók Képregényeid ({driveFiles.length})
                </h2>
              }
              headerRight={
                <button
                  onClick={handleGoogleSignInAndScan}
                  className="text-xs text-sky-400 hover:underline flex items-center gap-1"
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
                    onEditMetadata={(xmlMeta) =>
                      openEditorForComic({
                        cacheKey: itemId,
                        filename: file.name,
                        source: 'drive',
                        embeddedXmlMeta: xmlMeta,
                      })
                    }
                    onClick={() => handleOpenDriveFileId(file.id, file.name)}
                  />
                );
              })}
            </HorizontalComicShelf>
          </section>
        )}

        {/* Saved Library Shelf with Auto-Extracted Covers, Metadata & Reading Progress */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-white">
                Saját Könyvtár &amp; Olvasási Előzmények
              </h2>
              <p className="text-xs text-slate-400">
                Automatikusan mentett borítóképek, metaadatok és olvasási pozíció
              </p>
            </div>
          </div>

          {library.length === 0 ? (
            <div className="rounded-3xl border border-slate-800/80 bg-slate-900/30 p-10 text-center space-y-3">
              <FileArchive className="w-10 h-10 text-slate-600 mx-auto" />
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-slate-300">A könyvtárad még üres</h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Illessz be egy megosztott Google Drive mappa linket, nyiss meg egy helyi fájlt,
                  vagy próbáld ki az interaktív Demó képregényt!
                </p>
              </div>
              <button
                onClick={handleOpenDemoComic}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 text-xs font-semibold transition"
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

                return (
                  <div
                    key={item.id}
                    onClick={() => handleReopenFromShelf(item)}
                    className="group cursor-pointer rounded-2xl bg-slate-900/70 border border-slate-800/90 hover:border-indigo-500/60 overflow-hidden flex flex-col shadow-lg hover:shadow-indigo-500/10 transition-all hover:-translate-y-1"
                  >
                    <div className="relative aspect-[2/3] bg-slate-950 overflow-hidden">
                      {item.coverDataUrl ? (
                        <img
                          src={item.coverDataUrl}
                          alt={item.title}
                          className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-700">
                          <BookOpen className="w-12 h-12" />
                        </div>
                      )}

                      <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-black/80 text-white backdrop-blur-sm border border-white/10">
                          {item.format}
                        </span>
                        {item.source === 'drive' && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-sky-500/90 text-white flex items-center gap-1">
                            <Cloud className="w-2.5 h-2.5" /> Drive
                          </span>
                        )}
                      </div>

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
                          className="p-1.5 rounded-lg bg-black/75 hover:bg-sky-600 text-slate-200 hover:text-white transition"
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

                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent p-3 pt-8">
                        <div className="flex items-center justify-between text-[11px] text-slate-200 mb-1">
                          <span>
                            {item.currentPage + 1} / {item.totalPages} oldal
                          </span>
                          <span className="font-semibold text-indigo-300">{progressPercent}%</span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-indigo-500 rounded-full"
                            style={{ width: `${progressPercent}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="p-3.5 flex-1 flex flex-col justify-between">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-100 line-clamp-2 group-hover:text-indigo-300 transition">
                          {item.title}
                        </h3>
                        {item.metadata?.writer && (
                          <p className="text-[11px] text-slate-400 truncate mt-0.5">
                            {item.metadata.writer}
                            {item.metadata.year ? ` (${item.metadata.year})` : ''}
                          </p>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1.5">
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
