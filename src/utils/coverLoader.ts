import { get, set } from 'idb-keyval';
import { extractCoverAndMetaFromPartialBuffer } from './archiveExtractor';
import { getGoogleDriveConfig } from './storage';
import {
  authenticateGoogleDrive,
  fetchDirectGoogleDriveFile,
  getActiveAccessToken,
  hasActiveToken,
  isLocalApiProxyAvailable,
  markLocalApiProxyUnavailable,
} from './googleDrive';
import { ComicMetadata } from '../types/comic';

export interface CoverPreviewResult {
  coverUrl: string | null;
  embeddedMetadata?: ComicMetadata;
}

const memoryCoverCache = new Map<string, string>();
const memoryXmlMetaCache = new Map<string, ComicMetadata>();
const failedSessionKeys = new Set<string>();
const inFlightPromises = new Map<string, Promise<CoverPreviewResult>>();

const MAX_CONCURRENT = 2;
let activeWorkers = 0;
const taskQueue: (() => void)[] = [];

function enqueueTask<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = async () => {
      activeWorkers++;
      try {
        const result = await fn();
        resolve(result);
      } catch (err) {
        reject(err);
      } finally {
        activeWorkers--;
        const next = taskQueue.shift();
        if (next) next();
      }
    };

    if (activeWorkers < MAX_CONCURRENT) {
      run();
    } else {
      taskQueue.push(run);
    }
  });
}

function getIdbKey(cacheKey: string): string {
  return `drivecomic_cover_v1_${cacheKey}`;
}

function getXmlMetaIdbKey(cacheKey: string): string {
  return `drivecomic_xmlmeta_v1_${cacheKey}`;
}

export async function setCachedCoverThumbnail(
  cacheKey: string,
  dataUrl: string,
  embeddedMeta?: ComicMetadata
): Promise<void> {
  if (dataUrl) {
    memoryCoverCache.set(cacheKey, dataUrl);
    try {
      await set(getIdbKey(cacheKey), dataUrl);
    } catch {
      // ignore
    }
  }
  if (embeddedMeta) {
    memoryXmlMetaCache.set(cacheKey, embeddedMeta);
    try {
      await set(getXmlMetaIdbKey(cacheKey), embeddedMeta);
    } catch {
      // ignore
    }
  }
}

export function getMemoryCachedCover(cacheKey: string): string | undefined {
  return memoryCoverCache.get(cacheKey);
}

export function getMemoryCachedEmbeddedMeta(cacheKey: string): ComicMetadata | undefined {
  return memoryXmlMetaCache.get(cacheKey);
}

async function fetchDriveRangeBytes(
  fileId: string,
  endByte: number
): Promise<{
  buffer: ArrayBuffer;
  isCompleteFile: boolean;
} | null> {
  const rangeStr = `0-${endByte}`;
  const expectedLength = endByte + 1;
  const config = getGoogleDriveConfig();

  // 1. Optional: Active Google OAuth Token (if user signed in for private folders)
  if (hasActiveToken()) {
    try {
      const token = getActiveAccessToken() || (await authenticateGoogleDrive(config));
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          fileId
        )}?alt=media&supportsAllDrives=true`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Range: `bytes=${rangeStr}`,
          },
        }
      );
      if (res.ok) {
        const contentRange = res.headers.get('content-range') || '';
        const buffer = await res.arrayBuffer();
        let isCompleteFile = res.status === 200 || buffer.byteLength < expectedLength;
        const match = contentRange.match(/bytes\s+\d+-(\d+)\/(\d+)/i);
        if (match && Number(match[1]) + 1 >= Number(match[2])) {
          isCompleteFile = true;
        }
        return { buffer, isCompleteFile };
      }
    } catch {
      // fallback below
    }
  }

  // 2. Optional: API Key (if configured)
  if (config.apiKey?.trim()) {
    try {
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          fileId
        )}?alt=media&supportsAllDrives=true&key=${encodeURIComponent(config.apiKey.trim())}`,
        {
          headers: {
            Range: `bytes=${rangeStr}`,
          },
        }
      );
      if (res.ok) {
        const buffer = await res.arrayBuffer();
        return {
          buffer,
          isCompleteFile: res.status === 200 || buffer.byteLength < expectedLength,
        };
      }
    } catch {
      // fallback below
    }
  }

  // 3. Zero-ClientID Direct Browser CORS HTTP 206 Range fetch from drive.usercontent.google.com
  // Works natively on static GitHub Pages AND localhost without any proxy or credentials!
  try {
    const directRes = await fetchDirectGoogleDriveFile(fileId, { range: rangeStr });
    if (directRes.ok) {
      const contentType = directRes.headers.get('content-type') || '';
      if (!contentType.includes('text/html')) {
        const buffer = await directRes.arrayBuffer();
        const isCompleteFile =
          directRes.status === 200 || buffer.byteLength < expectedLength;
        return { buffer, isCompleteFile };
      }
    }
  } catch {
    // fallback to local proxy if available
  }

  // 4. Local dev / Vercel proxy fallback (only attempted if `/api/gdrive-file` exists on this host)
  if (isLocalApiProxyAvailable()) {
    try {
      const res = await fetch(
        `/api/gdrive-file?id=${encodeURIComponent(fileId)}&range=${rangeStr}`
      );
      if (res.status === 404) {
        markLocalApiProxyUnavailable();
      } else if (res.ok) {
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('text/html')) {
          const contentRange = res.headers.get('content-range') || '';
          const buffer = await res.arrayBuffer();
          let isCompleteFile = res.status === 200 || buffer.byteLength < expectedLength;
          const match = contentRange.match(/bytes\s+\d+-(\d+)\/(\d+)/i);
          if (match && Number(match[1]) + 1 >= Number(match[2])) {
            isCompleteFile = true;
          }
          return { buffer, isCompleteFile };
        }
      }
    } catch {
      // ignore
    }
  }

  return null;
}

export async function loadComicCoverPreview(options: {
  cacheKey: string;
  filename: string;
  driveFileId?: string;
  getLocalFile?: () => Promise<File>;
}): Promise<CoverPreviewResult> {
  const { cacheKey, filename, driveFileId, getLocalFile } = options;

  const memHit = memoryCoverCache.get(cacheKey);
  const memMeta = memoryXmlMetaCache.get(cacheKey);
  if (memHit) {
    return { coverUrl: memHit, embeddedMetadata: memMeta };
  }

  if (failedSessionKeys.has(cacheKey)) {
    return { coverUrl: null, embeddedMetadata: memMeta };
  }

  const existingPromise = inFlightPromises.get(cacheKey);
  if (existingPromise) return existingPromise;

  const workPromise = (async (): Promise<CoverPreviewResult> => {
    try {
      const [idbHit, idbMeta] = await Promise.all([
        get<string>(getIdbKey(cacheKey)),
        get<ComicMetadata>(getXmlMetaIdbKey(cacheKey)),
      ]);
      if (idbMeta) {
        memoryXmlMetaCache.set(cacheKey, idbMeta);
      }
      if (idbHit) {
        memoryCoverCache.set(cacheKey, idbHit);
        return { coverUrl: idbHit, embeddedMetadata: idbMeta };
      }

      return await enqueueTask(async () => {
        const recheck =
          memoryCoverCache.get(cacheKey) || (await get<string>(getIdbKey(cacheKey)));
        if (recheck) {
          memoryCoverCache.set(cacheKey, recheck);
          return {
            coverUrl: recheck,
            embeddedMetadata: memoryXmlMetaCache.get(cacheKey),
          };
        }

        if (getLocalFile) {
          const file = await getLocalFile();
          const sliceBlob = file.slice(0, 4 * 1024 * 1024);
          const partialBuf = await sliceBlob.arrayBuffer();
          const res = await extractCoverAndMetaFromPartialBuffer(partialBuf, filename);
          if (res.coverUrl || res.embeddedMetadata) {
            await setCachedCoverThumbnail(cacheKey, res.coverUrl || '', res.embeddedMetadata);
          }
          if (!res.coverUrl) failedSessionKeys.add(cacheKey);
          return res;
        }

        if (driveFileId) {
          const firstTry = await fetchDriveRangeBytes(driveFileId, 1572863);
          if (firstTry && firstTry.buffer.byteLength > 64) {
            const res1 = await extractCoverAndMetaFromPartialBuffer(firstTry.buffer, filename);
            if (res1.coverUrl) {
              await setCachedCoverThumbnail(cacheKey, res1.coverUrl, res1.embeddedMetadata);
              return res1;
            }

            if (!firstTry.isCompleteFile) {
              const secondTry = await fetchDriveRangeBytes(driveFileId, 4194303);
              if (secondTry && secondTry.buffer.byteLength > 64) {
                const res2 = await extractCoverAndMetaFromPartialBuffer(
                  secondTry.buffer,
                  filename
                );
                if (res2.coverUrl || res2.embeddedMetadata) {
                  await setCachedCoverThumbnail(
                    cacheKey,
                    res2.coverUrl || '',
                    res2.embeddedMetadata || res1.embeddedMetadata
                  );
                  return {
                    coverUrl: res2.coverUrl,
                    embeddedMetadata: res2.embeddedMetadata || res1.embeddedMetadata,
                  };
                }
              }
            }
          }
        }

        failedSessionKeys.add(cacheKey);
        return { coverUrl: null };
      });
    } catch {
      failedSessionKeys.add(cacheKey);
      return { coverUrl: null };
    } finally {
      inFlightPromises.delete(cacheKey);
    }
  })();

  inFlightPromises.set(cacheKey, workPromise);
  return workPromise;
}
