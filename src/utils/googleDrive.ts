import {
  DriveFileMetadata,
  DriveFolderContents,
  FolderMetadataDocument,
  GoogleDriveConfig,
  GoogleUserProfile,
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

const DRIVE_OAUTH_SCOPES =
  'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile';

const OAUTH_SESSION_STORAGE_KEY = 'cbdrive_oauth_session_v1';

const COMIC_FILENAME_REGEX = /\.(cbr|cbz|rar|zip)$/i;

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

interface StoredOAuthSession {
  accessToken: string;
  tokenExpiresAt: number;
  tokenHasWriteScope: boolean;
  userProfile?: GoogleUserProfile;
}

let accessToken: string | null = null;
let tokenExpiresAt = 0;
let tokenHasWriteScope = false;
let currentUserProfile: GoogleUserProfile | null = null;

function restoreStoredOAuthSession(): void {
  try {
    const raw = localStorage.getItem(OAUTH_SESSION_STORAGE_KEY);
    if (!raw) return;
    const parsed: StoredOAuthSession = JSON.parse(raw);
    if (parsed.accessToken && parsed.tokenExpiresAt && Date.now() < parsed.tokenExpiresAt) {
      accessToken = parsed.accessToken;
      tokenExpiresAt = parsed.tokenExpiresAt;
      tokenHasWriteScope = Boolean(parsed.tokenHasWriteScope);
      currentUserProfile = parsed.userProfile || null;
    } else {
      localStorage.removeItem(OAUTH_SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

function persistOAuthSession(): void {
  try {
    if (!accessToken || Date.now() >= tokenExpiresAt) {
      localStorage.removeItem(OAUTH_SESSION_STORAGE_KEY);
      return;
    }
    const payload: StoredOAuthSession = {
      accessToken,
      tokenExpiresAt,
      tokenHasWriteScope,
      userProfile: currentUserProfile || undefined,
    };
    localStorage.setItem(OAUTH_SESSION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }
}

async function fetchGoogleUserProfile(token: string): Promise<GoogleUserProfile | null> {
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = await res.json();
      return {
        name: data.name || data.given_name,
        email: data.email,
        picture: data.picture,
      };
    }
  } catch {
    // fallback to Drive about endpoint
  }

  try {
    const res = await fetch('https://www.googleapis.com/drive/v3/about?fields=user', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.user) {
        return {
          name: data.user.displayName,
          email: data.user.emailAddress,
          picture: data.user.photoLink,
        };
      }
    }
  } catch {
    // ignore
  }
  return null;
}

// Initialize stored session immediately on module load
restoreStoredOAuthSession();

/**
 * Checks URL hash (`#access_token=...`) when returning from a full-page Google OAuth 2.0 redirect!
 */
export async function consumeOAuthRedirectCallback(): Promise<{
  authenticated: boolean;
  pendingFolderId?: string;
}> {
  if (typeof window === 'undefined' || !window.location.hash.includes('access_token=')) {
    return { authenticated: false };
  }

  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const token = hashParams.get('access_token');
  const expiresInSec = Number(hashParams.get('expires_in')) || 3599;
  const stateRaw = hashParams.get('state');

  if (!token) {
    return { authenticated: false };
  }

  accessToken = token;
  tokenExpiresAt = Date.now() + (expiresInSec - 60) * 1000;
  tokenHasWriteScope = true;

  // Clean token from browser address bar immediately
  const cleanUrl = window.location.pathname + window.location.search;
  window.history.replaceState(null, '', cleanUrl);

  currentUserProfile = await fetchGoogleUserProfile(token);
  persistOAuthSession();

  let pendingFolderId: string | undefined;
  if (stateRaw) {
    try {
      const parsedState = JSON.parse(stateRaw);
      if (parsedState?.pendingFolderId) {
        pendingFolderId = parsedState.pendingFolderId;
      }
    } catch {
      // ignore
    }
  }

  return { authenticated: true, pendingFolderId };
}

/**
 * Redirects the browser directly to Google's OAuth 2.0 server (`accounts.google.com/o/oauth2/v2/auth`).
 */
export function startGoogleOAuthRedirect(
  config: GoogleDriveConfig,
  pendingFolderId?: string
): void {
  if (!config.clientId) {
    throw new Error('Kérlek add meg a Google OAuth Client ID-t a beállításokban!');
  }

  const redirectUri = window.location.origin + window.location.pathname;
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: redirectUri,
    response_type: 'token',
    scope: DRIVE_OAUTH_SCOPES,
    include_granted_scopes: 'true',
    prompt: 'select_account',
  });

  if (pendingFolderId) {
    params.set('state', JSON.stringify({ pendingFolderId }));
  }

  window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
}

export function getGoogleUserProfile(): GoogleUserProfile | null {
  if (!hasActiveToken()) return null;
  return currentUserProfile;
}

export function getActiveAccessToken(): string | null {
  if (!hasActiveToken()) return null;
  return accessToken;
}

const SHARED_FOLDER_CACHE_TTL_MS = 45_000;
const sharedFolderCache = new Map<
  string,
  { timestamp: number; data: DriveFolderContents }
>();

/**
 * Tracks whether a local/serverless `/api/gdrive-*` proxy exists on this host.
 * Static GitHub Pages (`*.github.io`) has no backend `/api/*`, so we skip 404 requests immediately.
 */
let localApiProxyAvailable: boolean | null =
  typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io')
    ? false
    : null;

export function isLocalApiProxyAvailable(): boolean {
  return localApiProxyAvailable !== false;
}

export function markLocalApiProxyUnavailable(): void {
  localApiProxyAvailable = false;
}

export function isAbortError(err: unknown): boolean {
  if (!err) return false;
  if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') {
    return true;
  }
  const anyErr = err as { name?: string; message?: string };
  const msg = String(anyErr?.message || '');
  return (
    anyErr?.name === 'AbortError' ||
    msg === 'DOWNLOAD_ABORTED' ||
    msg.includes('The operation was aborted') ||
    msg.includes('BodyStreamBuffer was aborted') ||
    msg.includes('user aborted')
  );
}

/**
 * Downloads a publicly shared Google Drive file directly from `drive.usercontent.google.com`
 * using native browser CORS (`Access-Control-Allow-Origin: *`), supporting `HTTP Range`
 * and automatically resolving Google's >100MB virus-scan `uuid` confirmation form if encountered.
 */
export async function fetchDirectGoogleDriveFile(
  fileId: string,
  options?: { range?: string; noStore?: boolean; signal?: AbortSignal }
): Promise<Response> {
  const baseUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
    fileId
  )}&export=download&confirm=t`;

  const headers: Record<string, string> = {};
  if (options?.range) {
    headers['Range'] = `bytes=${options.range}`;
  }

  const fetchInit: RequestInit = {
    mode: 'cors',
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    cache: options?.noStore ? 'no-store' : 'default',
    signal: options?.signal,
  };

  let res = await fetch(baseUrl, fetchInit);
  if (!res.ok) {
    return res;
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('text/html')) {
    const html = await res.text();
    const uuidMatch = html.match(/name="uuid"\s+value="([^"]+)"/i);
    const confirmMatch = html.match(/name="confirm"\s+value="([^"]+)"/i);

    if (uuidMatch) {
      const confirmVal = confirmMatch ? confirmMatch[1] : 't';
      const confirmedUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
        fileId
      )}&export=download&confirm=${encodeURIComponent(
        confirmVal
      )}&uuid=${encodeURIComponent(uuidMatch[1])}`;
      res = await fetch(confirmedUrl, fetchInit);
      return res;
    }

    if (
      html.includes('ServiceLogin') ||
      html.includes('accounts.google.com') ||
      html.includes('Sign in')
    ) {
      throw new Error(
        'PRIVATE_DRIVE_FILE: Ez a fájl nincs nyilvánosan megosztva. Állítsd a megosztást "A link birtokában bárki (Olvasó)" módra!'
      );
    }

    throw new Error('UNEXPECTED_HTML_RESPONSE');
  }

  return res;
}

async function fetchDriveMetadataJsonById(
  metadataFileId: string,
  apiKey?: string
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

    if (apiKey) {
      const keyRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          metadataFileId
        )}?alt=media&supportsAllDrives=true&key=${encodeURIComponent(apiKey)}`,
        { cache: 'no-store' }
      );
      if (keyRes.ok) {
        const text = await keyRes.text();
        return parseExternalMetadataJson(text) || undefined;
      }
    }

    // Direct zero-config browser CORS fetch from drive.usercontent.google.com (works on GitHub Pages & localhost!)
    try {
      const directRes = await fetchDirectGoogleDriveFile(metadataFileId, { noStore: true });
      if (directRes.ok) {
        const text = await directRes.text();
        const parsed = parseExternalMetadataJson(text);
        if (parsed) return parsed;
      }
    } catch {
      // fallback to local proxy if available
    }

    if (isLocalApiProxyAvailable()) {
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

  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderMatch) {
    return { kind: 'folder', id: folderMatch[1] };
  }

  const embedFolderMatch = trimmed.match(/embeddedfolderview\?id=([a-zA-Z0-9_-]{10,})/);
  if (embedFolderMatch) {
    return { kind: 'folder', id: embedFolderMatch[1] };
  }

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

  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (idParamMatch) {
    return { kind: 'unknown', id: idParamMatch[1] };
  }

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
 * Lists folders directly from the authenticated user's Google Drive ("My Drive", "Shared with me", or search)
 * WITHOUT requiring any Google API Key!
 */
export async function browseAuthenticatedDriveFolders(
  config: GoogleDriveConfig,
  options: {
    parentId?: string;
    sharedWithMe?: boolean;
    searchQuery?: string;
  }
): Promise<{ id: string; name: string }[]> {
  const token = await authenticateGoogleDrive(config);

  let rawQuery = "mimeType = 'application/vnd.google-apps.folder' and trashed = false";
  if (options.searchQuery?.trim()) {
    const escaped = options.searchQuery.trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    rawQuery += ` and name contains '${escaped}'`;
  } else if (options.sharedWithMe) {
    rawQuery += ' and sharedWithMe = true';
  } else {
    const parent = options.parentId || 'root';
    rawQuery += ` and '${parent}' in parents`;
  }

  const q = encodeURIComponent(rawQuery);
  const fields = encodeURIComponent('files(id, name, mimeType)');

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    }
  );

  if (res.status === 401) {
    signOutGoogleDrive();
    throw new Error('A Google munkamenet lejárt. Kérlek jelentkezz be újra!');
  }

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Nem sikerült lekérni a Google Drive mappákat (${res.status}): ${errText}`);
  }

  const data = await res.json();
  const folders: { id: string; name: string }[] = (data.files || []).map((f: any) => ({
    id: f.id,
    name: f.name,
  }));
  folders.sort((a, b) => naturalCollator.compare(a.name, b.name));
  return folders;
}

/**
 * Parses Google Drive's `embeddedfolderview` HTML into subfolders, comic files, and optional `metadata.json` ID.
 */
function parseEmbeddedFolderHtml(
  html: string,
  folderId: string,
  knownFolderName?: string
): Omit<DriveFolderContents, 'folderMetadata'> | null {
  if (!html || html.length < 50 || html.includes('<div id="root"></div>')) {
    return null;
  }

  const doc = new DOMParser().parseFromString(html, 'text/html');
  const entries = Array.from(doc.querySelectorAll('.flip-entry'));
  const hasFlipContainer =
    entries.length > 0 ||
    Boolean(doc.querySelector('.flip-entries')) ||
    Boolean(doc.querySelector('.flip-folder-header'));

  if (!hasFlipContainer) {
    if (
      html.includes('ServiceLogin') ||
      html.includes('accounts.google.com/v3/signin') ||
      html.includes('accounts.google.com/ServiceLogin')
    ) {
      throw new Error(
        'PRIVATE_FOLDER: Ez a Google Drive mappa privát! Állítsd a mappa megosztását "A link birtokában bárki (Olvasó)" módra a Google Drive-ban!'
      );
    }
    return null;
  }

  const rawTitle = doc.querySelector('title')?.textContent?.trim() || '';
  const parsedDriveTitle = rawTitle
    .replace(/\s*[-–]\s*Google\s*Drive$/i, '')
    .trim()
    .normalize('NFC');
  const cleanTitle =
    parsedDriveTitle || knownFolderName?.normalize('NFC') || 'Megosztott Képregény Mappa';

  const subfolders: { id: string; name: string }[] = [];
  const files: DriveFileMetadata[] = [];
  let metadataFileId: string | undefined;

  for (const entry of entries) {
    const rawEntryId = entry.getAttribute('id')?.replace(/^entry-/, '') || '';
    const linkEl = entry.querySelector('a');
    const href = linkEl?.getAttribute('href') || '';
    const rawTitleText =
      entry.querySelector('.flip-entry-title')?.textContent?.trim() ||
      linkEl?.textContent?.trim() ||
      '';
    const titleText = rawTitleText.normalize('NFC');

    if (!titleText) continue;

    const subFolderMatch =
      href.match(/\/folders\/([a-zA-Z0-9_-]{10,})/) ||
      href.match(/embeddedfolderview\?id=([a-zA-Z0-9_-]{10,})/);

    if (subFolderMatch) {
      subfolders.push({ id: subFolderMatch[1], name: titleText });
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

  return {
    folderId,
    folderName: cleanTitle,
    metadataFileId,
    subfolders,
    files,
  };
}

/**
 * Fallback parser for plain-GET `r.jina.ai` Markdown representation of `embeddedfolderview`
 * (zero custom headers / zero CORS preflight).
 */
function parseJinaMarkdownFolderListing(
  markdown: string,
  folderId: string,
  knownFolderName?: string
): Omit<DriveFolderContents, 'folderMetadata'> | null {
  if (!markdown || markdown.length < 30) return null;

  if (
    markdown.includes('accounts.google.com/v3/signin') ||
    markdown.includes('ServiceLogin') ||
    markdown.includes('Sign in - Google Accounts')
  ) {
    throw new Error(
      'PRIVATE_FOLDER: Ez a Google Drive mappa privát! Állítsd a mappa megosztását "A link birtokában bárki (Olvasó)" módra a Google Drive-ban!'
    );
  }

  if (!markdown.includes('embeddedfolderview') && !markdown.includes('drive.google.com/')) {
    return null;
  }

  let cleanTitle = knownFolderName?.normalize('NFC') || 'Megosztott Képregény Mappa';
  const titleMatch = markdown.match(/^Title:\s*(.+)$/m);
  if (titleMatch) {
    const parsedTitle = titleMatch[1]
      .replace(/\s*[-–]\s*Google\s*Drive$/i, '')
      .trim()
      .normalize('NFC');
    if (parsedTitle) {
      cleanTitle = parsedTitle;
    }
  }

  const subfoldersMap = new Map<string, string>();
  const filesMap = new Map<string, DriveFileMetadata>();
  let metadataFileId: string | undefined;

  const lines = markdown.split(/\r?\n/);
  for (const rawLine of lines) {
    const stripped = rawLine
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .trim();
    if (!stripped.startsWith('[')) continue;

    const folderMatch = stripped.match(
      /^\[(.+)\]\(https:\/\/drive\.google\.com\/drive\/folders\/([a-zA-Z0-9_-]{10,})[^)]*\)$/
    );
    if (folderMatch) {
      const name = folderMatch[1].trim().normalize('NFC');
      const id = folderMatch[2];
      if (name && id !== folderId) {
        subfoldersMap.set(id, name);
      }
      continue;
    }

    const fileMatch = stripped.match(
      /^\[(.+)\]\(https:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]{10,})[^)]*\)$/
    );
    if (fileMatch) {
      const name = fileMatch[1].trim().normalize('NFC');
      const id = fileMatch[2];
      if (!name) continue;
      if (name.toLowerCase() === 'metadata.json') {
        metadataFileId = id;
      } else if (COMIC_FILENAME_REGEX.test(name)) {
        filesMap.set(id, {
          id,
          name,
          mimeType: name.toLowerCase().endsWith('.cbr')
            ? 'application/vnd.comicbook-rar'
            : 'application/vnd.comicbook+zip',
        });
      }
    }
  }

  const subfolders = Array.from(subfoldersMap.entries())
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => naturalCollator.compare(a.name, b.name));

  const files = Array.from(filesMap.values()).sort((a, b) =>
    naturalCollator.compare(a.name, b.name)
  );

  return {
    folderId,
    folderName: cleanTitle,
    metadataFileId,
    subfolders,
    files,
  };
}

/**
 * Lists subfolders and .cbr/.cbz files inside a shared Google Drive folder WITHOUT requiring
 * any Client ID, API Key, or Google login — works both locally and on static GitHub Pages!
 *
 * Strategy order:
 * 1) Active OAuth token or configured API Key (if user already signed in / configured one)
 * 2) Short-lived in-memory cache (45s TTL, skipped when `forceRefresh` is true)
 * 3) Local Vite / Vercel `/api/gdrive-folder` proxy (when running locally or on Vercel)
 * 4) Serverless static GitHub Pages CORS HTML/Markdown relay (`r.jina.ai` -> `embeddedfolderview`)
 */
export async function listSharedDriveFolder(
  folderUrlOrId: string,
  config?: GoogleDriveConfig,
  knownFolderName?: string,
  options?: {
    forceRefresh?: boolean;
  }
): Promise<DriveFolderContents> {
  const folderId =
    folderUrlOrId === 'root' ? 'root' : extractDriveFolderIdFromUrl(folderUrlOrId);
  if (!folderId) {
    throw new Error('Érvénytelen Google Drive mappa link vagy azonosító!');
  }

  const forceRefresh = Boolean(options?.forceRefresh);
  const activeOAuth = hasActiveToken() && accessToken ? accessToken : null;
  const apiKey = config?.apiKey?.trim() || '';
  const folderCacheKey = `${folderId}:${Boolean(activeOAuth)}`;

  if (!forceRefresh) {
    const cached = sharedFolderCache.get(folderCacheKey);
    if (cached && Date.now() - cached.timestamp < SHARED_FOLDER_CACHE_TTL_MS) {
      return cached.data;
    }
  }

  const saveAndReturn = (result: DriveFolderContents): DriveFolderContents => {
    sharedFolderCache.set(folderCacheKey, { timestamp: Date.now(), data: result });
    return result;
  };

  // Mode 1: Official Google Drive v3 API ONLY if user already has an active OAuth session or API Key

  if (activeOAuth || apiKey) {
    const authHeaders: Record<string, string> = activeOAuth
      ? { Authorization: `Bearer ${activeOAuth}` }
      : {};
    const keyParam = !activeOAuth && apiKey ? `&key=${encodeURIComponent(apiKey)}` : '';

    let folderName = knownFolderName || (folderId === 'root' ? 'Saját meghajtó' : 'Drive Mappa');
    if (!knownFolderName && folderId !== 'root') {
      const metaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          folderId
        )}?fields=id,name,mimeType&supportsAllDrives=true${keyParam}`,
        { headers: authHeaders }
      );
      if (metaRes.status === 401 && activeOAuth) {
        signOutGoogleDrive();
      } else if (metaRes.ok) {
        const metaJson = await metaRes.json();
        if (metaJson.mimeType && metaJson.mimeType !== 'application/vnd.google-apps.folder') {
          throw new Error('NOT_A_FOLDER');
        }
        if (metaJson.name) folderName = String(metaJson.name).normalize('NFC');
      }
    }

    if (hasActiveToken() || apiKey) {
      const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
      const fields = encodeURIComponent(
        'nextPageToken,files(id,name,mimeType,size,modifiedTime,thumbnailLink)'
      );
      const listRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&pageSize=500&supportsAllDrives=true&includeItemsFromAllDrives=true${keyParam}`,
        { headers: authHeaders, cache: 'no-store' }
      );

      if (listRes.status === 401 && activeOAuth) {
        signOutGoogleDrive();
      } else if (listRes.ok) {
        const data = await listRes.json();
        const items: DriveFileMetadata[] = (data.files || []).map((f: DriveFileMetadata) => ({
          ...f,
          name: f.name.normalize('NFC'),
        }));

        const metaEntry = items.find(
          (item) =>
            item.mimeType !== 'application/vnd.google-apps.folder' &&
            item.name.toLowerCase() === 'metadata.json'
        );
        const folderMetadata = metaEntry
          ? await fetchDriveMetadataJsonById(metaEntry.id, apiKey)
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

        return saveAndReturn({
          folderId,
          folderName,
          metadataFileId: metaEntry?.id,
          folderMetadata,
          subfolders,
          files,
        });
      }
    }
  }

  if (folderId === 'root') {
    throw new Error(
      'A privát "Saját meghajtó" gyökerének tallózásához Google-bejelentkezés szükséges. Megosztott mappához illeszd be a mappa megosztási linkjét!'
    );
  }

  // Mode 2: Fast Local Dev / Vercel proxy (`/api/gdrive-folder`) when available
  if (isLocalApiProxyAvailable()) {
    try {
      const response = await fetch(
        `/api/gdrive-folder?id=${encodeURIComponent(folderId)}&_t=${Date.now()}`,
        { cache: 'no-store' }
      );
      if (response.status === 404) {
        markLocalApiProxyUnavailable();
      } else if (response.ok) {
        const html = await response.text();
        if (html.includes('<div id="root"></div>')) {
          markLocalApiProxyUnavailable();
        } else {
          const parsed = parseEmbeddedFolderHtml(html, folderId, knownFolderName);
          if (parsed) {
            localApiProxyAvailable = true;
            const folderMetadata = parsed.metadataFileId
              ? await fetchDriveMetadataJsonById(parsed.metadataFileId)
              : undefined;
            return saveAndReturn({ ...parsed, folderMetadata });
          }
        }
      }
    } catch (err: any) {
      if (String(err?.message || '').startsWith('PRIVATE_FOLDER:')) {
        throw new Error(err.message.replace(/^PRIVATE_FOLDER:\s*/, ''));
      }
      // Fall through to serverless static GitHub Pages mode
    }
  }

  // Mode 3: Zero-ClientID Serverless Static Hosting (GitHub Pages) Relay via r.jina.ai
  const embedTargetUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(
    folderId
  )}`;
  const jinaRelayUrl = `https://r.jina.ai/${embedTargetUrl}`;

  // 3A: Raw HTML mode via `X-Return-Format: html` (preserves exact DOM `.flip-entry` structure)
  try {
    const jinaHeaders: Record<string, string> = {
      'X-Return-Format': 'html',
    };
    if (forceRefresh) {
      jinaHeaders['X-No-Cache'] = 'true';
    }

    let jinaRes = await fetch(jinaRelayUrl, { headers: jinaHeaders });
    if (jinaRes.status === 429) {
      await new Promise((r) => setTimeout(r, 2500));
      jinaRes = await fetch(jinaRelayUrl, { headers: jinaHeaders });
    }

    if (jinaRes.ok) {
      const html = await jinaRes.text();
      const parsed = parseEmbeddedFolderHtml(html, folderId, knownFolderName);
      if (parsed) {
        const folderMetadata = parsed.metadataFileId
          ? await fetchDriveMetadataJsonById(parsed.metadataFileId)
          : undefined;
        return saveAndReturn({ ...parsed, folderMetadata });
      }
    }
  } catch (err: any) {
    if (String(err?.message || '').startsWith('PRIVATE_FOLDER:')) {
      throw new Error(err.message.replace(/^PRIVATE_FOLDER:\s*/, ''));
    }
    // Fall through to zero-preflight Markdown mode
  }

  // 3B: Zero-preflight simple GET Markdown fallback (no custom headers)
  try {
    const mdRes = await fetch(jinaRelayUrl);
    if (mdRes.ok) {
      const markdown = await mdRes.text();
      const parsedMd = parseJinaMarkdownFolderListing(markdown, folderId, knownFolderName);
      if (parsedMd) {
        const folderMetadata = parsedMd.metadataFileId
          ? await fetchDriveMetadataJsonById(parsedMd.metadataFileId)
          : undefined;
        return saveAndReturn({ ...parsedMd, folderMetadata });
      }
    }
  } catch (err: any) {
    if (String(err?.message || '').startsWith('PRIVATE_FOLDER:')) {
      throw new Error(err.message.replace(/^PRIVATE_FOLDER:\s*/, ''));
    }
  }

  throw new Error(
    'Nem sikerült beolvasni a megosztott Google Drive mappát. Ellenőrizd, hogy a mappa megosztása "A link birtokában bárki (Olvasó)" módban van-e!'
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
  const usingStaticRelay = !hasActiveToken() && !config?.apiKey && !isLocalApiProxyAvailable();
  const maxFolders = usingStaticRelay ? 25 : 50;

  while (queue.length > 0 && scannedCount < maxFolders) {
    const current = queue.shift()!;
    if (visited.has(current.id)) continue;
    visited.add(current.id);

    const wasCached =
      sharedFolderCache.has(current.id) &&
      Date.now() - (sharedFolderCache.get(current.id)?.timestamp || 0) <
        SHARED_FOLDER_CACHE_TTL_MS;

    scannedCount++;
    onProgress?.(`Mappa átvizsgálása: ${current.path}...`);

    if (usingStaticRelay && !wasCached && scannedCount > 1) {
      await new Promise((r) => setTimeout(r, 250));
    }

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
 * Downloads a publicly shared ("Anyone with the link") Google Drive file WITHOUT requiring
 * any Client ID or API Key — streams directly via CORS from `drive.usercontent.google.com`!
 */
export async function downloadSharedDriveLink(
  shareUrlOrId: string,
  onProgress?: (status: string, percent?: number) => void,
  knownFilename?: string,
  signal?: AbortSignal
): Promise<{ buffer: ArrayBuffer; filename: string; fileId: string }> {
  const throwIfAborted = () => {
    if (signal?.aborted) {
      throw new DOMException('Letöltés megszakítva', 'AbortError');
    }
  };

  throwIfAborted();

  const fileId = extractDriveFileIdFromUrl(shareUrlOrId);
  if (!fileId) {
    throw new Error(
      'Érvénytelen Google Drive link. Másold be a "Megosztás -> Link másolása" URL-t!'
    );
  }

  onProgress?.('Kapcsolódás...', 0);

  let configuredApiKey = import.meta.env.VITE_GOOGLE_API_KEY || '';
  try {
    const rawCfg = localStorage.getItem('drivecomic_gdrive_config_v1');
    if (rawCfg) {
      const parsedCfg = JSON.parse(rawCfg);
      if (parsedCfg.apiKey) configuredApiKey = parsedCfg.apiKey.trim();
    }
  } catch {
    // ignore
  }

  const attempts: {
    label: string;
    run: () => Promise<Response>;
  }[] = [
    {
      label: 'Google Drive',
      run: () => fetchDirectGoogleDriveFile(fileId, { signal }),
    },
  ];

  if (isLocalApiProxyAvailable()) {
    attempts.push({
      label: 'Helyi Drive Híd',
      run: async () => {
        const res = await fetch(`/api/gdrive-file?id=${encodeURIComponent(fileId)}`, {
          signal,
        });
        if (res.status === 404) {
          markLocalApiProxyUnavailable();
        }
        return res;
      },
    });
  }

  if (configuredApiKey) {
    attempts.push({
      label: 'Google Drive API',
      run: () =>
        fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            fileId
          )}?alt=media&supportsAllDrives=true&key=${encodeURIComponent(configuredApiKey)}`,
          { signal }
        ),
    });
  }

  let lastError = '';

  for (const attempt of attempts) {
    throwIfAborted();
    try {
      onProgress?.('Kapcsolódás...', 0);
      const response = await attempt.run();
      throwIfAborted();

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
            'PRIVATE_DRIVE_FILE: Ez a fájl nincs nyilvánosan megosztva. Állítsd a megosztást "A link birtokában bárki (Olvasó)" módra!'
          );
        }
        lastError = 'A Drive HTML oldalt adott vissza bináris fájl helyett.';
        continue;
      }

      let filename = knownFilename || `Drive-Kepregeny-${fileId.slice(0, 6)}.cbr`;
      if (!knownFilename) {
        const disposition = response.headers.get('content-disposition');
        if (disposition) {
          const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
          const asciiMatch = disposition.match(/filename="?([^";]+)"?/i);
          if (utf8Match) {
            filename = decodeURIComponent(utf8Match[1]).normalize('NFC');
          } else if (asciiMatch) {
            filename = asciiMatch[1].normalize('NFC');
          }
        }
      }

      const contentLength = Number(response.headers.get('content-length')) || 0;
      if (!response.body) {
        onProgress?.('Letöltés folyamatban...', undefined);
        const buffer = await response.arrayBuffer();
        throwIfAborted();
        if (buffer.byteLength < 100) {
          lastError = 'Túl kicsi válaszméret.';
          continue;
        }
        return { buffer, filename, fileId };
      }

      const reader = response.body.getReader();
      const onAbort = () => {
        reader.cancel().catch(() => {});
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      const chunks: Uint8Array[] = [];
      let receivedLength = 0;

      try {
        while (true) {
          throwIfAborted();
          const { done, value } = await reader.read();
          throwIfAborted();
          if (done) break;
          if (value) {
            chunks.push(value);
            receivedLength += value.length;
            const mbLoaded = (receivedLength / (1024 * 1024)).toFixed(1);
            if (contentLength > 0) {
              const percent = Math.min(95, Math.round((receivedLength / contentLength) * 100));
              const mbTotal = (contentLength / (1024 * 1024)).toFixed(1);
              onProgress?.(`${mbLoaded} / ${mbTotal} MB`, percent);
            } else {
              onProgress?.(`${mbLoaded} MB letöltve`, undefined);
            }
          }
        }
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }

      throwIfAborted();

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
      if (signal?.aborted || isAbortError(err)) {
        throw new DOMException('Letöltés megszakítva', 'AbortError');
      }
      const msg = String(err?.message || err);
      if (msg.startsWith('PRIVATE_DRIVE_FILE:')) {
        throw new Error(msg.replace(/^PRIVATE_DRIVE_FILE:\s*/, ''));
      }
      lastError = msg;
    }
  }

  throw new Error(
    `Nem sikerült letölteni a fájlt (${lastError}). Ellenőrizd, hogy a fájl/mappa megosztása "A link birtokában bárki (Olvasó)" módban van-e!`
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
  currentUserProfile = null;
  localStorage.removeItem(OAUTH_SESSION_STORAGE_KEY);
}

/**
 * Requests an OAuth2 Access Token via Google Identity Services (GIS),
 * persists the token + user profile so page reloads stay authenticated,
 * and requires ONLY OAuth Client ID (NO API Key needed!).
 */
export async function authenticateGoogleDrive(
  config: GoogleDriveConfig,
  requireWrite = false
): Promise<string> {
  if (!config.clientId) {
    throw new Error(
      'A Google-belépéshez kérlek add meg az OAuth 2.0 Client ID-t (jobb felső fogaskerék ikon vagy VITE_GOOGLE_CLIENT_ID)!'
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
      scope: DRIVE_OAUTH_SCOPES,
      callback: async (response: any) => {
        if (response.error) {
          reject(
            new Error(`Google hitelesítési hiba: ${response.error_description || response.error}`)
          );
          return;
        }
        accessToken = response.access_token;
        const expiresInSec = Number(response.expires_in) || 3599;
        tokenExpiresAt = Date.now() + (expiresInSec - 60) * 1000;
        tokenHasWriteScope = true;
        currentUserProfile = await fetchGoogleUserProfile(response.access_token);
        persistOAuthSession();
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
      prompt: accessToken ? '' : 'select_account',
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
      throw new Error(
        `Nem sikerült frissíteni a metadata.json fájlt a Drive-on (${updateRes.status}): ${errText}`
      );
    }

    return { fileId: targetFileId };
  }

  const boundary = 'cbdrive_meta_boundary_' + Date.now();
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
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=${fields}&pageSize=50&orderBy=modifiedTime desc&supportsAllDrives=true&includeItemsFromAllDrives=true`,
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
  config: GoogleDriveConfig,
  signal?: AbortSignal
): Promise<DriveFileMetadata> {
  const token = await authenticateGoogleDrive(config);
  const fields = encodeURIComponent('id, name, mimeType, size, modifiedTime');

  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}?fields=${fields}&supportsAllDrives=true`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal,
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
  onProgress?: (status: string, percent?: number) => void,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  const throwIfAborted = () => {
    if (signal?.aborted) {
      throw new DOMException('Letöltés megszakítva', 'AbortError');
    }
  };

  throwIfAborted();
  const token = await authenticateGoogleDrive(config);
  throwIfAborted();

  onProgress?.('Kapcsolódás...', 0);

  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}?alt=media&supportsAllDrives=true`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal,
    }
  );

  if (!response.ok) {
    throw new Error(
      `Hiba a Google Drive fájl letöltésekor (HTTP ${response.status}). Ellenőrizd a jogosultságokat!`
    );
  }

  const contentLength = Number(response.headers.get('content-length')) || 0;
  if (!response.body) {
    onProgress?.('Letöltés folyamatban...', undefined);
    const buf = await response.arrayBuffer();
    throwIfAborted();
    return buf;
  }

  const reader = response.body.getReader();
  const onAbort = () => {
    reader.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const chunks: Uint8Array[] = [];
  let receivedLength = 0;

  try {
    while (true) {
      throwIfAborted();
      const { done, value } = await reader.read();
      throwIfAborted();
      if (done) break;
      if (value) {
        chunks.push(value);
        receivedLength += value.length;
        const mbLoaded = (receivedLength / (1024 * 1024)).toFixed(1);
        if (contentLength > 0) {
          const percent = Math.min(95, Math.round((receivedLength / contentLength) * 100));
          const mbTotal = (contentLength / (1024 * 1024)).toFixed(1);
          onProgress?.(`${mbLoaded} / ${mbTotal} MB`, percent);
        } else {
          onProgress?.(`${mbLoaded} MB letöltve`, undefined);
        }
      }
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }

  throwIfAborted();

  const combined = new Uint8Array(receivedLength);
  let position = 0;
  for (const chunk of chunks) {
    combined.set(chunk, position);
    position += chunk.length;
  }

  return combined.buffer;
}
