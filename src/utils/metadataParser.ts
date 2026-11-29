import { ComicMetadata, FolderMetadataDocument } from '../types/comic';

function getTagText(doc: Document, tagName: string): string | undefined {
  const el = doc.getElementsByTagName(tagName)[0];
  const val = el?.textContent?.trim();
  return val ? val : undefined;
}

/**
 * Parses industry-standard ComicInfo.xml content inside a CBR/CBZ archive.
 */
export function parseComicInfoXml(xmlText: string): ComicMetadata | null {
  if (!xmlText || !xmlText.includes('<')) return null;

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) {
      return null;
    }

    const yearStr = getTagText(doc, 'Year');
    const parsedYear = yearStr && /^\d{4}$/.test(yearStr) ? Number(yearStr) : undefined;

    const mangaRaw = (getTagText(doc, 'Manga') || '').toLowerCase();
    let manga: ComicMetadata['manga'];
    if (mangaRaw === 'yesandrighttoleft' || mangaRaw === 'rtl') {
      manga = 'rtl';
    } else if (mangaRaw === 'yes') {
      manga = 'yes';
    } else if (mangaRaw === 'no') {
      manga = 'no';
    }

    const meta: ComicMetadata = {
      title: getTagText(doc, 'Title'),
      series: getTagText(doc, 'Series'),
      number: getTagText(doc, 'Number'),
      volume: getTagText(doc, 'Volume'),
      year: parsedYear,
      writer: getTagText(doc, 'Writer'),
      penciller: getTagText(doc, 'Penciller'),
      publisher: getTagText(doc, 'Publisher'),
      genre: getTagText(doc, 'Genre'),
      language: getTagText(doc, 'LanguageISO'),
      summary: getTagText(doc, 'Summary'),
      manga,
    };

    const hasAnyField = Object.values(meta).some((v) => v !== undefined && v !== '');
    return hasAnyField ? meta : null;
  } catch {
    return null;
  }
}

/**
 * Parses ComicBookInfo JSON stored in RAR/ZIP archive header comments if present.
 */
export function parseArchiveCommentMetadata(comment?: string): ComicMetadata | null {
  if (!comment || !comment.includes('{')) return null;
  try {
    const startIdx = comment.indexOf('{');
    const endIdx = comment.lastIndexOf('}');
    if (startIdx < 0 || endIdx <= startIdx) return null;
    const parsed = JSON.parse(comment.slice(startIdx, endIdx + 1));
    const info = parsed['ComicBookInfo/1.0'] || parsed;
    if (!info || typeof info !== 'object') return null;

    const meta: ComicMetadata = {
      title: typeof info.title === 'string' ? info.title : undefined,
      series: typeof info.series === 'string' ? info.series : undefined,
      number: info.issue !== undefined ? String(info.issue) : undefined,
      volume: info.volume !== undefined ? String(info.volume) : undefined,
      year: typeof info.publicationYear === 'number' ? info.publicationYear : undefined,
      publisher: typeof info.publisher === 'string' ? info.publisher : undefined,
      genre: typeof info.genre === 'string' ? info.genre : undefined,
      language: typeof info.language === 'string' ? info.language : undefined,
      summary: typeof info.comments === 'string' ? info.comments : undefined,
    };

    const hasAnyField = Object.values(meta).some((v) => v !== undefined && v !== '');
    return hasAnyField ? meta : null;
  } catch {
    return null;
  }
}

/**
 * Parses an external `metadata.json` file located inside a Google Drive folder or Local folder.
 * Supports both:
 * 1) Structured format: { "version": 1, "folderDefaults": {...}, "comics": { "1 - Batman.cbr": {...} } }
 * 2) Simple flat format: { "1 - Batman.cbr": { "title": "...", "series": "..." } }
 */
export function parseExternalMetadataJson(rawText: string): FolderMetadataDocument | null {
  if (!rawText || !rawText.trim()) return null;
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }

    if (parsed.comics && typeof parsed.comics === 'object' && !Array.isArray(parsed.comics)) {
      return {
        version: Number(parsed.version) || 1,
        updatedAt: parsed.updatedAt,
        folderDefaults: parsed.folderDefaults || undefined,
        comics: parsed.comics as Record<string, ComicMetadata>,
      };
    }

    // Flat dictionary fallback: every object value is treated as a comic entry
    const comics: Record<string, ComicMetadata> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (key === 'version' || key === 'updatedAt' || key === 'folderDefaults') continue;
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        comics[key] = val as ComicMetadata;
      }
    }

    return {
      version: 1,
      comics,
    };
  } catch {
    return null;
  }
}

export function stripComicExtension(filename: string): string {
  return filename.replace(/\.(cbr|cbz|rar|zip)$/i, '');
}

/**
 * Looks up metadata for a specific comic inside a FolderMetadataDocument.
 * Matches by exact filename ("1 - Batman.cbr"), stripped filename ("1 - Batman"),
 * case-insensitive filename, or Google Drive fileId.
 */
export function lookupFromFolderMetadata(
  doc: FolderMetadataDocument | null | undefined,
  filename: string,
  driveFileId?: string
): ComicMetadata | undefined {
  if (!doc) return undefined;

  const cleanName = stripComicExtension(filename);
  const lowerFilename = filename.toLowerCase();
  const lowerClean = cleanName.toLowerCase();

  let matched: ComicMetadata | undefined =
    doc.comics[filename] ||
    doc.comics[cleanName] ||
    (driveFileId ? doc.comics[driveFileId] : undefined);

  if (!matched) {
    for (const [k, v] of Object.entries(doc.comics)) {
      const kl = k.toLowerCase();
      if (kl === lowerFilename || kl === lowerClean) {
        matched = v;
        break;
      }
    }
  }

  if (!matched && !doc.folderDefaults) {
    return undefined;
  }

  return mergeDefinedFields(doc.folderDefaults, matched);
}

/**
 * Merges metadata objects so higher-priority non-empty fields override lower-priority fields.
 * Rule requested by user: External `metadata.json` is MASTER over internal `ComicInfo.xml`!
 */
export function mergeDefinedFields(
  ...layers: (Partial<ComicMetadata> | null | undefined)[]
): ComicMetadata | undefined {
  const result: ComicMetadata = {};
  let hasAny = false;

  for (const layer of layers) {
    if (!layer) continue;
    for (const [key, value] of Object.entries(layer)) {
      if (value !== undefined && value !== null && value !== '') {
        (result as any)[key] = value;
        hasAny = true;
      }
    }
  }

  return hasAny ? result : undefined;
}

/**
 * Resolves the effective display title and subtitle from merged ComicMetadata + filename fallback.
 */
export function formatComicDisplayInfo(
  filename: string,
  metadata?: ComicMetadata,
  fallbackSubtitle?: string
): {
  displayTitle: string;
  displaySubtitle: string;
  badgeNumber?: string;
} {
  const cleanName = stripComicExtension(filename);

  if (!metadata) {
    return {
      displayTitle: cleanName,
      displaySubtitle: fallbackSubtitle || '',
    };
  }

  let displayTitle = metadata.title || cleanName;
  if (metadata.series && metadata.title && !metadata.title.includes(metadata.series)) {
    displayTitle = metadata.number
      ? `${metadata.series} #${metadata.number} — ${metadata.title}`
      : `${metadata.series}: ${metadata.title}`;
  } else if (metadata.series && !metadata.title) {
    displayTitle = metadata.number
      ? `${metadata.series} #${metadata.number}`
      : metadata.series;
  }

  const subParts: string[] = [];
  if (metadata.year) subParts.push(String(metadata.year));
  if (metadata.writer) subParts.push(metadata.writer);
  else if (metadata.publisher) subParts.push(metadata.publisher);
  if (fallbackSubtitle && subParts.length < 2) subParts.push(fallbackSubtitle);

  return {
    displayTitle,
    displaySubtitle: subParts.join(' • ') || fallbackSubtitle || '',
    badgeNumber: metadata.number ? `#${metadata.number}` : undefined,
  };
}

/**
 * Updates or inserts a comic's metadata inside a FolderMetadataDocument (keyed by filename)
 * and returns a clean copy ready to serialize as `metadata.json`.
 */
export function upsertComicInFolderMetadata(
  existingDoc: FolderMetadataDocument | null | undefined,
  filename: string,
  updatedMeta: ComicMetadata
): FolderMetadataDocument {
  const base: FolderMetadataDocument = existingDoc
    ? {
        version: existingDoc.version || 1,
        folderDefaults: existingDoc.folderDefaults,
        comics: { ...existingDoc.comics },
      }
    : {
        version: 1,
        comics: {},
      };

  // Remove any duplicate stripped-extension key if exact filename is used
  const cleanName = stripComicExtension(filename);
  if (cleanName !== filename && base.comics[cleanName]) {
    delete base.comics[cleanName];
  }

  // Clean empty strings
  const cleanedEntry: ComicMetadata = {};
  for (const [k, v] of Object.entries(updatedMeta)) {
    if (v !== undefined && v !== null && v !== '') {
      (cleanedEntry as any)[k] = v;
    }
  }

  base.comics[filename] = cleanedEntry;
  base.updatedAt = new Date().toISOString();
  return base;
}

export function serializeFolderMetadataJson(doc: FolderMetadataDocument): string {
  return JSON.stringify(doc, null, 2) + '\n';
}
