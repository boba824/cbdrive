import { unzipSync, Unzip, UnzipInflate, UnzipPassThrough } from 'fflate';
import { createExtractorFromData } from 'node-unrar-js';
import unrarWasmUrl from 'node-unrar-js/esm/js/unrar.wasm?url';
import { ComicMetadata, ComicPage } from '../types/comic';
import {
  mergeDefinedFields,
  parseArchiveCommentMetadata,
  parseComicInfoXml,
} from './metadataParser';

const IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;

function isComicInfoXml(entryName: string): boolean {
  const base = entryName.split('/').pop() || entryName;
  return base.toLowerCase() === 'comicinfo.xml';
}

function getMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.avif')) return 'image/avif';
  return 'image/jpeg';
}

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

let cachedWasmBinary: ArrayBuffer | null = null;

async function getUnrarWasmBinary(): Promise<ArrayBuffer> {
  if (cachedWasmBinary) return cachedWasmBinary;
  const response = await fetch(unrarWasmUrl);
  if (!response.ok) {
    throw new Error('Nem sikerült betölteni az UnRAR WebAssembly modult.');
  }
  cachedWasmBinary = await response.arrayBuffer();
  return cachedWasmBinary;
}

/**
 * Checks the magic bytes of the ArrayBuffer to determine whether it is a RAR or ZIP archive,
 * regardless of whether the file extension is .cbr or .cbz.
 */
function detectArchiveType(buffer: ArrayBuffer, filename: string): 'rar' | 'zip' {
  const view = new Uint8Array(buffer.slice(0, 8));
  if (
    view.length >= 6 &&
    view[0] === 0x52 &&
    view[1] === 0x61 &&
    view[2] === 0x72 &&
    view[3] === 0x21
  ) {
    return 'rar';
  }
  if (
    view.length >= 4 &&
    view[0] === 0x50 &&
    view[1] === 0x4b &&
    view[2] === 0x03 &&
    view[3] === 0x04
  ) {
    return 'zip';
  }
  return filename.toLowerCase().endsWith('.cbr') || filename.toLowerCase().endsWith('.rar')
    ? 'rar'
    : 'zip';
}

export async function extractComicArchive(
  buffer: ArrayBuffer,
  filename: string,
  onProgress?: (status: string, percent?: number) => void,
  signal?: AbortSignal
): Promise<{
  pages: ComicPage[];
  format: 'CBR' | 'CBZ';
  embeddedMetadata?: ComicMetadata;
}> {
  const throwIfAborted = () => {
    if (signal?.aborted) {
      throw new DOMException('Letöltés megszakítva', 'AbortError');
    }
  };

  throwIfAborted();
  const archiveType = detectArchiveType(buffer, filename);
  onProgress?.(
    archiveType === 'rar' ? 'CBR kicsomagolása...' : 'CBZ kicsomagolása...',
    96
  );

  const rawPages: { name: string; data: Uint8Array }[] = [];
  let xmlMeta: ComicMetadata | null = null;
  let commentMeta: ComicMetadata | null = null;

  if (archiveType === 'zip') {
    const uint8 = new Uint8Array(buffer);
    const unzipped = unzipSync(uint8, {
      filter(file) {
        if (file.name.includes('__MACOSX') || file.name.split('/').pop()?.startsWith('.')) {
          return false;
        }
        return IMAGE_EXTENSIONS.test(file.name) || isComicInfoXml(file.name);
      },
    });

    const entries = Object.entries(unzipped);
    for (let i = 0; i < entries.length; i++) {
      throwIfAborted();
      const [name, data] = entries[i];
      if (!data || data.byteLength === 0) continue;
      if (isComicInfoXml(name)) {
        const xmlText = new TextDecoder('utf-8').decode(data);
        xmlMeta = parseComicInfoXml(xmlText);
      } else {
        rawPages.push({ name, data });
      }
    }
  } else {
    const wasmBinary = await getUnrarWasmBinary();
    const extractor = await createExtractorFromData({
      wasmBinary,
      data: buffer,
    });

    const extracted = extractor.extract({
      files: (fileHeader) => {
        if (fileHeader.flags.directory) return false;
        if (
          fileHeader.name.includes('__MACOSX') ||
          fileHeader.name.split('/').pop()?.startsWith('.')
        ) {
          return false;
        }
        return IMAGE_EXTENSIONS.test(fileHeader.name) || isComicInfoXml(fileHeader.name);
      },
    });

    if (extracted.arcHeader?.comment) {
      commentMeta = parseArchiveCommentMetadata(extracted.arcHeader.comment);
    }

    for (const file of extracted.files) {
      throwIfAborted();
      if (file.extraction && file.extraction.byteLength > 0) {
        if (isComicInfoXml(file.fileHeader.name)) {
          const xmlText = new TextDecoder('utf-8').decode(file.extraction);
          xmlMeta = parseComicInfoXml(xmlText);
        } else {
          rawPages.push({
            name: file.fileHeader.name,
            data: file.extraction,
          });
        }
      }
    }
  }

  if (rawPages.length === 0) {
    throw new Error(
      'Nem található képfájl (JPG, PNG, WEBP, GIF) ebben a CBR/CBZ archívumban.'
    );
  }

  throwIfAborted();
  onProgress?.('Oldalak előkészítése...', 98);

  rawPages.sort((a, b) => naturalCollator.compare(a.name, b.name));

  const pages: ComicPage[] = rawPages.map((page, index) => {
    const mimeType = getMimeType(page.name);
    const blob = new Blob([page.data as unknown as BlobPart], { type: mimeType });
    const url = URL.createObjectURL(blob);
    return {
      name: page.name.split('/').pop() || `Page ${index + 1}`,
      url,
      blob,
      index,
    };
  });

  onProgress?.('Kész!', 100);

  return {
    pages,
    format: archiveType === 'rar' ? 'CBR' : 'CBZ',
    embeddedMetadata: mergeDefinedFields(commentMeta, xmlMeta),
  };
}

/**
 * Extracts ONLY the cover image thumbnail AND any front-of-archive ComicInfo.xml
 * from a partial (HTTP 206 Range: bytes=0-...) CBR or CBZ buffer!
 */
export async function extractCoverAndMetaFromPartialBuffer(
  partialBuffer: ArrayBuffer,
  filename: string
): Promise<{ coverUrl: string | null; embeddedMetadata?: ComicMetadata }> {
  if (!partialBuffer || partialBuffer.byteLength < 64) {
    return { coverUrl: null };
  }

  const archiveType = detectArchiveType(partialBuffer, filename);

  if (archiveType === 'zip') {
    const candidates: { name: string; data: Uint8Array }[] = [];
    let xmlMeta: ComicMetadata | null = null;

    const uz = new Unzip((file) => {
      if (file.name.includes('__MACOSX') || file.name.split('/').pop()?.startsWith('.')) {
        return;
      }

      const isXml = isComicInfoXml(file.name);
      const isImg = IMAGE_EXTENSIONS.test(file.name);
      if (!isXml && (!isImg || candidates.length >= 3)) return;

      const chunks: Uint8Array[] = [];
      file.ondata = (err, data, final) => {
        if (err) return;
        if (data && data.byteLength > 0) {
          chunks.push(data);
        }
        if (final && chunks.length > 0) {
          const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
          const merged = new Uint8Array(total);
          let offset = 0;
          for (const c of chunks) {
            merged.set(c, offset);
            offset += c.byteLength;
          }
          if (isXml) {
            xmlMeta = parseComicInfoXml(new TextDecoder('utf-8').decode(merged));
          } else if (merged.byteLength > 256) {
            candidates.push({ name: file.name, data: merged });
          }
        }
      };
      file.start();
    });

    uz.register(UnzipInflate);
    uz.register(UnzipPassThrough);

    try {
      uz.push(new Uint8Array(partialBuffer), false);
    } catch {
      // Expected if truncated mid-entry after the first image(s)
    }

    if (candidates.length === 0) {
      return { coverUrl: null, embeddedMetadata: xmlMeta || undefined };
    }

    candidates.sort((a, b) => naturalCollator.compare(a.name, b.name));
    const chosen = candidates[0];
    const blob = new Blob([chosen.data as unknown as BlobPart], {
      type: getMimeType(chosen.name),
    });
    const thumb = await createCoverThumbnail(blob, 300);
    return {
      coverUrl: thumb || null,
      embeddedMetadata: xmlMeta || undefined,
    };
  }

  // RAR partial extraction via WebAssembly
  try {
    const wasmBinary = await getUnrarWasmBinary();
    const extractor = await createExtractorFromData({
      wasmBinary,
      data: partialBuffer,
    });

    let foundFirstImg = false;
    let xmlMeta: ComicMetadata | null = null;

    const extracted = extractor.extract({
      files: (fileHeader) => {
        if (fileHeader.flags.directory) return false;
        if (
          fileHeader.name.includes('__MACOSX') ||
          fileHeader.name.split('/').pop()?.startsWith('.')
        ) {
          return false;
        }
        if (isComicInfoXml(fileHeader.name)) return true;
        if (!foundFirstImg && IMAGE_EXTENSIONS.test(fileHeader.name)) {
          foundFirstImg = true;
          return true;
        }
        return false;
      },
    });

    const commentMeta = extracted.arcHeader?.comment
      ? parseArchiveCommentMetadata(extracted.arcHeader.comment)
      : null;

    let coverThumb: string | null = null;
    for (const file of extracted.files) {
      if (file.extraction && file.extraction.byteLength > 0) {
        if (isComicInfoXml(file.fileHeader.name)) {
          xmlMeta = parseComicInfoXml(new TextDecoder('utf-8').decode(file.extraction));
        } else if (file.extraction.byteLength > 256) {
          const blob = new Blob([file.extraction as unknown as BlobPart], {
            type: getMimeType(file.fileHeader.name),
          });
          coverThumb = (await createCoverThumbnail(blob, 300)) || null;
          break;
        }
      }
    }

    return {
      coverUrl: coverThumb,
      embeddedMetadata: mergeDefinedFields(commentMeta, xmlMeta),
    };
  } catch {
    return { coverUrl: null };
  }
}

export async function createCoverThumbnail(blob: Blob, maxWidth = 360): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    const tempUrl = URL.createObjectURL(blob);

    img.onload = () => {
      URL.revokeObjectURL(tempUrl);
      if (!img.width || !img.height) {
        resolve('');
        return;
      }
      const scale = Math.min(1, maxWidth / img.width);
      const width = Math.round(img.width * scale);
      const height = Math.round(img.height * scale);

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve('');
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };

    img.onerror = () => {
      URL.revokeObjectURL(tempUrl);
      resolve('');
    };

    img.src = tempUrl;
  });
}
