import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Cloud, Loader2, Pencil, Play, X } from 'lucide-react';
import {
  getMemoryCachedCover,
  getMemoryCachedEmbeddedMeta,
  loadComicCoverPreview,
} from '../utils/coverLoader';
import { ComicItem, ComicMetadata } from '../types/comic';
import { formatComicDisplayInfo, mergeDefinedFields } from '../utils/metadataParser';

export interface CoverDownloadOverlayProps {
  status?: string;
  percent?: number;
  onCancel?: () => void;
}

export const CoverDownloadOverlay: React.FC<CoverDownloadOverlayProps> = ({
  status,
  percent,
  onCancel,
}) => {
  const radius = 25;
  const circumference = 2 * Math.PI * radius;
  const hasPercent = typeof percent === 'number' && Number.isFinite(percent);
  const clampedPercent = hasPercent ? Math.max(0, Math.min(100, Math.round(percent!))) : 0;
  const dashOffset = circumference * (1 - clampedPercent / 100);

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="absolute inset-0 z-20 bg-slate-950/85 backdrop-blur-[3px] flex flex-col items-center justify-center p-3 text-center select-none cursor-default"
    >
      {/* Circular Spinner + Progress Ring */}
      <div className="relative w-16 h-16 flex items-center justify-center shrink-0">
        <svg
          className="absolute inset-0 w-full h-full animate-spin text-indigo-400/45"
          viewBox="0 0 64 64"
        >
          <circle
            cx="32"
            cy="32"
            r="29"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray="36 150"
          />
        </svg>

        <svg className="w-16 h-16 -rotate-90" viewBox="0 0 64 64">
          <circle
            cx="32"
            cy="32"
            r={radius}
            fill="none"
            stroke="rgba(148, 163, 184, 0.24)"
            strokeWidth="4.5"
          />
          {hasPercent && clampedPercent > 0 && (
            <circle
              cx="32"
              cy="32"
              r={radius}
              fill="none"
              stroke="rgb(56, 189, 248)"
              strokeWidth="4.5"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              className="transition-all duration-200"
            />
          )}
        </svg>

        <div className="absolute inset-0 flex items-center justify-center">
          {hasPercent && clampedPercent > 0 ? (
            <span className="text-xs font-bold font-mono text-white tracking-tight">
              {clampedPercent}%
            </span>
          ) : (
            <Loader2 className="w-6 h-6 text-sky-400 animate-spin" />
          )}
        </div>
      </div>

      <p className="mt-2.5 text-[11px] font-semibold text-sky-100 leading-snug line-clamp-2 px-1">
        {status || 'Letöltés...'}
      </p>

      {onCancel && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onCancel();
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
          }}
          className="mt-3 inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-95 text-white text-[11px] font-semibold shadow-lg shadow-rose-950/60 border border-rose-400/35 transition cursor-pointer"
          title="Letöltés megszakítása"
        >
          <X className="w-3.5 h-3.5" />
          <span>Megszakítás</span>
        </button>
      )}
    </div>
  );
};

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
  isDownloading?: boolean;
  downloadStatus?: string;
  downloadPercent?: number;
  isLocked?: boolean;
  onCancelDownload?: () => void;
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
  isDownloading = false,
  downloadStatus,
  downloadPercent,
  isLocked = false,
  onCancelDownload,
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

  const handleCardActivate = () => {
    if (isDownloading || isLocked) return;
    onClick();
  };

  const cardTitle = isLocked
    ? 'Másik képregény letöltése folyamatban — várd meg vagy szakítsd meg a jelenlegi letöltést.'
    : effectiveMeta?.summary
    ? `${displayTitle}\n\n${effectiveMeta.summary}`
    : displayTitle;

  return (
    <div
      ref={cardRef}
      onClick={handleCardActivate}
      role="button"
      tabIndex={isLocked ? -1 : 0}
      aria-disabled={isLocked || isDownloading}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleCardActivate();
        }
      }}
      title={cardTitle}
      className={`w-full h-full text-left rounded-2xl overflow-hidden flex flex-col transition-all ${
        isDownloading
          ? 'app-subcard !border-sky-500 dark:!border-sky-400 ring-2 ring-sky-500/35 shadow-lg cursor-default'
          : isLocked
          ? 'app-subcard opacity-45 saturate-50 cursor-not-allowed'
          : 'group cursor-pointer app-subcard hover:!border-sky-500/70 dark:hover:!border-sky-400/70 hover:shadow-xl hover:shadow-sky-500/10 hover:-translate-y-1'
      }`}
    >
      {/* 2:3 Cover Preview */}
      <div className="relative aspect-[2/3] w-full bg-slate-200/70 dark:bg-[#0f1219] overflow-hidden border-b border-slate-200/80 dark:border-[#2f374a]">
        {coverUrl ? (
          <img
            src={coverUrl}
            alt={displayTitle}
            loading="lazy"
            className={`w-full h-full object-cover transition duration-300 ${
              !isDownloading && !isLocked ? 'group-hover:scale-105' : ''
            }`}
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-br from-slate-100 via-slate-200/60 to-slate-100 dark:from-[#161b25] dark:via-[#10131b] dark:to-[#161b25]">
            <div
              className={`p-3.5 rounded-2xl mb-2.5 border ${
                isExtracting
                  ? 'bg-sky-500/10 border-sky-500/30 text-sky-600 dark:text-sky-400 animate-pulse'
                  : 'bg-white/80 dark:bg-[#202532] border-slate-300/80 dark:border-[#353d52] text-slate-400 dark:text-slate-300'
              }`}
            >
              <BookOpen className="w-8 h-8" />
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-300 line-clamp-2 px-2">
              {isExtracting ? 'Borító betöltése...' : displayTitle}
            </span>
          </div>
        )}

        {/* Top-left format, Issue # & Drive badges */}
        <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5 flex-wrap max-w-[78%]">
          <span
            className={`px-2 py-0.5 rounded-md text-[10px] font-bold backdrop-blur-md border shadow-sm ${
              isCbr
                ? 'bg-amber-950/85 text-amber-300 border-amber-500/35'
                : 'bg-indigo-950/85 text-sky-300 border-sky-500/35'
            }`}
          >
            {isCbr ? 'CBR' : 'CBZ'}
          </span>
          {badgeNumber && (
            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-indigo-600/95 text-white backdrop-blur-sm shadow-sm">
              {badgeNumber}
            </span>
          )}
          {sourceBadge === 'drive' && (
            <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-black/75 text-sky-300 border border-white/15 flex items-center gap-1 backdrop-blur-sm shadow-sm">
              <Cloud className="w-2.5 h-2.5" />
            </span>
          )}
        </div>

        {/* Top-right Edit Metadata button */}
        {onEditMetadata && !isDownloading && !isLocked && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEditMetadata(embeddedXmlMeta);
            }}
            className="absolute top-2.5 right-2.5 z-10 p-1.5 rounded-lg bg-black/75 hover:bg-indigo-600 text-slate-200 hover:text-white border border-white/15 opacity-0 group-hover:opacity-100 transition shadow"
            title="Metaadatok szerkesztése (metadata.json)"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Play hover icon */}
        {!isDownloading && !isLocked && (
          <div className="absolute inset-0 bg-black/25 opacity-0 group-hover:opacity-100 transition flex items-center justify-center pointer-events-none">
            <div className="w-11 h-11 rounded-full bg-indigo-600 text-white flex items-center justify-center shadow-xl scale-90 group-hover:scale-100 transition">
              <Play className="w-5 h-5 fill-current ml-0.5" />
            </div>
          </div>
        )}

        {/* Active Download / Extraction Circular Progress + Cancel Overlay */}
        {isDownloading && (
          <CoverDownloadOverlay
            status={downloadStatus}
            percent={downloadPercent}
            onCancel={onCancelDownload}
          />
        )}

        {/* Reading progress overlay if already read in library */}
        {savedLibraryItem && !isDownloading && (
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/65 to-transparent p-2.5 pt-6">
            <div className="flex items-center justify-between text-[10px] text-slate-200 mb-1">
              <span>
                {savedLibraryItem.currentPage + 1}/{savedLibraryItem.totalPages}
              </span>
              <span className="font-semibold text-sky-300">{progressPercent}%</span>
            </div>
            <div className="w-full h-1 bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-indigo-400 to-sky-400 rounded-full"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Title, Summary snippet & Subtitle */}
      <div className="p-3 flex-1 flex flex-col justify-between">
        <div>
          <h3 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white line-clamp-2 group-hover:text-sky-600 dark:group-hover:text-sky-300 transition">
            {displayTitle}
          </h3>
          {effectiveMeta?.summary && (
            <p className="text-[11px] text-slate-500 dark:text-slate-300 line-clamp-1 mt-0.5">
              {effectiveMeta.summary}
            </p>
          )}
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-300/90 truncate mt-1">
          {displaySubtitle}
        </p>
      </div>
    </div>
  );
};
