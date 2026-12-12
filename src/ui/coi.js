// Cross-origin isolation without a server (#11). GitHub Pages can't send the
// two headers that let the page share memory with its workers (which is how
// an endless loop gets its drone named). This file, loaded first by the page,
// registers itself as a service worker that adds those headers to everything
// the site serves, then reloads the page once so they take effect. Where the
// headers already come from the server, it does nothing. After the
// coi-serviceworker project's approach (MIT).

if (typeof window === 'undefined') {
  // ---- The service worker ----
  self.addEventListener('install', () => self.skipWaiting());
  self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
  self.addEventListener('fetch', e => {
    const r = e.request;
    if (r.cache === 'only-if-cached' && r.mode !== 'same-origin') return;
    e.respondWith(fetch(r).then(res => {
      if (res.status === 0 || new URL(r.url).origin !== self.location.origin) return res;
      const headers = new Headers(res.headers);
      headers.set('Cross-Origin-Opener-Policy', 'same-origin');
      headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
      headers.set('Cross-Origin-Resource-Policy', 'same-origin');
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
    }).catch(err => { console.error(err); return Response.error(); }));
  });
} else if (!window.crossOriginIsolated && window.isSecureContext && 'serviceWorker' in navigator) {
  // ---- The page ----
  const tried = sessionStorage.getItem('frontiers:coi');
  navigator.serviceWorker.register(document.currentScript.src).then(reg => {
    // Reload once the worker controls the page; only once, so a browser that
    // won't isolate the page doesn't reload for ever (the game still runs).
    const reload = () => { if (!tried) { sessionStorage.setItem('frontiers:coi', '1'); location.reload(); } };
    if (navigator.serviceWorker.controller) reload();
    else reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', e => {
      if (e.target.state === 'activated') reload();
    }));
  }, err => console.warn('Frontiers: the service worker that isolates the page could not start:', err));
} else if (typeof sessionStorage !== 'undefined') {
  sessionStorage.removeItem('frontiers:coi');
}
