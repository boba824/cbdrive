import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Cloud, Pencil, Play } from 'lucide-react';
import {
  getMemoryCachedCover,
  getMemoryCachedEmbeddedMeta,
  loadComicCoverPreview,
} from '../utils/coverLoader';
import { ComicItem, ComicMetadata } from '../types/comic';
import { formatComicDisplayInfo, mergeDefinedFields } from '../utils/metadataParser';

interface ComicCoverCardProps {
  cacheKey: string;
  filename: string;
  subtitle: string;
  sourceBadge?: 'drive' | 'local';
  driveFileId?: string;
  getLocalFile?: () => Promise<File>;
  savedLibraryItem?: ComicItem;
  externalMasterMeta?: ComicMetadata;
  localOverrideMeta?: ComicMetadata;
  onEditMetadata?: (embeddedXmlMeta?: ComicMetadata) => void;
  onClick: () => void;
}

export const ComicCoverCard: React.FC<ComicCoverCardProps> = ({
  cacheKey,
  filename,
  subtitle,
  sourceBadge = 'drive',
  driveFileId,
  getLocalFile,
  savedLibraryItem,
  externalMasterMeta,
  localOverrideMeta,
  onEditMetadata,
  onClick,
}) => {
  const initialCover =
    savedLibraryItem?.coverDataUrl || getMemoryCachedCover(cacheKey) || null;
  const [coverUrl, setCoverUrl] = useState<string | null>(initialCover);
  const [embeddedXmlMeta, setEmbeddedXmlMeta] = useState<ComicMetadata | undefined>(
    () => getMemoryCachedEmbeddedMeta(cacheKey) || savedLibraryItem?.metadata
  );
  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const cardRef = useRef<HTMLDivElement>(null);

  const isCbr =
    filename.toLowerCase().endsWith('.cbr') || filename.toLowerCase().endsWith('.rar');

  useEffect(() => {
    if (savedLibraryItem?.coverDataUrl) {
      setCoverUrl(savedLibraryItem.coverDataUrl);
    }

    const memCover = getMemoryCachedCover(cacheKey);
    const memMeta = getMemoryCachedEmbeddedMeta(cacheKey);
    if (memMeta) setEmbeddedXmlMeta(memMeta);
    if (memCover) {
      setCoverUrl(memCover);
      return;
    }

    if (savedLibraryItem?.coverDataUrl) {
      return;
    }

    let cancelled = false;
    const el = cardRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry?.isIntersecting) return;

        observer.disconnect();
        setIsExtracting(true);

        loadComicCoverPreview({
          cacheKey,
          filename,
          driveFileId,
          getLocalFile,
        }).then((res) => {
          if (!cancelled) {
            if (res.coverUrl) setCoverUrl(res.coverUrl);
            if (res.embeddedMetadata) setEmbeddedXmlMeta(res.embeddedMetadata);
            setIsExtracting(false);
          }
        });
      },
      { rootMargin: '220px' }
    );

    observer.observe(el);

    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [cacheKey, filename, driveFileId, getLocalFile, savedLibraryItem?.coverDataUrl]);

  // Priority: ComicInfo.xml < external metadata.json (MASTER) < in-app user edit
  const effectiveMeta = mergeDefinedFields(
    embeddedXmlMeta,
    externalMasterMeta,
    localOverrideMeta
  );

  const { displayTitle, displaySubtitle, badgeNumber } = formatComicDisplayInfo(
    filename,
    effectiveMeta,
    subtitle
  );

  const progressPercent =
    savedLibraryItem && savedLibraryItem.totalPages > 0
      ? Math.round(((savedLibraryItem.currentPage + 1) / savedLibraryItem.totalPages) * 100)
      : 0;

  return (
    <div
      ref={cardRef}
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
      title={effectiveMeta?.summary ? `${displayTitle}\n\n${effectiveMeta.summary}` : displayTitle}
      className="w-full h-full group cursor-pointer text-left rounded-2xl bg-slate-900/75 border border-slate-800/90 hover:border-sky-500/60 overflow-hidden flex flex-col shadow-lg hover:shadow-sky-500/10 transition-all hover:-translate-y-1"
    >
      {/* 2:3 Cover Preview */}
      <div className="relative aspect-[2/3] w-full bg-slate-950 overflow-hidden">
        {coverUrl ? (
          <img
            src={coverUrl}
            alt={displayTitle}
            loading="lazy"
            className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-br from-slate-900 via-slate-950 to-slate-900">
            <div
              className={`p-3.5 rounded-2xl mb-2.5 border ${
                isExtracting
                  ? 'bg-sky-500/10 border-sky-500/30 text-sky-400 animate-pulse'
                  : 'bg-slate-900 border-slate-800 text-slate-600'
              }`}
            >
              <BookOpen className="w-8 h-8" />
            </div>
            <span className="text-[11px] text-slate-500 line-clamp-2 px-2">
              {isExtracting ? 'Borító betöltése...' : displayTitle}
            </span>
          </div>
        )}

        {/* Top-left format, Issue # & Drive badges */}
        <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5 flex-wrap max-w-[78%]">
          <span
            className={`px-2 py-0.5 rounded-md text-[10px] font-bold backdrop-blur-sm border ${
              isCbr
                ? 'bg-amber-950/85 text-amber-300 border-amber-500/30'
                : 'bg-sky-950/85 text-sky-300 border-sky-500/30'
            }`}
          >
            {isCbr ? 'CBR' : 'CBZ'}
          </span>
          {badgeNumber && (
            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-indigo-600/90 text-white backdrop-blur-sm">
              {badgeNumber}
            </span>
          )}
          {sourceBadge === 'drive' && (
            <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-black/75 text-sky-300 border border-white/10 flex items-center gap-1 backdrop-blur-sm">
              <Cloud className="w-2.5 h-2.5" />
            </span>
          )}
        </div>

        {/* Top-right Edit Metadata button */}
        {onEditMetadata && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEditMetadata(embeddedXmlMeta);
            }}
            className="absolute top-2.5 right-2.5 z-10 p-1.5 rounded-lg bg-black/75 hover:bg-sky-600 text-slate-200 hover:text-white border border-white/10 opacity-0 group-hover:opacity-100 transition"
            title="Metaadatok szerkesztése (metadata.json)"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Play hover icon */}
        <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition flex items-center justify-center pointer-events-none">
          <div className="w-11 h-11 rounded-full bg-sky-500 text-white flex items-center justify-center shadow-xl scale-90 group-hover:scale-100 transition">
            <Play className="w-5 h-5 fill-current ml-0.5" />
          </div>
        </div>

        {/* Reading progress overlay if already read in library */}
        {savedLibraryItem && (
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent p-2.5 pt-6">
            <div className="flex items-center justify-between text-[10px] text-slate-200 mb-1">
              <span>
                {savedLibraryItem.currentPage + 1}/{savedLibraryItem.totalPages}
              </span>
              <span className="font-semibold text-sky-300">{progressPercent}%</span>
            </div>
            <div className="w-full h-1 bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-sky-400 rounded-full"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Title, Summary snippet & Subtitle */}
      <div className="p-3 flex-1 flex flex-col justify-between">
        <div>
          <h3 className="text-xs sm:text-sm font-semibold text-slate-100 line-clamp-2 group-hover:text-sky-300 transition">
            {displayTitle}
          </h3>
          {effectiveMeta?.summary && (
            <p className="text-[11px] text-slate-400 line-clamp-1 mt-0.5">
              {effectiveMeta.summary}
            </p>
          )}
        </div>
        <p className="text-[11px] text-slate-500 truncate mt-1">{displaySubtitle}</p>
      </div>
    </div>
  );
};
