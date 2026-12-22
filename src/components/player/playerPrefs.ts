export type AspectRatioMode = 'contain' | 'cover' | 'fill';
export type RoutingMode = 'auto' | 'direct' | 'proxy';

export interface SubtitleStyle {
  fontSize: number; // px
  color: string;
  bgOpacity: number; // 0..1
  bottomOffset: number; // percentage from bottom
}

export interface PlayerPrefs {
  volume: number;
  muted: boolean;
  aspectRatio: AspectRatioMode;
  imaxMode: boolean;
  loudnessOn: boolean;
  subtitleStyle: SubtitleStyle;
  subtitleOffset: number; // seconds (positive = later)
  showStats: boolean;
}

const KEY = 'vega_player_prefs_v1';

export const defaultSubtitleStyle: SubtitleStyle = {
  fontSize: 26,
  color: '#ffffff',
  bgOpacity: 0.65,
  bottomOffset: 10,
};

export const defaultPlayerPrefs: PlayerPrefs = {
  volume: 1,
  muted: false,
  aspectRatio: 'contain',
  imaxMode: false,
  loudnessOn: false,
  subtitleStyle: defaultSubtitleStyle,
  subtitleOffset: 0,
  showStats: false,
};

export function loadPlayerPrefs(): PlayerPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...defaultPlayerPrefs, subtitleStyle: { ...defaultSubtitleStyle } };
    const parsed = JSON.parse(raw);
    const ar = ['contain', 'cover', 'fill'].includes(parsed?.aspectRatio)
      ? parsed.aspectRatio
      : defaultPlayerPrefs.aspectRatio;
    return {
      ...defaultPlayerPrefs,
      ...parsed,
      aspectRatio: ar,
      volume:
        typeof parsed?.volume === 'number' && parsed.volume >= 0 && parsed.volume <= 1
          ? parsed.volume
          : 1,
      subtitleOffset:
        typeof parsed?.subtitleOffset === 'number' ? parsed.subtitleOffset : 0,
      subtitleStyle: { ...defaultSubtitleStyle, ...(parsed?.subtitleStyle || {}) },
    };
  } catch {
    return { ...defaultPlayerPrefs, subtitleStyle: { ...defaultSubtitleStyle } };
  }
}

export function savePlayerPrefs(prefs: PlayerPrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}
