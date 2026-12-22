import React, { useRef, useState } from 'react';
import { formatClock } from './subtitleUtils';

interface ProgressBarProps {
  currentTime: number;
  duration: number;
  buffered: number;
  onSeek: (time: number) => void;
  navSection?: string;
}

export const ProgressBar: React.FC<ProgressBarProps> = ({
  currentTime,
  duration,
  buffered,
  onSeek,
  navSection = 'player-controls',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const [dragTime, setDragTime] = useState<number | null>(null);
  const [hoverTime, setHoverTime] = useState<number | null>(null);

  const safeDuration = duration > 0 && isFinite(duration) ? duration : 1;
  const displayTime = dragTime !== null ? dragTime : currentTime;
  const currentPercent = Math.min(100, Math.max(0, (displayTime / safeDuration) * 100));
  const bufferedPercent = Math.min(100, Math.max(0, (buffered / safeDuration) * 100));
  const previewTime = hoverTime !== null ? hoverTime : dragTime;

  const timeFromEvent = (clientX: number): number => {
    const rect = containerRef.current!.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * safeDuration;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!containerRef.current || duration <= 0) return;
    e.stopPropagation();
    try {
      containerRef.current.setPointerCapture(e.pointerId);
    } catch {}
    draggingRef.current = true;
    const t = timeFromEvent(e.clientX);
    setDragTime(t);
    setHoverTime(t);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!containerRef.current || duration <= 0) return;
    const t = timeFromEvent(e.clientX);
    setHoverTime(t);
    if (draggingRef.current) setDragTime(t);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!containerRef.current) return;
    try {
      containerRef.current.releasePointerCapture(e.pointerId);
    } catch {}
    if (draggingRef.current) {
      draggingRef.current = false;
      const t = dragTime !== null ? dragTime : timeFromEvent(e.clientX);
      setDragTime(null);
      onSeek(t);
    }
    if (e.pointerType !== 'mouse') setHoverTime(null);
  };

  const handlePointerCancel = () => {
    draggingRef.current = false;
    setDragTime(null);
    setHoverTime(null);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (duration <= 0) return;
    let handled = true;
    if (e.key === 'ArrowLeft') {
      onSeek(Math.max(0, currentTime - 10));
    } else if (e.key === 'ArrowRight') {
      onSeek(Math.min(safeDuration, currentTime + 10));
    } else if (e.key === 'Home') {
      onSeek(0);
    } else if (e.key === 'End') {
      onSeek(Math.max(0, safeDuration - 1));
    } else if (e.key === 'Enter' || e.key === ' ') {
      onSeek(displayTime);
    } else {
      handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  return (
    <div
      ref={containerRef}
      role="slider"
      tabIndex={0}
      aria-label="Video progress"
      aria-valuemin={0}
      aria-valuemax={Math.round(safeDuration)}
      aria-valuenow={Math.round(displayTime)}
      data-focusable="true"
      data-nav-section={navSection}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onPointerLeave={() => {
        if (!draggingRef.current) setHoverTime(null);
      }}
      onKeyDown={handleKeyDown}
      onClick={(e) => e.stopPropagation()}
      className="relative w-full h-9 flex items-center cursor-pointer group focus:outline-none touch-none select-none"
    >
      {/* Time tooltip */}
      {previewTime !== null && duration > 0 && (
        <div
          className="absolute -top-3 -translate-x-1/2 px-2 py-1 bg-black/90 text-white text-[11px] font-mono font-semibold rounded-lg border border-white/15 pointer-events-none whitespace-nowrap shadow-lg z-10"
          style={{
            left: `${Math.min(97, Math.max(3, (previewTime / safeDuration) * 100))}%`,
          }}
        >
          {formatClock(previewTime)}
        </div>
      )}

      {/* Rail */}
      <div className="relative w-full rounded-full pointer-events-none">
        <div className="w-full h-1 sm:h-1.5 group-hover:h-2 bg-white/20 rounded-full overflow-hidden transition-all duration-200">
          {/* Buffered range */}
          <div
            className="h-full bg-white/35 rounded-full"
            style={{ width: `${bufferedPercent}%` }}
          />
        </div>

        {/* Played fill */}
        <div
          className="absolute top-1/2 -translate-y-1/2 left-0 h-1 sm:h-1.5 group-hover:h-2 bg-vega-ctaPrimary rounded-full"
          style={{ width: `${currentPercent}%` }}
        />

        {/* Scrubber thumb */}
        <div
          className={`absolute top-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_10px_rgba(255,255,255,0.7)] border-2 border-black/30 transition-transform duration-150 ${
            dragTime !== null
              ? 'w-5 h-5 scale-110'
              : 'w-4 h-4 scale-0 group-hover:scale-100 group-focus:scale-100'
          }`}
          style={{ left: `calc(${currentPercent}% - ${dragTime !== null ? 10 : 8}px)` }}
        />
      </div>
    </div>
  );
};
