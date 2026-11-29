import { FolderMetadataDocument } from '../types/comic';
import {
  parseExternalMetadataJson,
  serializeFolderMetadataJson,
} from './metadataParser';

export interface LocalFolderComicEntry {
  id: string;
  name: string;
  relativePath: string;
  size: number;
  parentDirHandle?: any;
  getFile: () => Promise<File>;
}

const COMIC_EXT = /\.(cbr|cbz|rar|zip)$/i;

async function walkDirectoryHandle(
  dirHandle: any,
  prefix = ''
): Promise<{
  entries: LocalFolderComicEntry[];
  rootMetadataDoc?: FolderMetadataDocument;
}> {
  const entries: LocalFolderComicEntry[] = [];
  let rootMetadataDoc: FolderMetadataDocument | undefined;

  for await (const [name, handle] of dirHandle.entries()) {
    if (name.startsWith('.')) continue;
    const relPath = prefix ? `${prefix}/${name}` : name;

    if (handle.kind === 'file') {
      if (!prefix && name.toLowerCase() === 'metadata.json') {
        try {
          const metaFile: File = await handle.getFile();
          const text = await metaFile.text();
          rootMetadataDoc = parseExternalMetadataJson(text) || undefined;
        } catch {
          // ignore invalid json
        }
      } else if (COMIC_EXT.test(name)) {
        const fileObj: File = await handle.getFile();
        entries.push({
          id: `folder-${relPath}-${fileObj.size}`,
          name,
          relativePath: relPath,
          size: fileObj.size,
          parentDirHandle: dirHandle,
          getFile: () => handle.getFile(),
        });
      }
    } else if (handle.kind === 'directory') {
      const nested = await walkDirectoryHandle(handle, relPath);
      entries.push(...nested.entries);
    }
  }

  return { entries, rootMetadataDoc };
}

export function supportsDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && typeof (window as any).showDirectoryPicker === 'function';
}

export async function pickComicDirectory(): Promise<{
  folderName: string;
  dirHandle: any;
  entries: LocalFolderComicEntry[];
  folderMetadata?: FolderMetadataDocument;
} | null> {
  if (!supportsDirectoryPicker()) {
    return null;
  }

  try {
    const dirHandle = await (window as any).showDirectoryPicker({
      mode: 'read',
    });
    const { entries, rootMetadataDoc } = await walkDirectoryHandle(dirHandle);
    entries.sort((a, b) =>
      a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true })
    );
    return {
      folderName: dirHandle.name || 'Kiválasztott Mappa',
      dirHandle,
      entries,
      folderMetadata: rootMetadataDoc,
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return null;
    }
    throw err;
  }
}

export async function extractEntriesFromFileList(files: FileList): Promise<{
  folderName: string;
  entries: LocalFolderComicEntry[];
  folderMetadata?: FolderMetadataDocument;
}> {
  const entries: LocalFolderComicEntry[] = [];
  let folderName = 'Kiválasztott Mappa';
  let folderMetadata: FolderMetadataDocument | undefined;

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const rel = (f as any).webkitRelativePath || f.name;
    const parts = rel.split('/');
    if (parts.length > 1) {
      folderName = parts[0];
    }

    if (parts.length <= 2 && f.name.toLowerCase() === 'metadata.json') {
      try {
        const text = await f.text();
        folderMetadata = parseExternalMetadataJson(text) || undefined;
      } catch {
        // ignore
      }
      continue;
    }

    if (!COMIC_EXT.test(f.name)) continue;

    entries.push({
      id: `folder-${rel}-${f.size}`,
      name: f.name,
      relativePath: rel,
      size: f.size,
      getFile: async () => f,
    });
  }

  entries.sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true })
  );

  return { folderName, entries, folderMetadata };
}

/**
 * Directly writes/updates `metadata.json` inside an attached local/Drive-Desktop folder
 * using the File System Access API (prompts browser permission once for readwrite).
 */
export async function saveMetadataJsonToLocalDirHandle(
  dirHandle: any,
  doc: FolderMetadataDocument
): Promise<void> {
  if (!dirHandle) {
    throw new Error('Ehhez a mappához a böngésző nem támogatja a közvetlen fájlírást.');
  }

  if (typeof dirHandle.requestPermission === 'function') {
    const perm = await dirHandle.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') {
      throw new Error('Nem adtál írási engedélyt a mappához.');
    }
  }

  const fileHandle = await dirHandle.getFileHandle('metadata.json', { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(serializeFolderMetadataJson(doc));
  await writable.close();
}
