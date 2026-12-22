/**
 * Security #2: Injects a strict Content-Security-Policy response header onto same-origin
 * Web Worker scripts served by the PWA Service Worker so worker threads enforce the same
 * egress restrictions as the main document <meta> CSP. The two download addresses must match
 * OCR_CDN_PATHS in vite.config.ts (tests/unit/deepCheckFixes.test.ts compares them).
 */
const WORKER_CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "connect-src 'self' blob: data: https://cdn.jsdelivr.net/gh/naptha/tessdata@f3b43dc/4.0.0/ https://cdn.jsdelivr.net/gh/naptha/tessdata@f3b43dc/4.0.0-best/",
  "worker-src 'self' blob:",
  "object-src 'none'",
].join('; ');

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.destination !== 'worker' && req.destination !== 'sharedworker') return;
  try {
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;
  } catch {
    return;
  }

  event.respondWith(
    (async () => {
      const cached = await caches.match(req);
      const upstream = cached ?? (await fetch(req));
      const headers = new Headers(upstream.headers);
      headers.set('Content-Security-Policy', WORKER_CSP_POLICY);
      return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers,
      });
    })(),
  );
});
