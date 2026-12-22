import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { ProviderEngine } from '../lib/providers/providerEngine';
import { Stream, Info } from '../lib/providers/types';
import { VideoPlayer } from '../components/player/VideoPlayer';
import { EpisodeItem } from '../components/player/PlayerControls';
import { useSettingsStore } from '../stores/settingsStore';
import { ArrowLeft, AlertCircle, RefreshCw } from 'lucide-react';
import { Button } from '../components/ui/Button';

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function parseQualityHeight(...parts: Array<string | undefined>): number {
  const txt = safeDecode(parts.filter(Boolean).join(' '));
  if (/2160|3840x2160|\b4k\b|uhd/i.test(txt)) return 2160;
  if (/1440|2560x1440|\b2k\b|qhd/i.test(txt)) return 1440;
  if (/1080|1920x1080|\bfhd\b/i.test(txt)) return 1080;
  if (/720|1280x720/i.test(txt)) return 720;
  if (/480|854x480/i.test(txt)) return 480;
  if (/360|640x360/i.test(txt)) return 360;
  return 0;
}

function isMkv(s: Stream): boolean {
  const link = (s.link || '').toLowerCase();
  const type = (s.type || '').toLowerCase();
  const quality = (s.quality || '').toLowerCase();
  return type === 'mkv' || /\.mkv(\?|$|#)/.test(link) || /(^|[^a-z])mkv($|[^a-z])/.test(quality);
}

function isHls(s: Stream): boolean {
  const link = (s.link || '').toLowerCase();
  const type = (s.type || '').toLowerCase();
  return type.includes('m3u8') || type === 'hls' || link.includes('.m3u8') || link.includes('m3u8');
}

function isDirectMediaUrl(target: string): boolean {
  if (!target || typeof target !== 'string') return false;
  if (!/^https?:\/\//i.test(target)) return false;
  if (target.startsWith('{') || target.endsWith('.html')) return false;
  if (target.includes('/download-') || target.includes('/archives/') || target.includes('thenaukriadda'))
    return false;
  if (/\.m3u8(\?|$|#)/i.test(target) || /\.mp4(\?|$|#)/i.test(target) || /\.webm(\?|$|#)/i.test(target))
    return true;
  if (/\.mkv(\?|$|#)/i.test(target)) return true;
  // Signed CDN paths that do not end with an extension (e.g. /video?id=...) are
  // not assumed to be media; they are usually landing pages.
  return false;
}

function sortStreams(streams: Stream[], preferredQuality: string): Stream[] {
  const preferredHeight = preferredQuality === 'auto' ? 0 : parseQualityHeight(preferredQuality);
  const score = (s: Stream): number => {
    const mkv = isMkv(s);
    const hls = isHls(s);
    const height = parseQualityHeight(s.quality, s.link, s.server);
    let total = 0;
    if (mkv) total -= 2000;
    else if (hls) total += 120;
    else if (s.type === 'mp4' || /\.mp4(\?|$)/i.test(s.link)) total += 90;
    else total += 60;
    total += height / 12; // 2160 -> 180, 1080 -> 90, 720 -> 60
    // Among equally (un)playable MKV servers, prefer the highest resolution for
    // external players (VLC) rather than dropping down to 1080p.
    if (preferredHeight > 0 && height === preferredHeight) total += 25;
    return total;
  };
  return [...streams].sort((a, b) => score(b) - score(a));
}

export const PlayerPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const defaultQuality = useSettingsStore((s) => s.defaultQuality);

  const link = searchParams.get('link') || '';
  const title = searchParams.get('title') || 'Playback';
  const poster = searchParams.get('poster') || '';
  const provider = searchParams.get('provider') || '';
  const type = searchParams.get('type') || 'movie';
  const infoUrl = searchParams.get('infoUrl') || '';

  const [streams, setStreams] = useState<Stream[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [metaInfo, setMetaInfo] = useState<Info | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const streamSeqRef = useRef(0);
  const metaSeqRef = useRef(0);

  const resolveStreams = useCallback(
    async (targetLink: string) => {
      const seq = ++streamSeqRef.current;
      if (!targetLink) {
        setError('No playback link provided');
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      setError(null);

      const directFallback = (): boolean => {
        if (!isDirectMediaUrl(targetLink)) return false;
        const lower = targetLink.toLowerCase();
        setStreams([
          {
            server: 'Direct Stream',
            link: targetLink,
            type: lower.includes('.m3u8') || lower.includes('m3u8')
              ? 'm3u8'
              : lower.includes('.mkv')
              ? 'mkv'
              : lower.includes('.webm')
              ? 'webm'
              : 'mp4',
            quality:
              parseQualityHeight(targetLink) >= 1440
                ? '2160p (4K)'
                : parseQualityHeight(targetLink) === 1440
                ? '1440p (2K)'
                : parseQualityHeight(targetLink) > 0
                ? `${parseQualityHeight(targetLink)}p`
                : 'Direct',
          },
        ]);
        setIsLoading(false);
        return true;
      };

      if (!provider) {
        if (directFallback()) return;
        setError('No provider was specified for this playback link.');
        setIsLoading(false);
        return;
      }

      try {
        const engine = ProviderEngine.getInstance();
        const preferredQuality = useSettingsStore.getState().defaultQuality;
        const timeout = new Promise<never>((_, reject) => {
          setTimeout(
            () =>
              reject(
                new Error(
                  'Timed out while resolving streams from the provider. The source server may be slow or offline.'
                )
              ),
            45000
          );
        });
        const resolved = await Promise.race([engine.getStream(provider, targetLink, type), timeout]);
        if (seq !== streamSeqRef.current) return; // stale request (episode/stream changed)

        if (!resolved || resolved.length === 0) {
          if (directFallback()) return;
          throw new Error(
            'No playable video streams were returned by this provider for the selected title/episode. Try another server/episode or switch provider.'
          );
        }

        setStreams(sortStreams(resolved, preferredQuality));
        setIsLoading(false);
      } catch (err: any) {
        if (seq !== streamSeqRef.current) return;
        console.warn('Stream extraction warning:', err);
        if (directFallback()) return;
        setError(
          err?.message ||
            'Failed to resolve playable streams. Please return to Details and select an episode, or switch provider.'
        );
        setIsLoading(false);
      }
    },
    [provider, type]
  );

  // Resolve streams when the link / provider / type changes
  useEffect(() => {
    resolveStreams(link);
    return () => {
      // Invalidate in-flight resolution on link change / unmount
      streamSeqRef.current++;
    };
  }, [link, provider, type, retryNonce, resolveStreams]);

  // Load metadata (series episode list) — engine caches + dedupes meta requests
  useEffect(() => {
    const metaTarget = infoUrl || link;
    if (!metaTarget || !provider) {
      setMetaInfo(null);
      return;
    }
    const seq = ++metaSeqRef.current;
    const engine = ProviderEngine.getInstance();
    engine
      .getMeta(provider, metaTarget)
      .then((m) => {
        if (seq === metaSeqRef.current) setMetaInfo(m);
      })
      .catch(() => {
        // Metadata is optional for playback; keep whatever we already had
      });
    return () => {
      metaSeqRef.current++;
    };
  }, [infoUrl, link, provider]);

  // Flat list of episodes from metaInfo
  const allEpisodes = useMemo<EpisodeItem[]>(() => {
    if (!metaInfo?.linkList) return [];
    const list: EpisodeItem[] = [];
    // MovieBox lists the same episode once per audio language group (8x).
    // Collapse duplicates by their season/episode code; keep other titles as-is.
    const seenSeasonEp = new Set<string>();
    metaInfo.linkList.forEach((group) => {
      group.directLinks?.forEach((item) => {
        const epTitle = item.title || group.title;
        const m = /S(\d+)\s*E(\d+)/i.exec(epTitle);
        if (m) {
          const key = `S${m[1]}E${m[2]}`;
          if (seenSeasonEp.has(key)) return;
          seenSeasonEp.add(key);
        }
        if (item.link) list.push({ title: epTitle, link: item.link });
      });
    });
    return list;
  }, [metaInfo]);

  const currentEpisode = useMemo(
    () => allEpisodes.find((e) => e.link === link),
    [allEpisodes, link]
  );

  const nextEpisode = useMemo(() => {
    if (allEpisodes.length === 0) return undefined;
    const idx = allEpisodes.findIndex((e) => e.link === link);
    if (idx >= 0 && idx < allEpisodes.length - 1) return allEpisodes[idx + 1];
    return undefined;
  }, [allEpisodes, link]);

  const episodeLabel = useMemo(() => {
    if (currentEpisode?.title) return currentEpisode.title;
    if (metaInfo?.title && title.startsWith(`${metaInfo.title} - `)) {
      return title.slice(metaInfo.title.length + 3);
    }
    return undefined;
  }, [currentEpisode, metaInfo, title]);

  const handleSelectEpisode = useCallback(
    (ep: EpisodeItem) => {
      setSearchParams({
        link: ep.link,
        title: `${metaInfo?.title || title} - ${ep.title}`,
        poster,
        provider,
        type,
        infoUrl: infoUrl || link,
      });
    },
    [infoUrl, link, metaInfo, poster, provider, setSearchParams, title, type]
  );

  const handleRetry = useCallback(() => {
    setRetryNonce((n) => n + 1);
  }, []);

  if (isLoading) {
    return (
      <div className="fixed inset-0 bg-black flex flex-col items-center justify-center z-50 p-6">
        {poster && (
          <img
            src={poster}
            alt=""
            className="absolute inset-0 w-full h-full object-cover scale-110 blur-3xl opacity-20 pointer-events-none"
          />
        )}
        <div className="relative flex flex-col items-center">
          <div className="w-16 h-16 border-4 border-vega-ctaPrimary/30 border-t-vega-ctaPrimary rounded-full animate-spin mb-4" />
          <h2 className="text-lg font-bold text-white mb-1 text-center">Connecting Stream Server…</h2>
          <p className="text-xs text-vega-textSecondary max-w-sm text-center">
            Resolving playable media endpoints for {title}
          </p>
        </div>
      </div>
    );
  }

  if (error || streams.length === 0) {
    return (
      <div className="fixed inset-0 bg-black flex flex-col items-center justify-center p-6 z-50 text-center">
        <div className="w-16 h-16 rounded-full bg-vega-surface2 flex items-center justify-center mb-4">
          <AlertCircle className="w-8 h-8 text-vega-error" />
        </div>
        <h2 className="text-xl font-bold text-white mb-2">Stream Playback Failed</h2>
        <p className="text-sm text-vega-textSecondary max-w-md mb-6 leading-relaxed">
          {error || 'No stream URLs were found for this item.'}
        </p>
        <div className="flex gap-3">
          <Button variant="primary" onClick={handleRetry}>
            <RefreshCw className="w-4 h-4 mr-2" />
            Retry
          </Button>
          <Button variant="secondary" onClick={() => navigate(-1)}>
            <ArrowLeft className="w-4 h-4 mr-2" />
            Go Back
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black z-50 w-screen h-screen overflow-hidden">
      <VideoPlayer
        streams={streams}
        title={title}
        poster={poster}
        contentId={link}
        providerValue={provider}
        type={type}
        episodeLabel={episodeLabel}
        episodes={allEpisodes}
        currentEpisodeLink={link}
        nextEpisode={nextEpisode}
        onSelectEpisode={handleSelectEpisode}
        onBack={() => navigate(-1)}
      />
    </div>
  );
};
