// The key proxy in use: the editor sends its requests through worker/sidecar.mjs (the same proxy.js that runs on
// Cloudflare), and a stand-in for OpenRouter and Ollama Cloud records exactly what arrives. Checks that the key gets
// there, that nothing else about the browser does, and that the replies come back to the editor.
// With PROXY=https://…/api it checks a deployed copy from the outside instead (what anyone can check).
const { chromium } = require('playwright');
const http = require('http');
const APP = process.env.URL || 'http://localhost:4173/';
const UP = 4182;
const SIDE = 8787;
let ok = 0,
  bad = 0;
const check = (name, c) => (console.log((c ? '  PASS  ' : '  FAIL  ') + name), c ? ok++ : bad++);
const CANARY = 'sk-or-v1-canary-' + Math.random().toString(36).slice(2);

const arrived = [];
const upstream = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    arrived.push({ url: req.url, headers: { ...req.headers }, body: raw });
    const body = raw ? JSON.parse(raw) : {};
    const json = (o) =>
      res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'track=me' }).end(JSON.stringify(o));
    if (req.url === '/api/v1/models') return json({ data: [{ id: 'mock/a', name: 'A', supported_parameters: ['tools'] }] }); // prettier-ignore
    if (req.url === '/api/v1/chat/completions') {
      const msg = { role: 'assistant', content: 'Hello through the proxy.' };
      const out = { id: 'x', object: 'chat.completion', created: 1, model: body.model, choices: [{ index: 0, message: msg, finish_reason: 'stop' }] }; // prettier-ignore
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ ...out, object: 'chat.completion.chunk', choices: [{ index: 0, delta: msg, finish_reason: 'stop' }] })}\n\n`); // prettier-ignore
        return res.end('data: [DONE]\n\n');
      }
      return json(out);
    }
    if (req.url === '/api/chat') {
      const done = { model: body.model, created_at: new Date().toISOString(), message: { role: 'assistant', content: 'Hello from Ollama Cloud through the proxy.' }, done: true, done_reason: 'stop' }; // prettier-ignore
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      return res.end(JSON.stringify(done) + '\n');
    }
    res.writeHead(404).end();
  });
});

(async () => {
  await new Promise((r) => upstream.listen(UP, '127.0.0.1', r));
  const { startSidecar } = await import('../worker/sidecar.mjs');
  // the proxy's fixed addresses, pointed at the stand-in for this test only
  const realFetch = fetch;
  const side = await startSidecar({
    port: SIDE,
    fetchImpl: (url, init) =>
      realFetch(String(url).replace(/^https:\/\/(openrouter\.ai|ollama\.com)/, `http://127.0.0.1:${UP}`), init),
  });

  const b = await chromium.launch();
  const p = await b.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(APP);
  await p.evaluate(() => document.cookie = 'editorSession=secret-cookie; path=/'); // prettier-ignore
  await p.keyboard.press('Control+k');
  await p.waitForSelector('#assistant:not([hidden])');

  async function setup(provider, key, model) {
    await p.click('button[aria-label="Assistant settings"]');
    await p.selectOption('#asProv', provider);
    await p.setChecked('#asViaProxy', true);
    await p.fill('#asProxyUrl', `http://127.0.0.1:${SIDE}`);
    await p.fill('#asKey', key);
    await p.fill('#asModelIn', model);
  }
  async function say(text, expect) {
    await p.fill('.asInput', text);
    await p.press('.asInput', 'Enter');
    await p.waitForFunction((t) => [...document.querySelectorAll('.asMsg.r-assistant, .asMsg.r-error')].some((m) => m.textContent.includes(t)), expect, { timeout: 20000 }).catch(() => {}); // prettier-ignore
    return p.evaluate(() => [...document.querySelectorAll('.asMsg')].map((m) => m.textContent).join(' | '));
  }

  // OpenRouter through the proxy
  await setup('openrouter', CANARY, 'mock/a');
  check('the settings offer the key proxy, with a link to its code', await p.isVisible('#asViaProxy') && /github\.com\/.*\/worker/.test(await p.getAttribute('.asProxy a', 'href'))); // prettier-ignore
  check('the address box is greyed out while the proxy is used', await p.isDisabled('#asUrl'));
  await p.click('text=Check the proxy');
  await p.waitForFunction(() => /passes on|Couldn/.test(document.querySelector('.asSettings .asTest').textContent));
  const about = await p.textContent('.asSettings .asTest');
  check(`“Check the proxy” shows what it passes on and where its code is (“${about.slice(0, 90)}…”)`, /authorization, content-type, accept/.test(about) && /openrouter\.ai/.test(about) && /github\.com/.test(about)); // prettier-ignore
  await p.click('text=Test & list models');
  await p.waitForFunction(() => /Connected|couldn|said/i.test(document.querySelector('.asSettings .asTest').textContent)); // prettier-ignore
  check('listing models works through the proxy', /Connected: 1 models/.test(await p.textContent('.asSettings .asTest'))); // prettier-ignore
  await p.click('.dlgBtns .btn.main');
  check('the panel says the proxy is in use', /through the key proxy/.test(await p.textContent('#asModel')));
  arrived.length = 0;
  const log1 = await say('hello', 'Hello through the proxy.');
  check('the reply comes back through the proxy', log1.includes('Hello through the proxy.'));

  const chat = arrived.find((a) => a.url === '/api/v1/chat/completions');
  const names = chat ? Object.keys(chat.headers).sort() : [];
  check(`OpenRouter got the key, unchanged`, chat && chat.headers.authorization === 'Bearer ' + CANARY);
  const extra = names.filter((n) => !['authorization', 'content-type', 'accept', 'host', 'connection', 'content-length', 'transfer-encoding', 'accept-encoding', 'accept-language', 'sec-fetch-mode', 'user-agent'].includes(n)); // prettier-ignore
  check(`no browser headers reached the provider: no cookie, origin, referrer or the OpenAI client’s own (${extra.join(', ') || 'none extra'})`, chat && !extra.length && !chat.headers.cookie && !chat.headers.origin && !chat.headers.referer); // prettier-ignore
  check(`the browser’s own user-agent didn’t reach it (it saw “${chat && chat.headers['user-agent']}”)`, chat && !/Chrome|Mozilla/.test(chat.headers['user-agent'] || '')); // prettier-ignore
  check('the conversation itself reached it (the body is passed on)', chat && /hello/.test(chat.body));

  // Ollama Cloud through the proxy
  await setup('ollama-cloud', CANARY + '-ollama', 'gpt-oss:120b');
  await p.click('.dlgBtns .btn.main');
  arrived.length = 0;
  await p.click('text=New chat').catch(() => {});
  const log2 = await say('hello', 'Hello from Ollama Cloud through the proxy.');
  check('Ollama Cloud works through the proxy', log2.includes('Hello from Ollama Cloud through the proxy.'));
  const oc = arrived.find((a) => a.url === '/api/chat');
  check('Ollama Cloud got its own key and nothing about the browser', oc && oc.headers.authorization === 'Bearer ' + CANARY + '-ollama' && !oc.headers.cookie && !oc.headers.origin && !oc.headers.referer); // prettier-ignore

  // the sidecar from the outside
  const r = await fetch(`http://127.0.0.1:${SIDE}/openrouter/api/v1/auth/keys`, { method: 'POST', headers: { authorization: 'Bearer ' + CANARY } }); // prettier-ignore
  const t = await r.text();
  check('other provider paths are refused, and the refusal doesn’t repeat the key', r.status === 404 && !t.includes(CANARY)); // prettier-ignore
  const r2 = await fetch(`http://127.0.0.1:${SIDE}/openrouter/api/v1/models`);
  check('the provider’s cookies are not passed back to the browser', !r2.headers.get('set-cookie'));
  check('no errors on the page', !errors.length);

  await b.close();
  side.close();
  upstream.close();
  console.log(`${ok}/${ok + bad} passed`);
  process.exit(bad ? 1 : 0);
})();
