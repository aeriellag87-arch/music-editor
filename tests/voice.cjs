// Voice control with ElevenLabs, end to end, against stand-ins for ElevenLabs and the model (real ones can't be
// reached from the test machine). Chromium's fake microphone supplies the "speech"; the stand-in Scribe turns it
// into words. Checks: your voices are listed and the one you pick speaks the replies, what you say becomes a message,
// hands-free listens again after each spoken reply, "stop listening" ends it, the key proxy route works, and a bad
// key falls back to the browser's voice.
const { chromium } = require('playwright');
const http = require('http');
const APP = process.env.URL || 'http://localhost:4173/';
const PORT = 4183;
const SIDE = 8788;
let ok = 0,
  bad = 0;
const check = (name, c) => (console.log((c ? '  PASS  ' : '  FAIL  ') + name), c ? ok++ : bad++);

const KEY = 'el-test-key';
const seen = [];
let heardQueue = ['make it slower please', 'stop listening'];
// a short, valid WAV (0.2 s of silence) for the stand-in voice
const wav = (() => {
  const n = 1600;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 2, 40); // prettier-ignore
  return b;
})();
const server = http.createServer((req, res) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS' }; // prettier-ignore
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
  const chunks = [];
  req.on('data', (d) => chunks.push(d));
  req.on('end', () => {
    const raw = Buffer.concat(chunks);
    const json = (code, o) => res.writeHead(code, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify(o)); // prettier-ignore
    const rec = { url: req.url, headers: { ...req.headers }, size: raw.length, text: raw.toString('latin1').slice(0, 4000) }; // prettier-ignore
    seen.push(rec);
    // ElevenLabs
    if (req.url.startsWith('/v1/')) {
      if (req.headers['xi-api-key'] !== KEY) return json(401, { detail: { status: 'invalid_api_key', message: 'Invalid API key' } }); // prettier-ignore
      if (req.url === '/v1/voices') return json(200, { voices: [{ voice_id: 'VoiceAAAA1111', name: 'Aria', labels: { gender: 'female', accent: 'american', description: 'calm' }, preview_url: '' }, { voice_id: 'VoiceBBBB2222', name: 'Rowan', labels: { gender: 'male', accent: 'british', description: 'warm' } }] }); // prettier-ignore
      if (req.url === '/v1/models') return json(200, [{ model_id: 'eleven_flash_v2_5', name: 'Eleven Flash v2.5', can_do_text_to_speech: true, languages: [{}, {}, {}], description: 'Our fastest model. Great for talking.' }, { model_id: 'eleven_v4', name: 'Eleven v4', can_do_text_to_speech: true, languages: [{}], description: 'Most expressive.' }, { model_id: 'eleven_sts_v2', name: 'Speech to speech', can_do_text_to_speech: false }]); // prettier-ignore
      if (req.url.startsWith('/v1/text-to-speech/')) return res.writeHead(200, { ...cors, 'content-type': 'audio/wav' }).end(wav); // prettier-ignore
      if (req.url === '/v1/speech-to-text') return json(200, { text: heardQueue.shift() || '' });
    }
    // the model (OpenAI style, what OpenRouter speaks)
    if (req.url === '/llm/chat/completions') {
      const body = JSON.parse(raw.toString() || '{}');
      const last = body.messages.filter((m) => m.role === 'user').pop();
      const content = /slower/.test(JSON.stringify(last)) ? 'Done: I slowed the song down to 80 beats a minute.' : 'Hello! What would you like to make?'; // prettier-ignore
      const out = { id: 'x', object: 'chat.completion', created: 1, model: body.model, choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] }; // prettier-ignore
      if (body.stream) {
        res.writeHead(200, { ...cors, 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ ...out, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: 'stop' }] })}\n\n`); // prettier-ignore
        return res.end('data: [DONE]\n\n');
      }
      return json(200, out);
    }
    json(404, { error: 'not found ' + req.url });
  });
});
const tts = () => seen.filter((r) => r.url.startsWith('/v1/text-to-speech/'));
const stt = () => seen.filter((r) => r.url === '/v1/speech-to-text');

(async () => {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const { startSidecar } = await import('../worker/sidecar.mjs');
  const realFetch = fetch;
  const side = await startSidecar({ port: SIDE, fetchImpl: (url, init) => realFetch(String(url).replace('https://api.elevenlabs.io', `http://127.0.0.1:${PORT}`), init) }); // prettier-ignore

  const b = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'], // prettier-ignore
  });
  const ctx = await b.newContext();
  await ctx.grantPermissions(['microphone']);
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  // "ElevenLabs" (direct from the browser) is the stand-in
  await p.route('https://api.elevenlabs.io/**', async (route) => {
    const u = new URL(route.request().url());
    const r = await route.fetch({ url: `http://127.0.0.1:${PORT}${u.pathname}` });
    await route.fulfill({ response: r });
  });
  await p.goto(APP);
  await p.evaluate(() => {
    // count what the page plays
    window.__played = [];
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (!this.src.startsWith('data:')) window.__played.push(this.src.slice(0, 5));
      return play.call(this);
    };
  });

  // set up: a model at the stand-in, and ElevenLabs
  await p.keyboard.press('Control+k');
  await p.click('button[aria-label="Assistant settings"]');
  await p.selectOption('#asProv', 'openrouter');
  await p.setChecked('#asViaProxy', false);
  await p.fill('#asUrl', `http://127.0.0.1:${PORT}/llm`);
  await p.fill('#asKey', 'or-key');
  await p.fill('#asModelIn', 'mock/a');
  check('ElevenLabs settings are hidden until you choose it', await p.isHidden('#asElBox'));
  await p.selectOption('#asVoiceEngine', 'elevenlabs');
  check('choosing ElevenLabs shows its settings', await p.isVisible('#asElBox'));
  await p.fill('#asElKey', KEY);
  await p.click('button:has-text("Load my voices")');
  await p.waitForFunction(() => /Pick one|Couldn|didn/.test(document.querySelector('#asVoiceTest').textContent));
  const opts = await p.$$eval('#asElVoice option', (os) => os.map((o) => o.textContent));
  check(`“Load my voices” lists your ElevenLabs voices (${opts.join('; ')})`, opts.length === 2 && /Aria — female, american, calm/.test(opts[0])); // prettier-ignore
  const vms = await p.$$eval('#asElModel option', (os) => os.map((o) => o.value + ' | ' + o.textContent));
  check(`it also lists the voice models your account can use (${vms.map((v) => v.split(' | ')[0]).join(', ')})`, vms.length === 2 && /Eleven Flash v2\.5 \(eleven_flash_v2_5\): starts talking fastest · 3 languages · Our fastest model/.test(vms[0])); // prettier-ignore
  check('speech-to-text models are offered too, with what each is for', (await p.$$eval('#asElStt option', (os) => os.map((o) => o.textContent))).join(' / ') === 'scribe_v2: accurate, the default / scribe_v3: most accurate / scribe_v2_turbo: fastest'); // prettier-ignore
  await p.selectOption('#asElVoice', 'VoiceBBBB2222');
  await p.click('button:has-text("Hear this voice")');
  await p.waitForFunction(() => /Playing|Couldn/.test(document.querySelector('#asVoiceTest').textContent));
  const prev = tts().at(-1);
  check('“Hear this voice” speaks with the chosen voice and your key', prev && prev.url === '/v1/text-to-speech/VoiceBBBB2222' && prev.headers['xi-api-key'] === KEY && /Rowan/.test(prev.text)); // prettier-ignore
  check('the model used is eleven_flash_v2_5 unless you change it', prev && /eleven_flash_v2_5/.test(prev.text));
  await p.selectOption('#asListen', 'elevenlabs');
  await p.setChecked('#asHandsFree', true);
  await p.setChecked('#asSpeak', true);
  await p.click('.dlgBtns .btn.main');
  const keys = await p.evaluate(() => JSON.parse(localStorage.getItem('musicEditor.assistant.key.v1') || '{}'));
  const st = await p.evaluate(() => JSON.parse(localStorage.getItem('musicEditor.assistant.v1') || '{}'));
  check('the ElevenLabs key is kept in localStorage with the others', keys.elevenlabs === KEY && keys.openrouter === 'or-key'); // prettier-ignore
  check('the chosen voice is remembered by name', st.voice && st.voice.voiceId === 'VoiceBBBB2222' && st.voice.voiceName === 'Rowan'); // prettier-ignore

  // typed message → the reply is spoken by ElevenLabs
  const n0 = tts().length;
  await p.fill('.asInput', 'hello');
  await p.press('.asInput', 'Enter');
  await p.waitForFunction((n) => window.__played.length >= 2, null, { timeout: 15000 }).catch(() => {});
  const said = tts().slice(n0).at(-1);
  check('replies are spoken in your ElevenLabs voice', said && said.url.endsWith('VoiceBBBB2222') && /What would you like to make/.test(said.text)); // prettier-ignore
  check('the spoken reply is actually played', (await p.evaluate(() => window.__played.length)) >= 2);

  // talk: Ctrl+Shift+K → listening (ElevenLabs Scribe) → press 🎤 to send → reply spoken → listening again
  await p.keyboard.press('Control+Shift+K');
  await p.waitForFunction(() => document.querySelector('.asMic').getAttribute('aria-pressed') === 'true');
  check('Ctrl+Shift+K starts listening', true);
  check('the status says it is listening', /Listening/.test(await p.textContent('.asStatus')));
  await p.waitForTimeout(1200);
  const s0 = stt().length;
  await p.click('.asMic'); // done talking
  await p.waitForFunction(() => [...document.querySelectorAll('.asMsg.r-user')].some((m) => /slower/.test(m.textContent)), null, { timeout: 15000 }).catch(() => {}); // prettier-ignore
  const rec = stt()[s0];
  check('what you said is sent to ElevenLabs Scribe (your key, scribe_v2, a recording)', rec && rec.headers['xi-api-key'] === KEY && /scribe_v2/.test(rec.text) && rec.size > 2000 && /multipart\/form-data/.test(rec.headers['content-type'])); // prettier-ignore
  check('…and comes back as your message', await p.isVisible('.asMsg.r-user >> text=make it slower please'));
  await p.waitForFunction(() => [...document.querySelectorAll('.asMsg.r-assistant')].some((m) => /80 beats/.test(m.textContent)), null, { timeout: 15000 }).catch(() => {}); // prettier-ignore
  await p.waitForFunction(() => document.querySelector('.asMic').getAttribute('aria-pressed') === 'true', null, { timeout: 15000 }).catch(() => {}); // prettier-ignore
  check(
    'the answer is spoken',
    tts().some((r) => /80 beats/.test(r.text)),
  );
  check('hands-free: after speaking, it listens again by itself', (await p.getAttribute('.asMic', 'aria-pressed')) === 'true'); // prettier-ignore
  await p.waitForTimeout(800);
  const users = await p.$$eval('.asMsg.r-user', (m) => m.length);
  await p.click('.asMic');
  await p.waitForFunction(() => /Stopped listening/.test(document.querySelector('.asStatus').textContent), null, { timeout: 15000 }).catch(() => {}); // prettier-ignore
  check('saying “stop listening” ends the conversation (and isn’t sent to the model)', /Stopped listening/.test(await p.textContent('.asStatus')) && (await p.$$eval('.asMsg.r-user', (m) => m.length)) === users && (await p.getAttribute('.asMic', 'aria-pressed')) === 'false'); // prettier-ignore

  // through the key proxy: ElevenLabs gets the key and nothing about the browser
  await p.click('button[aria-label="Assistant settings"]');
  await p.setChecked('#asElProxy', true);
  // the OpenRouter part of the dialog keeps its own proxy setting; point the shared proxy address at the sidecar
  await p.fill('#asProxyUrl', `http://127.0.0.1:${SIDE}`);
  await p.click('.dlgBtns .btn.main');
  const n1 = tts().length;
  await p.fill('.asInput', 'hi again');
  await p.press('.asInput', 'Enter');
  await p.waitForTimeout(2500);
  const viaP = tts().slice(n1).at(-1);
  const hn = viaP ? Object.keys(viaP.headers).filter((k) => !['host', 'connection', 'content-length', 'transfer-encoding', 'accept-encoding', 'accept-language', 'sec-fetch-mode', 'user-agent'].includes(k)).sort() : []; // prettier-ignore
  check(`through the key proxy, ElevenLabs gets only ${hn.join(', ')}`, viaP && hn.join() === 'accept,content-type,xi-api-key' && !/Chrome|Mozilla/.test(viaP.headers['user-agent'] || '')); // prettier-ignore

  // a wrong key: the browser's own voice takes over, and you're told
  await p.click('button[aria-label="Assistant settings"]');
  await p.setChecked('#asElProxy', false);
  await p.fill('#asElKey', 'wrong');
  await p.click('.dlgBtns .btn.main');
  await p.fill('.asInput', 'hello once more');
  await p.press('.asInput', 'Enter');
  await p.waitForFunction(() => /browser’s voice/.test(document.body.textContent), null, { timeout: 15000 }).catch(() => {}); // prettier-ignore
  check('with a wrong key it says so and uses the browser’s voice instead', /ElevenLabs couldn’t speak \(ElevenLabs said 401: Invalid API key\)/.test(await p.textContent('body'))); // prettier-ignore

  check('no errors on the page', !errors.length);
  if (errors.length) console.log(errors);
  await b.close();
  side.close();
  server.close();
  console.log(`${ok}/${ok + bad} passed`);
  process.exit(bad ? 1 : 0);
})();
