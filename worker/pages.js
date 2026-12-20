// Cloudflare Pages host for the whole editor (built to cf-dist/_worker.js by worker/build-pages.mjs):
//   /api/…        → proxy.js, with the /api prefix taken off (the key proxy: see proxy.js)
//   /tutorial/…   → the tutorial videos, streamed from the GitHub Pages copy of the editor (too big to bundle). Only
//                   the Range header goes with it (so the video can seek); no key ever goes there.
//   anything else → the editor's own files, bundled into this Worker when it is built
import proxy from './proxy.js';

const MIRROR = 'https://aeriellag87-arch.github.io/music-editor';

// files: { '/index.html': ['text/html', base64], … }
export function site(files) {
  const bytes = {};
  for (const [path, [type, b64]] of Object.entries(files))
    bytes[path] = [type, Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))];

  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        url.pathname = url.pathname.slice(4) || '/';
        return proxy.fetch(new Request(url, request), env);
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('GET only', { status: 405 });

      const path = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
      if (Object.hasOwn(bytes, path)) {
        const [type, body] = bytes[path];
        const cache = path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
        return new Response(request.method === 'HEAD' ? null : body, { headers: { 'content-type': type, 'cache-control': cache } }); // prettier-ignore
      }
      if (/^\/tutorial\/[\w.-]+$/.test(path)) {
        const headers = new Headers();
        if (request.headers.has('range')) headers.set('range', request.headers.get('range'));
        const r = await fetch(MIRROR + path, { method: request.method, headers });
        const out = new Headers({ 'cache-control': 'public, max-age=3600' });
        for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges'])
          if (r.headers.has(h)) out.set(h, r.headers.get(h));
        return new Response(r.body, { status: r.status, headers: out });
      }
      return new Response('Not found', { status: 404 });
    },
  };
}
