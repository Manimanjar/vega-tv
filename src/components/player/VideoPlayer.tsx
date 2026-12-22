import React, { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import Hls from 'hls.js';
import { Stream } from '../../lib/providers/types';
import {
  PlayerControls,
  PlayerMenu,
  QualityOption,
  AudioTrackOption,
  SubtitleOption,
  EpisodeItem,
} from './PlayerControls';
import {
  AspectRatioMode,
  RoutingMode,
  SubtitleStyle,
  PlayerPrefs,
  loadPlayerPrefs,
  savePlayerPrefs,
} from './playerPrefs';
import {
  srtToVtt,
  looksLikeSrt,
  cueToText,
  formatClock,
  formatBitrate,
} from './subtitleUtils';
import { useWatchHistoryStore } from '../../stores/watchHistoryStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { smartProxy } from '../../lib/providers/smartProxy';
import {
  AlertTriangle,
  Lock,
  Play,
  RotateCcw,
  RotateCw,
  Film,
  Volume2,
  VolumeX,
  SkipForward,
  ExternalLink,
  Copy,
  Check,
  ArrowLeft,
  Download,
  Server,
  Sparkles,
} from 'lucide-react';

interface VideoPlayerProps {
  streams: Stream[];
  title: string;
  poster?: string;
  contentId: string;
  providerValue: string;
  type?: string;
  episodeLabel?: string;
  episodes?: EpisodeItem[];
  currentEpisodeLink?: string;
  nextEpisode?: EpisodeItem;
  onSelectEpisode?: (ep: EpisodeItem) => void;
  onBack: () => void;
  onEnded?: () => void;
}

interface InternalSubtitleOption extends SubtitleOption {
  url?: string;
}

interface StatsInfo {
  resolution: string;
  level: string;
  bandwidth: string;
  buffer: string;
  dropped: string;
  videoCodec: string;
  audioCodec: string;
  routing: string;
  host: string;
  speed: string;
  engine: string;
}

interface ProgressCtx {
  contentId: string;
  title: string;
  poster?: string;
  providerValue: string;
  episodeLabel?: string;
  type?: string;
}

interface SeekFlash {
  key: number;
  side: 'left' | 'right';
  text: string;
}

interface VolumeHud {
  key: number;
  volume: number;
  muted: boolean;
}

interface AudioGraph {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  compressor: DynamicsCompressorNode;
  gain: GainNode;
}

const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function isMkvStream(s?: Stream | null): boolean {
  if (!s) return false;
  const link = (s.link || '').toLowerCase();
  const type = (s.type || '').toLowerCase();
  const quality = (s.quality || '').toLowerCase();
  return type === 'mkv' || type.includes('matroska') || /\.mkv(\?|$|#)/.test(link) || /(^|[^a-z])mkv($|[^a-z])/.test(quality);
}

function isHlsStream(s?: Stream | null): boolean {
  if (!s) return false;
  const link = (s.link || '').toLowerCase();
  const type = (s.type || '').toLowerCase();
  return type.includes('m3u8') || type === 'hls' || link.includes('.m3u8') || link.includes('m3u8');
}

function parseHeightFromText(txt: string): number {
  if (/2160|3840x2160|\b4k\b|uhd/i.test(txt)) return 2160;
  if (/1440|2560x1440|\b2k\b|qhd/i.test(txt)) return 1440;
  if (/1080|1920x1080|\bfhd\b/i.test(txt)) return 1080;
  if (/720|1280x720|\bhd\b/i.test(txt)) return 720;
  if (/480|854x480|\bsd\b/i.test(txt)) return 480;
  if (/360|640x360/i.test(txt)) return 360;
  return 0;
}

function stream4K(s?: Stream | null): boolean {
  if (!s) return false;
  const txt = safeDecode(`${s.quality || ''} ${s.server || ''} ${s.link || ''} ${s.type || ''}`);
  return /2160|3840x2160|\b4k\b|uhd/i.test(txt);
}

function getLevelHeight(lvl: any): number {
  if (lvl && typeof lvl.height === 'number' && lvl.height > 0) return lvl.height;
  const res = lvl?.attrs?.RESOLUTION || '';
  const m = /^(\d+)x(\d+)$/i.exec(res);
  if (m) return parseInt(m[2], 10);
  const fromName = parseHeightFromText(String(lvl?.name || lvl?.url || ''));
  return fromName;
}

function describeLevel(lvl: any, index: number): { label: string; shortLabel: string; height: number } {
  const height = getLevelHeight(lvl);
  const bitrate = typeof lvl?.bitrate === 'number' ? lvl.bitrate : 0;
  const mbps = bitrate > 0 ? `${(bitrate / 1_000_000).toFixed(1)} Mbps` : '';
  let label: string;
  let shortLabel: string;
  if (height >= 2160) {
    label = `${height}p · 4K UHD`;
    shortLabel = '4K';
  } else if (height >= 1440) {
    label = `${height}p · 2K QHD`;
    shortLabel = `${height}p`;
  } else if (height > 0) {
    label = `${height}p`;
    shortLabel = `${height}p`;
  } else {
    label = `Level ${index + 1}${mbps ? ` · ${mbps}` : ''}`;
    shortLabel = mbps ? `${(bitrate / 1_000_000).toFixed(1)}M` : `L${index + 1}`;
  }
  return { label, shortLabel, height };
}

function buildAudioGraph(video: HTMLVideoElement): AudioGraph | null {
  try {
    const Ctx: typeof AudioContext | undefined =
      (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return null;
    const ctx = new Ctx();
    const source = ctx.createMediaElementSource(video);
    const compressor = ctx.createDynamicsCompressor();
    const gain = ctx.createGain();
    source.connect(compressor);
    compressor.connect(gain);
    gain.connect(ctx.destination);
    return { ctx, source, compressor, gain };
  } catch (err) {
    console.warn('[Player] Could not initialise loudness graph:', err);
    return null;
  }
}

function applyLoudnessGraph(graph: AudioGraph | null, enabled: boolean) {
  if (!graph) return;
  const { compressor, gain, ctx } = graph;
  const now = ctx.currentTime;
  if (enabled) {
    compressor.threshold.setValueAtTime(-26, now);
    compressor.knee.setValueAtTime(24, now);
    compressor.ratio.setValueAtTime(5, now);
    compressor.attack.setValueAtTime(0.004, now);
    compressor.release.setValueAtTime(0.25, now);
    gain.gain.setValueAtTime(1.55, now);
  } else {
    compressor.threshold.setValueAtTime(0, now);
    compressor.knee.setValueAtTime(0, now);
    compressor.ratio.setValueAtTime(1, now);
    compressor.attack.setValueAtTime(0.003, now);
    compressor.release.setValueAtTime(0.25, now);
    gain.gain.setValueAtTime(1, now);
  }
}

function normalizeExternalSubs(raw: any): InternalSubtitleOption[] {
  if (!raw) return [];
  let list: any[] = [];
  if (Array.isArray(raw)) list = raw;
  else if (typeof raw === 'string') list = [{ url: raw }];
  else if (typeof raw === 'object') list = [raw];
  const out: InternalSubtitleOption[] = [];
  list.forEach((item, i) => {
    if (!item) return;
    if (typeof item === 'string') {
      if (!/^https?:\/\//i.test(item) && !item.startsWith('/')) return;
      out.push({ id: `ext:${i}`, label: `Subtitle ${i + 1}`, source: 'ext', url: smartProxy.formatUrl(item) });
      return;
    }
    const url = item.url || item.link || item.src || item.file || item.path || '';
    if (typeof url !== 'string' || !url) return;
    if (!/^https?:\/\//i.test(url) && !url.startsWith('//') && !url.startsWith('/')) return;
    const abs = url.startsWith('//') ? `https:${url}` : url;
    const lang = item.lang || item.language || item.srclang || item.code || '';
    const label = item.label || item.name || item.title || (lang ? String(lang) : `Subtitle ${i + 1}`);
    out.push({
      id: `ext:${i}`,
      label: String(label),
      lang: lang ? String(lang) : undefined,
      source: 'ext',
      url: smartProxy.formatUrl(abs),
    });
  });
  return out;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  streams,
  title,
  poster,
  contentId,
  providerValue,
  type,
  episodeLabel,
  episodes = [],
  currentEpisodeLink,
  nextEpisode,
  onSelectEpisode,
  onBack,
  onEnded,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const trackElsRef = useRef<Map<string, HTMLTrackElement>>(new Map());
  const audioGraphRef = useRef<AudioGraph | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const volumeHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unlockPillTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedAtRef = useRef(0);
  const resumeIdRef = useRef<string | null>(null);
  const reloadKeyRef = useRef(0);
  const localSubCounterRef = useRef(0);
  const attemptedStreamsRef = useRef<Set<number>>(new Set());
  const autoSwitchCountRef = useRef(0);

  const { playbackSpeed, setPlaybackSpeed, skipDuration, autoPlayNext, bufferSize, defaultQuality } =
    useSettingsStore();
  const { updateProgress, getProgress } = useWatchHistoryStore();

  // ------------------------------ Stream selection ------------------------------
  const [currentStreamIndex, setCurrentStreamIndex] = useState(0);
  const activeStream = streams[currentStreamIndex] || streams[0];
  const streamLink = activeStream?.link || '';
  const streamKind: 'hls' | 'mkv' | 'native' = isHlsStream(activeStream)
    ? 'hls'
    : isMkvStream(activeStream)
    ? 'mkv'
    : 'native';

  // ------------------------------ Player prefs ------------------------------
  const [prefs, setPrefs] = useState<PlayerPrefs>(() => loadPlayerPrefs());
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  useEffect(() => {
    savePlayerPrefs(prefs);
  }, [prefs]);
  const updatePrefs = useCallback((patch: Partial<PlayerPrefs>) => {
    setPrefs((p) => ({ ...p, ...patch }));
  }, []);

  // ------------------------------ Core playback state ------------------------------
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [isBuffering, setIsBuffering] = useState(true);
  const [hasStarted, setHasStarted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [showUnlockPill, setShowUnlockPill] = useState(false);
  const [isControlsVisible, setIsControlsVisible] = useState(true);
  const [activeMenu, setActiveMenu] = useState<PlayerMenu>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [needsGesture, setNeedsGesture] = useState(false);
  const [streamToast, setStreamToast] = useState<string | null>(null);
  const [seekFlash, setSeekFlash] = useState<SeekFlash | null>(null);
  const [volumeHud, setVolumeHud] = useState<VolumeHud | null>(null);
  const [holdSpeed, setHoldSpeed] = useState(false);
  const [autoNextCountdown, setAutoNextCountdown] = useState<number | null>(null);
  const [autoNextDismissed, setAutoNextDismissed] = useState(false);
  const [hasEnded, setHasEnded] = useState(false);

  // MKV guidance
  const [mkvGuidance, setMkvGuidance] = useState(false);
  const [mkvTryNative, setMkvTryNative] = useState(false);
  const [mkvNote, setMkvNote] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Routing
  const [routingMode, setRoutingMode] = useState<RoutingMode>('auto');
  const [routeAttempt, setRouteAttempt] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);

  // Quality / audio / subtitles
  const [qualities, setQualities] = useState<QualityOption[]>([]);
  const [currentQuality, setCurrentQuality] = useState<number>(-1);
  const [activeQualityShort, setActiveQualityShort] = useState<string | undefined>(undefined);
  const [audioTracks, setAudioTracks] = useState<AudioTrackOption[]>([]);
  const [currentAudioTrack, setCurrentAudioTrack] = useState<number>(-1);
  const [hlsSubs, setHlsSubs] = useState<InternalSubtitleOption[]>([]);
  const [nativeSubs, setNativeSubs] = useState<InternalSubtitleOption[]>([]);
  const [localSubs, setLocalSubs] = useState<InternalSubtitleOption[]>([]);
  const [currentSubtitleId, setCurrentSubtitleId] = useState<string>('off');
  const [subtitleText, setSubtitleText] = useState('');

  // Stats
  const [stats, setStats] = useState<StatsInfo>({
    resolution: '—',
    level: '—',
    bandwidth: '—',
    buffer: '—',
    dropped: '—',
    videoCodec: '—',
    audioCodec: '—',
    routing: '—',
    host: '—',
    speed: '—',
    engine: '—',
  });

  // ------------------------------ Derived values ------------------------------
  const proxyUrl = useMemo(
    () => (streamLink ? smartProxy.formatUrl(streamLink, activeStream?.headers) : ''),
    [streamLink, activeStream?.headers]
  );

  const candidates = useMemo(() => {
    if (!streamLink) return [] as string[];
    const direct = streamLink;
    const proxied = proxyUrl && proxyUrl !== direct ? proxyUrl : direct;
    if (routingMode === 'direct') return [direct];
    if (routingMode === 'proxy') return [proxied];
    return proxied !== direct ? [direct, proxied] : [direct];
  }, [streamLink, proxyUrl, routingMode]);

  const safeAttempt = Math.min(routeAttempt, Math.max(0, candidates.length - 1));
  const currentSrc = candidates[safeAttempt] || streamLink;
  const effectiveRoute: RoutingMode =
    routingMode === 'auto' ? (routeAttempt > 0 && candidates.length > 1 ? 'proxy' : 'direct') : routingMode;

  const externalSubs = useMemo(() => normalizeExternalSubs(activeStream?.subtitles), [activeStream?.subtitles]);
  const subtitleOptions = useMemo<InternalSubtitleOption[]>(
    () => [...hlsSubs, ...nativeSubs, ...externalSubs, ...localSubs],
    [hlsSubs, nativeSubs, externalSubs, localSubs]
  );

  const is4K =
    stream4K(activeStream) ||
    !!activeQualityShort?.includes('4K') ||
    /2160/.test(stats.resolution) ||
    /2160/.test(activeQualityShort || '');

  const currentQualityOption = qualities.find((q) => q.index === currentQuality);

  // Latest refs for callbacks / cleanup
  const stateRef = useRef({
    isLocked,
    activeMenu,
    needsGesture,
    autoNextCountdown,
    routingMode,
    routeAttempt,
    candidates,
    skipDuration,
    duration,
    playbackSpeed,
    streamLink,
    streamKind,
    contentId,
    currentTime,
    currentStreamIndex,
    streams,
  });
  stateRef.current = {
    isLocked,
    activeMenu,
    needsGesture,
    autoNextCountdown,
    routingMode,
    routeAttempt,
    candidates,
    skipDuration,
    duration,
    playbackSpeed,
    streamLink,
    streamKind,
    contentId,
    currentTime,
    currentStreamIndex,
    streams,
  };

  // ------------------------------ Progress persistence ------------------------------
  const progressCtxRef = useRef<ProgressCtx>({
    contentId,
    title,
    poster,
    providerValue,
    episodeLabel,
    type,
  });
  progressCtxRef.current = { contentId, title, poster, providerValue, episodeLabel, type };
  const updateProgressRef = useRef(updateProgress);
  updateProgressRef.current = updateProgress;

  const persistProgress = useCallback((ctxOverride?: ProgressCtx) => {
    const v = videoRef.current;
    const ctx = ctxOverride || progressCtxRef.current;
    if (!v || !ctx.contentId) return;
    const t = v.currentTime;
    const d = v.duration;
    if (!isFinite(t) || t < 0.5 || !isFinite(d) || d <= 1) return;
    try {
      updateProgressRef.current({
        id: ctx.contentId,
        title: ctx.title,
        image: ctx.poster || '',
        providerValue: ctx.providerValue,
        currentTime: t,
        duration: d,
        episodeTitle: ctx.episodeLabel,
        type: ctx.type === 'series' ? 'series' : 'movie',
      });
      lastSavedAtRef.current = Date.now();
    } catch (e) {
      // ignore storage failures
    }
  }, []);

  // Save progress when content changes / player unmounts (capture old context).
  useEffect(() => {
    const ctx = progressCtxRef.current;
    return () => {
      persistProgress(ctx);
    };
  }, [contentId, persistProgress]);

  useEffect(() => {
    const saveNow = () => persistProgress();
    const onVisibility = () => {
      if (document.hidden) saveNow();
    };
    window.addEventListener('pagehide', saveNow);
    window.addEventListener('beforeunload', saveNow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', saveNow);
      window.removeEventListener('beforeunload', saveNow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [persistProgress]);

  // ------------------------------ Toasts & HUDs ------------------------------
  const showToast = useCallback((msg: string) => {
    setStreamToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setStreamToast(null), 2200);
  }, []);

  // When a server is dead before playback even starts (expired/removed embed),
  // automatically walk to the next candidate server instead of dead-ending.
  const tryAutoNextStream = useCallback((): boolean => {
    const s = stateRef.current;
    const count = s.streams.length;
    if (count <= 1) return false;
    if (s.currentTime > 5 || autoSwitchCountRef.current >= 8) return false;
    const attempted = attemptedStreamsRef.current;
    if (attempted.has(s.currentStreamIndex)) return false;
    attempted.add(s.currentStreamIndex);
    let nextIdx = -1;
    for (let step = 1; step < count; step++) {
      const idx = (s.currentStreamIndex + step) % count;
      if (!attempted.has(idx)) {
        nextIdx = idx;
        break;
      }
    }
    if (nextIdx < 0) return false;
    autoSwitchCountRef.current += 1;
    const nextLabel = s.streams[nextIdx]?.server || `Server ${nextIdx + 1}`;
    setErrorMessage(null);
    setMkvGuidance(false);
    setMkvNote(null);
    setRoutingMode('auto');
    setRouteAttempt(0);
    setActiveMenu(null);
    setAutoNextCountdown(null);
    setAutoNextDismissed(false);
    setCurrentStreamIndex(nextIdx);
    showToast(`Trying alternate server: ${nextLabel}`);
    return true;
  }, [showToast]);

  const flashSeek = useCallback((side: 'left' | 'right', text: string) => {
    setSeekFlash({ key: Date.now() + Math.random(), side, text });
  }, []);

  const flashVolume = useCallback((volume: number, muted: boolean) => {
    const key = Date.now();
    setVolumeHud({ key, volume, muted });
    if (volumeHudTimerRef.current) clearTimeout(volumeHudTimerRef.current);
    volumeHudTimerRef.current = setTimeout(() => {
      setVolumeHud((h) => (h && h.key === key ? null : h));
    }, 1300);
  }, []);

  // ------------------------------ Controls visibility ------------------------------
  const scheduleHide = useCallback(() => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      const s = stateRef.current;
      const v = videoRef.current;
      if (!v || v.paused || s.activeMenu || s.isLocked || s.needsGesture || s.autoNextCountdown !== null) {
        return;
      }
      setIsControlsVisible(false);
    }, 3500);
  }, []);

  const showControls = useCallback(() => {
    const s = stateRef.current;
    if (s.isLocked) return;
    setIsControlsVisible(true);
    scheduleHide();
  }, [scheduleHide]);

  useEffect(() => {
    if (!isPlaying || activeMenu || isLocked || autoNextCountdown !== null) {
      setIsControlsVisible(true);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      return;
    }
    scheduleHide();
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [isPlaying, activeMenu, isLocked, autoNextCountdown, scheduleHide]);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (volumeHudTimerRef.current) clearTimeout(volumeHudTimerRef.current);
      if (unlockPillTimerRef.current) clearTimeout(unlockPillTimerRef.current);
    };
  }, []);

  // ------------------------------ Play / pause / skip / seek ------------------------------
  const attemptPlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    try {
      const p = v.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          setNeedsGesture(false);
        }).catch((err: any) => {
          const name = err?.name || '';
          if (name === 'NotAllowedError') {
            setNeedsGesture(true);
            setIsBuffering(false);
          }
          // AbortError / NotSupportedError are handled by load/error handlers
        });
      }
    } catch {
      // ignore
    }
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (errorMessage) return;
    if (v.ended) {
      try {
        v.currentTime = 0;
      } catch {}
      setAutoNextCountdown(null);
      setAutoNextDismissed(false);
      attemptPlay();
      return;
    }
    if (v.paused) {
      attemptPlay();
    } else {
      v.pause();
    }
  }, [attemptPlay, errorMessage]);

  const seekTo = useCallback(
    (time: number, silent = false) => {
      const v = videoRef.current;
      if (!v) return;
      const d = v.duration;
      if (!isFinite(d) || d <= 0) return;
      const target = Math.max(0, Math.min(d - 0.15, time));
      const delta = target - v.currentTime;
      try {
        v.currentTime = target;
      } catch {}
      setCurrentTime(target);
      if (!silent && Math.abs(delta) >= 1) {
        flashSeek(delta < 0 ? 'left' : 'right', `${delta > 0 ? '+' : '-'}${Math.abs(Math.round(delta))}s`);
      }
    },
    [flashSeek]
  );

  const handleSkip = useCallback(
    (delta: number) => {
      const v = videoRef.current;
      if (!v) return;
      const d = isFinite(v.duration) && v.duration > 0 ? v.duration : stateRef.current.duration;
      if (!d || !isFinite(d)) return;
      const target = Math.max(0, Math.min(d - 0.15, v.currentTime + delta));
      try {
        v.currentTime = target;
      } catch {}
      setCurrentTime(target);
      flashSeek(delta < 0 ? 'left' : 'right', `${delta > 0 ? '+' : '-'}${Math.abs(delta)}s`);
    },
    [flashSeek]
  );

  // ------------------------------ Volume & loudness ------------------------------
  const applyVolume = useCallback(
    (vol: number, muted: boolean, showHud = true) => {
      const v = videoRef.current;
      const clamped = Math.max(0, Math.min(1, vol));
      if (v) {
        try {
          v.volume = clamped;
          v.muted = muted;
        } catch {}
      }
      updatePrefs({ volume: clamped, muted });
      if (showHud) flashVolume(clamped, muted);
    },
    [flashVolume, updatePrefs]
  );

  const handleVolumeChange = useCallback(
    (vol: number) => {
      const muted = vol <= 0;
      applyVolume(vol, muted);
    },
    [applyVolume]
  );

  const handleToggleMute = useCallback(() => {
    const v = videoRef.current;
    const currentMuted = v ? v.muted : prefsRef.current.muted;
    const nextMuted = !currentMuted;
    const vol = prefsRef.current.volume > 0 ? prefsRef.current.volume : 0.6;
    if (!nextMuted && (v?.volume ?? 0) === 0) {
      applyVolume(vol, false);
    } else {
      applyVolume(vol, nextMuted);
    }
  }, [applyVolume]);

  const ensureAudioGraph = useCallback((): AudioGraph | null => {
    const v = videoRef.current;
    if (!v) return null;
    if (!audioGraphRef.current) {
      const graph = buildAudioGraph(v);
      if (!graph) return null;
      audioGraphRef.current = graph;
      applyLoudnessGraph(graph, prefsRef.current.loudnessOn);
    }
    const graph = audioGraphRef.current;
    if (graph && graph.ctx.state === 'suspended') {
      graph.ctx.resume().catch(() => {});
    }
    return graph;
  }, []);

  const handleToggleLoudness = useCallback(() => {
    const next = !prefsRef.current.loudnessOn;
    if (next) {
      // MediaElementSource outputs silence for tainted cross-origin media;
      // route through the same-origin edge proxy to keep audio clean.
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const isCrossOriginDirect =
        /^https?:\/\//i.test(streamLink) && !streamLink.startsWith(origin) && streamKind !== 'hls';
      if (isCrossOriginDirect && routingMode !== 'proxy') {
        setRoutingMode('proxy');
        showToast('Loudness normalization routed via Edge Proxy for clean audio');
      }
      updatePrefs({ loudnessOn: true });
      const graph = ensureAudioGraph();
      applyLoudnessGraph(graph, true);
    } else {
      updatePrefs({ loudnessOn: false });
      applyLoudnessGraph(audioGraphRef.current, false);
    }
  }, [ensureAudioGraph, routingMode, showToast, streamKind, streamLink, updatePrefs]);

  // ------------------------------ Fullscreen / PiP / Lock / Aspect ------------------------------
  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current as any;
    const v = videoRef.current as any;
    try {
      if (document.fullscreenElement || (document as any).webkitFullscreenElement) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if ((document as any).webkitExitFullscreen) (document as any).webkitExitFullscreen();
      } else if (el?.requestFullscreen) {
        await el.requestFullscreen();
      } else if (el?.webkitRequestFullscreen) {
        el.webkitRequestFullscreen();
      } else if (v?.webkitEnterFullscreen) {
        v.webkitEnterFullscreen();
      }
    } catch (err) {
      console.warn('[Player] Fullscreen error:', err);
    }
  }, []);

  useEffect(() => {
    const update = () => {
      const fsEl = document.fullscreenElement || (document as any).webkitFullscreenElement;
      setIsFullscreen(!!fsEl && (fsEl === containerRef.current || containerRef.current === null));
    };
    const v = videoRef.current as any;
    const onBegin = () => setIsFullscreen(true);
    const onEnd = () => setIsFullscreen(false);
    document.addEventListener('fullscreenchange', update);
    document.addEventListener('webkitfullscreenchange', update);
    v?.addEventListener?.('webkitbeginfullscreen', onBegin);
    v?.addEventListener?.('webkitendfullscreen', onEnd);
    return () => {
      document.removeEventListener('fullscreenchange', update);
      document.removeEventListener('webkitfullscreenchange', update);
      v?.removeEventListener?.('webkitbeginfullscreen', onBegin);
      v?.removeEventListener?.('webkitendfullscreen', onEnd);
    };
  }, []);

  const togglePiP = useCallback(async () => {
    const v = videoRef.current as any;
    if (!v) return;
    try {
      if ((document as any).pictureInPictureElement) {
        await (document as any).exitPictureInPicture();
      } else if ((document as any).pictureInPictureEnabled && v.requestPictureInPicture) {
        await v.requestPictureInPicture();
      } else if (v.webkitSetPresentationMode) {
        v.webkitSetPresentationMode(
          v.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture'
        );
      } else {
        showToast('Picture-in-Picture is not supported by this browser');
      }
    } catch (err) {
      console.warn('[Player] PiP error:', err);
    }
  }, [showToast]);

  const handleToggleLock = useCallback(() => {
    setIsLocked((prev) => {
      const next = !prev;
      if (next) {
        setActiveMenu(null);
        setShowUnlockPill(false);
      }
      return next;
    });
  }, []);

  const unlockScreen = useCallback(() => {
    setIsLocked(false);
    setShowUnlockPill(false);
  }, []);

  const handleSetAspectRatio = useCallback(
    (mode: AspectRatioMode) => {
      updatePrefs({ aspectRatio: mode });
    },
    [updatePrefs]
  );

  const handleCycleAspectRatio = useCallback(() => {
    const modes: AspectRatioMode[] = ['contain', 'cover', 'fill'];
    const idx = modes.indexOf(prefsRef.current.aspectRatio);
    updatePrefs({ aspectRatio: modes[(idx + 1) % modes.length] });
  }, [updatePrefs]);

  const handleToggleImax = useCallback(() => {
    updatePrefs({ imaxMode: !prefsRef.current.imaxMode });
  }, [updatePrefs]);

  const handleToggleStats = useCallback(() => {
    updatePrefs({ showStats: !prefsRef.current.showStats });
  }, [updatePrefs]);

  const handleSpeedChange = useCallback(
    (speed: number) => {
      setPlaybackSpeed(speed);
      const v = videoRef.current;
      if (v) v.playbackRate = speed;
      showToast(`Speed ${speed}x`);
    },
    [setPlaybackSpeed, showToast]
  );

  const handleToggleRoutingMode = useCallback(() => {
    setRoutingMode((prev) => (prev === 'auto' ? 'direct' : prev === 'direct' ? 'proxy' : 'auto'));
  }, []);

  const handleStreamSelect = useCallback(
    (idx: number) => {
      if (idx === currentStreamIndex || !streams[idx]) return;
      persistProgress();
      attemptedStreamsRef.current.clear();
      autoSwitchCountRef.current = 0;
      setRoutingMode('auto');
      setRouteAttempt(0);
      setActiveMenu(null);
      setAutoNextCountdown(null);
      setAutoNextDismissed(false);
      setCurrentStreamIndex(idx);
      setStreamToast(null);
    },
    [currentStreamIndex, persistProgress, streams]
  );

  // ------------------------------ Reset state when source changes ------------------------------
  useEffect(() => {
    setRouteAttempt(0);
    setErrorMessage(null);
    setNeedsGesture(false);
    setMkvGuidance(false);
    setMkvNote(null);
    setAutoNextCountdown(null);
    setAutoNextDismissed(false);
    setHasEnded(false);
    setHasStarted(false);
    setCurrentSubtitleId('off');
    setSubtitleText('');
    setLocalSubs((prev) => {
      prev.forEach((s) => {
        if (s.url && s.url.startsWith('blob:')) {
          try {
            URL.revokeObjectURL(s.url);
          } catch {}
        }
      });
      return [];
    });
    setHlsSubs([]);
    setNativeSubs([]);
    setQualities([]);
    setCurrentQuality(-1);
    setActiveQualityShort(undefined);
    setAudioTracks([]);
    setCurrentAudioTrack(-1);
    setDuration(0);
    setCurrentTime(0);
    setBuffered(0);
    setIsBuffering(true);
    setIsPlaying(false);
    setMkvTryNative(false);
    setActiveMenu(null);
    resumeIdRef.current = null;
    lastSavedAtRef.current = 0;
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {}
      hlsRef.current = null;
    }
  }, [streamLink]);

  useEffect(() => {
    setRouteAttempt(0);
  }, [routingMode]);

  // ------------------------------ Main source loading effect ------------------------------
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !streamLink || !currentSrc) return;

    // Clean previous HLS instance
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {}
      hlsRef.current = null;
    }

    setErrorMessage(null);

    if (streamKind === 'mkv' && !mkvTryNative) {
      setMkvGuidance(true);
      setIsBuffering(false);
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {}
      return;
    }

    setMkvGuidance(false);
    setIsBuffering(true);
    setHasEnded(false);

    try {
      video.volume = prefsRef.current.volume;
      video.muted = prefsRef.current.muted;
      video.playbackRate = stateRef.current.playbackSpeed;
    } catch {}

    const settings = useSettingsStore.getState();
    const maxBuf = Math.max(30, settings.bufferSize || 30);
    const src = currentSrc;

    if (streamKind === 'hls' && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: maxBuf,
        maxBufferLength: maxBuf,
        maxMaxBufferLength: Math.max(60, maxBuf * 2),
        startLevel: -1,
        capLevelToPlayerSize: false,
        testBandwidth: true,
        manifestLoadingTimeOut: 10000,
        manifestLoadingMaxRetry: 1,
        levelLoadingTimeOut: 12000,
        levelLoadingMaxRetry: 2,
        fragLoadingTimeOut: 20000,
        fragLoadingMaxRetry: 2,
      });
      hlsRef.current = hls;
      let mediaRetries = 0;
      let failedOver = false;

      const tryFailover = (): boolean => {
        if (failedOver) return true;
        const s = stateRef.current;
        if (s.routingMode === 'auto' && s.routeAttempt < s.candidates.length - 1) {
          failedOver = true;
          setRouteAttempt(s.routeAttempt + 1);
          return true;
        }
        return false;
      };

      const buildHlsSubs = (): InternalSubtitleOption[] =>
        (hls.subtitleTracks || []).map((t: any, i: number) => ({
          id: `hls:${i}`,
          label: t.name || t.lang || `Subtitle ${i + 1}`,
          lang: t.lang,
          source: 'hls' as const,
        }));

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (hlsRef.current !== hls) return;
        const levels = hls.levels || [];
        const qs: QualityOption[] = levels.map((lvl: any, i: number) => {
          const info = describeLevel(lvl, i);
          return {
            index: i,
            label: info.label,
            shortLabel: info.shortLabel,
            height: info.height || undefined,
            bitrate: typeof lvl.bitrate === 'number' ? lvl.bitrate : undefined,
          };
        });
        setQualities(qs);

        const prefQ = useSettingsStore.getState().defaultQuality || 'auto';
        if (prefQ !== 'auto' && qs.length > 0) {
          const target = parseHeightFromText(prefQ);
          const withHeight = qs.filter((q) => (q.height || 0) > 0);
          if (target > 0 && withHeight.length > 0) {
            const sortedByHeight = [...withHeight].sort((a, b) => (b.height || 0) - (a.height || 0));
            const match =
              sortedByHeight.find((q) => (q.height || 0) <= target + 50) ||
              sortedByHeight[sortedByHeight.length - 1];
            try {
              hls.currentLevel = match.index;
            } catch {}
            setCurrentQuality(match.index);
            setActiveQualityShort(match.shortLabel);
          } else {
            setCurrentQuality(-1);
          }
        } else {
          setCurrentQuality(-1);
        }

        const at: AudioTrackOption[] = (hls.audioTracks || []).map((t: any, i: number) => ({
          id: typeof t.id === 'number' ? t.id : i,
          name: t.name || t.lang || `Audio ${i + 1}`,
          lang: t.lang,
        }));
        setAudioTracks(at);
        if (at.length > 0) {
          const activeId =
            typeof hls.audioTrack === 'number' && hls.audioTrack >= 0 ? hls.audioTrack : at[0].id;
          setCurrentAudioTrack(activeId);
        }
        setHlsSubs(buildHlsSubs());
        attemptPlay();
      });

      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
        if (hlsRef.current !== hls) return;
        const at: AudioTrackOption[] = (hls.audioTracks || []).map((t: any, i: number) => ({
          id: typeof t.id === 'number' ? t.id : i,
          name: t.name || t.lang || `Audio ${i + 1}`,
          lang: t.lang,
        }));
        setAudioTracks(at);
        if (typeof hls.audioTrack === 'number' && hls.audioTrack >= 0) {
          setCurrentAudioTrack(hls.audioTrack);
        }
      });

      hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
        if (hlsRef.current !== hls) return;
        setHlsSubs(buildHlsSubs());
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_evt, data: any) => {
        if (hlsRef.current !== hls) return;
        const lvl = hls.levels?.[data.level];
        if (!lvl) return;
        const info = describeLevel(lvl, data.level);
        setActiveQualityShort(info.shortLabel);
        if (hls.autoLevelEnabled) setCurrentQuality(-1);
        else setCurrentQuality(data.level);
      });

      hls.on(Hls.Events.ERROR, (_evt, data: any) => {
        if (hlsRef.current !== hls) return;
        if (!data.fatal) return;
        const detail = data.details || 'unknown';
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          // hls.js already retried internally before surfacing a fatal error.
          // Calling startLoad() after a fatal manifest failure does nothing and
          // left the player stuck on "Loading stream..." forever; fail over to
          // the alternate route, then to the next candidate server, then fail.
          if (tryFailover()) return;
          if (tryAutoNextStream()) return;
          setIsBuffering(false);
          setErrorMessage(
            `Network error while loading this stream (${detail}). The source server may be offline, blocking the proxy, or the link has expired.`
          );
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          if (mediaRetries < 2) {
            mediaRetries++;
            try {
              hls.recoverMediaError();
            } catch {}
            return;
          }
          if (tryFailover()) return;
          if (tryAutoNextStream()) return;
          setIsBuffering(false);
          setErrorMessage(
            `Media decode error (${detail}). This stream may use a codec or container your browser cannot play.`
          );
        } else {
          if (tryFailover()) return;
          if (tryAutoNextStream()) return;
          setIsBuffering(false);
          setErrorMessage(`Playback error (${detail}).`);
        }
      });

      hls.loadSource(src);
      hls.attachMedia(video);

      return () => {
        if (hlsRef.current === hls) {
          try {
            hls.destroy();
          } catch {}
          hlsRef.current = null;
        }
      };
    }

    // Native playback: MP4 / WebM, Safari native HLS, or forced MKV attempt
    setQualities([
      {
        index: 0,
        label: activeStream?.quality ? String(activeStream.quality) : 'Auto',
        shortLabel: activeStream?.quality ? String(activeStream.quality) : 'Auto',
        height: parseHeightFromText(activeStream?.quality || streamLink) || undefined,
      },
    ]);
    setCurrentQuality(0);
    setActiveQualityShort(activeStream?.quality || 'Auto');
    setAudioTracks([]);
    setCurrentAudioTrack(-1);

    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {}
    video.src = src;
    video.load();
    attemptPlay();

    return () => {
      try {
        video.pause();
      } catch {}
    };
  }, [streamLink, currentSrc, routingMode, safeAttempt, reloadKey, mkvTryNative, streamKind, attemptPlay, activeStream?.quality, tryAutoNextStream]);

  // ------------------------------ Native video event handlers ------------------------------

  const refreshNativeTracks = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    try {
      const owned = new Set<TextTrack>();
      v.querySelectorAll('track').forEach((el) => {
        if (el.track) owned.add(el.track);
      });
      const tracks = v.textTracks;
      const list: InternalSubtitleOption[] = [];
      for (let i = 0; i < tracks.length; i++) {
        const tr = tracks[i];
        if (owned.has(tr)) continue;
        if (tr.kind !== 'subtitles' && tr.kind !== 'captions') continue;
        list.push({
          id: `native:${i}`,
          label: tr.label || tr.language || `Subtitle ${list.length + 1}`,
          lang: tr.language || undefined,
          source: 'native',
        });
      }
      setNativeSubs((prev) => {
        if (
          prev.length === list.length &&
          prev.every((p, i) => p.id === list[i].id && p.label === list[i].label)
        ) {
          return prev;
        }
        return list;
      });
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const tracks = v.textTracks;
    const onChange = () => refreshNativeTracks();
    try {
      tracks.addEventListener('addtrack', onChange);
      tracks.addEventListener('removetrack', onChange);
      tracks.addEventListener('change', onChange);
    } catch {}
    return () => {
      try {
        tracks.removeEventListener('addtrack', onChange);
        tracks.removeEventListener('removetrack', onChange);
        tracks.removeEventListener('change', onChange);
      } catch {}
    };
  }, [refreshNativeTracks]);

  const handleLoadedMetadata = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    const d = v.duration;
    setDuration(isFinite(d) && d > 0 ? d : 0);
    try {
      v.volume = prefsRef.current.volume;
      v.muted = prefsRef.current.muted;
      v.playbackRate = stateRef.current.playbackSpeed;
    } catch {}
    if (resumeIdRef.current !== contentId) {
      resumeIdRef.current = contentId;
      const saved = getProgress(contentId);
      if (
        saved &&
        saved.currentTime > 5 &&
        (!isFinite(d) || d <= 0 || saved.currentTime < d * 0.97)
      ) {
        try {
          v.currentTime = saved.currentTime;
          setCurrentTime(saved.currentTime);
          showToast(`Resumed from ${formatClock(saved.currentTime)}`);
        } catch {}
      }
    }
    refreshNativeTracks();
    // If autoplay was blocked or play() ran too early, retry once metadata is ready
    if (v.paused && !v.error && !needsGesture) {
      attemptPlay();
    }
  }, [attemptPlay, contentId, getProgress, needsGesture, refreshNativeTracks, showToast]);

  const handleDurationChange = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (isFinite(v.duration) && v.duration > 0) setDuration(v.duration);
  }, []);

  const handleTimeUpdate = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    setCurrentTime(v.currentTime);
    try {
      const b = v.buffered;
      if (b && b.length > 0) {
        let end = b.end(b.length - 1);
        for (let i = 0; i < b.length; i++) {
          if (v.currentTime >= b.start(i) && v.currentTime <= b.end(i)) {
            end = b.end(i);
            break;
          }
        }
        setBuffered(end);
      }
    } catch {}
    if (!v.paused && Date.now() - lastSavedAtRef.current > 5000) {
      lastSavedAtRef.current = Date.now();
      persistProgress();
    }
  }, [persistProgress]);

  const handleProgress = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    try {
      const b = v.buffered;
      if (b && b.length > 0) {
        let end = b.end(b.length - 1);
        for (let i = 0; i < b.length; i++) {
          if (v.currentTime >= b.start(i) && v.currentTime <= b.end(i)) {
            end = b.end(i);
            break;
          }
        }
        setBuffered(end);
      }
    } catch {}
  }, []);

  const handlePlaying = useCallback(() => {
    setIsPlaying(true);
    setIsBuffering(false);
    setHasStarted(true);
    setNeedsGesture(false);
    setHasEnded(false);
    attemptedStreamsRef.current.clear();
    autoSwitchCountRef.current = 0;
  }, []);

  const handlePlay = useCallback(() => {
    setIsPlaying(true);
    setHasEnded(false);
    const v = videoRef.current;
    if (v) {
      try {
        v.playbackRate = stateRef.current.playbackSpeed;
      } catch {}
    }
  }, []);

  const handlePause = useCallback(() => {
    const v = videoRef.current;
    if (v && v.ended) return; // ended handler manages state
    setIsPlaying(false);
    setIsBuffering(false);
    persistProgress();
  }, [persistProgress]);

  const handleWaiting = useCallback(() => {
    const v = videoRef.current;
    if (v && !v.paused) setIsBuffering(true);
  }, []);

  const handleCanPlay = useCallback(() => {
    setIsBuffering(false);
  }, []);

  const handleSeeked = useCallback(() => {
    const v = videoRef.current;
    setIsBuffering(false);
    if (v) setCurrentTime(v.currentTime);
    persistProgress();
  }, [persistProgress]);

  const handleEnded = useCallback(() => {
    setIsPlaying(false);
    setIsBuffering(false);
    setHasEnded(true);
    setActiveMenu(null);
    const v = videoRef.current;
    const ctx = progressCtxRef.current;
    if (v && isFinite(v.duration) && v.duration > 0 && ctx.contentId) {
      try {
        updateProgressRef.current({
          id: ctx.contentId,
          title: ctx.title,
          image: ctx.poster || '',
          providerValue: ctx.providerValue,
          currentTime: v.duration,
          duration: v.duration,
          episodeTitle: ctx.episodeLabel,
          type: ctx.type === 'series' ? 'series' : 'movie',
        });
      } catch {}
    }
    onEnded?.();
    const settings = useSettingsStore.getState();
    if (nextEpisode && settings.autoPlayNext && !autoNextDismissed && onSelectEpisode) {
      setAutoNextCountdown(10);
    }
  }, [autoNextDismissed, nextEpisode, onEnded, onSelectEpisode]);

  const handleVideoError = useCallback(() => {
    if (hlsRef.current) return; // hls.js surfaces its own errors
    const v = videoRef.current;
    if (!v) return;
    const err = v.error;
    let reason = 'The video source could not be loaded.';
    if (err?.code === 1) reason = 'Playback was aborted.';
    else if (err?.code === 2)
      reason = 'A network error interrupted loading the video. The server may be offline or blocking requests.';
    else if (err?.code === 3)
      reason = 'The video could not be decoded. The file may be corrupted or use an unsupported codec.';
    else if (err?.code === 4)
      reason = 'This video format or codec is not supported by your browser.';

    const s = stateRef.current;
    if (s.streamKind === 'mkv') {
      setMkvTryNative(false);
      setMkvGuidance(true);
      setMkvNote('Your browser could not decode this MKV file (unsupported Matroska container or HEVC/H.265 codec).');
      setIsBuffering(false);
      setErrorMessage(null);
      return;
    }
    if (s.routingMode === 'auto' && s.routeAttempt < s.candidates.length - 1) {
      setRouteAttempt(s.routeAttempt + 1);
      setIsBuffering(true);
      return;
    }
    if (err?.code !== 1 && tryAutoNextStream()) {
      setIsBuffering(true);
      return;
    }
    setIsBuffering(false);
    setErrorMessage(reason);
  }, [tryAutoNextStream]);

  // ------------------------------ Auto-play next countdown ------------------------------
  useEffect(() => {
    if (autoNextCountdown === null) return;
    if (autoNextCountdown <= 0) {
      const ep = nextEpisode;
      setAutoNextCountdown(null);
      if (ep && onSelectEpisode) onSelectEpisode(ep);
      return;
    }
    const timer = setTimeout(() => {
      setAutoNextCountdown((c) => (c === null ? null : c - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [autoNextCountdown, nextEpisode, onSelectEpisode]);

  // ------------------------------ Quality / audio / subtitles ------------------------------
  const handleQualitySelect = useCallback(
    (idx: number) => {
      const hls = hlsRef.current;
      if (hls) {
        try {
          hls.currentLevel = idx;
        } catch {}
        if (idx === -1) {
          try {
            hls.nextLevel = -1;
          } catch {}
          setCurrentQuality(-1);
          showToast('Quality: Auto (ABR)');
        } else {
          const q = qualities.find((item) => item.index === idx);
          setCurrentQuality(idx);
          if (q?.shortLabel) setActiveQualityShort(q.shortLabel);
          showToast(`Quality: ${q?.label || `Level ${idx + 1}`}`);
        }
      } else {
        setCurrentQuality(idx);
      }
    },
    [qualities, showToast]
  );

  const handleAudioSelect = useCallback(
    (id: number) => {
      const hls = hlsRef.current;
      if (hls) {
        try {
          hls.audioTrack = id;
        } catch {}
        setCurrentAudioTrack(id);
        const t = audioTracks.find((a) => a.id === id);
        showToast(`Audio: ${t?.name || `Track ${id + 1}`}`);
      } else {
        const v = videoRef.current as any;
        const list = v?.audioTracks;
        if (list && typeof list.length === 'number') {
          for (let i = 0; i < list.length; i++) {
            try {
              list[i].enabled = i === id;
            } catch {}
          }
          setCurrentAudioTrack(id);
        }
      }
    },
    [audioTracks, showToast]
  );

  const selectSubtitle = useCallback((id: string) => {
    setCurrentSubtitleId(id);
    setSubtitleText('');
    const v = videoRef.current;
    const hls = hlsRef.current;

    // External & local <track> elements
    trackElsRef.current.forEach((el, key) => {
      try {
        if (el.track) el.track.mode = key === id ? 'hidden' : 'disabled';
      } catch {}
    });

    if (hls) {
      if (id.startsWith('hls:')) {
        const idx = parseInt(id.slice(4), 10);
        if (!isNaN(idx)) {
          try {
            hls.subtitleDisplay = true;
            hls.subtitleTrack = idx;
            // We render cues ourselves for consistent styling + timing offset.
            hls.subtitleDisplay = false;
          } catch {}
        }
      } else {
        try {
          hls.subtitleTrack = -1;
          hls.subtitleDisplay = false;
        } catch {}
      }
    }

    if (v) {
      const tracks = v.textTracks;
      const owned = new Set<TextTrack>();
      trackElsRef.current.forEach((el) => {
        if (el.track) owned.add(el.track);
      });
      for (let i = 0; i < tracks.length; i++) {
        const tr = tracks[i];
        if (owned.has(tr)) continue;
        if (hls) continue; // hls.js controls its own text track modes
        if (id === `native:${i}`) {
          try {
            tr.mode = 'hidden';
          } catch {}
        } else if (id === 'off') {
          try {
            tr.mode = 'disabled';
          } catch {}
        } else if (id.startsWith('native:') || id.startsWith('ext:') || id.startsWith('local:')) {
          try {
            tr.mode = 'disabled';
          } catch {}
        }
      }
    }
  }, []);

  const pendingSubSelectRef = useRef<string | null>(null);
  useEffect(() => {
    const pending = pendingSubSelectRef.current;
    if (!pending) return;
    if (!pending.startsWith('local:')) return;
    if (localSubs.some((s) => s.id === pending)) {
      pendingSubSelectRef.current = null;
      selectSubtitle(pending);
    }
  }, [localSubs, selectSubtitle]);

  const handleUploadSubtitle = useCallback(
    async (file: File) => {
      try {
        const raw = await file.text();
        const isSrt = looksLikeSrt(raw) || /\.srt$/i.test(file.name);
        const vtt = isSrt ? srtToVtt(raw) : raw;
        const blob = new Blob([vtt], { type: 'text/vtt' });
        const url = URL.createObjectURL(blob);
        localSubCounterRef.current += 1;
        const id = `local:${localSubCounterRef.current}`;
        const baseName = file.name.replace(/\.(srt|vtt)$/i, '');
        const opt: InternalSubtitleOption = {
          id,
          label: baseName || `Local subtitle ${localSubCounterRef.current}`,
          source: 'local',
          url,
        };
        pendingSubSelectRef.current = id;
        setLocalSubs((prev) => [...prev, opt]);
        setCurrentSubtitleId(id);
        showToast(`Loaded subtitle: ${opt.label}`);
      } catch {
        showToast('Could not read that subtitle file');
      }
    },
    [showToast]
  );

  const handleSubtitleStyleChange = useCallback(
    (patch: Partial<SubtitleStyle>) => {
      setPrefs((p) => ({ ...p, subtitleStyle: { ...p.subtitleStyle, ...patch } }));
    },
    []
  );

  const handleSubtitleOffsetChange = useCallback((value: number) => {
    const clamped = Math.max(-60, Math.min(60, Math.round(value * 100) / 100));
    setPrefs((p) => ({ ...p, subtitleOffset: clamped }));
  }, []);

  // Subtitle cue renderer (reads hidden TextTrack cues; applies style + offset)
  useEffect(() => {
    if (currentSubtitleId === 'off') {
      setSubtitleText('');
      return;
    }
    const extract = (track: TextTrack, t: number): string => {
      const cues = track.cues;
      if (!cues || cues.length === 0) return '';
      const parts: string[] = [];
      for (let i = 0; i < cues.length; i++) {
        const cue = cues[i] as any;
        if (cue.startTime > t) break;
        if (cue.endTime >= t) {
          const txt = cueToText(cue.text || '');
          if (txt) parts.push(txt);
        }
      }
      return parts.join('\n');
    };
    const tick = () => {
      const v = videoRef.current;
      if (!v) return;
      const t = v.currentTime - prefsRef.current.subtitleOffset;
      let text = '';
      if (currentSubtitleId.startsWith('hls:') || currentSubtitleId.startsWith('native:')) {
        const tracks = v.textTracks;
        const owned = new Set<TextTrack>();
        trackElsRef.current.forEach((el) => {
          if (el.track) owned.add(el.track);
        });
        if (currentSubtitleId.startsWith('native:')) {
          const idx = parseInt(currentSubtitleId.slice(7), 10);
          const tr = tracks[idx];
          if (tr) {
            if (tr.mode === 'disabled') {
              try {
                tr.mode = 'hidden';
              } catch {}
            }
            text = extract(tr, t);
          }
        } else {
          let target: TextTrack | null = null;
          for (let i = 0; i < tracks.length; i++) {
            const tr = tracks[i];
            if (owned.has(tr)) continue;
            if (tr.kind !== 'subtitles' && tr.kind !== 'captions') continue;
            if (tr.mode === 'disabled') continue;
            target = tr;
            break;
          }
          if (!target) {
            // hls may still be activating the track; fall back to any non-owned subtitle track
            for (let i = 0; i < tracks.length; i++) {
              const tr = tracks[i];
              if (owned.has(tr)) continue;
              if (tr.kind === 'subtitles' || tr.kind === 'captions') {
                target = tr;
                break;
              }
            }
          }
          if (target) {
            if (target.mode !== 'hidden') {
              try {
                target.mode = 'hidden';
              } catch {}
            }
            text = extract(target, t);
          }
        }
      } else {
        const el = trackElsRef.current.get(currentSubtitleId);
        const tr = el?.track;
        if (tr) {
          if (tr.mode === 'disabled') {
            try {
              tr.mode = 'hidden';
            } catch {}
          }
          text = extract(tr, t);
        }
      }
      setSubtitleText((prev) => (prev === text ? prev : text));
    };
    tick();
    const interval = setInterval(tick, 180);
    return () => clearInterval(interval);
  }, [currentSubtitleId, subtitleOptions.length, currentSrc]);

  // ------------------------------ Stats for nerds ------------------------------
  const activeHost = useMemo(() => {
    try {
      return new URL(streamLink).hostname;
    } catch {
      return '—';
    }
  }, [streamLink]);

  useEffect(() => {
    if (!prefs.showStats) return;
    const update = () => {
      const v = videoRef.current;
      const hls = hlsRef.current;
      let resolution = '—';
      if (v && v.videoWidth && v.videoHeight) resolution = `${v.videoWidth}×${v.videoHeight}`;
      let levelStr = '—';
      if (hls) {
        const levelIdx = hls.currentLevel >= 0 ? hls.currentLevel : hls.loadLevel;
        const lvl = hls.levels?.[levelIdx];
        if (lvl) {
          const info = describeLevel(lvl, levelIdx);
          levelStr = `${info.shortLabel}${hls.autoLevelEnabled ? ' (auto)' : ''}`;
        }
      } else {
        levelStr = activeStream?.quality ? String(activeStream.quality) : 'Native';
      }
      let bandwidth = '—';
      if (hls) {
        const bw = hls.bandwidthEstimate || hls.levels?.[hls.loadLevel]?.bitrate || 0;
        if (bw > 0) bandwidth = formatBitrate(bw);
      }
      let buffer = '—';
      try {
        if (v && v.buffered.length > 0) {
          const t = v.currentTime;
          let end = v.buffered.end(v.buffered.length - 1);
          for (let i = 0; i < v.buffered.length; i++) {
            if (t >= v.buffered.start(i) && t <= v.buffered.end(i)) {
              end = v.buffered.end(i);
              break;
            }
          }
          buffer = `${Math.max(0, end - t).toFixed(1)} s`;
        }
      } catch {}
      let dropped = '—';
      try {
        const q =
          v && typeof (v as any).getVideoPlaybackQuality === 'function'
            ? (v as any).getVideoPlaybackQuality()
            : null;
        if (q) dropped = `${q.droppedVideoFrames} / ${q.totalVideoFrames}`;
      } catch {}
      let videoCodec = '—';
      let audioCodec = '—';
      if (hls) {
        const levelIdx = hls.currentLevel >= 0 ? hls.currentLevel : hls.loadLevel;
        const lvl = hls.levels?.[levelIdx];
        if (lvl?.videoCodec) videoCodec = String(lvl.videoCodec).split('.')[0];
        if (lvl?.audioCodec) audioCodec = String(lvl.audioCodec).split('.')[0];
        if (audioCodec === '—' && hls.audioTracks?.length) {
          const at: any = hls.audioTracks[hls.audioTrack >= 0 ? hls.audioTrack : 0];
          if (at?.codec) audioCodec = String(at.codec).split('.')[0];
        }
      }
      let engine = 'Native <video>';
      if (hls) engine = `HLS.js v${Hls.version}`;
      else if (streamKind === 'hls') engine = 'Safari Native HLS';
      setStats({
        resolution,
        level: levelStr,
        bandwidth,
        buffer,
        dropped,
        videoCodec,
        audioCodec,
        routing: `${effectiveRoute === 'proxy' ? 'Edge Proxy' : 'Direct CDN'}${
          routingMode === 'auto' ? ' (auto)' : ''
        }`,
        host: activeHost,
        speed: `${stateRef.current.playbackSpeed}x`,
        engine,
      });
    };
    update();
    const interval = setInterval(update, 500);
    return () => clearInterval(interval);
  }, [
    prefs.showStats,
    currentSrc,
    routingMode,
    effectiveRoute,
    activeHost,
    streamKind,
    activeStream?.quality,
  ]);

  // ------------------------------ Keyboard / remote shortcuts ------------------------------
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key;
    const lower = key.length === 1 ? key.toLowerCase() : key;

    if (key === 'Escape') {
      if (activeMenu) {
        setActiveMenu(null);
        e.preventDefault();
      } else if (isFullscreen) {
        toggleFullscreen();
        e.preventDefault();
      }
      return;
    }
    if (isLocked || activeMenu) return;
    if (
      target &&
      (target.tagName === 'BUTTON' ||
        target.tagName === 'A' ||
        target.getAttribute('role') === 'slider') &&
      (key === ' ' || key === 'Enter')
    ) {
      return;
    }

    let handled = true;
    if (key === ' ' || key === 'Spacebar' || lower === 'k') {
      togglePlay();
    } else if (lower === 'arrowleft' || lower === 'j') {
      handleSkip(-skipDuration);
    } else if (lower === 'arrowright' || lower === 'l') {
      handleSkip(skipDuration);
    } else if (lower === 'arrowup') {
      handleVolumeChange(Math.min(1, prefsRef.current.volume + 0.05));
    } else if (lower === 'arrowdown') {
      handleVolumeChange(Math.max(0, prefsRef.current.volume - 0.05));
    } else if (lower === 'm') {
      handleToggleMute();
    } else if (lower === 'f') {
      toggleFullscreen();
    } else if (lower === 'p') {
      togglePiP();
    } else if (lower === 'c') {
      if (currentSubtitleId !== 'off') {
        selectSubtitle('off');
      } else if (subtitleOptions.length > 0) {
        selectSubtitle(subtitleOptions[0].id);
        showToast(`Subtitles: ${subtitleOptions[0].label}`);
      } else {
        showToast('No subtitles available for this stream');
      }
    } else if (lower === 's') {
      handleToggleStats();
    } else if (lower === 'i') {
      handleToggleImax();
    } else if (lower === 'n') {
      if (nextEpisode && onSelectEpisode) onSelectEpisode(nextEpisode);
      else showToast('No next episode available');
    } else if (lower === 'home') {
      seekTo(0, true);
    } else if (lower === 'end') {
      const v = videoRef.current;
      if (v && isFinite(v.duration)) seekTo(Math.max(0, v.duration - 1), true);
    } else if (lower === ',') {
      const i = SPEED_OPTIONS.indexOf(playbackSpeed);
      handleSpeedChange(SPEED_OPTIONS[Math.max(0, (i === -1 ? 3 : i) - 1)]);
    } else if (lower === '.') {
      const i = SPEED_OPTIONS.indexOf(playbackSpeed);
      handleSpeedChange(SPEED_OPTIONS[Math.min(SPEED_OPTIONS.length - 1, (i === -1 ? 3 : i) + 1)]);
    } else if (/^[0-9]$/.test(key)) {
      const v = videoRef.current;
      if (v && isFinite(v.duration) && v.duration > 0) {
        seekTo((v.duration * parseInt(key, 10)) / 10);
      } else {
        handled = false;
      }
    } else {
      handled = false;
    }
    if (handled) e.preventDefault();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ------------------------------ Touch & mouse gestures ------------------------------
  const isControlsVisibleRef = useRef(isControlsVisible);
  isControlsVisibleRef.current = isControlsVisible;
  const pressRef = useRef<{
    pointerId: number;
    timer: ReturnType<typeof setTimeout> | null;
    x: number;
    y: number;
    held: boolean;
    startTime: number;
    moved: boolean;
    pointerType: string;
  } | null>(null);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ time: number; x: number } | null>(null);
  const holdSpeedRef = useRef(false);

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
    };
  }, []);

  const startHoldSpeed = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    holdSpeedRef.current = true;
    setHoldSpeed(true);
    try {
      v.playbackRate = 2;
    } catch {}
  }, []);

  const stopHoldSpeed = useCallback(() => {
    if (!holdSpeedRef.current) return;
    holdSpeedRef.current = false;
    setHoldSpeed(false);
    const v = videoRef.current;
    if (v) {
      try {
        v.playbackRate = stateRef.current.playbackSpeed;
      } catch {}
    }
  }, []);

  const handleSurfacePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const s = stateRef.current;
      if (s.isLocked) {
        setShowUnlockPill(true);
        if (unlockPillTimerRef.current) clearTimeout(unlockPillTimerRef.current);
        unlockPillTimerRef.current = setTimeout(() => setShowUnlockPill(false), 3000);
        return;
      }
      if (s.activeMenu) {
        setActiveMenu(null);
        return;
      }
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const v = videoRef.current;
      if (!v) return;
      const p = {
        pointerId: e.pointerId,
        timer: null as ReturnType<typeof setTimeout> | null,
        x: e.clientX,
        y: e.clientY,
        held: false,
        startTime: Date.now(),
        moved: false,
        pointerType: e.pointerType,
      };
      pressRef.current = p;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {}
      p.timer = setTimeout(() => {
        const cur = pressRef.current;
        if (!cur || cur.moved) return;
        cur.held = true;
        startHoldSpeed();
      }, 450);
    },
    [startHoldSpeed]
  );

  const handleSurfacePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'mouse') {
        if (!stateRef.current.isLocked) showControls();
      }
      const p = pressRef.current;
      if (!p) return;
      if (Math.abs(e.clientX - p.x) > 14 || Math.abs(e.clientY - p.y) > 14) {
        p.moved = true;
        if (p.timer) {
          clearTimeout(p.timer);
          p.timer = null;
        }
        if (p.held) stopHoldSpeed();
      }
    },
    [showControls, stopHoldSpeed]
  );

  const handleSurfacePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const p = pressRef.current;
      if (!p) return;
      pressRef.current = null;
      if (p.timer) clearTimeout(p.timer);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
      if (p.held) {
        stopHoldSpeed();
        return;
      }
      if (p.moved) return;
      const elapsed = Date.now() - p.startTime;
      if (elapsed > 600) return;

      if (p.pointerType === 'mouse') {
        if (isControlsVisibleRef.current) setIsControlsVisible(false);
        else showControls();
        return;
      }

      const x = e.clientX;
      const now = Date.now();
      const last = lastTapRef.current;
      const isDouble = !!last && now - last.time < 320 && Math.abs(x - last.x) < 140;
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      if (isDouble) {
        lastTapRef.current = null;
        const rect = e.currentTarget.getBoundingClientRect();
        const rel = rect.width > 0 ? (x - rect.left) / rect.width : 0.5;
        if (rel < 0.38) handleSkip(-10);
        else if (rel > 0.62) handleSkip(10);
        else togglePlay();
        showControls();
        return;
      }
      lastTapRef.current = { time: now, x };
      singleTapTimerRef.current = setTimeout(() => {
        singleTapTimerRef.current = null;
        lastTapRef.current = null;
        if (stateRef.current.activeMenu) setActiveMenu(null);
        else if (isControlsVisibleRef.current) setIsControlsVisible(false);
        else showControls();
      }, 270);
    },
    [handleSkip, showControls, stopHoldSpeed, togglePlay]
  );

  const handleSurfacePointerCancel = useCallback(() => {
    const p = pressRef.current;
    if (p?.timer) clearTimeout(p.timer);
    pressRef.current = null;
    stopHoldSpeed();
  }, [stopHoldSpeed]);

  const handleSurfaceDoubleClick = useCallback(() => {
    if (stateRef.current.activeMenu) return;
    toggleFullscreen();
  }, [toggleFullscreen]);

  const handleCopyUrl = useCallback(async () => {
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
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  }, [streamLink]);

  const handleRetry = useCallback(() => {
    attemptedStreamsRef.current.clear();
    autoSwitchCountRef.current = 0;
    setErrorMessage(null);
    setRouteAttempt(0);
    setReloadKey((k) => k + 1);
  }, []);

  const handleBackFromOverlay = useCallback(() => {
    persistProgress();
    onBack();
  }, [onBack, persistProgress]);

  // ------------------------------ Render ------------------------------
  const fitClass =
    prefs.aspectRatio === 'cover'
      ? 'object-cover'
      : prefs.aspectRatio === 'fill'
      ? 'object-fill'
      : 'object-contain';

  const btnPrimary =
    'inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-2xl bg-vega-ctaPrimary text-vega-ctaText text-xs font-bold hover:brightness-95 transition-all';
  const btnSecondary =
    'inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-2xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold border border-white/10 transition-colors';

  const statRows: Array<[string, string]> = [
    ['Resolution', stats.resolution],
    ['Level', stats.level],
    ['Bandwidth', stats.bandwidth],
    ['Buffer ahead', stats.buffer],
    ['Frames dropped', stats.dropped],
    ['Video codec', stats.videoCodec],
    ['Audio codec', stats.audioCodec],
    ['Routing', stats.routing],
    ['Host', stats.host],
    ['Speed', stats.speed],
  ];

  const trackChildren = subtitleOptions
    .filter(
      (s) => !!s.url && (s.source === 'ext' || s.source === 'local')
    )
    .map((s) => (
      <track
        key={s.id}
        kind="subtitles"
        label={s.label}
        srcLang={s.lang || 'en'}
        src={s.url}
        ref={(el) => {
          if (el) trackElsRef.current.set(s.id, el);
          else trackElsRef.current.delete(s.id);
        }}
      />
    ));

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full bg-black overflow-hidden select-none player-root"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Poster veil (blurred until first frame renders) */}
      <div
        className={`absolute inset-0 z-0 transition-opacity duration-700 pointer-events-none ${
          hasStarted ? 'opacity-0' : 'opacity-100'
        }`}
      >
        {poster ? (
          <img
            src={poster}
            alt=""
            draggable={false}
            className="w-full h-full object-cover scale-110 blur-2xl opacity-55"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-zinc-900 via-black to-black" />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-black/10 to-black/80" />
      </div>

      {/* Video surface + gesture layer */}
      <div
        className="absolute inset-0 z-10 flex items-center justify-center touch-none"
        onPointerDown={handleSurfacePointerDown}
        onPointerMove={handleSurfacePointerMove}
        onPointerUp={handleSurfacePointerUp}
        onPointerCancel={handleSurfacePointerCancel}
        onDoubleClick={handleSurfaceDoubleClick}
      >
        <video
          ref={videoRef}
          className={`vega-video w-full h-full bg-transparent ${fitClass}`}
          style={{
            filter: prefs.imaxMode ? 'contrast(1.07) saturate(1.12) brightness(1.02)' : undefined,
            transform: prefs.imaxMode ? 'scale(1.035)' : undefined,
            visibility: mkvGuidance && !mkvTryNative ? 'hidden' : 'visible',
          }}
          playsInline
          poster={poster}
          preload="auto"
          onLoadedMetadata={handleLoadedMetadata}
          onDurationChange={handleDurationChange}
          onTimeUpdate={handleTimeUpdate}
          onProgress={handleProgress}
          onPlaying={handlePlaying}
          onPlay={handlePlay}
          onPause={handlePause}
          onWaiting={handleWaiting}
          onCanPlay={handleCanPlay}
          onSeeked={handleSeeked}
          onEnded={handleEnded}
          onError={handleVideoError}
        >
          {trackChildren}
        </video>
      </div>

      {/* Custom styled subtitle overlay */}
      {subtitleText && currentSubtitleId !== 'off' && !mkvGuidance && (
        <div
          className="absolute inset-x-0 z-20 flex justify-center px-4 pointer-events-none"
          style={{ bottom: `${prefs.subtitleStyle.bottomOffset}%` }}
        >
          <div
            className="vega-subtitle-line inline-block max-w-[92%] px-2.5 py-1 rounded-md"
            style={{
              fontSize: `${prefs.subtitleStyle.fontSize}px`,
              color: prefs.subtitleStyle.color,
              backgroundColor: `rgba(0,0,0,${prefs.subtitleStyle.bgOpacity})`,
            }}
          >
            {subtitleText}
          </div>
        </div>
      )}

      {/* Buffering spinner */}
      {isBuffering &&
        !errorMessage &&
        !mkvGuidance &&
        !needsGesture &&
        !hasEnded && (
          <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
            <div className="flex flex-col items-center gap-3 px-5 py-4 rounded-2xl bg-black/35 backdrop-blur-sm">
              <div className="w-12 h-12 rounded-full border-4 border-white/15 border-t-vega-ctaPrimary animate-spin" />
              <span className="text-[11px] font-semibold text-white/75 tracking-wide">
                Loading stream…
              </span>
            </div>
          </div>
        )}

      {/* Double-tap seek flash */}
      {seekFlash && (
        <div
          key={seekFlash.key}
          className={`absolute top-0 bottom-0 z-30 pointer-events-none flex items-center animate-seek-flash ${
            seekFlash.side === 'left'
              ? 'left-0 w-[38%] justify-start pl-5 sm:pl-10 bg-gradient-to-r from-black/45 to-transparent'
              : 'right-0 w-[38%] justify-end pr-5 sm:pr-10 bg-gradient-to-l from-black/45 to-transparent'
          }`}
        >
          <div className="flex flex-col items-center gap-1 text-white drop-shadow-lg">
            {seekFlash.side === 'left' ? (
              <RotateCcw className="w-8 h-8 sm:w-10 sm:h-10" />
            ) : (
              <RotateCw className="w-8 h-8 sm:w-10 sm:h-10" />
            )}
            <span className="text-sm sm:text-base font-bold">{seekFlash.text}</span>
          </div>
        </div>
      )}

      {/* Volume HUD */}
      {volumeHud && (
        <div
          key={volumeHud.key}
          className="absolute top-6 left-1/2 -translate-x-1/2 z-50 pointer-events-none animate-hud px-4 py-2 rounded-full bg-black/75 backdrop-blur-md border border-white/15 flex items-center gap-3"
        >
          {volumeHud.muted || volumeHud.volume === 0 ? (
            <VolumeX className="w-4 h-4 text-white/70" />
          ) : (
            <Volume2 className="w-4 h-4 text-white" />
          )}
          <div className="w-28 h-1.5 rounded-full bg-white/20 overflow-hidden">
            <div
              className="h-full bg-vega-ctaPrimary transition-all duration-100"
              style={{ width: `${Math.round((volumeHud.muted ? 0 : volumeHud.volume) * 100)}%` }}
            />
          </div>
          <span className="text-[11px] font-mono text-white w-9 text-right">
            {volumeHud.muted ? 'Mute' : `${Math.round(volumeHud.volume * 100)}%`}
          </span>
        </div>
      )}

      {/* Hold-for-2x HUD */}
      {holdSpeed && (
        <div className="absolute top-6 left-1/2 -translate-x-1/2 z-50 pointer-events-none px-4 py-2 rounded-full bg-black/80 border border-white/15 flex items-center gap-2 text-white text-sm font-bold shadow-xl">
          <SkipForward className="w-4 h-4 text-vega-ctaPrimary" />
          Holding 2× speed
        </div>
      )}

      {/* Toast */}
      {streamToast && (
        <div className="absolute top-16 sm:top-20 left-1/2 -translate-x-1/2 z-50 pointer-events-none px-4 py-2 rounded-full bg-black/80 backdrop-blur-md border border-white/10 text-xs font-semibold text-white shadow-xl max-w-[90vw] truncate">
          {streamToast}
        </div>
      )}

      {/* Stats for nerds */}
      {prefs.showStats && !errorMessage && !mkvGuidance && (
        <div className="absolute top-16 sm:top-20 right-3 z-40 w-[232px] rounded-2xl bg-black/75 backdrop-blur-xl border border-white/10 p-3 pointer-events-none shadow-2xl hidden xs:block sm:block">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-bold uppercase tracking-widest text-vega-ctaPrimary">
              Nerds Stats
            </span>
            <span className="text-[9px] font-mono text-white/40 truncate max-w-[110px]">
              {stats.engine}
            </span>
          </div>
          <div className="space-y-1">
            {statRows.map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-2 text-[10px]">
                <span className="text-white/45">{label}</span>
                <span className="font-mono text-white/90 truncate max-w-[135px] text-right">
                  {value}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Controls */}
      {!isLocked && !mkvGuidance && !errorMessage && !hasEnded && (
        <PlayerControls
          title={title}
          subtitle={episodeLabel}
          isPlaying={isPlaying}
          currentTime={currentTime}
          duration={duration}
          buffered={buffered}
          volume={prefs.volume}
          isMuted={prefs.muted}
          isFullscreen={isFullscreen}
          isLocked={isLocked}
          isBuffering={isBuffering}
          aspectRatio={prefs.aspectRatio}
          imaxMode={prefs.imaxMode}
          loudnessOn={prefs.loudnessOn}
          showStats={prefs.showStats}
          playbackSpeed={playbackSpeed}
          skipDuration={skipDuration}
          qualities={qualities}
          currentQuality={currentQuality}
          activeQualityShort={activeQualityShort}
          is4K={is4K}
          audioTracks={audioTracks}
          currentAudioTrack={currentAudioTrack}
          subtitleOptions={subtitleOptions}
          currentSubtitleId={currentSubtitleId}
          subtitleStyle={prefs.subtitleStyle}
          subtitleOffset={prefs.subtitleOffset}
          streams={streams}
          currentStreamIndex={currentStreamIndex}
          streamRoutingMode={effectiveRoute}
          isVisible={isControlsVisible}
          activeMenu={activeMenu}
          episodes={episodes}
          currentEpisodeLink={currentEpisodeLink || contentId}
          hasNextEpisode={!!nextEpisode}
          onMenuChange={setActiveMenu}
          onPlayPause={togglePlay}
          onSeek={seekTo}
          onSkip={handleSkip}
          onVolumeChange={handleVolumeChange}
          onToggleMute={handleToggleMute}
          onToggleFullscreen={toggleFullscreen}
          onTogglePiP={togglePiP}
          onToggleLock={handleToggleLock}
          onToggleRoutingMode={handleToggleRoutingMode}
          onCycleAspectRatio={handleCycleAspectRatio}
          onSetAspectRatio={handleSetAspectRatio}
          onSpeedChange={handleSpeedChange}
          onQualitySelect={handleQualitySelect}
          onAudioSelect={handleAudioSelect}
          onStreamSelect={handleStreamSelect}
          onEpisodeSelect={onSelectEpisode}
          onPlayNext={nextEpisode && onSelectEpisode ? () => onSelectEpisode(nextEpisode) : undefined}
          onSubtitleSelect={selectSubtitle}
          onUploadSubtitle={handleUploadSubtitle}
          onSubtitleStyleChange={handleSubtitleStyleChange}
          onSubtitleOffsetChange={handleSubtitleOffsetChange}
          onToggleImax={handleToggleImax}
          onToggleLoudness={handleToggleLoudness}
          onToggleStats={handleToggleStats}
          onBack={handleBackFromOverlay}
        />
      )}

      {/* Locked side pill */}
      {isLocked && (
        <button
          type="button"
          aria-label="Unlock screen"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            unlockScreen();
          }}
          className={`absolute left-0 top-1/2 -translate-y-1/2 z-50 flex flex-col items-center gap-1.5 pl-3 pr-3.5 py-4 rounded-r-2xl bg-black/65 backdrop-blur-md border border-l-0 border-white/15 text-white transition-opacity hover:opacity-100 ${
            showUnlockPill ? 'opacity-100' : 'opacity-60'
          }`}
        >
          <Lock className="w-5 h-5 text-vega-ctaPrimary" />
          <span className="text-[10px] font-bold uppercase tracking-wider">Unlock</span>
        </button>
      )}

      {/* Tap-to-play overlay when autoplay is blocked */}
      {needsGesture && !errorMessage && !mkvGuidance && (
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            attemptPlay();
          }}
          className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-4 bg-black/45 backdrop-blur-[2px] text-white"
        >
          <span className="w-20 h-20 rounded-full bg-vega-ctaPrimary text-vega-ctaText flex items-center justify-center shadow-2xl">
            <Play className="w-9 h-9 fill-current ml-1" />
          </span>
          <span className="text-sm font-bold">Tap to start playback</span>
          <span className="text-[11px] text-white/60">Your browser blocked autoplay with sound</span>
        </button>
      )}

      {/* Error overlay */}
      {errorMessage && !mkvGuidance && (
        <div
          className="absolute inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="w-full max-w-md rounded-3xl bg-[#0e0e12] border border-white/10 p-6 text-center shadow-2xl my-6">
            <div className="w-14 h-14 mx-auto mb-4 rounded-full bg-red-500/15 flex items-center justify-center">
              <AlertTriangle className="w-7 h-7 text-red-400" />
            </div>
            <h2 className="text-lg font-bold text-white mb-2">Playback failed</h2>
            <p className="text-sm text-white/60 leading-relaxed mb-2">{errorMessage}</p>
            <p className="text-[11px] text-white/40 mb-5 truncate">
              {activeStream?.server || 'Stream'} · {activeStream?.quality || 'Auto'} ·{' '}
              {streamKind.toUpperCase()}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" onClick={handleRetry} className={btnPrimary}>
                Retry
              </button>
              {routingMode !== 'proxy' && candidates.length > 1 && (
                <button type="button" onClick={() => setRoutingMode('proxy')} className={btnSecondary}>
                  Use Edge Proxy
                </button>
              )}
              {routingMode !== 'direct' && (
                <button type="button" onClick={() => setRoutingMode('direct')} className={btnSecondary}>
                  Use Direct CDN
                </button>
              )}
              {streams.length > 1 && (
                <button
                  type="button"
                  onClick={() => handleStreamSelect((currentStreamIndex + 1) % streams.length)}
                  className={btnSecondary}
                >
                  <Server className="w-3.5 h-3.5" /> Next server
                </button>
              )}
              {/^https?:\/\//i.test(streamLink) && (
                <>
                  <a href={`vlc://${streamLink}`} onClick={(e) => e.stopPropagation()} className={btnSecondary}>
                    <ExternalLink className="w-3.5 h-3.5" /> Open in VLC
                  </a>
                  <a
                    href={streamLink}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className={btnSecondary}
                  >
                    <Download className="w-3.5 h-3.5" /> Open file
                  </a>
                </>
              )}
              <button type="button" onClick={handleBackFromOverlay} className={btnSecondary}>
                <ArrowLeft className="w-3.5 h-3.5" /> Go back
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MKV / external player guidance */}
      {mkvGuidance && streamKind === 'mkv' && (
        <div
          className="absolute inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="w-full max-w-lg rounded-3xl bg-[#0e0e12] border border-white/10 p-6 shadow-2xl my-6">
            <div className="flex items-start gap-3 mb-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-400/15 flex items-center justify-center flex-shrink-0">
                <Film className="w-6 h-6 text-amber-300" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-white">
                  MKV file — open in an external player
                </h2>
                <p className="text-xs text-white/60 leading-relaxed mt-1">
                  Most browsers cannot decode Matroska (.mkv) containers, especially{' '}
                  {stream4K(activeStream) ? '4K HEVC/H.265' : 'HEVC/H.265'} releases. Use VLC or your
                  device's native player for full quality.
                </p>
              </div>
            </div>

            {mkvNote && (
              <div className="mb-3 text-xs text-amber-200/90 bg-amber-400/10 border border-amber-400/25 rounded-xl px-3 py-2">
                {mkvNote}
              </div>
            )}

            <div className="flex items-center justify-between gap-3 text-xs text-white/60 bg-white/5 rounded-xl px-3 py-2 mb-4">
              <span className="truncate">{activeStream?.server || 'Server'}</span>
              <span className="font-semibold text-white/80 whitespace-nowrap">
                {activeStream?.quality || 'Auto'} · MKV{stream4K(activeStream) ? ' · 4K' : ''}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 mb-4">
              <a
                href={`vlc://${streamLink}`}
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-2xl bg-amber-400 text-black text-xs font-bold hover:brightness-95 transition-all"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Open in VLC
              </a>
              <a
                href={`intent://${streamLink.replace(/^https?:\/\//, '')}#Intent;action=android.intent.action.VIEW;type=video/*;end`}
                onClick={(e) => e.stopPropagation()}
                className={btnSecondary}
              >
                <Play className="w-3.5 h-3.5" /> External player
              </a>
              <a
                href={streamLink}
                target="_blank"
                rel="noreferrer"
                download
                onClick={(e) => e.stopPropagation()}
                className={btnSecondary}
              >
                <Download className="w-3.5 h-3.5" /> Download file
              </a>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleCopyUrl();
                }}
                className={btnSecondary}
              >
                {copiedUrl ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" /> Copy URL
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setMkvNote(null);
                  setMkvTryNative(true);
                }}
                className={btnSecondary}
              >
                <Play className="w-3.5 h-3.5" /> Try in browser
              </button>
              <button type="button" onClick={handleBackFromOverlay} className={btnSecondary}>
                <ArrowLeft className="w-3.5 h-3.5" /> Go back
              </button>
            </div>

            {streams.length > 1 && (
              <>
                <div className="text-[10px] font-bold uppercase tracking-widest text-white/40 mb-2">
                  Other servers ({streams.length})
                </div>
                <div className="space-y-1.5 max-h-56 overflow-y-auto no-scrollbar">
                  {streams.map((s, idx) => {
                    const mkv = isMkvStream(s);
                    const hls = isHlsStream(s);
                    return (
                      <button
                        key={`${s.link}-${idx}`}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMkvNote(null);
                          setMkvTryNative(false);
                          setMkvGuidance(false);
                          handleStreamSelect(idx);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left text-xs font-semibold border transition-colors ${
                          idx === currentStreamIndex
                            ? 'bg-white/15 border-white/25 text-white'
                            : 'bg-white/5 border-white/10 text-white/75 hover:bg-white/10'
                        }`}
                      >
                        <span className="truncate">{s.server || `Server ${idx + 1}`}</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded-md border flex-shrink-0 ${
                            mkv
                              ? 'bg-amber-400/10 text-amber-300 border-amber-400/25'
                              : hls
                              ? 'bg-sky-400/10 text-sky-300 border-sky-400/25'
                              : 'bg-emerald-400/10 text-emerald-300 border-emerald-400/25'
                          }`}
                        >
                          {s.quality || 'Auto'} · {mkv ? 'MKV' : hls ? 'HLS' : 'MP4'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* End card / auto-next */}
      {hasEnded && !errorMessage && !mkvGuidance && (
        <div
          className="absolute inset-0 z-50 bg-gradient-to-t from-black via-black/85 to-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="w-full max-w-lg text-center">
            {autoNextCountdown !== null && nextEpisode ? (
              <>
                <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/50 mb-3">
                  Up next
                </div>
                <div className="flex items-center justify-center gap-4 mb-5">
                  <div className="relative w-16 h-16 flex-shrink-0">
                    <svg viewBox="0 0 36 36" className="w-16 h-16 -rotate-90">
                      <circle
                        cx="18"
                        cy="18"
                        r="15.5"
                        fill="none"
                        stroke="rgba(255,255,255,0.12)"
                        strokeWidth="3"
                      />
                      <circle
                        cx="18"
                        cy="18"
                        r="15.5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3"
                        strokeLinecap="round"
                        className="text-vega-ctaPrimary transition-all duration-1000 ease-linear"
                        strokeDasharray={2 * Math.PI * 15.5}
                        strokeDashoffset={2 * Math.PI * 15.5 * (1 - autoNextCountdown / 10)}
                      />
                    </svg>
                    <span className="absolute inset-0 flex items-center justify-center text-lg font-extrabold text-white">
                      {autoNextCountdown}
                    </span>
                  </div>
                  <div className="text-left min-w-0">
                    <h2 className="text-xl sm:text-2xl font-bold text-white line-clamp-2">
                      {nextEpisode.title}
                    </h2>
                    <p className="text-xs text-white/50 mt-1 truncate">{title}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setAutoNextCountdown(null);
                      onSelectEpisode?.(nextEpisode);
                    }}
                    className={btnPrimary}
                  >
                    <Play className="w-3.5 h-3.5 fill-current" /> Watch now
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setAutoNextDismissed(true);
                      setAutoNextCountdown(null);
                    }}
                    className={btnSecondary}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setAutoNextDismissed(true);
                      setAutoNextCountdown(null);
                      togglePlay();
                    }}
                    className={btnSecondary}
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Replay
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="w-14 h-14 mx-auto mb-4 rounded-full bg-white/10 flex items-center justify-center">
                  <Sparkles className="w-6 h-6 text-vega-ctaPrimary" />
                </div>
                <h2 className="text-xl font-bold text-white mb-2">
                  {nextEpisode ? 'Finished' : 'Playback ended'}
                </h2>
                {nextEpisode && (
                  <p className="text-sm text-white/55 mb-5">Next: {nextEpisode.title}</p>
                )}
                <div className="flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAutoNextDismissed(false);
                      setHasEnded(false);
                      togglePlay();
                    }}
                    className={btnPrimary}
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Replay
                  </button>
                  {nextEpisode && onSelectEpisode && (
                    <button
                      type="button"
                      onClick={() => onSelectEpisode(nextEpisode)}
                      className={btnSecondary}
                    >
                      <SkipForward className="w-3.5 h-3.5" /> Play next episode
                    </button>
                  )}
                  <button type="button" onClick={handleBackFromOverlay} className={btnSecondary}>
                    <ArrowLeft className="w-3.5 h-3.5" /> Back
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
