// Tests the MCP server with the official MCP client: over stdio, over HTTP with tokens, and through the bridge to
// the editor open in a browser (needs the built app served: npx vite preview --port 4173).
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const APP = process.env.URL || 'http://localhost:4173/';
const SERVER = new URL('../mcp/server.js', import.meta.url).pathname;
let ok = 0,
  bad = 0;
const check = (name, c) => (console.log((c ? '  PASS  ' : '  FAIL  ') + name), c ? ok++ : bad++);
const text = (r) => r.content.map((c) => c.text).join('\n');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'me-mcp-'));

async function stdioClient(args = []) {
  const c = new Client({ name: 'test-client', version: '1.0.0' });
  await c.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [SERVER, '--dir', dir, ...args],
      stderr: process.env.DEBUG ? 'inherit' : 'pipe',
    }),
  );
  return c;
}

// ---------- stdio ----------
console.log('stdio');
const c = await stdioClient();
const info = c.getServerVersion();
check(`the server introduces itself (${info.name} ${info.version}) with instructions for the model`, info.name === 'music-editor' && /16 steps a bar/.test(c.getInstructions() || '')); // prettier-ignore
const { tools } = await c.listTools();
check(`it lists ${tools.length} tools, each with a JSON Schema`, tools.length === 34 && tools.every((t) => t.inputSchema?.type === 'object')); // prettier-ignore
check('read-only and destructive tools are marked for clients that ask before acting', tools.find((t) => t.name === 'describe_song').annotations.readOnlyHint && tools.find((t) => t.name === 'remove_track').annotations.destructiveHint); // prettier-ignore
const call = async (name, args = {}) => c.callTool({ name, arguments: args });
const steps = [
  ['new_song', { name: 'Morning Light', bpm: 96, key: 'G', scale: 'major', bars: 8 }],
  ['add_track', { instrument: 'drums808' }],
  ['create_pattern', { name: 'Beat', track: 1, repeat_to_bar: 8 }],
  [
    'add_drum_pattern',
    { pattern: 'Beat', grid: { kick: 'x---x---x---x---', clap: '----x-------x---', hat: '--x---x---x---x-' } },
  ],
  ['add_track', { instrument: 'keys', name: 'Piano' }],
  ['create_pattern', { name: 'Chords', track: 'piano', bars: 4, repeat_to_bar: 8 }],
  ['add_chords', { pattern: 'Chords', chords: ['G', 'Em', 'C', 'D'], octave: 3, style: 'arpeggio' }],
  ['add_track', { instrument: 'lead', name: 'Tune' }],
  ['create_pattern', { name: 'Tune', track: 3, bars: 4, at_bar: 5 }],
  ['add_melody', { pattern: 'Tune', melody: 'B4:1 D5:1 G5:2 F#5:1 E5:1 D5:2 C5:1 B4:1 A4:2 B4:4 r:4' }],
];
let all = true;
for (const [n, a] of steps) {
  const r = await call(n, a);
  if (r.isError) ((all = false), console.log('   ', n, text(r)));
}
check(`a whole song is built with ${steps.length} tool calls, none failing`, all);
const d = text(await call('describe_song'));
check('describe_song tells it in words (key, tracks, how it unfolds)', /G major/.test(d) && /3 tracks/.test(d) && /bars 1–4: 808 drums, Piano\.\nbars 5–8: 808 drums, Piano, Tune\./.test(d)); // prettier-ignore
console.log('    ' + d.split('\n').join('\n    '));
const dp = text(await call('describe_pattern', { pattern: 'Beat' }));
check('describe_pattern reads drums as a grid', /Kick \(4\): x--- x--- x--- x---/.test(dp) && /Clap \(2\)/.test(dp));
const dt = text(await call('describe_pattern', { pattern: 'Tune' }));
check(`…and a melody as notes (“${dt.slice(dt.indexOf('Notes:'), dt.indexOf('Notes:') + 60)}…”)`, /B4 at bar 1 beat 1 for one beat; D5 at bar 1 beat 2/.test(dt)); // prettier-ignore
const err = await call('add_notes', { pattern: 'Tune', notes: [{ note: 'Q7' }] });
check('a bad note is an error the model can read and fix', err.isError && /not a note/.test(text(err)));
const noApp = await call('play');
check('play without the editor connected says how to connect it', noApp.isError && /--bridge/.test(text(noApp)));
// files
const sv = await call('save_song_file', { path: 'morning' });
check('save_song_file writes a song file', !sv.isError && fs.existsSync(path.join(dir, 'morning.json')));
const mid = await call('export_midi_file', { path: 'morning' });
const bytes = fs.readFileSync(path.join(dir, 'morning.mid'));
check(`export_midi_file writes a real MIDI file (${bytes.length} bytes, “${bytes.slice(0, 4)}”)`, !mid.isError && bytes.slice(0, 4).toString() === 'MThd'); // prettier-ignore
const esc = await call('save_song_file', { path: '../../etc/evil' });
check('file tools can’t write outside their folder', esc.isError && /must be inside/.test(text(esc)));
await call('new_song', { name: 'Scratch' });
const op = await call('open_song_file', { path: 'morning.json' });
check('open_song_file opens it again', /Opened “Morning Light”/.test(text(op)));
const u = await call('undo');
check(
  'undo works without the editor too',
  /Undid 1 change/.test(text(u)) && /Scratch/.test(text(await call('describe_song'))),
);
const demo = await call('open_demo', { name: 'night bus' });
check('open_demo opens a demo song', /Opened the demo “Night Bus”/.test(text(demo)));
// resources and prompts
const res = await c.listResources();
const rd = await c.readResource({ uri: 'song://current/description' });
check(`the song is a resource, as words and as data (${res.resources.length} resources)`, res.resources.length === 2 && /Night Bus/.test(rd.contents[0].text)); // prettier-ignore
const pr = await c.listPrompts();
const pg = await c.getPrompt({ name: 'describe_for_listening', arguments: {} });
check(`ready-made prompts, accessibility first (${pr.prompts.map((p) => p.name).join(', ')})`, pr.prompts.length === 3 && /cannot see the screen/.test(pg.messages[0].content.text)); // prettier-ignore
await c.close();

// ---------- HTTP with tokens: each token its own song ----------
console.log('HTTP');
const hp = spawn(process.execPath, [SERVER, '--http', '3399', '--tokens', 'alice-token,bob-token', '--dir', dir], { stdio: ['ignore', 'ignore', 'pipe'] }); // prettier-ignore
await new Promise((r) => hp.stderr.on('data', (d) => /MCP over HTTP/.test(d) && r()));
async function httpClient(tok) {
  const cl = new Client({ name: 'http-client', version: '1' });
  await cl.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:3399/mcp'), { requestInit: { headers: tok ? { Authorization: 'Bearer ' + tok } : {} } })); // prettier-ignore
  return cl;
}
let denied = false;
try {
  await httpClient('wrong');
} catch (e) {
  denied = /401|token/i.test(String(e.message));
}
check('without a valid token: refused (401)', denied);
const alice = await httpClient('alice-token');
const bob = await httpClient('bob-token');
await alice.callTool({ name: 'new_song', arguments: { name: 'Alice tune' } });
await bob.callTool({ name: 'new_song', arguments: { name: 'Bob beat' } });
const ad = text(await alice.callTool({ name: 'describe_song', arguments: {} }));
const bd = text(await bob.callTool({ name: 'describe_song', arguments: {} }));
check('two people with two tokens each get their own song', /Alice tune/.test(ad) && /Bob beat/.test(bd));
await alice.close();
await bob.close();
hp.kill();

// ---------- the bridge: an MCP client edits the song on screen ----------
console.log('bridge');
const bc = await stdioClient(['--bridge', '7539', '--code', '424242']);
const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
const errs = [];
p.on('pageerror', (e) => errs.push(e.message));
await p.goto(APP);
await p.click('#mAsk');
async function connect(code) {
  await p.click('button[aria-label="Assistant settings"]');
  await p.fill('#asBridgeUrl', 'ws://127.0.0.1:7539');
  await p.fill('#asBridgeCode', code);
  await p.click('.asSettings button:has-text("Connect")');
  await p.waitForFunction(() => !/Connecting/.test(document.getElementById('asBridgeState').textContent));
  const st = await p.textContent('#asBridgeState');
  await p.click('.dlgBtns .btn.main');
  return st;
}
const wrong = await connect('000000');
check(`a wrong pairing code is refused (“${wrong}”)`, /pairing code was wrong/.test(wrong));
const right = await connect('424242');
check(`the right code connects (“${right.slice(0, 50)}…”)`, /Connected to Music Editor MCP/.test(right));
const bcall = (name, args = {}) => bc.callTool({ name, arguments: args });
await bcall('new_song', { name: 'Live From Claude', bpm: 110, bars: 4 });
await bcall('add_loop', { loop: 'd-four', at_bar: 1, times: 4 });
await bcall('add_loop', { loop: 'b-oct', at_bar: 1, times: 4 });
const live = await p.evaluate(() => ({
  name: __me.app.song.name,
  tracks: __me.app.song.tracks.map((t) => t.name),
  bpm: __me.app.song.bpm,
}));
check(`the MCP client's changes appear in the editor on screen (“${live.name}”, ${live.tracks.join(', ')})`, live.name === 'Live From Claude' && live.tracks.length === 2 && live.bpm === 110); // prettier-ignore
check('…and the page shows the name in the top bar', (await p.inputValue('#songName')) === 'Live From Claude');
const pl = await bcall('play', { from_bar: 1 });
await p.waitForTimeout(800);
const playing = await p.evaluate(() => !!__me.playerIfAny()?.playing);
check(`play works through the bridge (“${text(pl)}”), the editor is playing`, playing && !pl.isError);
await bcall('stop');
check('…and stop', !(await p.evaluate(() => !!__me.playerIfAny()?.playing)));
const ann = await p.textContent('#asAnnounce');
check(`screen readers hear what the AI app did (“${ann}”)`, /test-client: Stopped/.test(ann));
const dm = await bcall('open_demo', { name: 'Canal Fog' });
check('open_demo through the bridge opens it in the editor', /Opened “Canal Fog” in the editor/.test(text(dm)) && (await p.inputValue('#songName')) === 'Canal Fog'); // prettier-ignore
const sf = await bcall('save_song_file', { path: 'from-editor' });
check(
  'save_song_file saves the song on screen to a file',
  !sf.isError && /Canal Fog/.test(fs.readFileSync(path.join(dir, 'from-editor.json'), 'utf8')),
);
await p.keyboard.press('Control+z');
check('Ctrl+Z in the editor undoes what the AI app did', (await p.inputValue('#songName')) === 'Live From Claude');
check('no errors on the page', !errs.length);
await b.close();
await bc.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(`${ok}/${ok + bad} passed`);
process.exit(bad ? 1 : 0);
