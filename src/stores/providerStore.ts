import { create } from 'zustand';
import { ProviderManifest, ProviderSource } from '../lib/providers/types';
import {
  ProviderEngine,
  ZENDA_SOURCE_URL,
  normalizeSourceUrl,
} from '../lib/providers/providerEngine';
import { useSettingsStore } from './settingsStore';

export interface ProviderStoreState {
  sources: ProviderSource[];
  activeSourceId: string;
  manifests: ProviderManifest[];
  activeProvider: ProviderManifest | null;
  isLoading: boolean;
  error: string | null;

  // Actions
  loadSources: () => void;
  loadProviders: (sourceUrl?: string) => Promise<void>;
  setActiveProvider: (value: string) => void;
  addSource: (name: string, url: string) => Promise<void>;
  removeSource: (id: string) => void;
  setActiveSource: (id: string) => Promise<void>;
}

const SOURCES_STORAGE_KEY = 'vega_provider_sources_v6';

export const DEFAULT_SOURCES: ProviderSource[] = [
  {
    id: 'zenda-official',
    name: 'Vega Movies & Series (Official Zenda)',
    url: ZENDA_SOURCE_URL,
    enabled: true,
  },
];

// Blacklisted providers (adult, dead domains, cloudflare-blocked, or non-working)
export const DISALLOWED_PROVIDERS = new Set([
  'xvideos',
  'pornhub',
  'rule34video',
  '1cinevood', // dead domain (ENOTFOUND / 502)
  'cinevood',
  'kartoons', // requires account linking
  'kartoons2', // empty
  'internetarchive', // 400 error
  'rareanimes', // empty
  'torrentio', // empty / 404
  'anikoto', // empty
  'kickassanime', // empty
  'animesub', // empty
  'livetgtv', // invalid channel link
  'netflixmirror', // Cloudflare 403 bot block on mobile
  'primemirror', // Cloudflare 403 bot block on mobile
  'disneymirror', // Cloudflare 403 bot block on mobile
  'kisskh', // broken URL format
  // All 27 disabled providers from Zenda manifest
  'multi',
  'world4u',
  'protonmovies',
  'cinemaluxe',
  'filmyfly',
  'moviebox',
  'mkvdrama',
  'kmmovies',
  'katmoviefix',
  'ringz',
  'ogomovies',
  'a111477',
  'vadapav',
  'moviesapi',
  'ridomovies',
  'flixhq',
  'primewire',
  'hianime',
  'animetsu',
  'tokyoinsider',
  'dooflix',
  'guardahd',
  'skymoviehd',
  'joya9tv',
  'uniquestream',
  'cinefreak',
  'everything',
  // 15 broken providers removed 2026-11-25 (live sweep: catalog -> posts ->
  // meta -> getStream returned no playable streams or a hard error).
  // These are broken in Zenda's provider code / their upstream sites, not
  // in this repo; re-check and remove from this list if one starts working.
  'drive', // 0 streams (6 direct links, none resolve)
  'mod', // 0 streams
  'uhd', // 0 streams
  'topmovies', // 0 streams
  'mxplayer', // 0 streams
  'youtube', // 0 streams
  '1flex', // 0 streams
  'gokuhd', // HubCloud extract failed
  'eonmovies', // no supported download mirrors
  'showbox', // metadata 403, 0 streams
  'luxmovies', // HubCloud extract failed (403)
  'animesalt', // 0 posts (403)
  'animeworld', // 0 posts
  'zeefliz', // posts failed: _c.delete is not a function
  // Re-audited 2026-12-21 against the relative-URL fix (4-stage live audit):
  // newly verified broken -> added here; moviezwap now passes all stages and
  // was removed from this list.
  'castle', // 0 streams
  'cncverse', // posts empty
  'movies4u', // 0 streams (~90s per call)
]);

// Fallback manifests available instantly offline (Strictly Official, Verified Active Zenda Providers)
const FALLBACK_MANIFESTS: ProviderManifest[] = [
  {
    display_name: 'MovieBox Web',
    value: 'movieBoxWeb',
    version: '2.16',
    icon: 'https://cdn.jsdelivr.net/gh/Zenda-Cross/vega-providers@main/assets/movieBoxWeb.png',
    type: 'global',
    disabled: false,
    hasSettings: true,
  },
  {
    display_name: 'MultiStream',
    value: 'autoEmbed',
    version: '3.13',
    icon: 'https://cdn.jsdelivr.net/gh/Zenda-Cross/vega-providers@main/assets/autoEmbed.png',
    type: 'global',
    disabled: false,
    hasSettings: true,
  },
  {
    display_name: '4khdHub',
    value: '4khdhub',
    version: '2.22',
    icon: 'https://cdn.jsdelivr.net/gh/Zenda-Cross/vega-providers@main/assets/4khdhub.png',
    type: 'global',
    disabled: false,
    hasSettings: true,
  },
  {
    display_name: 'KatMoviesHd',
    value: 'katmovies',
    version: '1.41',
    icon: 'https://cdn.jsdelivr.net/gh/Zenda-Cross/vega-providers@main/assets/katmovies.png',
    type: 'global',
    disabled: false,
    hasSettings: true,
  },
  {
    display_name: 'HdHub4u',
    value: 'hdhub4u',
    version: '2.31',
    icon: 'https://cdn.jsdelivr.net/gh/Zenda-Cross/vega-providers@main/assets/hdhub4u.png',
    type: 'global',
    disabled: false,
    hasSettings: true,
  },
  {
    display_name: 'VMovies',
    value: 'vega',
    version: '2.54',
    icon: 'https://cdn.jsdelivr.net/gh/Zenda-Cross/vega-providers@main/assets/vega.png',
    type: 'global',
    disabled: false,
    hasSettings: true,
  },
  {
    display_name: 'DramaCool',
    value: 'dramacool',
    version: '1.5',
    icon: 'https://cdn.jsdelivr.net/gh/Zenda-Cross/vega-providers@main/assets/dramacool.png',
    type: 'global',
    disabled: false,
    hasSettings: false,
  },
  {
    display_name: 'MoviezWap',
    value: 'moviezwap',
    version: '1.4',
    icon: 'https://cdn.jsdelivr.net/gh/Zenda-Cross/vega-providers@main/assets/moviezwap.png',
    type: 'global',
    disabled: false,
    hasSettings: false,
  },
  {
    display_name: 'MovieLinkBD',
    value: 'movielinkdb',
    version: '1.03',
    icon: 'https://cdn.jsdelivr.net/gh/Zenda-Cross/vega-providers@main/assets/movielinkdb.png',
    type: 'global',
    disabled: false,
    hasSettings: false,
  },
  {
    display_name: 'AniDream',
    value: 'aniDream',
    version: '1.6',
    icon: 'https://cdn.jsdelivr.net/gh/Zenda-Cross/vega-providers@main/assets/aniDream.png',
    type: 'global',
    disabled: false,
    hasSettings: false,
  },
  {
    display_name: 'ExtraFlix',
    value: 'extraflix',
    version: '1.1',
    icon: 'https://cdn.jsdelivr.net/gh/Zenda-Cross/vega-providers@main/assets/extraflix.png',
    type: 'global',
    disabled: false,
    hasSettings: false,
  },
  {
    display_name: 'Live TV',
    value: 'liveTv',
    version: '1.1',
    icon: 'https://cdn.jsdelivr.net/gh/Zenda-Cross/vega-providers@main/assets/liveTv.png',
    type: 'global',
    disabled: false,
    hasSettings: false,
  },
];

const getFallbackManifests = () =>
  FALLBACK_MANIFESTS.filter((m) => !m.disabled && !DISALLOWED_PROVIDERS.has(m.value.toLowerCase()));

const resolveInitialActive = (): ProviderManifest => {
  const fallbacks = getFallbackManifests();
  try {
    const stored = useSettingsStore.getState().activeProviderValue;
    const match = fallbacks.find((m) => m.value === stored);
    if (match) return match;
  } catch {
    // ignore storage access errors
  }
  return fallbacks.find((m) => m.value === 'movieBoxWeb') || fallbacks[0];
};

const loadStoredSources = (): ProviderSource[] => {
  try {
    const raw = localStorage.getItem(SOURCES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const sanitized = parsed
          .filter(
            (s) =>
              s &&
              s.url &&
              !s.url.includes('Manimanjar') &&
              !s.id?.includes('custom-vega')
          )
          .map((s) => ({
            ...s,
            url: normalizeSourceUrl(s.url),
          }));
        if (sanitized.length > 0) return sanitized;
      }
    }
  } catch (e) {
    console.warn('Failed to load stored sources:', e);
  }
  return DEFAULT_SOURCES;
};

const saveStoredSources = (sources: ProviderSource[]) => {
  try {
    localStorage.setItem(SOURCES_STORAGE_KEY, JSON.stringify(sources));
  } catch (e) {
    console.warn('Failed to save sources:', e);
  }
};

export const useProviderStore = create<ProviderStoreState>((set, get) => ({
  sources: loadStoredSources(),
  activeSourceId: 'zenda-official',
  manifests: getFallbackManifests(),
  activeProvider: resolveInitialActive(),
  isLoading: false,
  error: null,

  loadSources: () => {
    const sources = loadStoredSources();
    set({ sources });
  },

  loadProviders: async (customSourceUrl?: string) => {
    set({ isLoading: true, error: null });
    try {
      const { sources } = get();
      const engine = ProviderEngine.getInstance();

      // If a specific custom source was requested, load it and merge it with
      // the other enabled sources so adding a source never hides the built-in
      // providers.
      if (customSourceUrl) {
        const rawManifests = await engine.loadManifest(customSourceUrl);
        const others = await Promise.all(
          sources
            .filter((s) => s.enabled && normalizeSourceUrl(s.url) !== normalizeSourceUrl(customSourceUrl))
            .map(async (s) => {
              try {
                return await engine.loadManifest(s.url);
              } catch {
                return [];
              }
            })
        );
        const combined = [...others.flat(), ...rawManifests];
        const seen = new Set<string>();
        const manifests: ProviderManifest[] = [];
        for (const m of combined) {
          const key = String(m.value || '').toLowerCase();
          if (!key || seen.has(key) || m.disabled || DISALLOWED_PROVIDERS.has(key)) continue;
          seen.add(key);
          manifests.push(m);
        }
        const storedActive = useSettingsStore.getState().activeProviderValue;
        let active = manifests.find((m) => m.value === storedActive);
        if (!active) {
          active =
            manifests.find((m) => m.value === 'movieBoxWeb') ||
            manifests.find((m) => m.value === 'autoEmbed') ||
            manifests.find((m) => !m.disabled) ||
            getFallbackManifests()[0];
        }
        set({
          manifests: manifests.length > 0 ? manifests : getFallbackManifests(),
          activeProvider: active,
          isLoading: false,
        });
        if (active) {
          useSettingsStore.getState().setActiveProviderValue(active.value);
        }
        return;
      }

      // Simultaneously load all enabled sources and merge without duplicates
      const manifestPromises = sources
        .filter((s) => s.enabled)
        .map(async (s) => {
          try {
            return await engine.loadManifest(s.url);
          } catch {
            return [];
          }
        });

      const allResults = await Promise.all(manifestPromises);
      const combined = allResults.flat();

      // Deduplicate manifests by value, strictly filter disabled and disallowed
      const seen = new Set<string>();
      const mergedManifests: ProviderManifest[] = [];
      for (const m of combined) {
        if (
          !seen.has(m.value) &&
          !m.disabled &&
          !DISALLOWED_PROVIDERS.has(m.value.toLowerCase())
        ) {
          seen.add(m.value);
          mergedManifests.push(m);
        }
      }

      const finalManifests = mergedManifests.length > 0 ? mergedManifests : getFallbackManifests();

      // Determine active provider: stored -> movieBoxWeb -> autoEmbed -> drive -> first non-disabled
      let storedActive = useSettingsStore.getState().activeProviderValue;
      if (!storedActive || DISALLOWED_PROVIDERS.has(storedActive.toLowerCase())) {
        storedActive = 'movieBoxWeb';
      }

      let active = finalManifests.find(
        (m) => m.value === storedActive && !m.disabled && !DISALLOWED_PROVIDERS.has(m.value.toLowerCase())
      );
      if (!active) {
        active =
          finalManifests.find((m) => m.value === 'movieBoxWeb' && !m.disabled) ||
          finalManifests.find((m) => m.value === 'autoEmbed' && !m.disabled) ||
          finalManifests.find((m) => m.value === 'drive' && !m.disabled) ||
          finalManifests.find((m) => !m.disabled) ||
          getFallbackManifests()[0];
      }

      set({
        manifests: finalManifests,
        activeProvider: active,
        isLoading: false,
      });

      if (active) {
        useSettingsStore.getState().setActiveProviderValue(active.value);
      }
    } catch (err: any) {
      console.warn('Failed to load live manifests, using fallbacks:', err);
      const fallbackActive = getFallbackManifests()[0];
      set({
        manifests: getFallbackManifests(),
        activeProvider: fallbackActive,
        isLoading: false,
      });
      useSettingsStore.getState().setActiveProviderValue(fallbackActive.value);
    }
  },

  setActiveProvider: (value: string) => {
    if (DISALLOWED_PROVIDERS.has(value.toLowerCase())) return;
    const { manifests } = get();
    let found = manifests.find((m) => m.value === value && !m.disabled);
    if (!found) {
      found = getFallbackManifests().find((m) => m.value === value);
    }
    if (found) {
      set({ activeProvider: found });
      useSettingsStore.getState().setActiveProviderValue(found.value);
    }
  },

  addSource: async (name: string, url: string) => {
    const cleanUrl = url.trim().replace(/\/+$/, '');
    const newSource: ProviderSource = {
      id: `src-${Date.now()}`,
      name: name.trim() || 'Custom Provider Source',
      url: cleanUrl,
      enabled: true,
    };

    const updated = [...get().sources, newSource];
    set({ sources: updated, activeSourceId: newSource.id });
    saveStoredSources(updated);

    await get().loadProviders(cleanUrl);
  },

  removeSource: (id: string) => {
    const updated = get().sources.filter((s) => s.id !== id);
    if (updated.length === 0) return;
    const newActiveId = updated[0].id;
    set({ sources: updated, activeSourceId: newActiveId });
    saveStoredSources(updated);
    get().loadProviders(updated[0].url);
  },

  setActiveSource: async (id: string) => {
    const found = get().sources.find((s) => s.id === id);
    if (found) {
      set({ activeSourceId: id });
      await get().loadProviders(found.url);
    }
  },
}));
