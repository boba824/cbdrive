import {
  DriveFileMetadata,
  DriveFolderContents,
  FolderMetadataDocument,
  GoogleDriveConfig,
} from '../types/comic';
import {
  parseExternalMetadataJson,
  serializeFolderMetadataJson,
} from './metadataParser';

declare global {
  interface Window {
    google?: any;
    gapi?: any;
    showDirectoryPicker?: (options?: any) => Promise<any>;
  }
}

const READ_SCOPES =
  'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.install';
const WRITE_SCOPES =
  'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/drive.install';

const COMIC_FILENAME_REGEX = /\.(cbr|cbz|rar|zip)$/i;

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

let accessToken: string | null = null;
let tokenExpiresAt = 0;
let tokenHasWriteScope = false;

async function fetchDriveMetadataJsonById(
  metadataFileId: string
): Promise<FolderMetadataDocument | undefined> {
  try {
    if (accessToken && Date.now() < tokenExpiresAt) {
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          metadataFileId
        )}?alt=media&supportsAllDrives=true`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: 'no-store',
        }
      );
      if (res.ok) {
        const text = await res.text();
        return parseExternalMetadataJson(text) || undefined;
      }
    }

    const proxyRes = await fetch(
      `/api/gdrive-file?id=${encodeURIComponent(metadataFileId)}&nocache=1&_t=${Date.now()}`,
      { cache: 'no-store' }
    );
    if (proxyRes.ok) {
      const ct = proxyRes.headers.get('content-type') || '';
      if (!ct.includes('text/html')) {
        const text = await proxyRes.text();
        return parseExternalMetadataJson(text) || undefined;
      }
    }
  } catch {
    // ignore metadata.json fetch failures gracefully
  }
  return undefined;
}

/**
 * Detects whether a pasted Google Drive URL points to a Folder or a File, and extracts its ID.
 */
export function detectDriveLinkType(
  input: string
): { kind: 'folder' | 'file' | 'unknown'; id: string } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Folder URLs:
  // - https://drive.google.com/drive/folders/FOLDER_ID?usp=sharing
  // - https://drive.google.com/drive/u/0/folders/FOLDER_ID
  // - https://drive.google.com/embeddedfolderview?id=FOLDER_ID
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderMatch) {
    return { kind: 'folder', id: folderMatch[1] };
  }

  const embedFolderMatch = trimmed.match(/embeddedfolderview\?id=([a-zA-Z0-9_-]{10,})/);
  if (embedFolderMatch) {
    return { kind: 'folder', id: embedFolderMatch[1] };
  }

  // Explicit File URLs:
  // - https://drive.google.com/file/d/FILE_ID/view?usp=sharing
  const fileDMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/);
  if (fileDMatch) {
    return { kind: 'file', id: fileDMatch[1] };
  }

  if (trimmed.includes('/uc?') || trimmed.includes('export=download')) {
    const ucIdMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
    if (ucIdMatch) {
      return { kind: 'file', id: ucIdMatch[1] };
    }
  }

  // Generic ?id=<ID> (e.g. https://drive.google.com/open?id=...)
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (idParamMatch) {
    return { kind: 'unknown', id: idParamMatch[1] };
  }

  // Raw ID
  if (/^[a-zA-Z0-9_-]{18,}$/.test(trimmed)) {
    return { kind: 'unknown', id: trimmed };
  }

  return null;
}

export function extractDriveFileIdFromUrl(input: string): string | null {
  const parsed = detectDriveLinkType(input);
  return parsed ? parsed.id : null;
}

export function extractDriveFolderIdFromUrl(input: string): string | null {
  const parsed = detectDriveLinkType(input);
  if (!parsed) return null;
  if (parsed.kind === 'folder' || parsed.kind === 'unknown') {
    return parsed.id;
  }
  return null;
}

/**
 * Lists subfolders and .cbr/.cbz files inside a shared Google Drive folder!
 * Works in TWO modes:
 * 1) Official Drive API v3 (if signed in via OAuth OR if a Developer API Key is configured)
 * 2) 100% Zero-Config Public Folder Mode (parses Google Drive's lightweight embeddedfolderview HTML — NO API Key or Login needed!)
 */
export async function listSharedDriveFolder(
  folderUrlOrId: string,
  config?: GoogleDriveConfig,
  knownFolderName?: string
): Promise<DriveFolderContents> {
  const folderId = extractDriveFolderIdFromUrl(folderUrlOrId);
  if (!folderId) {
    throw new Error(
      'Érvénytelen Google Drive mappa link. Másold be a mappa "Megosztás -> Link másolása" URL-jét!'
    );
  }

  // Mode 1: Try Official Google Drive v3 API if we have an active OAuth token or API key
  const activeOAuth = hasActiveToken() && accessToken ? accessToken : null;
  const apiKey = config?.apiKey?.trim() || '';

  if (activeOAuth || apiKey) {
    try {
      const authHeaders: Record<string, string> = activeOAuth
        ? { Authorization: `Bearer ${activeOAuth}` }
        : {};
      const keyParam = !activeOAuth && apiKey ? `&key=${encodeURIComponent(apiKey)}` : '';

      let folderName = knownFolderName || 'Megosztott Drive Mappa';
      if (!knownFolderName) {
        const metaRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            folderId
          )}?fields=id,name,mimeType&supportsAllDrives=true${keyParam}`,
          { headers: authHeaders }
        );
        if (metaRes.ok) {
          const metaJson = await metaRes.json();
          if (metaJson.mimeType && metaJson.mimeType !== 'application/vnd.google-apps.folder') {
            throw new Error('NOT_A_FOLDER');
          }
          if (metaJson.name) folderName = metaJson.name;
        }
      }

      const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
      const fields = encodeURIComponent(
        'nextPageToken,files(id,name,mimeType,size,modifiedTime,thumbnailLink)'
      );
      const listRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&pageSize=500&supportsAllDrives=true&includeItemsFromAllDrives=true${keyParam}`,
        { headers: authHeaders }
      );

      if (listRes.ok) {
        const data = await listRes.json();
        const items: DriveFileMetadata[] = data.files || [];

        const metaEntry = items.find(
          (item) =>
            item.mimeType !== 'application/vnd.google-apps.folder' &&
            item.name.toLowerCase() === 'metadata.json'
        );
        const folderMetadata = metaEntry
          ? await fetchDriveMetadataJsonById(metaEntry.id)
          : undefined;

        const subfolders = items
          .filter((item) => item.mimeType === 'application/vnd.google-apps.folder')
          .map((item) => ({ id: item.id, name: item.name }))
          .sort((a, b) => naturalCollator.compare(a.name, b.name));

        const files = items
          .filter(
            (item) =>
              item.mimeType !== 'application/vnd.google-apps.folder' &&
              COMIC_FILENAME_REGEX.test(item.name)
          )
          .sort((a, b) => naturalCollator.compare(a.name, b.name));

        return {
          folderId,
          folderName,
          metadataFileId: metaEntry?.id,
          folderMetadata,
          subfolders,
          files,
        };
      }
    } catch (err: any) {
      if (err?.message === 'NOT_A_FOLDER') {
        throw err;
      }
      // Otherwise fall back seamlessly to Zero-Config public embeddedfolderview!
    }
  }

  // Mode 2: 100% Zero-Config Public Folder Parser via built-in /api/gdrive-folder endpoint
  const cacheBuster = Date.now();
  const embedUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(
    folderId
  )}`;
  const folderFetchTargets = [
    `/api/gdrive-folder?id=${encodeURIComponent(folderId)}&_t=${cacheBuster}`,
    `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(embedUrl)}`,
  ];

  let lastError = '';

  for (const targetUrl of folderFetchTargets) {
    try {
      const response = await fetch(targetUrl, { cache: 'no-store' });
      if (!response.ok) {
        lastError = `HTTP ${response.status}`;
        continue;
      }

      const html = await response.text();
      if (!html || html.length < 50) {
        lastError = 'Üres válasz érkezett.';
        continue;
      }

      if (html.includes('<div id="root"></div>')) {
        lastError = 'Nincs elérhető /api/gdrive-folder végpont.';
        continue;
      }

      const doc = new DOMParser().parseFromString(html, 'text/html');
      const entries = Array.from(doc.querySelectorAll('.flip-entry'));

      if (
        entries.length === 0 &&
        (html.includes('ServiceLogin') ||
          html.includes('accounts.google.com') ||
          html.includes('IdentifierId'))
      ) {
        throw new Error(
          'Ez a Google Drive mappa privát! Állítsd át a mappa megosztását "Bárki, aki ismeri a linket (Olvasó)" módra a Google Drive-ban, vagy lépj be Google-fiókkal!'
        );
      }

      const hasFlipContainer =
        entries.length > 0 ||
        Boolean(doc.querySelector('.flip-entries')) ||
        Boolean(doc.querySelector('.flip-folder-header'));

      if (!hasFlipContainer) {
        lastError = 'Nem érvényes nyilvános Google Drive mappa nézet.';
        continue;
      }

      const rawTitle = doc.querySelector('title')?.textContent?.trim() || '';
      const parsedDriveTitle = rawTitle.replace(/\s*[-–]\s*Google\s*Drive$/i, '').trim();
      const cleanTitle = parsedDriveTitle || knownFolderName || 'Megosztott Képregény Mappa';

      const subfolders: { id: string; name: string }[] = [];
      const files: DriveFileMetadata[] = [];
      let metadataFileId: string | undefined;

      for (const entry of entries) {
        const rawEntryId = entry.getAttribute('id')?.replace(/^entry-/, '') || '';
        const linkEl = entry.querySelector('a');
        const href = linkEl?.getAttribute('href') || '';
        const titleText =
          entry.querySelector('.flip-entry-title')?.textContent?.trim() ||
          linkEl?.textContent?.trim() ||
          '';

        if (!titleText) continue;

        const subFolderMatch =
          href.match(/\/folders\/([a-zA-Z0-9_-]{10,})/) ||
          href.match(/embeddedfolderview\?id=([a-zA-Z0-9_-]{10,})/);

        if (subFolderMatch) {
          subfolders.push({
            id: subFolderMatch[1],
            name: titleText,
          });
          continue;
        }

        const fileMatch =
          href.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/) ||
          href.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
        const resolvedId = fileMatch ? fileMatch[1] : rawEntryId;

        if (resolvedId && titleText.toLowerCase() === 'metadata.json') {
          metadataFileId = resolvedId;
          continue;
        }

        if (resolvedId && COMIC_FILENAME_REGEX.test(titleText)) {
          files.push({
            id: resolvedId,
            name: titleText,
            mimeType: titleText.toLowerCase().endsWith('.cbr')
              ? 'application/vnd.comicbook-rar'
              : 'application/vnd.comicbook+zip',
          });
        }
      }

      subfolders.sort((a, b) => naturalCollator.compare(a.name, b.name));
      files.sort((a, b) => naturalCollator.compare(a.name, b.name));

      const folderMetadata = metadataFileId
        ? await fetchDriveMetadataJsonById(metadataFileId)
        : undefined;

      return {
        folderId,
        folderName: cleanTitle,
        metadataFileId,
        folderMetadata,
        subfolders,
        files,
      };
    } catch (err: any) {
      if (err?.message?.includes('mappa privát')) {
        throw err;
      }
      lastError = err?.message || String(err);
    }
  }

  throw new Error(
    `Nem sikerült beolvasni a megosztott mappát (${lastError}). Ellenőrizd, hogy a mappa megosztása "Bárki, aki ismeri a linket" (Olvasó) módban van-e!`
  );
}

export interface DeepScannedDriveComic extends DriveFileMetadata {
  folderPath: string;
  folderId: string;
  metadataFileId?: string;
  folderMetadata?: FolderMetadataDocument;
}

/**
 * Recursively collects all .cbr / .cbz comics (along with each subfolder's master metadata.json)
 */
export async function crawlSharedDriveFolderRecursive(
  rootFolderId: string,
  rootFolderName: string,
  config?: GoogleDriveConfig,
  onProgress?: (status: string) => void
): Promise<DeepScannedDriveComic[]> {
  const collected: DeepScannedDriveComic[] = [];
  const queue: { id: string; path: string; depth: number }[] = [
    { id: rootFolderId, path: rootFolderName, depth: 0 },
  ];
  const visited = new Set<string>();
  let scannedCount = 0;

  while (queue.length > 0 && scannedCount < 50) {
    const current = queue.shift()!;
    if (visited.has(current.id)) continue;
    visited.add(current.id);
    scannedCount++;

    onProgress?.(`Mappa átvizsgálása: ${current.path}...`);

    const contents = await listSharedDriveFolder(current.id, config, current.path);
    for (const file of contents.files) {
      collected.push({
        ...file,
        folderPath: current.path,
        folderId: contents.folderId,
        metadataFileId: contents.metadataFileId,
        folderMetadata: contents.folderMetadata,
      });
    }

    if (current.depth < 4) {
      for (const sub of contents.subfolders) {
        queue.push({
          id: sub.id,
          path: `${current.path} / ${sub.name}`,
          depth: current.depth + 1,
        });
      }
    }
  }

  return collected;
}

/**
 * Downloads a publicly shared ("Anyone with the link") Google Drive file
 * WITHOUT requiring any Google Cloud Console API Key or OAuth login!
 */
export async function downloadSharedDriveLink(
  shareUrlOrId: string,
  onProgress?: (status: string, percent?: number) => void,
  knownFilename?: string
): Promise<{ buffer: ArrayBuffer; filename: string; fileId: string }> {
  const fileId = extractDriveFileIdFromUrl(shareUrlOrId);
  if (!fileId) {
    throw new Error(
      'Érvénytelen Google Drive link. Másold be a "Megosztás -> Link másolása" URL-t!'
    );
  }

  onProgress?.('Kapcsolódás a megosztott Google Drive fájlhoz...', 10);

  const directDownloadUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
    fileId
  )}&export=download&confirm=t`;

  const fetchTargets: { url: string; label: string }[] = [
    {
      url: `/api/gdrive-file?id=${encodeURIComponent(fileId)}`,
      label: 'Drive Híd',
    },
    { url: directDownloadUrl, label: 'Közvetlen kapcsolat' },
  ];

  let lastError = '';

  for (const target of fetchTargets) {
    try {
      onProgress?.(`Letöltés indítása (${target.label})...`, 20);
      const response = await fetch(target.url);

      if (!response.ok) {
        lastError = `HTTP ${response.status}`;
        continue;
      }

      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        const htmlSample = (await response.text()).slice(0, 1500);
        if (
          htmlSample.includes('ServiceLogin') ||
          htmlSample.includes('accounts.google.com') ||
          htmlSample.includes('Sign in')
        ) {
          throw new Error(
            'Ez a fájl privát! Állítsd át a Google Drive-ban a Megosztást "Bárki, aki ismeri a linket" (Anyone with the link) módra, vagy jelentkezz be Google-fiókkal!'
          );
        }
        lastError = 'A Drive HTML megerősítő oldalt adott vissza bináris fájl helyett.';
        continue;
      }

      let filename = knownFilename || `Drive-Kepregeny-${fileId.slice(0, 6)}.cbr`;
      if (!knownFilename) {
        const disposition = response.headers.get('content-disposition');
        if (disposition) {
          const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
          const asciiMatch = disposition.match(/filename="?([^";]+)"?/i);
          if (utf8Match) {
            filename = decodeURIComponent(utf8Match[1]);
          } else if (asciiMatch) {
            filename = asciiMatch[1];
          }
        }
      }

      const contentLength = Number(response.headers.get('content-length')) || 0;
      if (!response.body || !contentLength) {
        onProgress?.('Képregény letöltése folyamatban...', 60);
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength < 100) {
          lastError = 'Túl kicsi válaszméret.';
          continue;
        }
        return { buffer, filename, fileId };
      }

      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let receivedLength = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          receivedLength += value.length;
          const percent = Math.min(95, Math.round((receivedLength / contentLength) * 100));
          const mbLoaded = (receivedLength / (1024 * 1024)).toFixed(1);
          const mbTotal = (contentLength / (1024 * 1024)).toFixed(1);
          onProgress?.(`Megosztott fájl letöltése: ${mbLoaded} / ${mbTotal} MB`, percent);
        }
      }

      const combined = new Uint8Array(receivedLength);
      let pos = 0;
      for (const chunk of chunks) {
        combined.set(chunk, pos);
        pos += chunk.length;
      }

      if (combined.byteLength < 100) {
        lastError = 'Üres fájl érkezett.';
        continue;
      }

      return { buffer: combined.buffer, filename, fileId };
    } catch (err: any) {
      if (err?.message?.includes('Ez a fájl privát')) {
        throw err;
      }
      lastError = err?.message || String(err);
    }
  }

  throw new Error(
    `Nem sikerült letölteni a megosztott linket (${lastError}). Győződj meg róla, hogy a fájl vagy szülőmappa megosztása "Bárki, aki ismeri a linket" (Anyone with the link) állapotban van!`
  );
}

/**
 * Parses the URL query string for Google Drive UI integration ("Open with" / "Megnyitás ezzel")
 * or direct shared URL / folder links (?folder=... or ?url=...).
 */
export function parseDriveOpenWithParams(): {
  fileIds: string[];
  shareUrl?: string;
  folderUrl?: string;
} {
  const params = new URLSearchParams(window.location.search);
  const fileIds: string[] = [];

  const directFileId = params.get('fileId') || params.get('id');
  if (directFileId) {
    fileIds.push(directFileId);
  }

  const shareUrl = params.get('url') || undefined;
  const folderUrl = params.get('folder') || undefined;

  const stateParam = params.get('state');
  if (stateParam) {
    try {
      const stateObj = JSON.parse(stateParam);
      if (Array.isArray(stateObj.ids)) {
        fileIds.push(...stateObj.ids);
      }
      if (Array.isArray(stateObj.exportIds)) {
        fileIds.push(...stateObj.exportIds);
      }
    } catch (e) {
      console.warn('Érvénytelen Google Drive state paraméter:', e);
    }
  }

  return { fileIds: Array.from(new Set(fileIds)), shareUrl, folderUrl };
}

export function hasActiveToken(): boolean {
  return Boolean(accessToken && Date.now() < tokenExpiresAt);
}

export function signOutGoogleDrive(): void {
  if (accessToken && window.google?.accounts?.oauth2?.revoke) {
    window.google.accounts.oauth2.revoke(accessToken, () => {});
  }
  accessToken = null;
  tokenExpiresAt = 0;
  tokenHasWriteScope = false;
}

/**
 * Requests an OAuth2 Access Token via Google Identity Services (GIS).
 * Set `requireWrite = true` when saving `metadata.json` back to Google Drive.
 */
export async function authenticateGoogleDrive(
  config: GoogleDriveConfig,
  requireWrite = false
): Promise<string> {
  if (!config.clientId) {
    throw new Error(
      'A közvetlen Google Drive mentéshez add meg az ingyenes Google OAuth Client ID-t (vagy használd a "metadata.json letöltése" gombot)!'
    );
  }

  if (hasActiveToken() && accessToken && (!requireWrite || tokenHasWriteScope)) {
    return accessToken;
  }

  if (!window.google?.accounts?.oauth2) {
    throw new Error(
      'A Google Identity Services script még nem töltődött be. Kérlek ellenőrizd az internetkapcsolatot!'
    );
  }

  return new Promise((resolve, reject) => {
    const tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: config.clientId,
      scope: requireWrite ? WRITE_SCOPES : READ_SCOPES,
      callback: (response: any) => {
        if (response.error) {
          reject(
            new Error(`Google hitelesítési hiba: ${response.error_description || response.error}`)
          );
          return;
        }
        accessToken = response.access_token;
        const expiresInSec = Number(response.expires_in) || 3599;
        tokenExpiresAt = Date.now() + (expiresInSec - 60) * 1000;
        if (requireWrite) {
          tokenHasWriteScope = true;
        }
        resolve(response.access_token);
      },
      error_callback: (err: any) => {
        reject(
          new Error(
            `Hitelesítés megszakítva vagy sikertelen: ${err?.message || 'Ismeretlen hiba'}`
          )
        );
      },
    });

    tokenClient.requestAccessToken({
      prompt: requireWrite && !tokenHasWriteScope ? 'consent' : accessToken ? '' : 'select_account',
    });
  });
}

/**
 * Directly creates or updates `metadata.json` inside a Google Drive folder using Drive REST API v3!
 */
export async function saveMetadataJsonToGoogleDrive(
  folderId: string,
  existingMetadataFileId: string | undefined,
  doc: FolderMetadataDocument,
  config: GoogleDriveConfig
): Promise<{ fileId: string }> {
  const token = await authenticateGoogleDrive(config, true);
  const jsonContent = serializeFolderMetadataJson(doc);

  let targetFileId = existingMetadataFileId;

  // Double-check if metadata.json already exists in this folder so we never create duplicates
  if (!targetFileId) {
    const q = encodeURIComponent(
      `'${folderId}' in parents and name = 'metadata.json' and trashed = false`
    );
    const searchRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (searchRes.ok) {
      const searchData = await searchRes.json();
      if (searchData.files?.length > 0) {
        targetFileId = searchData.files[0].id;
      }
    }
  }

  if (targetFileId) {
    const updateRes = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
        targetFileId
      )}?uploadType=media&supportsAllDrives=true`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: jsonContent,
      }
    );

    if (!updateRes.ok) {
      const errText = await updateRes.text();
      throw new Error(`Nem sikerült frissíteni a metadata.json fájlt a Drive-on (${updateRes.status}): ${errText}`);
    }

    return { fileId: targetFileId };
  }

  // Create new metadata.json in folder via multipart upload
  const boundary = 'drivecomic_meta_boundary_' + Date.now();
  const fileMeta = JSON.stringify({
    name: 'metadata.json',
    mimeType: 'application/json',
    parents: [folderId],
  });

  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${fileMeta}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${jsonContent}\r\n` +
    `--${boundary}--`;

  const createRes = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id&supportsAllDrives=true`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(
      `Nem sikerült létrehozni a metadata.json fájlt a Google Drive mappában (${createRes.status}): ${errText}`
    );
  }

  const created = await createRes.json();
  return { fileId: created.id };
}

/**
 * Opens the official Google Drive Picker modal to select a .cbr or .cbz file
 */
export async function openGoogleDrivePicker(
  config: GoogleDriveConfig
): Promise<DriveFileMetadata | null> {
  const token = await authenticateGoogleDrive(config);

  if (!window.gapi) {
    throw new Error('A Google API (gapi) nem érhető el.');
  }

  await new Promise<void>((resolve) => {
    window.gapi.load('picker', { callback: resolve });
  });

  return new Promise((resolve, reject) => {
    try {
      const docsView = new window.google.picker.DocsView()
        .setIncludeFolders(true)
        .setSelectFolderEnabled(false);

      const builder = new window.google.picker.PickerBuilder()
        .addView(docsView)
        .setOAuthToken(token)
        .setTitle('Válassz ki egy CBR vagy CBZ képregényt a Google Drive-ról')
        .setCallback((data: any) => {
          if (data[window.google.picker.Response.ACTION] === window.google.picker.Action.PICKED) {
            const doc = data[window.google.picker.Response.DOCUMENTS][0];
            resolve({
              id: doc[window.google.picker.Document.ID],
              name: doc[window.google.picker.Document.NAME],
              mimeType: doc[window.google.picker.Document.MIME_TYPE],
              size: doc.sizeBytes ? String(doc.sizeBytes) : undefined,
            });
          } else if (
            data[window.google.picker.Response.ACTION] === window.google.picker.Action.CANCEL
          ) {
            resolve(null);
          }
        });

      if (config.apiKey) {
        builder.setDeveloperKey(config.apiKey);
      }
      if (config.appId) {
        builder.setAppId(config.appId);
      }

      const picker = builder.build();
      picker.setVisible(true);
    } catch (err: any) {
      reject(new Error(`Google Picker hiba: ${err?.message || err}`));
    }
  });
}

/**
 * Lists all .cbr and .cbz files directly from the user's Google Drive using Drive REST API v3.
 */
export async function listDriveComics(config: GoogleDriveConfig): Promise<DriveFileMetadata[]> {
  const token = await authenticateGoogleDrive(config);

  const query = encodeURIComponent(
    "trashed = false and (name contains '.cbr' or name contains '.cbz' or name contains '.CBR' or name contains '.CBZ' or mimeType = 'application/vnd.comicbook-rar' or mimeType = 'application/vnd.comicbook+zip')"
  );
  const fields = encodeURIComponent(
    'files(id, name, mimeType, size, modifiedTime, thumbnailLink)'
  );

  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=${fields}&pageSize=50&orderBy=modifiedTime desc`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Google Drive fájllista lekérdezési hiba (${response.status}): ${errText}`);
  }

  const data = await response.json();
  return (data.files || []).filter((f: DriveFileMetadata) => COMIC_FILENAME_REGEX.test(f.name));
}

/**
 * Fetches metadata for a specific Google Drive file ID
 */
export async function getDriveFileMetadata(
  fileId: string,
  config: GoogleDriveConfig
): Promise<DriveFileMetadata> {
  const token = await authenticateGoogleDrive(config);
  const fields = encodeURIComponent('id, name, mimeType, size, modifiedTime');

  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=${fields}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );

  if (!response.ok) {
    throw new Error(`Nem sikerült lekérni a Google Drive fájl adatait (${response.status}).`);
  }

  return response.json();
}

/**
 * Downloads the binary content of a Google Drive file with real-time progress reporting
 */
export async function downloadDriveFileBinary(
  fileId: string,
  config: GoogleDriveConfig,
  onProgress?: (status: string, percent?: number) => void
): Promise<ArrayBuffer> {
  const token = await authenticateGoogleDrive(config);

  onProgress?.('Kapcsolódás a Google Drive-hoz...', 5);

  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );

  if (!response.ok) {
    throw new Error(
      `Hiba a Google Drive fájl letöltésekor (HTTP ${response.status}). Ellenőrizd a jogosultságokat!`
    );
  }

  const contentLength = Number(response.headers.get('content-length')) || 0;
  if (!response.body || !contentLength) {
    onProgress?.('Fájl letöltése a Google Drive-ról...', 40);
    return response.arrayBuffer();
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedLength = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      receivedLength += value.length;
      const percent = Math.min(95, Math.round((receivedLength / contentLength) * 100));
      const mbLoaded = (receivedLength / (1024 * 1024)).toFixed(1);
      const mbTotal = (contentLength / (1024 * 1024)).toFixed(1);
      onProgress?.(`Letöltés a Google Drive-ról: ${mbLoaded} / ${mbTotal} MB`, percent);
    }
  }

  const combined = new Uint8Array(receivedLength);
  let position = 0;
  for (const chunk of chunks) {
    combined.set(chunk, position);
    position += chunk.length;
  }

  return combined.buffer;
}
