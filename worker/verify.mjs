#!/usr/bin/env node
// Checks a deployed copy of the key proxy.
//
// Anyone, from the outside (no account):
//   node worker/verify.mjs https://music-editor-ed1.pages.dev/api
// - it describes itself exactly as the published proxy.js does (same addresses, same headers passed on);
// - every other path is refused;
// - a made-up "canary" key reaches the real OpenRouter, Ollama Cloud and ElevenLabs (their own "bad key" answers come
//   back), the canary is never repeated back, and no cookies or extra headers are added.
//
// The owner of the deployment, with a Cloudflare API token, can also check its settings:
//   CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… node worker/verify.mjs <url> --pages <project>
//   CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… node worker/verify.mjs <url> --worker <script name>
// - Pages: the project has no bindings (no storage, no other services) in production;
// - Worker: the deployed code is byte for byte proxy.js, Logpush and Workers Logs are off, there are no tail
//   consumers (which could receive each request with its headers unredacted) and no bindings.
//
// What no check can prove: that someone else's deployment won't change later, or that the owner isn't watching it
// live with `wrangler tail` (Cloudflare shows Authorization, xi-api-key and other key-like headers as "REDACTED"
// there). For certainty, run your own copy (free) or the sidecar on your own computer. See worker/README.md.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import local from './proxy.js';

const args = process.argv.slice(2);
const target = (args.find((a) => /^https?:\/\//.test(a)) || 'https://music-editor-ed1.pages.dev/api').replace(/\/+$/, ''); // prettier-ignore
const opt = (n) => (args.includes('--' + n) ? args[args.indexOf('--' + n) + 1] : '');
let pass = 0,
  fail = 0;
const check = (ok, what) => (ok ? pass++ : fail++, console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${what}`));
const note = (what) => console.log(`  ----  ${what}`);
const CANARY = 'sk-canary-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
const EXPECTED_HEADERS = /^(date|content-type|content-length|content-encoding|transfer-encoding|connection|cache-control|vary|access-control-[\w-]+|server|cf-ray|cf-cache-status|report-to|nel|alt-svc|speculation-rules|x-content-type-options)$/; // prettier-ignore

console.log(`Checking ${target}\n`);

// 1. it says what the published code says
const mine = await (await local.fetch(new Request('https://local/'), {})).json();
const r0 = await fetch(target + '/');
const theirs = await r0.json().catch(() => ({}));
check(
  JSON.stringify(theirs.forwards) === JSON.stringify(mine.forwards),
  'it forwards to the same fixed addresses as the published proxy.js',
);
check(
  JSON.stringify(theirs.passes_on) === JSON.stringify(mine.passes_on),
  `it passes on the same headers: ${Object.entries(mine.passes_on).map(([k, v]) => `${k}: ${v.join(', ')}`).join('; ')}`, // prettier-ignore
);

// 2. everything else is refused
const bad = ['/openrouter/api/v1/auth/keys', '/openrouter/api/v1/credits', '/ollama/api/pull', '/ollama/api/delete', '/elevenlabs/v1/user', '/elevenlabs/v1/text-to-speech/../user', '/example.com/x', '//example.com/x']; // prettier-ignore
const codes = [];
for (const p of bad) codes.push((await fetch(target + p, { method: 'POST', headers: { authorization: 'Bearer ' + CANARY } })).status); // prettier-ignore
check(codes.every((c) => c === 404), `other paths and sites are refused (${bad.length} tries: ${[...new Set(codes)].join(', ')})`); // prettier-ignore

// 3. a canary key goes through to the real services, and is never sent back
const tries = [
  ['OpenRouter', '/openrouter/api/v1/chat/completions', { authorization: 'Bearer ' + CANARY, 'content-type': 'application/json' }, '{"model":"openai/gpt-4o-mini","messages":[{"role":"user","content":"hi"}]}', (s, t) => s === 401 && /"error"/.test(t)], // prettier-ignore
  ['Ollama Cloud', '/ollama/api/chat', { authorization: 'Bearer ' + CANARY, 'content-type': 'application/json' }, '{"model":"gpt-oss:120b","messages":[]}', (s) => s === 401], // prettier-ignore
  ['ElevenLabs', '/elevenlabs/v1/voices', { 'xi-api-key': CANARY }, null, (s, t) => s === 401 && /detail/.test(t)],
];
for (const [name, path, headers, body, looksRight] of tries) {
  const r = await fetch(target + path, { method: body ? 'POST' : 'GET', headers: { ...headers, cookie: 'c=' + CANARY, origin: 'https://example.org' }, body }); // prettier-ignore
  const t = await r.text();
  const extra = [...r.headers.keys()].filter((k) => !EXPECTED_HEADERS.test(k));
  check(looksRight(r.status, t), `${name} answers the canary key itself (${r.status}: ${t.replace(/\s+/g, ' ').slice(0, 70)})`); // prettier-ignore
  check(!t.includes(CANARY) && ![...r.headers.values()].some((v) => v.includes(CANARY)), `${name}: the key is never repeated back`); // prettier-ignore
  check(!r.headers.has('set-cookie') && !extra.length, `${name}: no cookies or unexpected headers come back${extra.length ? ' (' + extra.join(', ') + ')' : ''}`); // prettier-ignore
}
const models = await fetch(target + '/openrouter/api/v1/models');
check(models.ok && ((await models.json()).data || []).length > 10, 'OpenRouter’s real model list comes through');

// 4. the owner's settings
const token = process.env.CLOUDFLARE_API_TOKEN;
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const cf = async (path) => (await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}${path}`, { headers: { authorization: 'Bearer ' + token } })).json(); // prettier-ignore
const BINDINGS = ['kv_namespaces', 'd1_databases', 'r2_buckets', 'durable_object_namespaces', 'services', 'queue_producers', 'analytics_engine_datasets', 'ai_bindings', 'vectorize_bindings', 'hyperdrive_bindings', 'mtls_certificates', 'browsers', 'tail_consumers']; // prettier-ignore
if (token && account && opt('pages')) {
  const j = await cf(`/pages/projects/${opt('pages')}`);
  const prod = j.result?.deployment_configs?.production || {};
  const found = BINDINGS.filter((k) => prod[k] && Object.keys(prod[k]).length);
  check(j.success && !found.length, `Pages project “${opt('pages')}”: no bindings or tail consumers in production${found.length ? ' (found ' + found.join(', ') + ')' : ''}`); // prettier-ignore
  const vars = Object.keys(prod.env_vars || {});
  check(vars.every((v) => ['ALLOWED_ORIGINS', 'SOURCE_URL'].includes(v)), `Pages project: only expected settings (${vars.join(', ') || 'none'})`); // prettier-ignore
  note('Cloudflare has no API to download a Pages deployment’s _worker.js, so the deployed code itself can’t be compared here. For a byte-for-byte check, deploy proxy.js as a Worker and use --worker.'); // prettier-ignore
} else if (token && account && opt('worker')) {
  const name = opt('worker');
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${name}/content/v2`, { headers: { authorization: 'Bearer ' + token } }); // prettier-ignore
  const deployed = await r.text();
  const src = readFileSync(fileURLToPath(new URL('./proxy.js', import.meta.url)), 'utf8');
  const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);
  check(r.ok && deployed === src, `Worker “${name}”: the deployed code is exactly proxy.js (sha256 ${sha(deployed)}… vs ${sha(src)}…)`); // prettier-ignore
  const s = (await cf(`/workers/scripts/${name}/settings`)).result || {};
  check(s.logpush === false || s.logpush == null, 'Worker: Logpush is off');
  check(!s.observability?.enabled, 'Worker: Workers Logs (observability) is off');
  check(!(s.tail_consumers || []).length, 'Worker: no tail consumers');
  check(!(s.bindings || []).filter((b) => b.type !== 'plain_text').length, `Worker: no bindings except plain settings (${(s.bindings || []).map((b) => b.name).join(', ') || 'none'})`); // prettier-ignore
} else {
  note('Owner checks skipped (set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID and pass --pages or --worker).');
}

console.log(`\n${pass}/${pass + fail} passed`);
console.log(
  '\nWhat this can’t prove: what a deployment you don’t own does with your key, or will do later. Its owner can watch\n' +
    'requests live (Cloudflare shows key headers as REDACTED there, but a tail consumer can read them). To be sure, run\n' +
    'your own copy: free, a few minutes (worker/README.md), or `node worker/sidecar.mjs` on your own computer.',
);
process.exit(fail ? 1 : 0);
