/**
 * Vega Web - High-Speed Cloudflare Edge CORS & Video Stream Proxy
 * 
 * Deploy to Cloudflare Workers for 100% free, unlimited, ultra-low latency video streaming.
 * Handles custom Referer/Origin headers required by video CDNs and bypasses browser CORS.
 */

export default {
  async fetch(request, env, ctx) {
    // 1. Handle CORS Preflight OPTIONS requests
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, HEAD, POST, PUT, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "*",
          "Access-Control-Max-Age": "86400",
        },
      });
    }

    const reqUrl = new URL(request.url);

    // 2. Extract target URL from query parameter or path
    let targetUrl = reqUrl.searchParams.get("url");
    if (!targetUrl) {
      // Path based: e.g. https://worker.dev/https://example.com/video.m3u8
      const pathname = reqUrl.pathname.slice(1);
      if (pathname.startsWith("http://") || pathname.startsWith("https://")) {
        targetUrl = pathname + reqUrl.search;
      }
    }

    if (!targetUrl) {
      return new Response(
        JSON.stringify({
          app: "Vega Web CORS Proxy",
          status: "online",
          usage: `${reqUrl.origin}/?url=https://target.com/video.m3u8`,
          version: "2.0.0",
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*",
          },
        }
      );
    }

    try {
      const parsedTarget = new URL(targetUrl);

      if (parsedTarget.protocol !== "http:" && parsedTarget.protocol !== "https:") {
        return new Response(JSON.stringify({ error: "Unsupported protocol" }), {
          status: 400,
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
        });
      }
      const host = parsedTarget.hostname.toLowerCase();
      if (
        host === "localhost" || host === "[::1]" || host.endsWith(".local") ||
        /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^169\.254\./.test(host) || host === "0.0.0.0"
      ) {
        return new Response(JSON.stringify({ error: "Target host not allowed" }), {
          status: 403,
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
        });
      }

      // 3. Clone and customize request headers for video CDN compatibility
      const newHeaders = new Headers(request.headers);
      newHeaders.delete("host");
      newHeaders.delete("origin");
      newHeaders.delete("referer");

      const customReferer = reqUrl.searchParams.get("referer");
      const customOrigin = reqUrl.searchParams.get("origin");
      newHeaders.set("Referer", customReferer || `${parsedTarget.origin}/`);
      newHeaders.set("Origin", customOrigin || (customReferer ? new URL(customReferer).origin : parsedTarget.origin));
      newHeaders.set(
        "User-Agent",
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
      );

      // 4. Fetch from upstream target
      const doFetch = (hdrs) =>
        fetch(targetUrl, {
          method: request.method,
          headers: hdrs,
          body: request.method !== "GET" && request.method !== "HEAD" ? request.body : null,
          redirect: "follow",
        });
      let response = await doFetch(newHeaders);
      // Hotlink-protected CDNs sometimes reject injected Referer/Origin with
      // an HTML 403/404 page; retry once without them.
      const firstCt = (response.headers.get("content-type") || "").toLowerCase();
      if (
        ([401, 403, 404, 451].includes(response.status) ||
          (firstCt.includes("text/html") && !!request.headers.get("range"))) &&
        (request.method === "GET" || request.method === "HEAD")
      ) {
        try { await response.body?.cancel(); } catch {}
        const retryHeaders = new Headers(newHeaders);
        retryHeaders.delete("referer");
        retryHeaders.delete("origin");
        response = await doFetch(retryHeaders);
      }

      // 5. Construct response with universal CORS headers
      const responseHeaders = new Headers(response.headers);
      // fetch() already decoded the body: stale encoding/length headers break playback
      if (responseHeaders.has("content-encoding")) {
        responseHeaders.delete("content-encoding");
        responseHeaders.delete("content-length");
      }
      responseHeaders.set("Access-Control-Allow-Origin", "*");
      responseHeaders.set("Access-Control-Allow-Methods", "GET, HEAD, POST, PUT, DELETE, OPTIONS");
      responseHeaders.set("Access-Control-Allow-Headers", "*");
      responseHeaders.set("Access-Control-Expose-Headers", "*");

      // Remove restrictive security headers that break iframe or video playback
      responseHeaders.delete("content-security-policy");
      responseHeaders.delete("content-security-policy-report-only");
      responseHeaders.delete("x-frame-options");

      // Rewrite HLS playlists so every child playlist/segment stays routed
      // through this worker (handles relative URIs correctly).
      const contentType = (response.headers.get("content-type") || "").toLowerCase();
      const isM3u8 = contentType.includes("mpegurl") || /\.m3u8/i.test(targetUrl) || /m3u8/i.test(targetUrl);
      const suspectPlaylist =
        isM3u8 ||
        contentType.startsWith("image/") ||
        contentType.includes("text/plain") ||
        contentType.includes("octet-stream") ||
        /\.(m3u8|m3u|jpg|jpeg|png|txt)(\?|$)/i.test(targetUrl);
      const lenHeader = response.headers.get("content-length");
      const lenNum = lenHeader ? parseInt(lenHeader, 10) : NaN;
      const canSniff = !isFinite(lenNum) || lenNum <= 4_000_000;
      if (suspectPlaylist && canSniff && response.ok && request.method === "GET") {
        const rawBuf = await response.arrayBuffer();
        const headBytes = new Uint8Array(rawBuf.slice(0, Math.min(rawBuf.byteLength, 64)));
        const headText = new TextDecoder().decode(headBytes);
        const looksM3u = headText.replace(/^\uFEFF/, "").trimStart().startsWith("#EXTM3U");
        if (looksM3u) {
          const text = new TextDecoder().decode(rawBuf);
          const refParam = customReferer ? `&referer=${encodeURIComponent(customReferer)}` : "";
          const origParam = customOrigin ? `&origin=${encodeURIComponent(customOrigin)}` : "";
          const rewriteUri = (uri) => {
            try {
              const resolved = new URL(uri, parsedTarget).href;
              return `${reqUrl.origin}${reqUrl.pathname}?url=${encodeURIComponent(resolved)}${refParam}${origParam}`;
            } catch {
              return uri;
            }
          };
          const rewritten = text.split("\n").map((line) => {
            const trimmed = line.trim();
            if (!trimmed) return line;
            if (trimmed.startsWith("#") && /URI="/i.test(trimmed)) {
              return trimmed.replace(/URI="([^"]+)"/gi, (_m, uri) => `URI="${rewriteUri(uri)}"`);
            }
            if (trimmed.startsWith("#")) return line;
            return rewriteUri(trimmed);
          }).join("\n");
          responseHeaders.set("Content-Type", "application/vnd.apple.mpegurl");
          responseHeaders.delete("content-length");
          responseHeaders.delete("content-encoding");
          return new Response(rewritten, { status: 200, headers: responseHeaders });
        }
        // Not a playlist: return the buffered body as-is
        return new Response(rawBuf, {
          status: response.status,
          statusText: response.statusText,
          headers: responseHeaders,
        });
      }

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders,
      });
    } catch (err) {
      return new Response(
        JSON.stringify({ error: "Proxy Fetch Failed", message: err.message }),
        {
          status: 502,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*",
          },
        }
      );
    }
  },
};
