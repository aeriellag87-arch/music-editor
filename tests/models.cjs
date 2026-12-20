// Choosing a model: the list loads by itself, shows what each model can do and costs, searches, filters (only
// models that can edit music, only free), and the chosen model is the one used. The assistant panel can switch
// between them too. Stand-ins for OpenRouter and a local Ollama (which has to be asked about each model).
const { chromium } = require('playwright');
const http = require('http');
const APP = process.env.URL || 'http://localhost:4173/';
const PORT = 4184;
let ok = 0,
  bad = 0;
const check = (name, c) => (console.log((c ? '  PASS  ' : '  FAIL  ') + name), c ? ok++ : bad++);
const used = [];
const shown = [];
const OR = [
  { id: 'acme/big-thinker', name: 'Acme: Big Thinker', context_length: 1000000, pricing: { prompt: '0.000003', completion: '0.000015' }, supported_parameters: ['tools', 'reasoning'], architecture: { input_modalities: ['text', 'image'] } }, // prettier-ignore
  { id: 'acme/small:free', name: 'Acme: Small (free)', context_length: 128000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }, // prettier-ignore
  { id: 'zeta/chatty', name: 'Zeta: Chatty', context_length: 32000, pricing: { prompt: '0.0000001', completion: '0.0000002' }, supported_parameters: ['temperature'] }, // prettier-ignore
  { id: 'zeta/coder', name: 'Zeta: Coder', context_length: 256000, pricing: { prompt: '0.00000015', completion: '0.0000006' }, supported_parameters: ['tools'] }, // prettier-ignore
  { id: 'zeta/coder:batch', name: 'Zeta: Coder (batch)', context_length: 256000, pricing: { prompt: '0.0000001', completion: '0.0000003' }, supported_parameters: ['tools'] }, // prettier-ignore
];
const server = http.createServer((req, res) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS' }; // prettier-ignore
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    const json = (o) => res.writeHead(200, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify(o));
    if (req.url === '/or/models') return json({ data: OR });
    if (req.url === '/or/chat/completions') {
      const body = JSON.parse(raw);
      used.push(body.model);
      return json({ id: 'x', object: 'chat.completion', created: 1, model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: 'Hi from ' + body.model }, finish_reason: 'stop' }] }); // prettier-ignore
    }
    if (req.url === '/api/tags') return json({ models: [{ name: 'llama3.1:8b', model: 'llama3.1:8b', size: 4.9e9, details: { parameter_size: '8.0B' } }, { name: 'tinytalk:1b', model: 'tinytalk:1b', size: 1.1e9, details: { parameter_size: '1.1B' } }] }); // prettier-ignore
    if (req.url === '/api/show') {
      const m = JSON.parse(raw).model;
      shown.push(m);
      return json(m.startsWith('llama') ? { capabilities: ['completion', 'tools'], model_info: { 'llama.context_length': 131072 } } : { capabilities: ['completion'], model_info: {} }); // prettier-ignore
    }
    res.writeHead(404, cors).end();
  });
});

(async () => {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const b = await chromium.launch();
  const p = await b.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(APP);
  await p.keyboard.press('Control+k');
  await p.click('button[aria-label="Assistant settings"]');
  await p.selectOption('#asProv', 'openrouter');
  await p.setChecked('#asViaProxy', false);
  await p.fill('#asUrl', `http://127.0.0.1:${PORT}/or`);
  await p.fill('#asKey', 'k');
  await p.waitForFunction(() => document.querySelectorAll('#asModelList option').length > 0, null, { timeout: 10000 }).catch(() => {}); // prettier-ignore
  const opts = () => p.$$eval('#asModelList option', (o) => o.map((x) => x.textContent));
  let o = await opts();
  check(`the list loads by itself once there’s a key (${o.length} shown)`, o.length > 0);
  check('by default it shows only models that can edit music (3 of 4; batch copies left out)', o.length === 3 && !o.some((t) => /Chatty|batch/.test(t))); // prettier-ignore
  const big = o.find((t) => /Big Thinker/.test(t)) || '';
  check(`each model says what it can do and costs (“${big}”)`, /can edit music/.test(big) && /\$3\.00 in \/ \$15\.00 out per million tokens/.test(big) && /1M context/.test(big) && /sees images/.test(big) && /thinks first/.test(big)); // prettier-ignore
  check(
    'free models say so',
    o.some((t) => /Acme: Small \(acme\/small:free\): can edit music · free/.test(t)),
  );
  check('the count says what is shown', /3 of 4 models that can edit music/.test(await p.textContent('#asModelCount')));
  await p.fill('#asModelIn', 'zeta');
  o = await opts();
  check('typing searches the list', o.length === 1 && /Zeta: Coder/.test(o[0]));
  await p.fill('#asModelIn', '');
  await p.setChecked('#asFreeOnly', true);
  o = await opts();
  check('“Only free models” leaves the free ones', o.length === 1 && /acme\/small:free/.test(o[0]));
  await p.setChecked('#asFreeOnly', false);
  await p.setChecked('#asToolsOnly', false);
  o = await opts();
  check('unticking “can edit music” shows the rest, marked', o.length === 4 && o.some((t) => /Chatty.*can’t use tools/.test(t))); // prettier-ignore
  await p.setChecked('#asToolsOnly', true);
  await p.selectOption('#asModelList', 'zeta/coder');
  check('picking a model fills it in and describes it', (await p.inputValue('#asModelIn')) === 'zeta/coder' && /Zeta: Coder: can edit music/.test(await p.textContent('#asModelInfo'))); // prettier-ignore
  // keyboard: down arrow from the search box into the list
  await p.fill('#asModelIn', 'acme');
  await p.focus('#asModelIn');
  await p.keyboard.press('ArrowDown');
  check('the down arrow moves from the search box into the list', (await p.evaluate(() => document.activeElement.id)) === 'asModelList' && /acme\//.test(await p.inputValue('#asModelIn'))); // prettier-ignore
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('Enter');
  const chosen = await p.inputValue('#asModelIn');
  check(`arrows and Enter choose one (${chosen})`, chosen === 'acme/small:free');
  await p.click('.dlgBtns .btn.main');
  check('the panel shows the chosen model', /OpenRouter · acme\/small:free/.test(await p.textContent('#asModel')));
  await p.fill('.asInput', 'hello');
  await p.press('.asInput', 'Enter');
  await p.waitForSelector('.asMsg.r-assistant >> text=Hi from acme/small:free', { timeout: 10000 }).catch(() => {});
  check('the chosen model is the one asked', used.at(-1) === 'acme/small:free');

  // switch from the panel
  const q = await p.$$eval('#asQuick option', (o) => o.map((x) => x.textContent));
  check(`the panel can switch between the models that can edit music (${q.slice(0, 3).join(', ')}…)`, q.length === 4 && q.includes('Acme: Small (free)') && /More models/.test(q.at(-1))); // prettier-ignore
  await p.selectOption('#asQuick', 'acme/big-thinker');
  check('switching there changes the model', /OpenRouter · acme\/big-thinker/.test(await p.textContent('#asModel')));
  await p.fill('.asInput', 'hello again');
  await p.press('.asInput', 'Enter');
  await p.waitForSelector('.asMsg.r-assistant >> text=Hi from acme/big-thinker', { timeout: 10000 }).catch(() => {}); // prettier-ignore
  check('…and the next message uses it', used.at(-1) === 'acme/big-thinker');
  await p.reload();
  await p.keyboard.press('Control+k');
  check('it is remembered after a reload', (await p.inputValue('#asQuick')) === 'acme/big-thinker');
  await p.selectOption('#asQuick', '__more');
  await p.waitForSelector('#asModelList');
  check('“More models and details…” opens the full list', await p.isVisible('#asModelList'));
  await p.click('.dlgBtns .btn:not(.main)');

  // a local Ollama: asks each model what it can do
  await p.click('button[aria-label="Assistant settings"]');
  await p.selectOption('#asProv', 'ollama');
  await p.fill('#asUrl', `http://127.0.0.1:${PORT}`);
  await p.click('text=Test & list models');
  await p.waitForFunction(() => /Connected/.test(document.querySelector('.asSettings .asTest').textContent));
  o = await opts();
  check(`Ollama: each model is asked what it can do (${shown.join(', ')})`, shown.includes('llama3.1:8b') && shown.includes('tinytalk:1b')); // prettier-ignore
  check(`Ollama: only the model that can use tools is offered (“${o[0]}”)`, o.length === 1 && /llama3\.1:8b.*can edit music · free · 131k context · 8\.0B/.test(o[0])); // prettier-ignore
  check('no errors on the page', !errors.length);
  await b.close();
  server.close();
  console.log(`${ok}/${ok + bad} passed`);
  process.exit(bad ? 1 : 0);
})();
