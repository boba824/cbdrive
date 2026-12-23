import React, { useRef, useState, useEffect, useCallback } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface HorizontalComicShelfProps {
  title: React.ReactNode;
  itemCount: number;
  headerRight?: React.ReactNode;
  children: React.ReactNode[];
}

export const HorizontalComicShelf: React.FC<HorizontalComicShelfProps> = ({
  title,
  itemCount,
  headerRight,
  children,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateScrollState();
    const el = scrollRef.current;
    if (!el) return;

    const ro = new ResizeObserver(() => updateScrollState());
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateScrollState, itemCount]);

  const scrollByViewport = (direction: 'left' | 'right') => {
    const el = scrollRef.current;
    if (!el) return;
    const delta = el.clientWidth;
    el.scrollBy({
      left: direction === 'left' ? -delta : delta,
      behavior: 'smooth',
    });
  };

  return (
    <div className="space-y-2.5">
      {/* Shelf Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">{title}</div>

        <div className="flex items-center gap-2 shrink-0">
          {headerRight}
          {(canScrollLeft || canScrollRight) && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => scrollByViewport('left')}
                disabled={!canScrollLeft}
                className="p-1.5 rounded-lg app-subcard hover:bg-slate-200 dark:hover:bg-[#282f40] text-slate-700 dark:text-slate-100 disabled:opacity-30 disabled:pointer-events-none transition"
                title="Előző 5 elem"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => scrollByViewport('right')}
                disabled={!canScrollRight}
                className="p-1.5 rounded-lg app-subcard hover:bg-slate-200 dark:hover:bg-[#282f40] text-slate-700 dark:text-slate-100 disabled:opacity-30 disabled:pointer-events-none transition"
                title="Következő 5 elem"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 5-Item Horizontal Row + Horizontal Scrollbar Directly Underneath */}
      <div
        ref={scrollRef}
        onScroll={updateScrollState}
        className="comic-shelf-scroll flex gap-4 overflow-x-auto pb-3.5 pt-1 snap-x snap-mandatory"
      >
        {React.Children.map(children, (child) => (
          <div className="shrink-0 snap-start w-[calc((100%-1rem)/2)] sm:w-[calc((100%-2rem)/3)] md:w-[calc((100%-3rem)/4)] lg:w-[calc((100%-4rem)/5)] flex">
            {child}
          </div>
        ))}
      </div>
    </div>
  );
};
