import { get, set, del } from 'idb-keyval';
import {
  ComicItem,
  GoogleDriveConfig,
  ReadingMode,
  FitMode,
  SavedDriveFolder,
} from '../types/comic';

const LIBRARY_KEY = 'drivecomic_library_items_v1';
const DRIVE_CONFIG_KEY = 'drivecomic_gdrive_config_v1';
const READER_PREFS_KEY = 'drivecomic_reader_prefs_v1';
const SAVED_DRIVE_FOLDERS_KEY = 'drivecomic_saved_drive_folders_v1';

export interface ReaderPreferences {
  readingMode: ReadingMode;
  fitMode: FitMode;
}

export async function getLibraryItems(): Promise<ComicItem[]> {
  try {
    const items = await get<ComicItem[]>(LIBRARY_KEY);
    if (!items) return [];
    return items.sort((a, b) => b.lastReadAt - a.lastReadAt);
  } catch (e) {
    console.warn('IndexedDB read fallback to empty library:', e);
    return [];
  }
}

export async function saveComicItem(item: ComicItem): Promise<ComicItem[]> {
  const items = await getLibraryItems();
  const existingIdx = items.findIndex((x) => x.id === item.id);
  if (existingIdx >= 0) {
    items[existingIdx] = {
      ...items[existingIdx],
      ...item,
      coverDataUrl: item.coverDataUrl || items[existingIdx].coverDataUrl,
    };
  } else {
    items.unshift(item);
  }
  const sorted = items.sort((a, b) => b.lastReadAt - a.lastReadAt);
  await set(LIBRARY_KEY, sorted);
  return sorted;
}

export async function updateReadingProgress(
  comicId: string,
  currentPage: number,
  totalPages?: number
): Promise<ComicItem[]> {
  const items = await getLibraryItems();
  const idx = items.findIndex((x) => x.id === comicId);
  if (idx >= 0) {
    items[idx].currentPage = currentPage;
    if (totalPages !== undefined) {
      items[idx].totalPages = totalPages;
    }
    items[idx].lastReadAt = Date.now();
    const sorted = items.sort((a, b) => b.lastReadAt - a.lastReadAt);
    await set(LIBRARY_KEY, sorted);
    return sorted;
  }
  return items;
}

export async function removeLibraryItem(comicId: string): Promise<ComicItem[]> {
  const items = await getLibraryItems();
  const filtered = items.filter((x) => x.id !== comicId);
  await set(LIBRARY_KEY, filtered);
  await del(`comic_binary_${comicId}`);
  return filtered;
}

/**
 * Optionally cache the raw CBR/CBZ ArrayBuffer in IndexedDB so the user can reopen
 * recently read comics from their library shelf with 1 click without re-uploading or re-downloading.
 */
export async function cacheComicBinary(comicId: string, buffer: ArrayBuffer): Promise<void> {
  try {
    // Only cache files up to 150MB to stay polite with browser storage
    if (buffer.byteLength <= 150 * 1024 * 1024) {
      await set(`comic_binary_${comicId}`, buffer);
    }
  } catch (e) {
    console.warn('Nem sikerült gyorsítótárazni a fájlt IndexedDB-ben:', e);
  }
}

export async function getCachedComicBinary(comicId: string): Promise<ArrayBuffer | undefined> {
  try {
    return await get<ArrayBuffer>(`comic_binary_${comicId}`);
  } catch {
    return undefined;
  }
}

export function getGoogleDriveConfig(): GoogleDriveConfig {
  try {
    const raw = localStorage.getItem(DRIVE_CONFIG_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch {
    // ignore
  }
  return {
    clientId: import.meta.env.VITE_GOOGLE_CLIENT_ID || '',
    apiKey: import.meta.env.VITE_GOOGLE_API_KEY || '',
    appId: import.meta.env.VITE_GOOGLE_APP_ID || '',
  };
}

export function saveGoogleDriveConfig(config: GoogleDriveConfig): void {
  localStorage.setItem(DRIVE_CONFIG_KEY, JSON.stringify(config));
}

export function getReaderPreferences(): ReaderPreferences {
  try {
    const raw = localStorage.getItem(READER_PREFS_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch {
    // ignore
  }
  return {
    readingMode: 'single',
    fitMode: 'height',
  };
}

export function saveReaderPreferences(prefs: ReaderPreferences): void {
  localStorage.setItem(READER_PREFS_KEY, JSON.stringify(prefs));
}

export function getSavedDriveFolders(): SavedDriveFolder[] {
  try {
    const raw = localStorage.getItem(SAVED_DRIVE_FOLDERS_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch {
    // ignore
  }
  return [];
}

export function saveDriveFolder(folder: SavedDriveFolder): SavedDriveFolder[] {
  const existing = getSavedDriveFolders();
  const idx = existing.findIndex((f) => f.id === folder.id);
  if (idx >= 0) {
    existing[idx] = { ...existing[idx], ...folder };
  } else {
    existing.unshift(folder);
  }
  localStorage.setItem(SAVED_DRIVE_FOLDERS_KEY, JSON.stringify(existing));
  return existing;
}

export function removeSavedDriveFolder(folderId: string): SavedDriveFolder[] {
  const existing = getSavedDriveFolders().filter((f) => f.id !== folderId);
  localStorage.setItem(SAVED_DRIVE_FOLDERS_KEY, JSON.stringify(existing));
  return existing;
}

const COMIC_META_OVERRIDES_KEY = 'drivecomic_comic_meta_overrides_v1';
const FOLDER_META_DOCS_KEY = 'drivecomic_folder_meta_docs_v1';
const THEME_MODE_KEY = 'cbdrive_theme_mode_v1';

export type ThemeMode = 'light' | 'dark';

export function getStoredThemeMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_MODE_KEY);
    if (saved === 'light' || saved === 'dark') {
      return saved;
    }
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches) {
      return 'light';
    }
  } catch {
    // ignore
  }
  return 'dark';
}

export function saveStoredThemeMode(mode: ThemeMode): void {
  try {
    localStorage.setItem(THEME_MODE_KEY, mode);
  } catch {
    // ignore
  }
}

export function getComicMetadataOverrides(): Record<string, import('../types/comic').ComicMetadata> {
  try {
    const raw = localStorage.getItem(COMIC_META_OVERRIDES_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveComicMetadataOverride(
  cacheKey: string,
  meta: import('../types/comic').ComicMetadata
): Record<string, import('../types/comic').ComicMetadata> {
  const all = getComicMetadataOverrides();
  all[cacheKey] = meta;
  localStorage.setItem(COMIC_META_OVERRIDES_KEY, JSON.stringify(all));
  return all;
}

export function getCachedFolderMetadataDoc(
  folderId: string
): import('../types/comic').FolderMetadataDocument | undefined {
  try {
    const raw = localStorage.getItem(FOLDER_META_DOCS_KEY);
    if (!raw) return undefined;
    const map = JSON.parse(raw);
    return map[folderId];
  } catch {
    return undefined;
  }
}

export function saveCachedFolderMetadataDoc(
  folderId: string,
  doc: import('../types/comic').FolderMetadataDocument
): void {
  try {
    const raw = localStorage.getItem(FOLDER_META_DOCS_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[folderId] = doc;
    localStorage.setItem(FOLDER_META_DOCS_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}
