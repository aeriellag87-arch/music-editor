// The assistant keeps going until the song is finished. The stand-in model here is lazy on purpose, like the real
// one that answered "Done." after adding two empty tracks: after every round of tools it stops and says "Done.".
// Checks that the assistant tells it what's missing and it carries on, that it ends with a description, that a
// model that never finishes is stopped after three reminders with an honest summary, and that questions aren't
// treated as building work.
const { chromium } = require('playwright');
const http = require('http');
const APP = process.env.URL || 'http://localhost:4173/';
const PORT = 4185;
let ok = 0,
  bad = 0;
const check = (name, c) => (console.log((c ? '  PASS  ' : '  FAIL  ') + name), c ? ok++ : bad++);

const PLAN = [
  [['new_song', { name: 'Night Drive', bpm: 104, key: 'C', scale: 'minor', bars: 16 }], ['add_track', { instrument: 'drums808', name: 'Drums' }], ['add_track', { instrument: 'bass', name: 'Bass' }]], // prettier-ignore
  [['create_pattern', { name: 'Beat', track: 1, repeat_to_bar: 16 }], ['add_drum_pattern', { pattern: 1, grid: { kick: 'x-------x-x-----', snare: '----x-------x---', hat: 'x-x-x-x-x-x-x-x-' } }], ['create_pattern', { name: 'Bassline', track: 2, repeat_to_bar: 16 }], ['add_melody', { pattern: 2, melody: 'C2:1 C2:1 Eb2:1 G2:1' }]], // prettier-ignore
  [['add_track', { instrument: 'keys', name: 'Chords' }], ['create_pattern', { name: 'Verse chords', track: 3, bars: 4, repeat_to_bar: 16 }], ['add_chords', { pattern: 3, chords: ['Cm', 'Ab', 'Eb', 'Bb'], octave: 3 }], ['add_track', { instrument: 'lead', name: 'Lead' }], ['create_pattern', { name: 'Melody', track: 4, repeat_to_bar: 8 }], ['add_melody', { pattern: 4, melody: 'G4:1 Bb4:1 C5:2' }], ['create_pattern', { name: 'Chorus melody', track: 4, at_bar: 9, repeat_to_bar: 16 }], ['add_melody', { pattern: 5, melody: 'C5:1 D5:1 Eb5:1 G5:1' }]], // prettier-ignore
];
const FOUR = [
  [['new_song', { name: 'Four Melodies', bpm: 140, key: 'C', scale: 'minor', bars: 32 }], ['add_track', { instrument: 'drums808', name: 'Drums' }], ['add_track', { instrument: 'bass', name: 'Bass' }], ['add_track', { instrument: 'lead', name: 'Lead1' }], ['add_track', { instrument: 'lead', name: 'Lead2' }], ['create_pattern', { name: 'drum_main', track: 1, bars: 8 }], ['add_drum_pattern', { pattern: 1, grid: { kick: 'x---x---x---x---', snare: '----x-------x---' } }], ['create_pattern', { name: 'bass_main', track: 2, bars: 8 }], ['add_melody', { pattern: 2, melody: 'C2:1 G1:1 Ab1:1 G1:1' }]], // prettier-ignore
  [['place_pattern', { track: 1, pattern: 1, at_bar: 9, repeat_to_bar: 32 }]],
  [['place_pattern', { track: 2, pattern: 2, at_bar: 9, repeat_to_bar: 32 }]],
  [['create_pattern', { name: 'lead1_main', track: 3, bars: 4, repeat_to_bar: 32 }], ['add_melody', { pattern: 3, melody: 'C4:1 Eb4:1 G4:2' }]], // prettier-ignore
  [['create_pattern', { name: 'lead2_main', track: 4, bars: 4, repeat_to_bar: 32 }], ['add_melody', { pattern: 4, melody: 'G4:2 F4:1 Eb4:1' }]], // prettier-ignore
  [['add_track', { instrument: 'flute', name: 'Lead3' }], ['create_pattern', { name: 'lead3', track: 5, bars: 4, repeat_to_bar: 32 }], ['add_melody', { pattern: 5, melody: 'C5:2 Bb4:2' }], ['add_track', { instrument: 'bell', name: 'Lead4' }], ['create_pattern', { name: 'lead4', track: 6, bars: 4, repeat_to_bar: 32 }], ['add_melody', { pattern: 6, melody: 'Eb5:1 D5:1 C5:2' }]], // prettier-ignore
];
let garble = 0; // how many garbled answers to give (like Ollama's "tool call could not be parsed")
const requests = [];
function reply(messages) {
  const lastUser = messages.map((m, i) => (m.role === 'user' && !String(m.content).startsWith('[Editor check') ? i : -1)).filter((i) => i >= 0).pop(); // prettier-ignore
  const user = String(messages[lastUser].content);
  const since = messages.slice(lastUser + 1);
  const checks = since.filter((m) => m.role === 'user' && String(m.content).startsWith('[Editor check'));
  const last = messages.at(-1);
  if (/what key/i.test(user)) return { content: 'It is in C minor.' };
  if (/try again/i.test(user)) return { content: 'Everything you asked for is in place: four melodies over drums and bass.' }; // prettier-ignore
  if (/4 melodies/i.test(user)) {
    // slow but willing: fixes one thing each time it's reminded, says "Done." after every round
    if (last.role === 'tool') return { content: 'Done.' };
    if (checks.length < FOUR.length) return { tool_calls: FOUR[checks.length] };
    return { content: 'I made “Four Melodies”: 32 bars at 140 in C minor, 808 drums and a bass all the way through, and four melodies (two leads, a flute and a bell) weaving over each other. Want to hear it?' }; // prettier-ignore
  }
  if (/stubborn/i.test(user)) {
    if (last.role === 'user' && !checks.length)
      return { tool_calls: [['add_track', { instrument: 'pad', name: 'Pad' }]] };
    return { content: 'Done.' };
  }
  if (last.role === 'tool') return { content: 'Done.' }; // lazy: stops after every round
  if (!checks.length) return { tool_calls: PLAN[0] };
  if (checks.length < PLAN.length) return { tool_calls: PLAN[checks.length] };
  return { content: 'I made “Night Drive”, 16 bars in C minor at 104 beats a minute: 808 drums and a tri bass all the way through, electric piano chords, and a lead whose melody climbs higher from bar 9. Want me to play it?' }; // prettier-ignore
}
const server = http.createServer((req, res) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS' }; // prettier-ignore
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) return res.writeHead(200, { ...cors, 'content-type': 'application/json' }).end('{"data":[]}'); // prettier-ignore
    const body = JSON.parse(raw || '{}');
    requests.push(body.messages);
    if (garble > 0) {
      garble--;
      return res.writeHead(500, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'the model returned a tool call that could not be parsed; retry the request or try a different model (ref: x)' } })); // prettier-ignore
    }
    const r = reply(body.messages);
    const msg = r.tool_calls
      ? { role: 'assistant', content: null, tool_calls: r.tool_calls.map(([name, args], i) => ({ id: `c${requests.length}_${i}`, type: 'function', function: { name, arguments: JSON.stringify(args) } })) } // prettier-ignore
      : { role: 'assistant', content: r.content };
    res.writeHead(200, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify({ id: 'x', object: 'chat.completion', created: 1, model: body.model, choices: [{ index: 0, message: msg, finish_reason: r.tool_calls ? 'tool_calls' : 'stop' }] })); // prettier-ignore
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
  await p.fill('#asUrl', `http://127.0.0.1:${PORT}`);
  await p.fill('#asKey', 'k');
  await p.fill('#asModelIn', 'lazy/model');
  await p.click('.dlgBtns .btn.main');

  const ask = async (text) => {
    const n = await p.$$eval('.asMsg.r-assistant, .asMsg.r-error', (m) => m.length);
    await p.fill('.asInput', text);
    await p.press('.asInput', 'Enter');
    await p.waitForFunction((n) => document.querySelectorAll('.asMsg.r-assistant, .asMsg.r-error').length > n, n, { timeout: 30000 }); // prettier-ignore
    return p.$$eval('.asMsg.r-assistant, .asMsg.r-error', (m) => m.at(-1).textContent);
  };
  const statuses = [];
  await p.exposeFunction('__status', (t) => statuses.push(t));
  await p.evaluate(() => new MutationObserver(() => window.__status(document.querySelector('.asStatus').textContent)).observe(document.querySelector('.asStatus'), { childList: true, characterData: true, subtree: true })); // prettier-ignore

  // the transcript that was reported
  requests.length = 0;
  const r1 = await ask('make a new song with a lot of detail');
  const checks = requests.at(-1).filter((m) => m.role === 'user' && String(m.content).startsWith('[Editor check'));
  check(`the model is sent back to work instead of stopping at “Done.” (${checks.length} reminders, ${requests.length} model calls)`, checks.length === 3); // prettier-ignore
  check('the first reminder names the silent tracks', /Track 1 “Drums” is silent \(nothing placed\)/.test(checks[0]?.content) && /Track 2 “Bass” is silent/.test(checks[0]?.content)); // prettier-ignore
  check('the next asks for a fuller song (more parts, variation)', /Only 2 tracks with notes/.test(checks[1]?.content)); // prettier-ignore
  check('the last asks it to describe what it made', /tell the person, in two to four short sentences/.test(checks[2]?.content)); // prettier-ignore
  check(`it ends with a real description, not “Done.” (“${r1.slice(r1.indexOf('I made'), r1.indexOf('I made') + 60)}…”)`, /I made “Night Drive”/.test(r1) && !/^Assistant:\s*Done\./.test(r1)); // prettier-ignore
  check('the status showed what it was carrying on with', statuses.some((s) => /Not finished yet, carrying on: Track 1 “Drums” is silent/.test(s))); // prettier-ignore
  const names = await p.$$eval('#heads .head .hname b', (x) => x.map((y) => y.textContent));
  check(`the song really is finished: ${names.join(', ')}`, names.join() === 'Drums,Bass,Chords,Lead');

  // a model that never finishes: stopped after three reminders, with an honest summary
  requests.length = 0;
  const r2 = await ask('add a pad track (stubborn)');
  check(`a model that does nothing when reminded is left alone after two reminders (${requests.length} model calls)`, requests.length === 4); // prettier-ignore
  check('…and the answer says what the song has, instead of “Done.”', /Here is the song now\. “Night Drive”/.test(r2) && /Pad/.test(r2)); // prettier-ignore
  check('…and says plainly what is still missing', /Not finished yet: Track 5 “Pad” is silent \(nothing placed\)\./.test(r2) && /carry on/.test(r2)); // prettier-ignore

  // the second report: "140bpm, at least 4 melodies"; one garbled answer, then a model that fixes one thing per reminder
  requests.length = 0;
  garble = 2; // the OpenAI client retries once by itself; the assistant has to ask again after that
  const r4 = await ask('please make another brand new one. 140bpm, at least 4 melodies');
  const thisTurn = (ms) => ms.slice(ms.map((m) => m.role === 'user' && !String(m.content).startsWith('[Editor check')).lastIndexOf(true)); // prettier-ignore
  const checks4 = thisTurn(requests.at(-1)).filter((m) => m.role === 'user' && String(m.content).startsWith('[Editor check')); // prettier-ignore
  check('a garbled answer from the provider (“tool call could not be parsed”) is asked again, not shown as a problem', !/Problem|Something went wrong/.test(r4) && statuses.some((s) => /garbled; asking it again/.test(s))); // prettier-ignore
  check(`it keeps sending the model back while it makes progress (${checks4.length} reminders)`, checks4.length === 6); // prettier-ignore (five to finish, one to describe)
  check('the first reminder lists what your screenshot showed: drums and bass stopping at bar 8, Lead1 and Lead2 silent, and fewer than 4 melodies', /Track 1 “Drums” plays only 8 bars of 32 and stops after bar 8/.test(checks4[0]?.content) && /Track 3 “Lead1” is silent/.test(checks4[0]?.content) && /Track 4 “Lead2” is silent/.test(checks4[0]?.content) && /asked for at least 4 melodies, and 1 melodic part/.test(checks4[0]?.content)); // prettier-ignore
  check('each reminder says exactly which tool to call next', /Next: place_pattern \{"track": 1, "pattern": 1, "at_bar": 9, "repeat_to_bar": 32\}/.test(checks4[0]?.content) && /Next: create_pattern \{"track": 4/.test(checks4[0]?.content)); // prettier-ignore
  const names4 = await p.$$eval('#heads .head .hname b', (x) => x.map((y) => y.textContent));
  check(`it ends finished, with four melodies and a description (${names4.join(', ')})`, names4.join() === 'Drums,Bass,Lead1,Lead2,Lead3,Lead4' && /four melodies/.test(r4) && !/Not finished/.test(r4)); // prettier-ignore

  // a follow-up like "please try again" is checked against what was asked before
  requests.length = 0;
  const r5 = await ask('please try again');
  check('a follow-up (“please try again”) is checked against the earlier request: nothing missing now, so no reminders', requests.length === 1 && !/Not finished/.test(r5)); // prettier-ignore

  // a question isn't building work: no reminders
  requests.length = 0;
  const r3 = await ask('what key is it in?');
  check('a question is answered without reminders', requests.length === 1 && /C minor/.test(r3));
  check('no errors on the page', !errors.length);
  await b.close();
  server.close();
  console.log(`${ok}/${ok + bad} passed`);
  process.exit(bad ? 1 : 0);
})();
