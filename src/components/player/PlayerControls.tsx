import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Sliders,
  Server,
  PictureInPicture2,
  Lock,
  Scaling,
  ListVideo,
  Zap,
  Languages,
  Captions,
  Gauge,
  Activity,
  MoreHorizontal,
  Check,
  Upload,
  Plus,
  Minus,
  Sparkles,
  Waves,
  Keyboard,
  ExternalLink,
  Copy,
  ChevronLeft,
  Film,
  Monitor,
  Layers,
  Search,
  RefreshCw,
} from 'lucide-react';
import { ProgressBar } from './ProgressBar';
import { Stream } from '../../lib/providers/types';
import {
  PlayerSheet,
  SheetOption,
  SheetToggle,
  SheetSlider,
  SheetDivider,
} from './PlayerSheet';
import { AspectRatioMode, SubtitleStyle } from './playerPrefs';
import { formatClock } from './subtitleUtils';

export type { AspectRatioMode } from './playerPrefs';

export type PlayerMenu =
  | 'quality'
  | 'speed'
  | 'audio'
  | 'subs'
  | 'servers'
  | 'episodes'
  | 'more'
  | 'shortcuts'
  | null;

export interface EpisodeItem {
  title: string;
  link: string;
}

export interface QualityOption {
  index: number; // -1 for auto
  label: string;
  shortLabel?: string;
  height?: number;
  bitrate?: number;
}

export interface AudioTrackOption {
  id: number;
  name: string;
  lang?: string;
}

export interface SubtitleOption {
  id: string;
  label: string;
  lang?: string;
  source: 'hls' | 'ext' | 'local' | 'native';
}

interface PlayerControlsProps {
  title: string;
  subtitle?: string;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  buffered: number;
  volume: number;
  isMuted: boolean;
  isFullscreen: boolean;
  isLocked: boolean;
  isBuffering?: boolean;
  aspectRatio: AspectRatioMode;
  imaxMode: boolean;
  loudnessOn: boolean;
  showStats: boolean;
  playbackSpeed: number;
  skipDuration: number;
  qualities: QualityOption[];
  currentQuality: number; // -1 auto
  activeQualityShort?: string;
  is4K?: boolean;
  audioTracks: AudioTrackOption[];
  currentAudioTrack: number;
  subtitleOptions: SubtitleOption[];
  currentSubtitleId: string; // 'off' or option id
  subtitleStyle: SubtitleStyle;
  subtitleOffset: number;
  streams: Stream[];
  currentStreamIndex: number;
  streamRoutingMode: 'auto' | 'direct' | 'proxy';
  isVisible: boolean;
  activeMenu: PlayerMenu;
  episodes: EpisodeItem[];
  currentEpisodeLink?: string;
  hasNextEpisode?: boolean;
  onMenuChange: (menu: PlayerMenu) => void;
  onPlayPause: () => void;
  onSeek: (time: number) => void;
  onSkip: (delta: number) => void;
  onVolumeChange: (vol: number) => void;
  onToggleMute: () => void;
  onToggleFullscreen: () => void;
  onTogglePiP: () => void;
  onToggleLock: () => void;
  onToggleRoutingMode: () => void;
  onCycleAspectRatio: () => void;
  onSetAspectRatio: (mode: AspectRatioMode) => void;
  onSpeedChange: (speed: number) => void;
  onQualitySelect: (index: number) => void;
  onAudioSelect: (id: number) => void;
  onStreamSelect: (index: number) => void;
  onEpisodeSelect?: (ep: EpisodeItem) => void;
  onPlayNext?: () => void;
  onSubtitleSelect: (id: string) => void;
  onUploadSubtitle: (file: File) => void;
  onSubtitleStyleChange: (patch: Partial<SubtitleStyle>) => void;
  onSubtitleOffsetChange: (value: number) => void;
  onToggleImax: () => void;
  onToggleLoudness: () => void;
  onToggleStats: () => void;
  onBack: () => void;
}

const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
const SUBTITLE_COLORS = ['#ffffff', '#ffe066', '#7dd3fc', '#86efac', '#f9a8d4'];

const SHORTCUTS: Array<[string, string]> = [
  ['Space / K', 'Play / Pause'],
  ['← / J', 'Seek backward'],
  ['→ / L', 'Seek forward'],
  ['↑ / ↓', 'Volume up / down'],
  ['M', 'Mute / Unmute'],
  ['F', 'Fullscreen'],
  ['P', 'Picture-in-Picture'],
  ['C', 'Captions on / off'],
  ['S', 'Nerds stats'],
  ['I', 'IMAX mode'],
  ['N', 'Next episode'],
  ['0 – 9', 'Jump to 0% – 90%'],
  ['Home / End', 'Jump to start / end'],
  [', / .', 'Speed down / up'],
  ['Hold / Long-press', '2× speed'],
  ['Double tap sides', 'Skip ±10s'],
  ['Esc', 'Close menu / exit'],
];

export const PlayerControls: React.FC<PlayerControlsProps> = (props) => {
  const {
    title,
    subtitle,
    isPlaying,
    currentTime,
    duration,
    buffered,
    volume,
    isMuted,
    isFullscreen,
    isLocked,
    aspectRatio,
    imaxMode,
    loudnessOn,
    showStats,
    playbackSpeed,
    skipDuration,
    qualities,
    currentQuality,
    activeQualityShort,
    is4K,
    audioTracks,
    currentAudioTrack,
    subtitleOptions,
    currentSubtitleId,
    subtitleStyle,
    subtitleOffset,
    streams,
    currentStreamIndex,
    streamRoutingMode,
    isVisible,
    activeMenu,
    episodes,
    currentEpisodeLink,
    hasNextEpisode,
    onMenuChange,
    onPlayPause,
    onSeek,
    onSkip,
    onVolumeChange,
    onToggleMute,
    onToggleFullscreen,
    onTogglePiP,
    onToggleLock,
    onToggleRoutingMode,
    onCycleAspectRatio,
    onSetAspectRatio,
    onSpeedChange,
    onQualitySelect,
    onAudioSelect,
    onStreamSelect,
    onEpisodeSelect,
    onPlayNext,
    onSubtitleSelect,
    onUploadSubtitle,
    onSubtitleStyleChange,
    onSubtitleOffsetChange,
    onToggleImax,
    onToggleLoudness,
    onToggleStats,
    onBack,
  } = props;

  const [episodeQuery, setEpisodeQuery] = useState('');
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeStream = streams[currentStreamIndex] || streams[0];
  const hasPrevEp = useMemo(() => {
    if (!currentEpisodeLink) return false;
    const idx = episodes.findIndex((e) => e.link === currentEpisodeLink);
    return idx > 0;
  }, [episodes, currentEpisodeLink]);

  const toggleMenu = (menu: PlayerMenu) => {
    onMenuChange(activeMenu === menu ? null : menu);
  };

  const closeMenu = () => {
    setEpisodeQuery('');
    onMenuChange(null);
  };

  const selectAndClose = (fn: () => void) => {
    fn();
    closeMenu();
  };

  const getAspectLabel = (mode: AspectRatioMode) =>
    mode === 'cover' ? 'Crop' : mode === 'fill' ? 'Stretch' : 'Fit';

  const filteredEpisodes = useMemo(() => {
    const q = episodeQuery.trim().toLowerCase();
    if (!q) return episodes;
    return episodes.filter((ep) => (ep.title || '').toLowerCase().includes(q));
  }, [episodes, episodeQuery]);

  const currentAudio = audioTracks.find((a) => a.id === currentAudioTrack);
  const currentSubtitle = subtitleOptions.find((s) => s.id === currentSubtitleId);
  const currentQualityOption = qualities.find((q) => q.index === currentQuality);
  const qualityButtonLabel =
    currentQuality === -1
      ? activeQualityShort
        ? `Auto · ${activeQualityShort}`
        : 'Auto'
      : currentQualityOption?.shortLabel || currentQualityOption?.label || 'Quality';

  const routingLabel =
    streamRoutingMode === 'auto' ? 'Auto Route' : streamRoutingMode === 'direct' ? 'Direct CDN' : 'Edge Proxy';
  const routingDot =
    streamRoutingMode === 'auto'
      ? 'bg-sky-400'
      : streamRoutingMode === 'direct'
      ? 'bg-emerald-400'
      : 'bg-amber-400';

  const streamLink = activeStream?.link || '';
  const isHttpLink = streamLink.startsWith('http://') || streamLink.startsWith('https://');

  const handleCopy = async () => {
    if (!streamLink) return;
    try {
      await navigator.clipboard.writeText(streamLink);
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = streamLink;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {}
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  if (isLocked) return null;

  const iconBtn =
    'p-2 rounded-full bg-black/45 hover:bg-white/20 text-white backdrop-blur-md transition-colors flex-shrink-0';
  const pillBtn =
    'flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-[11px] sm:text-xs font-semibold backdrop-blur-md transition-colors flex-shrink-0';

  return (
    <div
      className={`absolute inset-0 z-30 flex flex-col justify-between p-3 sm:p-6 transition-opacity duration-300 select-none bg-gradient-to-t from-black/95 via-black/20 to-black/80 ${
        isVisible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
      }`}
      data-nav-section="player-overlay"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget && activeMenu) closeMenu();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {/* Top bar */}
      <div className="flex items-start justify-between gap-2 w-full">
        <div className="flex items-start gap-2.5 sm:gap-3 min-w-0 flex-1">
          <button
            type="button"
            aria-label="Back"
            data-focusable="true"
            data-nav-section="player-top"
            onClick={onBack}
            className={`${iconBtn} mt-0.5`}
          >
            <ArrowLeft className="w-4.5 h-4.5 sm:w-5 sm:h-5" style={{ width: 20, height: 20 }} />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="text-sm sm:text-lg font-bold text-white truncate drop-shadow max-w-[55vw] sm:max-w-xl">
              {title}
            </h1>
            <div className="flex items-center flex-wrap gap-1.5 mt-1">
              {subtitle && (
                <span className="text-[11px] sm:text-xs text-white/70 font-medium truncate max-w-[46vw]">
                  {subtitle}
                </span>
              )}
              {is4K && (
                <span className="text-[9px] sm:text-[10px] font-extrabold tracking-wider px-1.5 py-0.5 rounded-md bg-amber-400/20 text-amber-300 border border-amber-400/40 leading-none">
                  4K UHD
                </span>
              )}
              {imaxMode && (
                <span className="text-[9px] sm:text-[10px] font-extrabold tracking-wider px-1.5 py-0.5 rounded-md bg-fuchsia-400/20 text-fuchsia-300 border border-fuchsia-400/40 leading-none">
                  IMAX
                </span>
              )}
              {loudnessOn && (
                <span className="text-[9px] sm:text-[10px] font-extrabold tracking-wider px-1.5 py-0.5 rounded-md bg-emerald-400/20 text-emerald-300 border border-emerald-400/40 leading-none">
                  LOUDNESS
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
          <button
            type="button"
            data-focusable="true"
            data-nav-section="player-top"
            onClick={onToggleRoutingMode}
            title="Stream routing: Auto (fallback) / Direct CDN / Edge Proxy"
            className={`${pillBtn} bg-black/50 hover:bg-white/20 text-white border border-white/10`}
          >
            <span className={`w-2 h-2 rounded-full ${routingDot}`} />
            <Zap className="w-3.5 h-3.5 hidden sm:block" />
            <span className="hidden xs:inline sm:inline">{routingLabel}</span>
          </button>

          <button
            type="button"
            aria-label="Nerds stats"
            data-focusable="true"
            data-nav-section="player-top"
            onClick={onToggleStats}
            title="Nerds stats (S)"
            className={`${iconBtn} ${showStats ? '!bg-vega-ctaPrimary !text-black' : ''}`}
          >
            <Activity className="w-4 h-4" />
          </button>

          {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
            <button
              type="button"
              aria-label="Picture-in-Picture"
              data-focusable="true"
              data-nav-section="player-top"
              onClick={onTogglePiP}
              title="Picture-in-Picture (P)"
              className={iconBtn}
            >
              <PictureInPicture2 className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            aria-label="Lock screen"
            data-focusable="true"
            data-nav-section="player-top"
            onClick={onToggleLock}
            title="Lock screen"
            className={iconBtn}
          >
            <Lock className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Center controls */}
      <div className="flex items-center justify-center gap-8 sm:gap-16">
        <button
          type="button"
          aria-label={`Skip backward ${skipDuration} seconds`}
          data-focusable="true"
          data-nav-section="player-center"
          onClick={(e) => {
            e.stopPropagation();
            onSkip(-skipDuration);
          }}
          className="relative p-3.5 sm:p-5 rounded-full bg-black/50 hover:bg-white/20 text-white/90 hover:text-white backdrop-blur-md transition-all active:scale-90"
        >
          <RotateCcw className="w-6 h-6 sm:w-8 sm:h-8" />
          <span className="absolute inset-0 flex items-center justify-center text-[9px] sm:text-[10px] font-bold pt-0.5">
            {skipDuration}
          </span>
        </button>

        <button
          type="button"
          aria-label={isPlaying ? 'Pause' : 'Play'}
          data-focusable="true"
          data-nav-section="player-center"
          onClick={(e) => {
            e.stopPropagation();
            onPlayPause();
          }}
          className="p-4 sm:p-6 rounded-full bg-vega-ctaPrimary text-vega-ctaText shadow-2xl hover:scale-105 active:scale-95 transition-all"
        >
          {isPlaying ? (
            <Pause className="w-8 h-8 sm:w-10 sm:h-10 fill-current" />
          ) : (
            <Play className="w-8 h-8 sm:w-10 sm:h-10 fill-current ml-1" />
          )}
        </button>

        <button
          type="button"
          aria-label={`Skip forward ${skipDuration} seconds`}
          data-focusable="true"
          data-nav-section="player-center"
          onClick={(e) => {
            e.stopPropagation();
            onSkip(skipDuration);
          }}
          className="relative p-3.5 sm:p-5 rounded-full bg-black/50 hover:bg-white/20 text-white/90 hover:text-white backdrop-blur-md transition-all active:scale-90"
        >
          <RotateCw className="w-6 h-6 sm:w-8 sm:h-8" />
          <span className="absolute inset-0 flex items-center justify-center text-[9px] sm:text-[10px] font-bold pt-0.5">
            {skipDuration}
          </span>
        </button>
      </div>

      {/* Bottom controls */}
      <div className="w-full space-y-1">
        <ProgressBar
          currentTime={currentTime}
          duration={duration}
          buffered={buffered}
          onSeek={onSeek}
        />

        <div className="flex items-end justify-between gap-x-2 gap-y-1.5 text-white text-xs sm:text-sm font-medium">
          {/* Left: compact play, time, volume */}
          <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0">
            <button
              type="button"
              aria-label={isPlaying ? 'Pause' : 'Play'}
              onClick={(e) => {
                e.stopPropagation();
                onPlayPause();
              }}
              className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 sm:hidden"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current" />
              )}
            </button>

            <span className="font-mono text-[11px] sm:text-xs text-white/60 whitespace-nowrap">
              <span className="text-white font-semibold">{formatClock(currentTime)}</span>
              <span className="hidden sm:inline">
                {' / '}
                {duration > 0 && isFinite(duration) ? formatClock(duration) : 'Live'}
              </span>
            </span>

            <div className="flex items-center gap-1.5 group/vol">
              <button
                type="button"
                aria-label={isMuted ? 'Unmute' : 'Mute'}
                data-focusable="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleMute();
                }}
                className="p-1.5 rounded-full hover:bg-white/10 transition-colors"
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="w-4 h-4 text-white/60" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <input
                type="range"
                aria-label="Volume"
                min="0"
                max="1"
                step="0.02"
                value={isMuted ? 0 : volume}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
                className="hidden sm:block w-20 h-1 accent-vega-ctaPrimary cursor-pointer"
              />
              <span className="hidden md:inline text-[10px] font-mono text-white/50 w-8">
                {Math.round((isMuted ? 0 : volume) * 100)}%
              </span>
            </div>
          </div>

          {/* Right: feature pills */}
          <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 min-w-0 flex-1 justify-end">
            <button
              type="button"
              data-focusable="true"
              data-nav-section="player-bottom"
              onClick={(e) => {
                e.stopPropagation();
                toggleMenu('subs');
              }}
              title="Subtitles / CC (C)"
              className={`${pillBtn} bg-black/50 hover:bg-white/20 ${
                currentSubtitleId !== 'off'
                  ? 'text-vega-ctaPrimary border border-vega-ctaPrimary/50'
                  : 'text-white border border-transparent'
              }`}
            >
              <Captions className="w-4 h-4" />
              <span>{currentSubtitle ? (currentSubtitle.lang || 'CC').toUpperCase() : 'CC'}</span>
            </button>

            {audioTracks.length > 1 && (
              <button
                type="button"
                data-focusable="true"
                data-nav-section="player-bottom"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleMenu('audio');
                }}
                title="Audio track"
                className={`${pillBtn} bg-black/50 hover:bg-white/20 text-white border border-transparent`}
              >
                <Languages className="w-4 h-4 text-vega-ctaPrimary" />
                <span className="max-w-[70px] truncate hidden sm:inline">
                  {currentAudio?.name || 'Audio'}
                </span>
              </button>
            )}

            {qualities.length > 0 && (
              <button
                type="button"
                data-focusable="true"
                data-nav-section="player-bottom"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleMenu('quality');
                }}
                title="Video quality"
                className={`${pillBtn} bg-black/50 hover:bg-white/20 text-white border border-transparent`}
              >
                <Sliders className="w-3.5 h-3.5 text-vega-ctaPrimary" />
                <span className="max-w-[110px] truncate">{qualityButtonLabel}</span>
              </button>
            )}

            <button
              type="button"
              data-focusable="true"
              data-nav-section="player-bottom"
              onClick={(e) => {
                e.stopPropagation();
                toggleMenu('speed');
              }}
              title="Playback speed"
              className={`${pillBtn} bg-black/50 hover:bg-white/20 text-white border border-transparent`}
            >
              <Gauge className="w-4 h-4" />
              <span>{playbackSpeed}x</span>
            </button>

            {episodes.length > 0 && (
              <button
                type="button"
                data-focusable="true"
                data-nav-section="player-bottom"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleMenu('episodes');
                }}
                title="Episodes"
                className={`${pillBtn} bg-black/50 hover:bg-white/20 text-white border border-transparent`}
              >
                <ListVideo className="w-4 h-4 text-vega-ctaPrimary" />
                <span className="hidden md:inline">Episodes</span>
                <span className="text-[10px] text-white/50">{episodes.length}</span>
              </button>
            )}

            {streams.length > 1 && (
              <button
                type="button"
                data-focusable="true"
                data-nav-section="player-bottom"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleMenu('servers');
                }}
                title="Stream servers"
                className={`${pillBtn} bg-black/50 hover:bg-white/20 text-white border border-transparent`}
              >
                <Server className="w-4 h-4 text-vega-ctaPrimary" />
                <span className="max-w-[90px] truncate hidden sm:inline">
                  {activeStream?.server || `Server ${currentStreamIndex + 1}`}
                </span>
              </button>
            )}

            <button
              type="button"
              data-focusable="true"
              data-nav-section="player-bottom"
              onClick={(e) => {
                e.stopPropagation();
                onCycleAspectRatio();
              }}
              title={`Screen fit: ${getAspectLabel(aspectRatio)} (tap to cycle)`}
              className={`${pillBtn} bg-black/50 hover:bg-white/20 text-white border border-transparent`}
            >
              <Scaling className="w-4 h-4" />
              <span className="hidden sm:inline">{getAspectLabel(aspectRatio)}</span>
            </button>

            <button
              type="button"
              data-focusable="true"
              data-nav-section="player-bottom"
              onClick={(e) => {
                e.stopPropagation();
                onToggleImax();
              }}
              title="IMAX enhanced mode"
              className={`${pillBtn} !hidden sm:!inline-flex ${
                imaxMode
                  ? 'bg-fuchsia-500/25 text-fuchsia-200 border border-fuchsia-400/50'
                  : 'bg-black/50 hover:bg-white/20 text-white border border-transparent'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span className="hidden md:inline">IMAX</span>
            </button>

            <button
              type="button"
              aria-label="More options"
              data-focusable="true"
              data-nav-section="player-bottom"
              onClick={(e) => {
                e.stopPropagation();
                toggleMenu('more');
              }}
              title="More"
              className={`${iconBtn} ${activeMenu === 'more' ? '!bg-white/25' : ''}`}
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            <button
              type="button"
              aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
              data-focusable="true"
              data-nav-section="player-bottom"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFullscreen();
              }}
              title={isFullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)'}
              className={iconBtn}
            >
              {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>

      {/* ------------------------------ Sheets ------------------------------ */}
      {activeMenu === 'quality' && (
        <PlayerSheet
          title="Video Quality"
          icon={<Sliders className="w-4 h-4 text-vega-ctaPrimary" />}
          onClose={closeMenu}
        >
          <SheetOption
            label="Auto"
            sub="Adaptive bitrate (ABR) — switches with bandwidth"
            badge={activeQualityShort ? `Now: ${activeQualityShort}` : undefined}
            active={currentQuality === -1}
            onSelect={() => selectAndClose(() => onQualitySelect(-1))}
          />
          <SheetDivider label="Manual quality" />
          {qualities
            .filter((q) => q.index !== -1)
            .sort((a, b) => (b.height || 0) - (a.height || 0) || (b.bitrate || 0) - (a.bitrate || 0))
            .map((q) => (
              <SheetOption
                key={q.index}
                label={q.label}
                active={currentQuality === q.index}
                badge={
                  (q.height || 0) >= 2160
                    ? '4K UHD'
                    : (q.height || 0) >= 1440
                    ? '2K QHD'
                    : (q.height || 0) >= 1080
                    ? 'FHD'
                    : undefined
                }
                badgeTone={(q.height || 0) >= 2160 ? 'gold' : (q.height || 0) >= 1440 ? 'blue' : 'primary'}
                sub={
                  q.bitrate
                    ? `${(q.bitrate / 1_000_000).toFixed(2)} Mbps${
                        q.index === currentQuality ? ' · locked' : ''
                      }`
                    : q.index === currentQuality
                    ? 'locked'
                    : undefined
                }
                onSelect={() => selectAndClose(() => onQualitySelect(q.index))}
              />
            ))}
          {qualities.length <= 1 && (
            <p className="px-3 py-4 text-xs text-white/50">
              This stream exposes a single quality level.
            </p>
          )}
          <p className="px-3 pt-3 pb-1 text-[10px] text-white/40 leading-relaxed">
            Tip: 4K/2160p levels require an HLS or MP4 source with HEVC/AV1/H.264 support. MKV files
            can be opened in an external player from the More menu.
          </p>
        </PlayerSheet>
      )}

      {activeMenu === 'speed' && (
        <PlayerSheet
          title="Playback Speed"
          icon={<Gauge className="w-4 h-4 text-vega-ctaPrimary" />}
          onClose={closeMenu}
        >
          {SPEED_OPTIONS.map((s) => (
            <SheetOption
              key={s}
              label={s === 1 ? '1x · Normal' : `${s}x`}
              active={Math.abs(playbackSpeed - s) < 0.01}
              sub={s === 2 ? 'Faster' : s === 0.5 ? 'Half speed' : undefined}
              onSelect={() => selectAndClose(() => onSpeedChange(s))}
            />
          ))}
        </PlayerSheet>
      )}

      {activeMenu === 'audio' && (
        <PlayerSheet
          title="Audio Tracks"
          icon={<Languages className="w-4 h-4 text-vega-ctaPrimary" />}
          onClose={closeMenu}
        >
          {audioTracks.length === 0 ? (
            <p className="px-3 py-4 text-xs text-white/50">
              No alternate audio tracks were declared by this stream.
            </p>
          ) : (
            audioTracks.map((t) => (
              <SheetOption
                key={t.id}
                label={t.name || t.lang || `Audio ${t.id + 1}`}
                sub={t.lang ? `Language: ${t.lang.toUpperCase()}` : undefined}
                active={t.id === currentAudioTrack}
                onSelect={() => selectAndClose(() => onAudioSelect(t.id))}
              />
            ))
          )}
        </PlayerSheet>
      )}

      {activeMenu === 'servers' && (
        <PlayerSheet
          title="Stream Servers & Sources"
          icon={<Server className="w-4 h-4 text-vega-ctaPrimary" />}
          onClose={closeMenu}
        >
          {streams.map((s, idx) => {
            const isHls = s.type === 'm3u8' || s.link?.includes('.m3u8');
            const isMkv = s.type === 'mkv' || /\.mkv(\?|$)/.test(s.link || '');
            let decodedLink = s.link || '';
            try {
              decodedLink = decodeURIComponent(decodedLink);
            } catch {}
            const is4k = /2160|4k|uhd/i.test(`${s.quality} ${decodedLink}`);
            return (
              <SheetOption
                key={idx}
                label={s.server || `Server ${idx + 1}`}
                sub={`${s.quality || 'Auto'} · ${isMkv ? 'MKV' : isHls ? 'HLS' : 'MP4'}${
                  idx === currentStreamIndex ? ' · playing' : ''
                }`}
                badge={is4k ? '4K' : undefined}
                badgeTone="gold"
                icon={
                  isMkv ? (
                    <Film className="w-4 h-4 text-amber-300" />
                  ) : isHls ? (
                    <Layers className="w-4 h-4 text-sky-300" />
                  ) : (
                    <Monitor className="w-4 h-4 text-emerald-300" />
                  )
                }
                active={idx === currentStreamIndex}
                onSelect={() => selectAndClose(() => onStreamSelect(idx))}
              />
            );
          })}
        </PlayerSheet>
      )}

      {activeMenu === 'episodes' && (
        <PlayerSheet
          title={`Episodes (${episodes.length})`}
          icon={<ListVideo className="w-4 h-4 text-vega-ctaPrimary" />}
          onClose={closeMenu}
        >
          {episodes.length > 8 && (
            <div className="flex items-center gap-2 px-3 py-2 mb-1 rounded-2xl bg-white/5 border border-white/10">
              <Search className="w-4 h-4 text-white/40 flex-shrink-0" />
              <input
                value={episodeQuery}
                onChange={(e) => setEpisodeQuery(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                placeholder="Search episodes…"
                className="w-full bg-transparent text-sm text-white placeholder-white/35 outline-none"
              />
            </div>
          )}
          {hasNextEpisode && onPlayNext && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                selectAndClose(() => onPlayNext());
              }}
              className="w-full mb-1.5 flex items-center justify-center gap-2 px-3 py-2.5 rounded-2xl bg-vega-ctaPrimary text-vega-ctaText text-sm font-bold hover:brightness-95 transition-all"
            >
              <Play className="w-4 h-4 fill-current" /> Play next episode
            </button>
          )}
          {filteredEpisodes.length === 0 && (
            <p className="px-3 py-4 text-xs text-white/50">No episodes match your search.</p>
          )}
          {filteredEpisodes.slice(0, 300).map((ep, idx) => {
            const isCurrent = ep.link === currentEpisodeLink;
            return (
              <SheetOption
                key={`${ep.link}-${idx}`}
                label={ep.title || `Episode ${idx + 1}`}
                active={isCurrent}
                badge={isCurrent ? 'Playing' : undefined}
                badgeTone="green"
                onSelect={() => selectAndClose(() => onEpisodeSelect?.(ep))}
              />
            );
          })}
          {filteredEpisodes.length > 300 && (
            <p className="px-3 py-2 text-[11px] text-white/40">
              Showing first 300 results — refine with search to find more.
            </p>
          )}
          {hasPrevEp && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const idx = episodes.findIndex((ep) => ep.link === currentEpisodeLink);
                if (idx > 0) selectAndClose(() => onEpisodeSelect?.(episodes[idx - 1]));
              }}
              className="w-full mt-1.5 flex items-center justify-center gap-1.5 px-3 py-2 rounded-2xl bg-white/10 text-white/80 text-xs font-semibold hover:bg-white/15"
            >
              <ChevronLeft className="w-4 h-4" /> Previous episode
            </button>
          )}
        </PlayerSheet>
      )}

      {activeMenu === 'subs' && (
        <PlayerSheet
          title="Subtitles & CC"
          icon={<Captions className="w-4 h-4 text-vega-ctaPrimary" />}
          onClose={closeMenu}
        >
          <SheetOption
            label="Off"
            active={currentSubtitleId === 'off'}
            onSelect={() => onSubtitleSelect('off')}
          />
          {subtitleOptions.map((s) => (
            <SheetOption
              key={s.id}
              label={s.label}
              sub={s.lang ? s.lang.toUpperCase() : s.source.toUpperCase()}
              badge={s.source === 'local' ? 'LOCAL' : s.source === 'ext' ? 'TRACK' : undefined}
              badgeTone="blue"
              active={s.id === currentSubtitleId}
              onSelect={() => onSubtitleSelect(s.id)}
            />
          ))}
          {subtitleOptions.length === 0 && (
            <p className="px-3 py-2 text-[11px] text-white/45">
              This stream did not list subtitle tracks. You can upload a local .vtt / .srt file below.
            </p>
          )}

          <div className="px-2 py-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".vtt,.srt,text/vtt,application/x-subrip"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUploadSubtitle(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              data-focusable="true"
              onClick={(e) => {
                e.stopPropagation();
                fileInputRef.current?.click();
              }}
              className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-2xl border border-dashed border-white/20 text-white/80 hover:bg-white/10 text-xs font-semibold transition-colors"
            >
              <Upload className="w-4 h-4" /> Upload local .srt / .vtt subtitle
            </button>
          </div>

          {currentSubtitleId !== 'off' && (
            <>
              <SheetDivider label="Subtitle style" />
              <div className="px-3 py-2 flex items-center gap-2 flex-wrap">
                {SUBTITLE_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Subtitle color ${c}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSubtitleStyleChange({ color: c });
                    }}
                    className={`w-6 h-6 rounded-full border-2 transition-transform ${
                      subtitleStyle.color === c
                        ? 'border-white scale-110'
                        : 'border-white/20 hover:scale-105'
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
              <SheetSlider
                label="Font size"
                valueLabel={`${subtitleStyle.fontSize}px`}
                min={14}
                max={46}
                step={1}
                value={subtitleStyle.fontSize}
                onChange={(v) => onSubtitleStyleChange({ fontSize: v })}
              />
              <SheetSlider
                label="Background opacity"
                valueLabel={`${Math.round(subtitleStyle.bgOpacity * 100)}%`}
                min={0}
                max={0.95}
                step={0.05}
                value={subtitleStyle.bgOpacity}
                onChange={(v) => onSubtitleStyleChange({ bgOpacity: v })}
              />
              <SheetSlider
                label="Vertical position"
                valueLabel={`${subtitleStyle.bottomOffset}%`}
                min={3}
                max={30}
                step={1}
                value={subtitleStyle.bottomOffset}
                onChange={(v) => onSubtitleStyleChange({ bottomOffset: v })}
              />
              <div className="px-3 py-2.5">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-white/80">Timing offset (delay)</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSubtitleOffsetChange(0);
                    }}
                    className="text-[10px] font-semibold text-white/50 hover:text-white flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" /> Reset
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSubtitleOffsetChange(Math.round((subtitleOffset - 0.25) * 100) / 100);
                    }}
                    className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white"
                    aria-label="Subtitle earlier"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="flex-1 text-center font-mono text-sm text-white">
                    {subtitleOffset > 0 ? '+' : ''}
                    {subtitleOffset.toFixed(2)}s
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSubtitleOffsetChange(Math.round((subtitleOffset + 0.25) * 100) / 100);
                    }}
                    className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white"
                    aria-label="Subtitle later"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </>
          )}
        </PlayerSheet>
      )}

      {activeMenu === 'more' && (
        <PlayerSheet
          title="Player Options"
          icon={<MoreHorizontal className="w-4 h-4 text-vega-ctaPrimary" />}
          onClose={closeMenu}
        >
          <SheetDivider label="Screen fit" />
          <div className="grid grid-cols-3 gap-1.5 px-2 pb-2">
            {(['contain', 'cover', 'fill'] as AspectRatioMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                data-focusable="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onSetAspectRatio(mode);
                }}
                className={`flex flex-col items-center justify-center gap-1 py-2.5 rounded-2xl text-[11px] font-semibold border transition-colors ${
                  aspectRatio === mode
                    ? 'bg-vega-ctaPrimary text-vega-ctaText border-vega-ctaPrimary'
                    : 'bg-white/5 text-white/80 border-white/10 hover:bg-white/10'
                }`}
              >
                <Scaling className="w-4 h-4" />
                {getAspectLabel(mode)}
              </button>
            ))}
          </div>

          <SheetDivider label="Enhancements" />
          <SheetToggle
            label="IMAX Enhanced"
            desc="Cinematic zoom, contrast & color boost"
            icon={<Sparkles className="w-4 h-4 text-fuchsia-300" />}
            checked={imaxMode}
            onToggle={onToggleImax}
          />
          <SheetToggle
            label="Loudness Normalization"
            desc="Night-mode compressor with dialogue boost (routes audio through proxy)"
            icon={<Waves className="w-4 h-4 text-emerald-300" />}
            checked={loudnessOn}
            onToggle={onToggleLoudness}
          />
          <SheetToggle
            label="Nerds Stats"
            desc="Resolution, bitrate, buffer, dropped frames"
            icon={<Activity className="w-4 h-4 text-sky-300" />}
            checked={showStats}
            onToggle={onToggleStats}
          />

          <SheetDivider label="Stream source" />
          <div className="px-3 py-1.5 text-[11px] text-white/55 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span>Server</span>
              <span className="text-white/85 truncate max-w-[60%]">
                {activeStream?.server || '—'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Quality / Container</span>
              <span className="text-white/85">
                {activeStream?.quality || 'Auto'} ·{' '}
                {(activeStream?.type || 'mp4').toString().toUpperCase()}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 px-2 pt-1 pb-2">
            {isHttpLink && (
              <>
                <a
                  href={`vlc://${streamLink}`}
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-2xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white border border-white/10"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Open in VLC
                </a>
                <a
                  href={`intent://${streamLink.replace(/^https?:\/\//, '')}#Intent;action=android.intent.action.VIEW;type=video/*;end`}
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-2xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white border border-white/10"
                >
                  <Play className="w-3.5 h-3.5" /> External Player
                </a>
                <a
                  href={streamLink}
                  target="_blank"
                  rel="noreferrer"
                  download
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-2xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white border border-white/10"
                >
                  <Film className="w-3.5 h-3.5" /> Download / Open
                </a>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCopy();
                  }}
                  className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-2xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white border border-white/10"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" /> Copy stream URL
                    </>
                  )}
                </button>
              </>
            )}
          </div>

          <button
            type="button"
            data-focusable="true"
            onClick={(e) => {
              e.stopPropagation();
              onMenuChange('shortcuts');
            }}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl text-left text-white/85 hover:bg-white/10 text-sm font-semibold"
          >
            <Keyboard className="w-4 h-4 opacity-90" /> Keyboard & remote shortcuts
          </button>
        </PlayerSheet>
      )}

      {activeMenu === 'shortcuts' && (
        <PlayerSheet
          title="Keyboard & Remote Shortcuts"
          icon={<Keyboard className="w-4 h-4 text-vega-ctaPrimary" />}
          onClose={closeMenu}
        >
          <div className="p-1">
            {SHORTCUTS.map(([key, action]) => (
              <div
                key={key}
                className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl hover:bg-white/5"
              >
                <span className="text-[11px] font-mono font-semibold px-2 py-1 rounded-lg bg-white/10 text-white/90 border border-white/10 whitespace-nowrap">
                  {key}
                </span>
                <span className="text-xs text-white/65 text-right">{action}</span>
              </div>
            ))}
          </div>
        </PlayerSheet>
      )}
    </div>
  );
};
