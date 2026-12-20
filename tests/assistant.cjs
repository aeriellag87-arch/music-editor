// Tests the assistant end to end against stand-in model servers: an OpenAI-style one (what OpenRouter speaks) and an
// Ollama one. The "model" is a script: it builds a song with the editor's tools, makes one mistake and fixes it,
// checks its work and answers. Checks what reaches the provider (key, tools) and what happens in the editor.
const { chromium } = require('playwright');
const http = require('http');
const URL = process.env.URL || 'http://localhost:4173/';
const PORT = 4180;
let ok = 0,
  bad = 0;
const check = (name, c) => (console.log((c ? '  PASS  ' : '  FAIL  ') + name), c ? ok++ : bad++);

// ---- the scripted model ----
const seen = { openai: [], ollama: [] };
const PLAN = [
  [['new_song', { name: 'Rain Walk', bpm: 92, key: 'D', scale: 'minor', bars: 4 }], ['add_track', { instrument: 'drums808' }], ['create_pattern', { name: 'Beat', track: 1, repeat_to_bar: 4 }]], // prettier-ignore
  [['add_drum_pattern', { pattern: 1, grid: { kick: 'x-------x-x-----', snare: '----x-------x---', hat: 'x-x-x-x-x-x-x-x-' } }], ['add_track', { instrument: 'keys', name: 'Chords' }], ['create_pattern', { name: 'Prog', track: 2, bars: 4 }]], // prettier-ignore
  [['add_chords', { pattern: 2, chords: ['Dm', 'Bb', 'F', 'C'], octave: 3 }], ['add_melody', { pattern: 2, melody: 'H9:1' }]], // prettier-ignore
  [
    ['add_melody', { pattern: 2, melody: 'D5:1 F5:1 A5:2', bar: 1 }],
    ['describe_song', {}],
  ],
];
function nextStep(messages) {
  // how many rounds of tool results so far in this turn (since the last user message)
  const lastUser = messages.map((m) => m.role).lastIndexOf('user');
  const rounds = messages.slice(lastUser).filter((m) => m.role === 'assistant').length;
  const last = messages[messages.length - 1];
  return { rounds, last, user: messages[lastUser] };
}
function openaiReply(body) {
  const { rounds, last, user } = nextStep(body.messages);
  const text = typeof user.content === 'string' ? user.content : JSON.stringify(user.content);
  if (/slower/i.test(text) && rounds === 0) return { tool_calls: [['set_song', { bpm: 80 }]] };
  if (rounds < PLAN.length && /beat|song/i.test(text)) return { tool_calls: PLAN[rounds] };
  const desc = last.role === 'tool' ? String(last.content) : '';
  return { content: `I made “Rain Walk”: 808 drums and electric piano chords in D minor. ${desc.includes('Rain Walk') ? 'Checked it.' : ''} Want me to play it?` }; // prettier-ignore
}
const server = http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' }; // prettier-ignore
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : {};
    const json = (code, o) =>
      res.writeHead(code, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify(o));
    // OpenAI style (OpenRouter)
    if (req.url === '/v1/models') return json(200, { data: [{ id: 'mock/tools-a', name: 'Mock A', supported_parameters: ['tools'] }, { id: 'mock/tools-b:free', name: 'Mock B', supported_parameters: ['tools'] }, { id: 'mock/no-tools', name: 'No tools', supported_parameters: [] }] }); // prettier-ignore
    if (req.url === '/v1/chat/completions') {
      seen.openai.push({ auth: req.headers.authorization, title: req.headers['x-title'], model: body.model, tools: (body.tools || []).map((t) => t.function.name), n: body.messages.length }); // prettier-ignore
      if (req.headers.authorization !== 'Bearer test-key') return json(401, { error: { message: 'Invalid API key', code: 401 } }); // prettier-ignore
      const r = openaiReply(body);
      const msg = r.tool_calls
        ? { role: 'assistant', content: null, tool_calls: r.tool_calls.map(([name, args], i) => ({ id: `call_${seen.openai.length}_${i}`, type: 'function', function: { name, arguments: JSON.stringify(args) } })) } // prettier-ignore
        : { role: 'assistant', content: r.content };
      const out = { id: 'x', object: 'chat.completion', created: 1, model: body.model, choices: [{ index: 0, message: msg, finish_reason: r.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }; // prettier-ignore
      if (body.stream) {
        res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' });
        const delta = r.tool_calls ? { role: 'assistant', tool_calls: msg.tool_calls.map((c, index) => ({ index, ...c })) } : { role: 'assistant', content: r.content }; // prettier-ignore
        res.write(`data: ${JSON.stringify({ ...out, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: out.choices[0].finish_reason }] })}\n\n`); // prettier-ignore
        return res.end('data: [DONE]\n\n');
      }
      return json(200, out);
    }
    // Ollama
    if (req.url === '/api/tags') return json(200, { models: [{ name: 'llama3.1:latest', model: 'llama3.1:latest' }, { name: 'qwen3:8b', model: 'qwen3:8b' }] }); // prettier-ignore
    if (req.url === '/api/chat') {
      seen.ollama.push({ auth: req.headers.authorization, model: body.model, tools: (body.tools || []).map((t) => t.function.name), stream: body.stream }); // prettier-ignore
      const r = openaiReply(body);
      const message = r.tool_calls
        ? { role: 'assistant', content: '', tool_calls: r.tool_calls.map(([name, args]) => ({ function: { name, arguments: args } })) } // prettier-ignore
        : { role: 'assistant', content: r.content.replace('I made “Rain Walk”: 808 drums and electric piano chords in D minor.', 'Slowed it down to 80 beats a minute.') }; // prettier-ignore
      const done = { model: body.model, created_at: new Date().toISOString(), message, done: true, done_reason: 'stop', total_duration: 1, eval_count: 1, prompt_eval_count: 1 }; // prettier-ignore
      if (body.stream === false) return json(200, done);
      res.writeHead(200, { ...cors, 'Content-Type': 'application/x-ndjson' });
      return res.end(JSON.stringify(done) + '\n');
    }
    json(404, { error: 'not found ' + req.url });
  });
});

(async () => {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(URL);
  await p.evaluate(() => localStorage.clear());
  await p.goto(URL);
  await p.waitForSelector('#mAsk');
  const song = () => p.evaluate(() => JSON.parse(JSON.stringify(__me.app.song)));
  const before = await song();

  // open with Ctrl+K: the box has focus
  await p.keyboard.press('Control+k');
  await p.waitForSelector('#assistant:not([hidden])');
  check(
    'Ctrl+K opens the assistant with the message box focused',
    await p.evaluate(() => document.activeElement.classList.contains('asInput')),
  );
  check('the conversation is a live region screen readers announce', (await p.getAttribute('.asLog', 'role')) === 'log' && (await p.getAttribute('.asLog', 'aria-live')) === 'polite'); // prettier-ignore
  check('without a key it says to add one', /add an API key/.test(await p.textContent('#asModel')));

  // settings: OpenRouter at the stand-in, with a key; list models
  async function setup(provider, url, key, model) {
    await p.click('button[aria-label="Assistant settings"]');
    await p.selectOption('#asProv', provider);
    if (provider !== 'ollama') await p.setChecked('#asViaProxy', false); // straight to the stand-in (proxy.cjs tests the proxy)
    await p.fill('#asUrl', url);
    await p.fill('#asKey', key);
    if (model) await p.fill('#asModelIn', model);
  }
  await setup('openrouter', `http://127.0.0.1:${PORT}/v1`, 'test-key', 'mock/tools-a');
  await p.click('text=Test & list models');
  await p.waitForFunction(() => /Connected|couldn/i.test(document.querySelector('.asSettings .asTest').textContent));
  const listed = await p.textContent('.asSettings .asTest');
  check(
    `“Test & list models” lists the provider’s models (“${listed.trim()}”)`,
    /3 models, 2 can use tools/.test(listed),
  );
  await p.click('.dlgBtns .btn.main');
  check('the panel shows the provider and model', /OpenRouter · mock\/tools-a/.test(await p.textContent('#asModel')));
  const stored = await p.evaluate(() => [localStorage.getItem('musicEditor.assistant.key.v1'), sessionStorage.getItem('musicEditor.assistant.key.v1')]); // prettier-ignore
  check('the key is kept in localStorage by default, under its provider', JSON.parse(stored[0] || '{}').openrouter === 'test-key' && !stored[1]); // prettier-ignore

  // ask for a song
  await p.fill('.asInput', 'Make me a song with a beat and chords');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.asMsg.r-assistant:nth-of-type(3), .asMsg.r-error', { timeout: 30000 });
  await p.waitForFunction(() => document.querySelectorAll('.asMsg').length >= 3);
  const reply = await p.textContent('.asMsg:last-child .asText');
  check(`the reply is shown (“${reply.slice(0, 60)}…”)`, /Rain Walk/.test(reply) && /Checked it/.test(reply));
  const s = await song();
  check(`the song was made in the editor: “${s.name}”, ${s.bpm} bpm, ${s.tracks.length} tracks`, s.name === 'Rain Walk' && s.bpm === 92 && s.tracks.length === 2); // prettier-ignore
  const drums = s.pats[0].notes;
  check(`the drum pattern has 3 kicks, 2 snares, 8 hats (${drums.length} hits)`, drums.filter((n) => n[1] === 36).length === 3 && drums.filter((n) => n[1] === 38).length === 2 && drums.filter((n) => n[1] === 42).length === 8); // prettier-ignore
  const chordNotes = s.pats[1].notes.filter((n) => n[2] === 16);
  check(`the chords are Dm Bb F C, a bar each (${chordNotes.length} chord notes) plus a 3-note melody`, chordNotes.length === 12 && s.pats[1].notes.length === 15 && s.tracks[1].clips[0].p === 1); // prettier-ignore
  const sum = await p.textContent('.asMsg:last-child .asTools summary');
  check(`the changes are listed under the reply (“${sum}”), including the one that failed and was fixed`, /^8 changes, 1 look at the song, 1 retried$/.test(sum)); // prettier-ignore
  const req = seen.openai;
  check(`OpenRouter got the key, the model, a title and all ${req[0].tools.length} editing tools`, req[0].auth === 'Bearer test-key' && req[0].model === 'mock/tools-a' && req[0].title === 'Music Editor' && req[0].tools.includes('add_chords') && req[0].tools.includes('play')); // prettier-ignore
  const toolErr = await p.evaluate(() =>
    [...document.querySelectorAll('.asTools li.bad')].map((l) => l.textContent).join(),
  );
  check(
    `the model was told what was wrong with its mistake (“${toolErr.slice(0, 70)}”)`,
    /H9.*not a note/.test(toolErr),
  );
  check(
    'the message box has focus again after the reply',
    await p.evaluate(() => document.activeElement.classList.contains('asInput')),
  );

  // both keys side by side: an Ollama Cloud key too, then back to OpenRouter (each provider keeps its own)
  await p.click('button[aria-label="Assistant settings"]');
  await p.selectOption('#asProv', 'ollama-cloud');
  await p.fill('#asKey', 'cloud-key-1');
  await p.selectOption('#asProv', 'openrouter');
  const back = await p.inputValue('#asKey');
  await p.click('.dlgBtns .btn.main');
  const both = await p.evaluate(() => JSON.parse(localStorage.getItem('musicEditor.assistant.key.v1')));
  check(`an Ollama Cloud key and an OpenRouter key are both kept (${Object.keys(both).filter((k) => both[k]).join(' and ')})`, both.openrouter === 'test-key' && both['ollama-cloud'] === 'cloud-key-1' && back === 'test-key'); // prettier-ignore

  // undo: Ctrl+Z steps back through the assistant's changes (focus out of the box first)
  await p.evaluate(() => document.activeElement.blur());
  for (let i = 0; i < 8; i++) await p.keyboard.press('Control+z');
  const u = await song();
  check('Ctrl+Z eight times undoes the assistant’s 8 changes, back to the song before', u.name === before.name && u.tracks.length === before.tracks.length); // prettier-ignore
  for (let i = 0; i < 8; i++) await p.keyboard.press('Control+y');
  check('…and Ctrl+Y brings them back', (await song()).name === 'Rain Walk');

  // reload: the key comes back from localStorage and works without entering it again
  await p.reload();
  await p.waitForSelector('#mAsk');
  await p.click('#mAsk');
  check(
    'after reloading the page the key is still there',
    /OpenRouter · mock\/tools-a/.test(await p.textContent('#asModel')),
  );
  const n0 = seen.openai.length;
  await p.fill('.asInput', 'Describe it');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.querySelectorAll('.asMsg').length >= 3, null, { timeout: 30000 });
  check('…and is used for the next request', seen.openai.length > n0 && seen.openai[n0].auth === 'Bearer test-key');

  // "Remember" off: keys move to sessionStorage
  await p.click('button[aria-label="Assistant settings"]');
  await p.uncheck('#asRemember');
  await p.click('.dlgBtns .btn.main');
  const moved = await p.evaluate(() => [localStorage.getItem('musicEditor.assistant.key.v1'), sessionStorage.getItem('musicEditor.assistant.key.v1')]); // prettier-ignore
  check('turning “Remember” off moves the keys out of localStorage (only until the tab closes)', !moved[0] && /test-key/.test(moved[1])); // prettier-ignore
  await p.click('button[aria-label="Assistant settings"]');
  await p.check('#asRemember');
  await p.click('.dlgBtns .btn.main');

  // a wrong key gets a plain answer
  await setup('openrouter', `http://127.0.0.1:${PORT}/v1`, 'wrong-key');
  await p.click('.dlgBtns .btn.main');
  await p.fill('.asInput', 'Make a song');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.asMsg.r-error');
  check(`a wrong key: “${(await p.textContent('.asMsg.r-error .asText')).slice(0, 60)}…”`, /didn’t accept the API key/.test(await p.textContent('.asMsg.r-error .asText'))); // prettier-ignore

  // Ollama, with a key (as Ollama Cloud would need)
  await setup('ollama-cloud', `http://127.0.0.1:${PORT}`, 'cloud-key', 'gpt-oss:120b');
  await p.click('text=Test & list models');
  await p.waitForFunction(() => /Connected|couldn/i.test(document.querySelector('.asSettings .asTest').textContent));
  check(`Ollama models are listed (“${(await p.textContent('.asSettings .asTest')).trim()}”)`, /2 models/.test(await p.textContent('.asSettings .asTest'))); // prettier-ignore
  await p.click('.dlgBtns .btn.main');
  await p.click('text=New chat');
  await p.fill('.asInput', 'A bit slower please');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.querySelectorAll('.asMsg').length >= 3 && !document.querySelector('.asBtns .danger:not([hidden])'), null, { timeout: 30000 }); // prettier-ignore
  const o = seen.ollama;
  check(`through Ollama the tempo changed to ${(await song()).bpm} bpm`, (await song()).bpm === 80);
  check(`Ollama got the model, the key and the tools (${o.length} requests)`, o[0].model === 'gpt-oss:120b' && o[0].auth === 'Bearer cloud-key' && o[0].tools.length > 20); // prettier-ignore
  check(`Ollama's reply is shown (“${(await p.textContent('.asMsg:last-child .asText')).slice(0, 50)}”)`, /Slowed it down/.test(await p.textContent('.asMsg:last-child .asText'))); // prettier-ignore

  // local Ollama that can't be reached: a helpful answer
  await setup('ollama', 'http://127.0.0.1:9', '', 'llama3.1');
  await p.click('.dlgBtns .btn.main');
  await p.fill('.asInput', 'Hello');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.querySelectorAll('.asMsg.r-error').length >= 1 && /Ollama/.test([...document.querySelectorAll('.asMsg.r-error')].pop().textContent), null, { timeout: 30000 }); // prettier-ignore
  const oe = await p.evaluate(() => [...document.querySelectorAll('.asMsg.r-error')].pop().textContent);
  check(`unreachable Ollama: says how to fix it (mentions OLLAMA_ORIGINS)`, /OLLAMA_ORIGINS/.test(oe));

  // suggestion buttons send; Esc closes and focus goes back to the button
  check('suggestion buttons are there to start from', (await p.locator('.asSuggest .chip').count()) >= 4);
  await p.focus('.asInput');
  await p.keyboard.press('Escape');
  check('Esc closes it and focus returns to the Assistant button', (await p.isHidden('#assistant')) && (await p.evaluate(() => document.activeElement.id === 'mAsk'))); // prettier-ignore
  await p.screenshot({ path: __dirname + '/assistant.png' });

  // phone
  const ph = await b.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ph.goto(URL);
  await ph.tap('#mAsk');
  await ph.waitForSelector('#assistant:not([hidden])');
  const fit = await ph.evaluate(() => [document.querySelector('#assistant').getBoundingClientRect().width, document.documentElement.scrollWidth]); // prettier-ignore
  check(`on a phone it fills the screen (${fit[0]} px) without making the page wider`, fit[0] <= 390 && fit[1] <= 390);
  await ph.screenshot({ path: __dirname + '/assistant-phone.png' });

  check('no errors on the page', !errs.length);
  if (errs.length) console.log(errs);
  console.log(`${ok}/${ok + bad} passed`);
  await b.close();
  server.close();
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
