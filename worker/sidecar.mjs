#!/usr/bin/env node
// Run the key proxy on your own computer, so your key goes from your browser to your machine and on to the provider,
// and to nobody else's server. It runs exactly the same proxy.js as the Cloudflare copy.
//
//   node worker/sidecar.mjs                 listens on http://127.0.0.1:8787
//   node worker/sidecar.mjs --port 9000 --origins https://aeriellag87-arch.github.io
//
// Then, in the editor: Assistant → Settings → "Send through a proxy" → http://127.0.0.1:8787
// Needs Node 18 or newer and nothing else (no npm install).
import http from 'node:http';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import proxy from './proxy.js';

// fetchImpl is only for tests (to point the fixed upstreams at a stand-in server); normally it is the real fetch.
export function startSidecar({ port = 8787, host = '127.0.0.1', origins = '*', fetchImpl } = {}) {
  const env = { ALLOWED_ORIGINS: origins };
  const server = http.createServer(async (req, res) => {
    try {
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
      const request = new Request(`http://${req.headers.host || host}${req.url}`, {
        method: req.method,
        headers,
        body: hasBody ? Readable.toWeb(req) : undefined,
        duplex: 'half',
      });
      const saved = globalThis.fetch;
      if (fetchImpl) globalThis.fetch = fetchImpl;
      let response;
      try {
        response = await proxy.fetch(request, env);
      } finally {
        globalThis.fetch = saved;
      }
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) Readable.fromWeb(response.body).pipe(res);
      else res.end();
    } catch {
      res.writeHead(500, { 'content-type': 'application/json' }).end('{"error":"sidecar error"}');
    }
  });
  return new Promise((ok) => server.listen(port, host, () => ok(server)));
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const arg = (n, d) => {
    const i = process.argv.indexOf('--' + n);
    return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d;
  };
  const port = Number(arg('port', 8787));
  const host = arg('host', '127.0.0.1');
  await startSidecar({ port, host, origins: arg('origins', '*') });
  // the one line this program prints, at start; requests are never printed
  process.stderr.write(`Music Editor key proxy on http://${host}:${port} (press Ctrl+C to stop)\n`);
}
