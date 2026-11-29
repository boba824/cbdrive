import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Maximize,
  Minimize,
  BookOpen,
  FileText,
  ScrollText,
  Grid,
  MoveVertical,
  MoveHorizontal,
  Pencil,
} from 'lucide-react';
import { ComicItem, ComicPage, FitMode, ReadingMode } from '../types/comic';

interface ComicReaderProps {
  comic: ComicItem;
  pages: ComicPage[];
  initialMode: ReadingMode;
  initialFit: FitMode;
  onPageChange: (pageIndex: number) => void;
  onModeChange: (mode: ReadingMode, fit: FitMode) => void;
  onEditMetadata?: () => void;
  onClose: () => void;
}

export const ComicReader: React.FC<ComicReaderProps> = ({
  comic,
  pages,
  initialMode,
  initialFit,
  onPageChange,
  onModeChange,
  onEditMetadata,
  onClose,
}) => {
  const [currentPage, setCurrentPage] = useState<number>(
    Math.min(Math.max(0, comic.currentPage || 0), Math.max(0, pages.length - 1))
  );
  const [readingMode, setReadingMode] = useState<ReadingMode>(
    comic.metadata?.manga === 'rtl' ? 'double-rtl' : initialMode
  );
  const [fitMode, setFitMode] = useState<FitMode>(initialFit);
  const [zoom, setZoom] = useState<number>(1);
  const [showThumbnails, setShowThumbnails] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [showControls] = useState<boolean>(true);
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const [canPan, setCanPan] = useState<boolean>(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const webtoonRefs = useRef<(HTMLImageElement | null)[]>([]);
  const panOriginRef = useRef<{
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);

  const step = readingMode === 'double-ltr' || readingMode === 'double-rtl' ? 2 : 1;

  // Check whether the viewport currently overflows (horizontally or vertically) so we show the hand cursor
  const updateCanPan = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const overflows =
      zoom > 1 ||
      el.scrollHeight > el.clientHeight + 2 ||
      el.scrollWidth > el.clientWidth + 2;
    setCanPan(overflows);
  }, [zoom]);

  useEffect(() => {
    updateCanPan();
    const el = containerRef.current;
    const inner = contentRef.current;
    if (!el) return;

    const ro = new ResizeObserver(() => updateCanPan());
    ro.observe(el);
    if (inner) ro.observe(inner);

    return () => ro.disconnect();
  }, [updateCanPan, currentPage, readingMode, fitMode, zoom]);

  // Mouse drag-to-pan handlers
  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // Ignore clicks on floating navigation buttons
    if ((e.target as HTMLElement).closest('button')) return;

    const el = containerRef.current;
    if (!el) return;

    const isScrollable =
      zoom > 1 ||
      el.scrollHeight > el.clientHeight + 2 ||
      el.scrollWidth > el.clientWidth + 2;

    if (!isScrollable) return;

    e.preventDefault();
    setIsPanning(true);
    panOriginRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
    };
  };

  useEffect(() => {
    if (!isPanning) return;

    const handleMouseMove = (e: MouseEvent) => {
      const el = containerRef.current;
      const origin = panOriginRef.current;
      if (!el || !origin) return;

      e.preventDefault();
      const dx = e.clientX - origin.startX;
      const dy = e.clientY - origin.startY;
      el.scrollLeft = origin.scrollLeft - dx;
      el.scrollTop = origin.scrollTop - dy;
    };

    const stopPanning = () => {
      setIsPanning(false);
      panOriginRef.current = null;
    };

    window.addEventListener('mousemove', handleMouseMove, { passive: false });
    window.addEventListener('mouseup', stopPanning);
    window.addEventListener('blur', stopPanning);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', stopPanning);
      window.removeEventListener('blur', stopPanning);
    };
  }, [isPanning]);

  const goToPage = useCallback(
    (target: number) => {
      const clamped = Math.max(0, Math.min(pages.length - 1, target));
      setCurrentPage(clamped);
      onPageChange(clamped);

      if (readingMode === 'webtoon') {
        webtoonRefs.current[clamped]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        containerRef.current?.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      }
    },
    [pages.length, onPageChange, readingMode]
  );

  const nextPage = useCallback(() => {
    if (currentPage + step < pages.length) {
      goToPage(currentPage + step);
    } else if (currentPage < pages.length - 1) {
      goToPage(pages.length - 1);
    }
  }, [currentPage, step, pages.length, goToPage]);

  const prevPage = useCallback(() => {
    if (currentPage - step >= 0) {
      goToPage(currentPage - step);
    } else if (currentPage > 0) {
      goToPage(0);
    }
  }, [currentPage, step, goToPage]);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  }, []);

  const cycleReadingMode = useCallback(() => {
    const modes: ReadingMode[] = ['single', 'double-ltr', 'double-rtl', 'webtoon'];
    const next = modes[(modes.indexOf(readingMode) + 1) % modes.length];
    setReadingMode(next);
    onModeChange(next, fitMode);
  }, [readingMode, fitMode, onModeChange]);

  const handleSetReadingMode = (mode: ReadingMode) => {
    setReadingMode(mode);
    onModeChange(mode, fitMode);
  };

  const handleSetFitMode = (fit: FitMode) => {
    setFitMode(fit);
    setZoom(1);
    onModeChange(readingMode, fit);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }

      if (e.key === 'Escape') {
        if (showThumbnails) {
          setShowThumbnails(false);
        } else {
          onClose();
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (readingMode === 'double-rtl') {
          prevPage();
        } else {
          nextPage();
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (readingMode === 'double-rtl') {
          nextPage();
        } else {
          prevPage();
        }
      } else if (e.key === ' ' && readingMode !== 'webtoon') {
        e.preventDefault();
        if (e.shiftKey) prevPage();
        else nextPage();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        cycleReadingMode();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoom((z) => Math.min(3, Number((z + 0.2).toFixed(2))));
      } else if (e.key === '-') {
        e.preventDefault();
        setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))));
      } else if (e.key === '0') {
        e.preventDefault();
        setZoom(1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    readingMode,
    nextPage,
    prevPage,
    onClose,
    showThumbnails,
    toggleFullscreen,
    cycleReadingMode,
  ]);

  // Track visible page in webtoon mode when scrolling
  const handleWebtoonScroll = () => {
    if (readingMode !== 'webtoon' || !containerRef.current) return;
    const scrollTop = containerRef.current.scrollTop;
    const viewportMid = scrollTop + containerRef.current.clientHeight / 2;

    for (let i = 0; i < webtoonRefs.current.length; i++) {
      const el = webtoonRefs.current[i];
      if (el) {
        const top = el.offsetTop;
        const bottom = top + el.clientHeight;
        if (viewportMid >= top && viewportMid <= bottom) {
          if (i !== currentPage) {
            setCurrentPage(i);
            onPageChange(i);
          }
          break;
        }
      }
    }
  };

  // Determine image sizing styles without CSS max-width clipping so zoomed images scroll cleanly in all directions
  const getImageFitStyle = (): React.CSSProperties => {
    if (fitMode === 'height' && readingMode !== 'webtoon') {
      return {
        height: `calc((100vh - 124px) * ${zoom})`,
        width: 'auto',
        maxWidth: 'none',
        maxHeight: 'none',
      };
    }
    if (fitMode === 'width' || readingMode === 'webtoon') {
      const baseWidth = readingMode.startsWith('double') ? 46 : 72;
      return {
        width: `${baseWidth * zoom}vw`,
        height: 'auto',
        maxWidth: 'none',
        maxHeight: 'none',
      };
    }
    return {
      width: `${zoom * 100}%`,
      height: 'auto',
      maxWidth: 'none',
      maxHeight: 'none',
    };
  };

  const renderSpreadPages = () => {
    const firstPage = pages[currentPage];
    const secondPage = currentPage + 1 < pages.length ? pages[currentPage + 1] : null;

    const displayed =
      readingMode === 'double-rtl' && secondPage
        ? [secondPage, firstPage]
        : secondPage
        ? [firstPage, secondPage]
        : [firstPage];

    return (
      <div
        ref={contentRef}
        className="min-w-full min-h-full w-max flex p-3 select-none"
      >
        <div className="m-auto flex items-start justify-center gap-2">
          {displayed.map((p) => (
            <img
              key={p.index}
              src={p.url}
              alt={p.name}
              style={getImageFitStyle()}
              onLoad={updateCanPan}
              className="block max-w-none rounded shadow-2xl select-none"
              draggable={false}
            />
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-40 bg-slate-950 flex flex-col overflow-hidden">
      {/* Top Floating Navbar */}
      <header
        className={`flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-slate-900/95 border-b border-slate-800 backdrop-blur-md z-30 transition-transform duration-200 ${
          showControls ? 'translate-y-0' : '-translate-y-full'
        }`}
      >
        {/* Left: Back & Title */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onClose}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-medium transition"
            title="Vissza a könyvtárba (ESC)"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Könyvtár</span>
          </button>

          <div className="truncate flex items-center gap-2">
            <div className="truncate">
              <h1 className="text-sm font-semibold text-white truncate max-w-[180px] sm:max-w-md">
                {comic.title}
              </h1>
              <p className="text-xs text-slate-400 truncate">
                {currentPage + 1}. oldal / {pages.length} ({comic.format})
                {comic.metadata?.writer ? ` • ${comic.metadata.writer}` : ''}
                {comic.metadata?.year ? ` (${comic.metadata.year})` : ''}
              </p>
            </div>
            {onEditMetadata && (
              <button
                type="button"
                onClick={onEditMetadata}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition shrink-0"
                title="Képregény metaadatainak szerkesztése"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Center: Reading Modes */}
        <div className="flex items-center gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
          <button
            onClick={() => handleSetReadingMode('single')}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition ${
              readingMode === 'single'
                ? 'bg-indigo-600 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
            title="Egyoldalas nézet"
          >
            <FileText className="w-3.5 h-3.5" />
            <span className="hidden md:inline">1 Oldal</span>
          </button>

          <button
            onClick={() => handleSetReadingMode('double-ltr')}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition ${
              readingMode === 'double-ltr'
                ? 'bg-indigo-600 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
            title="Kétoldalas nézet (Balról jobbra)"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span className="hidden md:inline">2 Oldal (LTR)</span>
          </button>

          <button
            onClick={() => handleSetReadingMode('double-rtl')}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition ${
              readingMode === 'double-rtl'
                ? 'bg-indigo-600 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
            title="Kétoldalas Manga nézet (Jobbról balra)"
          >
            <BookOpen className="w-3.5 h-3.5 scale-x-[-1]" />
            <span className="hidden md:inline">Manga (RTL)</span>
          </button>

          <button
            onClick={() => handleSetReadingMode('webtoon')}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition ${
              readingMode === 'webtoon'
                ? 'bg-indigo-600 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
            title="Függőleges görgetés (Webtoon)"
          >
            <ScrollText className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Webtoon</span>
          </button>
        </div>

        {/* Right: Fit, Zoom, Thumbnails, Fullscreen */}
        <div className="flex items-center gap-1.5">
          {readingMode !== 'webtoon' && (
            <div className="hidden sm:flex items-center bg-slate-950 p-1 rounded-xl border border-slate-800 mr-1">
              <button
                onClick={() => handleSetFitMode('height')}
                className={`p-1.5 rounded-lg text-xs transition ${
                  fitMode === 'height'
                    ? 'bg-slate-800 text-indigo-400'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Magassághoz igazítás"
              >
                <MoveVertical className="w-4 h-4" />
              </button>
              <button
                onClick={() => handleSetFitMode('width')}
                className={`p-1.5 rounded-lg text-xs transition ${
                  fitMode === 'width'
                    ? 'bg-slate-800 text-indigo-400'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Szélességhez igazítás"
              >
                <MoveHorizontal className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="flex items-center bg-slate-950 p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white transition"
              title="Kicsinyítés (-)"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="px-2 text-xs font-mono text-slate-300">
              {Math.round(zoom * 100)}%
            </span>
            <button
              onClick={() => setZoom((z) => Math.min(3, Number((z + 0.15).toFixed(2))))}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white transition"
              title="Nagyítás (+)"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            {zoom !== 1 && (
              <button
                onClick={() => setZoom(1)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white transition"
                title="Alaphelyzet (100%)"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            onClick={() => setShowThumbnails((s) => !s)}
            className={`p-2 rounded-xl border transition ${
              showThumbnails
                ? 'bg-indigo-600 border-indigo-500 text-white'
                : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
            }`}
            title="Oldalak áttekintése"
          >
            <Grid className="w-4 h-4" />
          </button>

          <button
            onClick={toggleFullscreen}
            className="p-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-300 hover:text-white transition"
            title="Teljes képernyő (F)"
          >
            {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Scrollable & Drag-Pannable Viewport */}
      <div
        ref={containerRef}
        onScroll={handleWebtoonScroll}
        onMouseDown={handleMouseDown}
        className={`relative flex-1 overflow-auto bg-slate-950 ${
          isPanning ? 'cursor-grabbing select-none' : canPan ? 'cursor-grab' : ''
        }`}
      >
        {readingMode === 'webtoon' ? (
          <div
            ref={contentRef}
            className="min-w-full w-max flex flex-col py-4 space-y-1 select-none"
          >
            {pages.map((p, idx) => (
              <img
                key={p.index}
                ref={(el) => {
                  webtoonRefs.current[idx] = el;
                }}
                src={p.url}
                alt={p.name}
                style={getImageFitStyle()}
                onLoad={updateCanPan}
                loading="lazy"
                className="mx-auto block max-w-none shadow-xl select-none"
                draggable={false}
              />
            ))}
          </div>
        ) : readingMode === 'single' ? (
          <div
            ref={contentRef}
            className="min-w-full min-h-full w-max flex p-3 select-none"
          >
            <img
              src={pages[currentPage]?.url}
              alt={pages[currentPage]?.name}
              style={getImageFitStyle()}
              onLoad={updateCanPan}
              className="m-auto block max-w-none rounded shadow-2xl select-none"
              draggable={false}
            />
          </div>
        ) : (
          renderSpreadPages()
        )}

        {/* Click zones for Left / Right paging in non-webtoon mode */}
        {readingMode !== 'webtoon' && (
          <>
            <button
              type="button"
              onClick={readingMode === 'double-rtl' ? nextPage : prevPage}
              disabled={
                readingMode === 'double-rtl'
                  ? currentPage >= pages.length - 1
                  : currentPage <= 0
              }
              className="fixed left-2 top-1/2 -translate-y-1/2 z-20 p-3 rounded-full bg-slate-900/70 hover:bg-indigo-600/90 text-white border border-slate-700/60 backdrop-blur opacity-60 hover:opacity-100 disabled:opacity-0 transition cursor-pointer"
              title={readingMode === 'double-rtl' ? 'Következő oldal' : 'Előző oldal'}
            >
              <ChevronLeft className="w-6 h-6" />
            </button>

            <button
              type="button"
              onClick={readingMode === 'double-rtl' ? prevPage : nextPage}
              disabled={
                readingMode === 'double-rtl'
                  ? currentPage <= 0
                  : currentPage >= pages.length - 1
              }
              className="fixed right-2 top-1/2 -translate-y-1/2 z-20 p-3 rounded-full bg-slate-900/70 hover:bg-indigo-600/90 text-white border border-slate-700/60 backdrop-blur opacity-60 hover:opacity-100 disabled:opacity-0 transition cursor-pointer"
              title={readingMode === 'double-rtl' ? 'Előző oldal' : 'Következő oldal'}
            >
              <ChevronRight className="w-6 h-6" />
            </button>
          </>
        )}
      </div>

      {/* Thumbnail Drawer Overlay */}
      {showThumbnails && (
        <div className="fixed inset-x-0 bottom-14 z-30 bg-slate-900/95 border-t border-slate-800 backdrop-blur-md p-4 max-h-64 overflow-y-auto">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Oldalak gyorsválasztója ({pages.length} oldal)
            </h3>
            <button
              onClick={() => setShowThumbnails(false)}
              className="text-xs text-indigo-400 hover:underline"
            >
              Bezárás
            </button>
          </div>
          <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-12 gap-3">
            {pages.map((p, idx) => (
              <button
                key={p.index}
                onClick={() => {
                  goToPage(idx);
                  setShowThumbnails(false);
                }}
                className={`group relative rounded-lg overflow-hidden border-2 transition ${
                  idx === currentPage
                    ? 'border-indigo-500 ring-2 ring-indigo-500/40'
                    : 'border-slate-800 hover:border-slate-600'
                }`}
              >
                <img
                  src={p.url}
                  alt={p.name}
                  loading="lazy"
                  className="w-full h-24 object-cover bg-slate-950"
                />
                <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-bold text-white">
                  {idx + 1}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Bottom Scrubber Bar */}
      <footer className="px-6 py-2.5 bg-slate-900/95 border-t border-slate-800 flex items-center gap-4 z-30">
        <span className="text-xs font-mono text-slate-400 w-16 text-right">
          {currentPage + 1} / {pages.length}
        </span>

        <input
          type="range"
          min={0}
          max={Math.max(0, pages.length - 1)}
          value={currentPage}
          onChange={(e) => goToPage(Number(e.target.value))}
          className="flex-1 accent-indigo-500 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
        />

        <span className="text-xs text-slate-400 hidden sm:inline truncate max-w-[200px]">
          {pages[currentPage]?.name}
        </span>
      </footer>
    </div>
  );
};
