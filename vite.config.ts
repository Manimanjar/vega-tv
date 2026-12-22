import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

import type { Plugin } from 'vite';

function localProxyPlugin(): Plugin {
  return {
    name: 'local-edge-proxy',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/proxy')) return next();

        // Handle CORS Preflight
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', '*');
        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          return res.end();
        }

        try {
          const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost:3000'}`);
          const targetUrl = reqUrl.searchParams.get('url');
          if (!targetUrl) {
            res.setHeader('Content-Type', 'application/json');
            res.statusCode = 200;
            return res.end(JSON.stringify({ status: 'online', app: 'Vega Web Local Proxy' }));
          }

          const parsedTarget = new URL(targetUrl);
          if (parsedTarget.protocol !== 'http:' && parsedTarget.protocol !== 'https:') {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            return res.end(JSON.stringify({ error: 'Unsupported protocol' }));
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
            res.statusCode = 403;
            res.setHeader('Content-Type', 'application/json');
            return res.end(JSON.stringify({ error: 'Target host not allowed' }));
          }
          const customReferer = reqUrl.searchParams.get('referer');
          const customOrigin = reqUrl.searchParams.get('origin');

          const fetchHeaders: Record<string, string> = {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          };
          if (customReferer) fetchHeaders['Referer'] = customReferer;
          else fetchHeaders['Referer'] = `${parsedTarget.origin}/`;

          if (customOrigin) fetchHeaders['Origin'] = customOrigin;
          else if (customReferer) {
            try {
              fetchHeaders['Origin'] = new URL(customReferer).origin;
            } catch {
              fetchHeaders['Origin'] = parsedTarget.origin;
            }
          } else {
            fetchHeaders['Origin'] = parsedTarget.origin;
          }

          if (req.headers.range) {
            fetchHeaders['Range'] = req.headers.range as string;
          }

          const doUpstreamFetch = (headers: Record<string, string>) =>
            fetch(targetUrl, {
              headers,
              method: req.method,
              body: req.method !== 'GET' && req.method !== 'HEAD' ? (req as any) : undefined,
              // @ts-ignore Node fetch requires duplex for streaming request bodies
              duplex: 'half',
            } as any);

          let upstream = await doUpstreamFetch(fetchHeaders);
          // Retry without Referer/Origin when a hotlink-protected host rejects
          // the injected headers with an HTML 403/404 response.
          const firstCt = (upstream.headers.get('content-type') || '').toLowerCase();
          if (
            ([401, 403, 404, 451].includes(upstream.status) ||
              (firstCt.includes('text/html') && !!req.headers.range)) &&
            (req.method === 'GET' || req.method === 'HEAD')
          ) {
            try {
              await upstream.body?.cancel();
            } catch {}
            const retryHeaders = { ...fetchHeaders };
            delete retryHeaders['Referer'];
            delete retryHeaders['Origin'];
            upstream = await doUpstreamFetch(retryHeaders);
          }

          res.statusCode = upstream.status;
          const upstreamEncoding = upstream.headers.get('content-encoding');
          upstream.headers.forEach((val, key) => {
            const k = key.toLowerCase();
            // fetch() already decompressed the body: forwarding the upstream
            // content-encoding (and its now-wrong content-length) makes the
            // browser fail with ERR_CONTENT_DECODING_FAILED.
            if (['content-security-policy', 'x-frame-options', 'content-encoding'].includes(k)) return;
            if (k === 'content-length' && upstreamEncoding) return;
            res.setHeader(key, val);
          });
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Access-Control-Expose-Headers', '*');

          const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
          const isM3u8 =
            contentType.includes('mpegurl') ||
            targetUrl.includes('.m3u8') ||
            targetUrl.includes('m3u8');
          const suspectPlaylist =
            isM3u8 ||
            contentType.startsWith('image/') ||
            contentType.includes('text/plain') ||
            contentType.includes('octet-stream') ||
            /\.(m3u8|m3u|jpg|jpeg|png|txt)(\?|$)/i.test(targetUrl);
          const lenHeader = upstream.headers.get('content-length');
          const lenNum = lenHeader ? parseInt(lenHeader, 10) : NaN;
          const canSniff = !isFinite(lenNum) || lenNum <= 4_000_000;

          if (suspectPlaylist && canSniff && upstream.ok && req.method === 'GET') {
            const rawBuf = await upstream.arrayBuffer();
            const headBytes = new Uint8Array(rawBuf.slice(0, Math.min(rawBuf.byteLength, 64)));
            const headText = new TextDecoder().decode(headBytes);
            const looksM3u = headText.replace(/^\uFEFF/, '').trimStart().startsWith('#EXTM3U');
            if (looksM3u) {
              const text = new TextDecoder().decode(rawBuf);
              const targetBase = new URL(targetUrl);
              const refParam = customReferer ? `&referer=${encodeURIComponent(customReferer)}` : '';
              const origParam = customOrigin ? `&origin=${encodeURIComponent(customOrigin)}` : '';
              const proxyPath = '/api/proxy';
              const rewriteUri = (rawUri: string) => {
                try {
                  const resolved = new URL(rawUri, targetBase).href;
                  return `${proxyPath}?url=${encodeURIComponent(resolved)}${refParam}${origParam}`;
                } catch {
                  return rawUri;
                }
              };

              const rewritten = text
                .split('\n')
                .map((line) => {
                  const trimmed = line.trim();
                  if (!trimmed) return line;

                  // Rewrite every URI="..." attribute (KEY, MAP, MEDIA,
                  // I-FRAME-STREAM-INF, PART, PRELOAD-HINT, ...)
                  if (trimmed.startsWith('#') && /URI="/i.test(trimmed)) {
                    return trimmed.replace(/URI="([^"]+)"/gi, (_m, uri) => `URI="${rewriteUri(uri)}"`);
                  }

                  if (trimmed.startsWith('#')) return line;

                  try {
                    const resolved = new URL(trimmed, targetBase).href;
                    return `${proxyPath}?url=${encodeURIComponent(resolved)}${refParam}${origParam}`;
                  } catch {
                    return line;
                  }
                })
                .join('\n');

              res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
              res.removeHeader('content-length');
              res.removeHeader('content-encoding');
              return res.end(rewritten);
            }
            // Not a playlist: return the buffered body as-is
            res.removeHeader('content-length');
            res.setHeader('Content-Length', String(rawBuf.byteLength));
            return res.end(Buffer.from(rawBuf));
          }

          // Stream large media bodies instead of buffering a whole movie in RAM.
          if (upstream.body) {
            const { Readable } = await import('node:stream');
            const nodeStream = Readable.fromWeb(upstream.body as any);
            nodeStream.on('error', () => {
              try {
                res.end();
              } catch {}
            });
            req.on('close', () => {
              try {
                nodeStream.destroy();
              } catch {}
            });
            nodeStream.pipe(res);
            return;
          }
          res.end();
          return;
        } catch (e: any) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json');
          return res.end(JSON.stringify({ error: e.message }));
        }
      });
    },
  };
}

// Determine base path:
// - Vercel serves from root domain (base: '/')
// - GitHub Actions for vega-web serves from subpath (base: '/vega-web/')
// - Local dev or fallback (base: '/')
const isVercel = Boolean(process.env.VERCEL);
const isGitHubPages = Boolean(process.env.GITHUB_ACTIONS);
const base = isVercel ? '/' : isGitHubPages ? '/vega-web/' : './';

export default defineConfig({
  plugins: [react(), localProxyPlugin()],
  base,
  server: {
    port: 3000,
    host: true,
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom', 'zustand'],
          hls: ['hls.js'],
          icons: ['lucide-react'],
        },
      },
    },
  },
});
