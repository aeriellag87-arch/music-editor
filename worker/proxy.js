// Music Editor key proxy: the whole program, short enough to read in a few minutes.
//
// The editor in your browser sends its request here with your OpenRouter or Ollama Cloud key in the Authorization
// header. This file takes the request apart and builds a new one that carries only three headers (Authorization,
// Content-Type, Accept) and the body. Your cookies, IP address, browser details, referrer and origin are dropped,
// and so is any query string. The new request goes to one of two fixed addresses, and the answer streams straight back.
//
// The same file runs as a Cloudflare Worker, as a Cloudflare Pages _worker.js, and on your own computer as a sidecar
// (node worker/sidecar.mjs). It does not log: there is no console call, no storage, no other network request and
// nothing kept between requests. node worker/audit.mjs checks all of that, and worker/README.md explains what can and
// cannot be proved about a copy someone else runs.

const UPSTREAMS = {
  openrouter: { origin: 'https://openrouter.ai', paths: ['/api/v1/chat/completions', '/api/v1/models'] },
  ollama: { origin: 'https://ollama.com', paths: ['/api/chat', '/api/tags', '/api/show'] },
};
const FORWARD = ['authorization', 'content-type', 'accept']; // the only request headers passed on
const RETURN = ['content-type']; // the only response header passed back (plus CORS)
const MAX_BODY = 4 * 1024 * 1024;
const SOURCE = 'https://github.com/aeriellag87-arch/music-editor/tree/main/worker';

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (!cors) return reply(403, { error: 'This proxy is not open to this site.' }, {});
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const { pathname } = new URL(request.url);
    if (pathname === '/' && request.method === 'GET') return reply(200, about(env), cors);

    // /openrouter/api/v1/chat/completions → https://openrouter.ai/api/v1/chat/completions
    const slash = pathname.indexOf('/', 1);
    const name = slash > 0 ? pathname.slice(1, slash) : '';
    const rest = slash > 0 ? pathname.slice(slash) : '';
    const up = Object.hasOwn(UPSTREAMS, name) ? UPSTREAMS[name] : null;
    if (!up || !up.paths.includes(rest)) return reply(404, { error: 'Not a path this proxy forwards.' }, cors);
    if (request.method !== 'GET' && request.method !== 'POST') return reply(405, { error: 'GET or POST only.' }, cors);
    if (Number(request.headers.get('content-length') || 0) > MAX_BODY) return reply(413, { error: 'Too big.' }, cors);

    const headers = new Headers();
    for (const h of FORWARD) if (request.headers.has(h)) headers.set(h, request.headers.get(h));

    let res;
    try {
      res = await fetch(up.origin + rest, {
        method: request.method,
        headers,
        body: request.method === 'POST' ? request.body : undefined,
        duplex: 'half',
        redirect: 'manual',
      });
    } catch {
      return reply(502, { error: `Could not reach ${up.origin}.` }, cors);
    }
    const out = new Headers(cors);
    for (const h of RETURN) if (res.headers.has(h)) out.set(h, res.headers.get(h));
    out.set('cache-control', 'no-store');
    return new Response(res.body, { status: res.status, headers: out });
  },
};

// Any site may use it unless the owner lists sites in ALLOWED_ORIGINS (comma separated).
function corsHeaders(request, env) {
  const origin = request.headers.get('origin');
  const allowed = String((env && env.ALLOWED_ORIGINS) || '*')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!allowed.includes('*') && origin && !allowed.includes(origin)) return null;
  return {
    'access-control-allow-origin': allowed.includes('*') ? '*' : origin || allowed[0],
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    // the browser may announce extra headers (the OpenAI client adds its own); they are allowed in, then dropped
    'access-control-allow-headers': (request.headers.get('access-control-request-headers') || '').slice(0, 1000),
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
}

function about(env) {
  return {
    name: 'Music Editor key proxy',
    forwards: Object.fromEntries(Object.entries(UPSTREAMS).map(([k, u]) => [k, u.paths.map((p) => u.origin + p)])),
    use: { openrouter: '/openrouter/api/v1', ollama: '/ollama' },
    passes_on: FORWARD,
    drops: 'every other header (cookies, IP, browser, referrer, origin) and the query string',
    logs: 'nothing (no console calls, no storage, no other requests)',
    source: (env && env.SOURCE_URL) || SOURCE,
  };
}

function reply(status, body, cors) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}
