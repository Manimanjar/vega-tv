/**
 * Vega Web - High-Speed Vercel Edge Serverless CORS & Video Streaming Proxy
 * 
 * Powered by Vercel Edge Runtime (global CDN nodes in 300+ locations):
 * - Unlimited video streaming via direct Web Stream piping (no memory buffering)
 * - Automatic Referer & Origin injection to bypass video CDN 403 Forbidden blocks
 * - HLS M3U8 Playlist rewriting (routes all child playlists and segments through proxy)
 * - HTTP 206 Partial Content range requests for instant scrubbing/seeking
 * - Universal CORS headers for web browsers and Smart TVs
 */

export const config = {
  runtime: 'edge',
};

export default async function handler(request) {
  // 1. CORS Preflight OPTIONS
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Max-Age': '86400',
      },
    });
  }

  const reqUrl = new URL(request.url);
  const targetUrl = reqUrl.searchParams.get('url');

  if (!targetUrl) {
    return new Response(
      JSON.stringify({
        app: 'Vega Web Edge Proxy',
        status: 'online',
        usage: `${reqUrl.origin}/api/proxy?url=https://example.com/stream.m3u8`,
        version: '3.2.0',
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        },
      }
    );
  }

  let cleanTargetUrl = targetUrl;
  if (cleanTargetUrl.includes('hubcloud.cx')) {
    cleanTargetUrl = cleanTargetUrl.replace('hubcloud.cx', 'hubcloud.mov');
  }
  if (cleanTargetUrl.includes('hubcloud.club')) {
    cleanTargetUrl = cleanTargetUrl.replace('hubcloud.club', 'hubcloud.mov');
  }

  try {
    const parsedTarget = new URL(cleanTargetUrl);

    // Only http(s), and never the app's own private network / loopback.
    if (parsedTarget.protocol !== 'http:' && parsedTarget.protocol !== 'https:') {
      return new Response(JSON.stringify({ error: 'Unsupported protocol' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      });
    }
    const host = parsedTarget.hostname.toLowerCase();
    const isPrivate =
      host === 'localhost' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^169\.254\./.test(host) ||
      host === '0.0.0.0';
    if (isPrivate) {
      return new Response(JSON.stringify({ error: 'Target host not allowed' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      });
    }

    // Build upstream request headers - strip all proxy and datacenter fingerprints
    const upstreamHeaders = new Headers();

    // Copy only safe headers from request
    for (const [key, value] of request.headers.entries()) {
      const lower = key.toLowerCase();
      if (
        !lower.startsWith('x-vercel') &&
        !lower.startsWith('x-forwarded') &&
        lower !== 'x-real-ip' &&
        lower !== 'via' &&
        lower !== 'host' &&
        lower !== 'origin' &&
        lower !== 'referer' &&
        lower !== 'cookie'
      ) {
        upstreamHeaders.set(key, value);
      }
    }

    // Extract custom referer / origin if passed
    const customReferer = reqUrl.searchParams.get('referer') || request.headers.get('x-proxy-referer');
    const customOrigin = reqUrl.searchParams.get('origin') || request.headers.get('x-proxy-origin');

    if (customReferer) {
      upstreamHeaders.set('Referer', customReferer);
    } else {
      upstreamHeaders.set('Referer', `${parsedTarget.origin}/`);
    }

    if (customOrigin) {
      upstreamHeaders.set('Origin', customOrigin);
    } else if (customReferer) {
      try {
        upstreamHeaders.set('Origin', new URL(customReferer).origin);
      } catch {
        upstreamHeaders.set('Origin', parsedTarget.origin);
      }
    } else {
      upstreamHeaders.set('Origin', parsedTarget.origin);
    }

    upstreamHeaders.set(
      'User-Agent',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    );
    upstreamHeaders.set('Accept-Language', 'en-US,en;q=0.9');
    upstreamHeaders.set('Sec-Ch-Ua', '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"');
    upstreamHeaders.set('Sec-Ch-Ua-Mobile', '?0');
    upstreamHeaders.set('Sec-Ch-Ua-Platform', '"Windows"');

    // Forward range header for video player scrubbing
    const range = request.headers.get('range');
    if (range) {
      upstreamHeaders.set('Range', range);
    }

    const upstreamFetch = (hdrs) =>
      fetch(cleanTargetUrl, {
        method: request.method,
        headers: hdrs,
        body: request.method !== 'GET' && request.method !== 'HEAD' ? request.body : undefined,
        redirect: 'follow',
      });

    let upstreamResponse = await upstreamFetch(upstreamHeaders);

    // Some CDNs reject requests that carry a Referer/Origin (hotlink
    // protection) and answer with an HTML 403/404 page — this is common for
    // HLS segment hosts. Retry once without those headers before giving up.
    const firstCt = (upstreamResponse.headers.get('content-type') || '').toLowerCase();
    const blockedOrHtmlRange =
      [401, 403, 404, 451].includes(upstreamResponse.status) ||
      // Hotlink-protected segment hosts sometimes answer HTTP 206 with an HTML
      // error page when a Range request carries a foreign Referer.
      (firstCt.includes('text/html') && !!request.headers.get('range'));
    if (blockedOrHtmlRange && (request.method === 'GET' || request.method === 'HEAD')) {
      try {
        await upstreamResponse.body?.cancel();
      } catch {}
      const retryHeaders = new Headers(upstreamHeaders);
      retryHeaders.delete('referer');
      retryHeaders.delete('origin');
      upstreamResponse = await upstreamFetch(retryHeaders);
    }

    // Build response headers with universal CORS
    const responseHeaders = new Headers(upstreamResponse.headers);
    // fetch() already decoded the body, so the upstream content-encoding is a
    // lie the browser would try to undo (ERR_CONTENT_DECODING_FAILED), and the
    // original content-length no longer matches the decoded body.
    if (responseHeaders.has('content-encoding')) {
      responseHeaders.delete('content-encoding');
      responseHeaders.delete('content-length');
    }
    responseHeaders.set('Access-Control-Allow-Origin', '*');
    responseHeaders.set('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, DELETE, OPTIONS');
    responseHeaders.set('Access-Control-Allow-Headers', '*');
    responseHeaders.set('Access-Control-Expose-Headers', '*');
    // Only advertise range support when the upstream actually supports it.
    if (upstreamResponse.status === 206 || upstreamResponse.headers.has('content-range')) {
      responseHeaders.set('Accept-Ranges', 'bytes');
    } else if (!upstreamResponse.headers.has('content-range')) {
      responseHeaders.delete('accept-ranges');
    }

    // Remove security headers that prevent iframe/video playback
    responseHeaders.delete('content-security-policy');
    responseHeaders.delete('content-security-policy-report-only');
    responseHeaders.delete('x-frame-options');

    // Check if response is an M3U8 HLS playlist. Some providers disguise
    // playlists as .jpg/.png with image/* content-types, so also sniff small
    // suspicious bodies instead of relying on URL/content-type alone.
    const contentType = (upstreamResponse.headers.get('content-type') || '').toLowerCase();
    const isM3u8 =
      contentType.includes('mpegurl') ||
      contentType.includes('application/x-mpegurl') ||
      cleanTargetUrl.includes('.m3u8') ||
      cleanTargetUrl.includes('m3u8');
    const suspectPlaylist =
      isM3u8 ||
      contentType.startsWith('image/') ||
      contentType.includes('text/plain') ||
      contentType.includes('octet-stream') ||
      /\.(m3u8|m3u|jpg|jpeg|png|txt)(\?|$)/i.test(cleanTargetUrl);
    const lenHeader = upstreamResponse.headers.get('content-length');
    const lenNum = lenHeader ? parseInt(lenHeader, 10) : NaN;
    const canSniff = !isFinite(lenNum) || lenNum <= 4_000_000;

    if (suspectPlaylist && canSniff && upstreamResponse.ok && request.method === 'GET') {
      const rawBuf = await upstreamResponse.arrayBuffer();
      const headBytes = new Uint8Array(rawBuf.slice(0, Math.min(rawBuf.byteLength, 64)));
      const headText = new TextDecoder().decode(headBytes);
      const looksM3u = headText.replace(/^\uFEFF/, '').trimStart().startsWith('#EXTM3U');
      if (looksM3u) {
        const text = new TextDecoder().decode(rawBuf);
        const targetBase = new URL(cleanTargetUrl);
        const refParam = customReferer ? `&referer=${encodeURIComponent(customReferer)}` : '';
        const origParam = customOrigin ? `&origin=${encodeURIComponent(customOrigin)}` : '';
        const proxyPath = reqUrl.pathname;

        const rewriteUri = (rawUri) => {
          try {
            const resolved = new URL(rawUri, targetBase).href;
            return `${reqUrl.pathname}?url=${encodeURIComponent(resolved)}${refParam}${origParam}`;
          } catch {
            return rawUri;
          }
        };

        const rewritten = text
          .split('\n')
          .map((line) => {
            const trimmed = line.trim();
            if (!trimmed) return line;

            // Rewrite URI="..." attributes in every HLS tag that carries one.
            // This covers EXT-X-KEY, EXT-X-MAP, EXT-X-MEDIA (separate audio /
            // subtitle renditions), EXT-X-I-FRAME-STREAM-INF, EXT-X-PART,
            // EXT-X-PRELOAD-HINT, EXT-X-SESSION-KEY, EXT-X-SESSION-DATA, etc.
            // Earlier code only rewrote KEY and MAP, leaving audio/subtitle
            // playlists pointing at CORS-blocked upstream URLs.
            if (trimmed.startsWith('#') && /URI="/i.test(trimmed)) {
              return trimmed.replace(/URI="([^"]+)"/gi, (_m, uri) => `URI="${rewriteUri(uri)}"`);
            }

            // Keep all comment / directive lines untouched
            if (trimmed.startsWith('#')) return line;

            // Rewrite stream/segment URIs to route through edge proxy
            try {
              const resolved = new URL(trimmed, targetBase).href;
              return `${reqUrl.pathname}?url=${encodeURIComponent(resolved)}${refParam}${origParam}`;
            } catch {
              return line;
            }
          })
          .join('\n');

        responseHeaders.set('Content-Type', 'application/vnd.apple.mpegurl');
        // The rewritten playlist is larger than the upstream body, so the
        // upstream Content-Length must not be forwarded (browsers would
        // truncate the manifest to the old byte count).
        responseHeaders.delete('content-length');
        responseHeaders.delete('content-encoding');
        return new Response(rewritten, {
          status: 200,
          headers: responseHeaders,
        });
      }
      // Not a playlist: return the buffered (image/octet-stream) body as-is
      return new Response(rawBuf, {
        status: upstreamResponse.status,
        statusText: upstreamResponse.statusText,
        headers: responseHeaders,
      });
    }

    // Direct stream piping via Web Streams (zero memory buffer, line rate)
    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders,
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: 'Upstream fetch failed', message: err.message }),
      {
        status: 502,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        },
      }
    );
  }
}
