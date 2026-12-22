export function formatClock(seconds: number): string {
  if (!isFinite(seconds) || isNaN(seconds) || seconds < 0) return '0:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
  }
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export function looksLikeSrt(text: string): boolean {
  return !/^\s*WEBVTT/i.test(text) && /\d{2}:\d{2}:\d{2},\d{3}\s*-->\s*\d{2}:\d{2}:\d{2},\d{3}/.test(text);
}

/** Converts SubRip (.srt) to WebVTT (.vtt) so browsers can parse it. */
export function srtToVtt(text: string): string {
  const body = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(
      /(\d{2}:\d{2}:\d{2}),(\d{3})(\s*-->\s*)(\d{2}:\d{2}:\d{2}),(\d{3})/g,
      '$1.$2$3$4.$5'
    );
  return `WEBVTT\n\n${body}`;
}

/** Converts cue HTML into readable plain text (safe, no tags). */
export function cueToText(input: string): string {
  if (!input) return '';
  try {
    const div = document.createElement('div');
    // Preserve line breaks from <br>
    div.innerHTML = input.replace(/<br\s*\/?>/gi, '\n');
    return (div.textContent || '').trim();
  } catch {
    return input.replace(/<[^>]+>/g, '').trim();
  }
}

export function formatBitrate(bps?: number): string {
  if (!bps || !isFinite(bps) || bps <= 0) return '—';
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(2)} Mbps`;
  if (bps >= 1000) return `${Math.round(bps / 1000)} kbps`;
  return `${Math.round(bps)} bps`;
}

export function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null || !isFinite(bytes) || bytes < 0) return '—';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}
