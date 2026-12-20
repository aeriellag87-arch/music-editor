#!/usr/bin/env node
// Checks, on your own computer and with no account, that the key proxy does what its README says:
//   node worker/audit.mjs
// 1. Reads proxy.js and pages.js: no console/logging calls, no storage, no timers, no other network calls.
// 2. Reads wrangler.toml: every Cloudflare setting that could record requests is off, and there are no bindings.
// 3. Runs proxy.js with a stand-in for the network and sends it a request carrying a made-up "canary" key in every
//    place a key could hide. It checks exactly what leaves (one request, three headers, the right address) and that
//    the canary never appears in anything printed, stored or returned.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const file = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
let pass = 0,
  fail = 0;
// results go straight to stdout, so that anything the proxy prints through console is caught separately
const check = (ok, what) => (ok ? pass++ : fail++, process.stdout.write(`  ${ok ? 'PASS' : 'FAIL'}  ${what}\n`));

// ---- 1. the code
const code = { 'proxy.js': file('./proxy.js'), 'pages.js': file('./pages.js') };
const strip = (s) =>
  s
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1') // comments
    .replace(/'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, "''"); // string contents
for (const [name, src] of Object.entries(code)) {
  const c = strip(src);
  const banned = {
    'console / logging': /\bconsole\b|\bdebugger\b/,
    'storage (KV, D1, R2, caches, Durable Objects, globals)': /\bcaches\b|\.put\(|\.prepare\(|\bstorage\b|globalThis/,
    'work after the reply (waitUntil, timers)': /waitUntil|setTimeout|setInterval|queueMicrotask/,
    'other connections (WebSocket, connect, sendBeacon, XMLHttpRequest)':
      /WebSocket|\bconnect\(|sendBeacon|XMLHttpRequest|EventSource/,
    'eval or loading code': /\beval\b|new Function|\bimport\(/,
  };
  for (const [what, re] of Object.entries(banned)) check(!re.test(c), `${name}: no ${what}`);
  // calls of the global fetch (not the handler's own `async fetch(` or `proxy.fetch(` / `env.ASSETS.fetch(`)
  const fetches = (c.match(/(?<!\.|async\s)\bfetch\(/g) || []).length;
  check(
    fetches === 1,
    `${name}: exactly one fetch (${name === 'proxy.js' ? 'to the provider' : 'for the tutorial videos'})`,
  );
  const envUse = [...c.matchAll(/env\s*(?:&&\s*env)?\.(\w+)/g)].map((m) => m[1]);
  check(
    envUse.every((k) => ['ALLOWED_ORIGINS', 'SOURCE_URL', 'ASSETS'].includes(k)),
    `${name}: reads only ALLOWED_ORIGINS / SOURCE_URL / ASSETS from its settings (${[...new Set(envUse)].join(', ') || 'none'})`,
  );
}
const purls = [...code['pages.js'].matchAll(/https?:\/\/[^'"`\s)]+/g)].map((m) => m[0]);
check(
  purls.every((u) => u === 'https://aeriellag87-arch.github.io/music-editor'),
  'pages.js mentions only the GitHub Pages copy of the editor (where the videos are)',
);
const urls = [...code['proxy.js'].matchAll(/https?:\/\/[^'"`\s)]+/g)].map((m) => m[0]);
check(
  urls.every((u) =>
    /^https:\/\/(openrouter\.ai|ollama\.com|api\.elevenlabs\.io|github\.com\/aeriellag87-arch\/music-editor)\b/.test(u),
  ),
  `proxy.js mentions only openrouter.ai, ollama.com, api.elevenlabs.io and its own source on GitHub (${[...new Set(urls)].length} addresses)`,
);

// ---- 2. the Cloudflare settings
const toml = file('./wrangler.toml').replace(/#.*$/gm, '');
check(/^\s*logpush\s*=\s*false/m.test(toml), 'wrangler.toml: logpush = false');
check(
  /\[observability\][^[]*enabled\s*=\s*false/.test(toml),
  'wrangler.toml: observability (Workers Logs) enabled = false',
);
check(!/tail_consumers/.test(toml), 'wrangler.toml: no tail consumers (nothing receives a copy of each request)');
check(
  !/\[\[?(kv_namespaces|d1_databases|r2_buckets|durable_objects|queues|services|analytics_engine_datasets|ai|vectorize|hyperdrive|browser)/.test(
    toml,
  ),
  'wrangler.toml: no bindings (no storage, no other services)',
);

// ---- 3. run it
const CANARY = 'sk-or-v1-CANARY' + Math.random().toString(36).slice(2);
const printed = [];
for (const k of ['log', 'info', 'warn', 'error', 'debug', 'trace', 'dir', 'table']) {
  const real = console[k].bind(console);
  console[k] = (...a) => (printed.push(a.map(String).join(' ')), real(...a));
}
const sent = [];
globalThis.fetch = async (url, init) => {
  const h = Object.fromEntries(new Headers(init.headers));
  const body = init.body ? await new Response(init.body).text() : '';
  sent.push({ url: String(url), method: init.method, headers: h, body });
  return new Response('{"ok":true}', {
    status: 200,
    headers: { 'content-type': 'application/json', 'set-cookie': 'track=1', 'x-upstream-secret': 'internal' },
  });
};
const { default: proxy } = await import('./proxy.js');
const { site } = await import('./pages.js');
const pages = site({ '/index.html': ['text/html', btoa('<h1>editor</h1>')] });
const env = { ALLOWED_ORIGINS: '*' };

const body = JSON.stringify({ model: 'x', messages: [{ role: 'user', content: 'hi' }] });
const sneaky = {
  authorization: 'Bearer ' + CANARY,
  'content-type': 'application/json',
  accept: 'application/json',
  cookie: 'session=' + CANARY,
  'x-forwarded-for': '203.0.113.7',
  'cf-connecting-ip': '203.0.113.7',
  'x-real-ip': '203.0.113.7',
  'user-agent': 'Mozilla/5.0 TestBrowser',
  referer: 'https://example.org/private-page',
  origin: 'https://example.org',
  'x-api-key': CANARY,
  'x-stainless-os': 'MacOS',
  'http-referer': 'https://example.org',
};
let res = await proxy.fetch(
  new Request('https://proxy.test/openrouter/api/v1/chat/completions?key=' + CANARY + '&ref=x', {
    method: 'POST',
    headers: sneaky,
    body,
  }),
  env,
);
const out = await res.text();
check(sent.length === 1, 'one request goes out per request that comes in');
const s = sent[0] || { headers: {} };
check(s.url === 'https://openrouter.ai/api/v1/chat/completions', `it goes to the fixed address (${s.url})`);
check(
  Object.keys(s.headers).sort().join() === 'accept,authorization,content-type',
  `only Authorization, Content-Type and Accept are passed on (${Object.keys(s.headers).sort().join(', ')})`,
);
check(s.headers.authorization === 'Bearer ' + CANARY, 'the key reaches the provider unchanged');
check(!s.url.includes(CANARY) && !s.url.includes('?'), 'the query string (and a key put in it) is dropped');
check(s.body === body, 'the body is passed on unchanged');
check(
  !JSON.stringify(s.headers).match(/203\.0\.113|TestBrowser|example\.org|session=/),
  'IP address, browser, referrer, origin and cookies are not passed on',
);
check(
  !res.headers.has('set-cookie') && !res.headers.has('x-upstream-secret'),
  'the provider’s cookies and other headers are not passed back',
);
check(res.headers.get('access-control-allow-origin') === '*', 'the browser is allowed to read the answer (CORS)');
check(out === '{"ok":true}', 'the answer comes back unchanged');

sent.length = 0;
const bad = [
  '/openrouter/api/v1/auth/keys',
  '/openrouter/api/v1/../../evil',
  '/evil.com/api/chat',
  '//evil.com/api/chat',
  '/ollama/api/pull',
  '/constructor/api/chat',
  '/__proto__/api/chat',
  '/openrouter/api/v1/chat/completions/../../credits',
];
const badOut = [];
for (const p of bad) {
  const r = await proxy.fetch(new Request('https://proxy.test' + p, { method: 'POST', headers: sneaky, body }), env);
  badOut.push(r.status + (await r.text()));
}
check(
  sent.length === 0 && badOut.every((t) => t.startsWith('404')),
  `any other path or site is refused, nothing sent (${bad.length} tries)`,
);
check(
  !badOut.join().includes(CANARY) && !out.includes(CANARY),
  'the key never appears in anything the proxy sends back',
);

res = await proxy.fetch(
  new Request('https://proxy.test/ollama/api/chat', { method: 'POST', headers: sneaky, body }),
  env,
);
check(sent.at(-1)?.url === 'https://ollama.com/api/chat', 'Ollama Cloud requests go to https://ollama.com/api/chat');
res = await proxy.fetch(
  new Request('https://proxy.test/openrouter/api/v1/models', { method: 'DELETE', headers: sneaky }),
  env,
);
check(res.status === 405, 'only GET and POST are passed on');

// ElevenLabs: its key header goes only to ElevenLabs; the other providers' header doesn't
sent.length = 0;
const voiceForm = new FormData();
voiceForm.append('model_id', 'scribe_v2');
voiceForm.append('file', new Blob(['RIFF....WAVE']), 'speech.webm');
const formReq = new Request('https://proxy.test/elevenlabs/v1/speech-to-text', { method: 'POST', body: voiceForm });
const formHeaders = { ...sneaky, 'xi-api-key': CANARY, 'content-type': formReq.headers.get('content-type') };
await proxy.fetch(
  new Request('https://proxy.test/elevenlabs/v1/speech-to-text', { method: 'POST', headers: formHeaders, body: await formReq.arrayBuffer() }), // prettier-ignore
  env,
);
const st = sent.at(-1) || { headers: {} };
check(
  st.url === 'https://api.elevenlabs.io/v1/speech-to-text' &&
    Object.keys(st.headers).sort().join() === 'accept,content-type,xi-api-key' &&
    st.headers['xi-api-key'] === CANARY &&
    /scribe_v2/.test(st.body),
  'ElevenLabs gets only its own key header (xi-api-key), the content type and the recording; no Authorization, cookies or browser details',
);
await proxy.fetch(
  new Request('https://proxy.test/elevenlabs/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb?output_format=x&k=' + CANARY, { method: 'POST', headers: { ...sneaky, 'xi-api-key': CANARY }, body: '{"text":"hi"}' }), // prettier-ignore
  env,
);
check(
  sent.at(-1).url === 'https://api.elevenlabs.io/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb',
  'a voice goes to its text-to-speech address, without the query string',
);
await proxy.fetch(
  new Request('https://proxy.test/openrouter/api/v1/models', { headers: { 'xi-api-key': CANARY } }),
  env,
);
check(!('xi-api-key' in sent.at(-1).headers), 'the ElevenLabs key header is never sent to the other providers');
const before = sent.length;
const tts = [];
for (const p of ['/elevenlabs/v1/text-to-speech/../user', '/elevenlabs/v1/text-to-speech/a/b', '/elevenlabs/v1/user/subscription', '/elevenlabs/v1/text-to-speech/' + 'a'.repeat(65)]) // prettier-ignore
  tts.push((await proxy.fetch(new Request('https://proxy.test' + p, { headers: { 'xi-api-key': CANARY } }), env)).status); // prettier-ignore
check(
  sent.length === before && tts.every((c) => c === 404),
  'other ElevenLabs paths (account, subscription, tricks) are refused',
);

// failing upstream: the error says nothing about the request
globalThis.fetch = async () => {
  throw new Error('network down ' + CANARY);
};
res = await proxy.fetch(
  new Request('https://proxy.test/ollama/api/chat', { method: 'POST', headers: sneaky, body }),
  env,
);
const err = await res.text();
check(res.status === 502 && !err.includes(CANARY), 'when the provider can’t be reached, the error holds no key');

// sites can be limited
res = await proxy.fetch(
  new Request('https://proxy.test/ollama/api/tags', { headers: { origin: 'https://other.site' } }),
  { ALLOWED_ORIGINS: 'https://aeriellag87-arch.github.io' },
);
check(res.status === 403, 'with ALLOWED_ORIGINS set, other sites are turned away');

// the Pages host: /api/… goes to the proxy, /tutorial/… to the videos with only Range, everything else is bundled
globalThis.fetch = async (url, init) => (
  sent.push({ url: String(url), headers: Object.fromEntries(new Headers(init && init.headers)) }),
  new Response('{}')
);
sent.length = 0;
const page = await pages.fetch(new Request('https://site.test/', { headers: sneaky }), {});
check(
  (await page.text()) === '<h1>editor</h1>' && sent.length === 0,
  'on Cloudflare Pages: the editor’s files are served from the Worker itself, nothing is fetched',
);
await pages.fetch(
  new Request('https://site.test/api/openrouter/api/v1/models', { headers: { authorization: 'Bearer ' + CANARY } }),
  {},
);
check(sent.at(-1)?.url === 'https://openrouter.ai/api/v1/models', 'on Cloudflare Pages: /api/… goes to the proxy');
await pages.fetch(
  new Request('https://site.test/tutorial/part1.mp4', { headers: { ...sneaky, range: 'bytes=0-99' } }),
  {},
);
const vid = sent.at(-1);
check(
  vid.url === 'https://aeriellag87-arch.github.io/music-editor/tutorial/part1.mp4' &&
    Object.keys(vid.headers).join() === 'range',
  'on Cloudflare Pages: a tutorial video is fetched from GitHub Pages with only the Range header (no key, no cookies)',
);
sent.length = 0;
const nf = await pages.fetch(new Request('https://site.test/tutorial/../api/ollama/api/chat', { headers: sneaky }), {});
const nf2 = await pages.fetch(new Request('https://site.test/elsewhere', { headers: sneaky }), {});
check(
  nf2.status === 404 &&
    sent.every((x) => !JSON.stringify(x).includes(CANARY) || /^https:\/\/(openrouter\.ai|ollama\.com)\//.test(x.url)),
  'unknown paths are 404, and a key only ever goes to its provider (even via tricks like /tutorial/../api/…)',
);

check(printed.length === 0, 'the proxy printed nothing at all while handling all of the above');
check(!printed.join('\n').includes(CANARY), 'the canary key was never printed');

const sha = (s) => createHash('sha256').update(s).digest('hex');
process.stdout.write(`\n  proxy.js sha256 ${sha(code['proxy.js'])}\n`);
process.stdout.write(`  pages.js sha256 ${sha(code['pages.js'])}\n`);
process.stdout.write(`\n${pass}/${pass + fail} passed\n`);
process.exit(fail ? 1 : 0);
