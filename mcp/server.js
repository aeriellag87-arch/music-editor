#!/usr/bin/env node
// Music Editor's MCP server: lets any MCP client (Claude Desktop, Claude Code, ChatGPT apps, IDEs, local agents for
// Ollama models…) make and edit music with the same tools the in-app assistant uses (src/assistant/ops.js).
//
//   node mcp/server.js                       stdio (what desktop apps start); songs in memory, saved as files
//   node mcp/server.js --bridge              …and drive the editor open in a browser: the page connects to
//                                            ws://127.0.0.1:7531 with the pairing code printed here; while it is
//                                            connected, every tool edits the song on screen (and play works)
//   node mcp/server.js --http 3333           Streamable HTTP at http://127.0.0.1:3333/mcp instead of stdio
//   node mcp/server.js --http 3333 --tokens a,b,c   …requiring a bearer token; each token gets its own song
//   --dir ./songs                            where file tools may read and write (default: the current folder)
//   --song my.song.json                      open this song at the start, and save it after every change
//
// Without the bridge the song lives here: save_song_file / open_song_file / export_midi_file work with files.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { WebSocketServer } from 'ws';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { TOOLS, runTool, songContext, describeSong, SYSTEM_PROMPT } from '../src/assistant/ops.js';
import { cleanSong } from '../src/engine/song.js';
import { readSongText, songMidi } from '../src/engine/files.js';
import { DEMOS, starterSong } from '../src/engine/demos.js';

const VERSION = '1.0.0';
const argv = process.argv.slice(2);
const opt = (name, d) => {
  const i = argv.indexOf('--' + name);
  if (i < 0) return d;
  const v = argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
};
const ROOT = path.resolve(String(opt('dir', process.cwd())));
const log = (...a) => console.error('[music-editor-mcp]', ...a); // stdout is the protocol: talk on stderr

/* ---------- songs: one per client key (just one, locally) ---------- */
const contexts = new Map();
function ctxFor(key = 'local') {
  if (!contexts.has(key)) {
    const c = songContext(starterSong());
    c.file = null;
    contexts.set(key, c);
  }
  return contexts.get(key);
}
// a path inside --dir, or an error
function inRoot(p, ext) {
  if (!p) throw new Error('Give a file name.');
  let f = path.resolve(ROOT, String(p));
  if (ext && !f.endsWith(ext)) f += ext;
  if (f !== ROOT && !f.startsWith(ROOT + path.sep)) throw new Error(`Files must be inside ${ROOT}.`);
  return f;
}
const songOpt = opt('song');
if (songOpt) {
  const c = ctxFor();
  const f = inRoot(songOpt);
  if (fs.existsSync(f)) c.song = readSongText(fs.readFileSync(f, 'utf8'));
  c.file = f;
  log('song file', f);
}

/* ---------- the bridge to the editor in a browser ---------- */
const bridge = { ws: null, pending: new Map(), seq: 0, code: null };
function startBridge(port) {
  bridge.code = String(opt('code', '')) || String(crypto.randomInt(100000, 999999));
  const wss = new WebSocketServer({ host: '127.0.0.1', port });
  wss.on('connection', (ws, req) => {
    const code = new URL(req.url, 'http://x').searchParams.get('code');
    if (code !== bridge.code) {
      log('bridge: wrong pairing code from', req.headers.origin || 'unknown');
      return ws.close(4001, 'wrong code');
    }
    if (bridge.ws) bridge.ws.close(4002, 'replaced');
    bridge.ws = ws;
    log('bridge: editor connected from', req.headers.origin || 'unknown');
    ws.send(JSON.stringify({ type: 'welcome', server: `Music Editor MCP ${VERSION}` }));
    ws.on('message', (data) => {
      let m;
      try {
        m = JSON.parse(data);
      } catch {
        return;
      }
      if (m.type === 'result' && bridge.pending.has(m.id)) {
        bridge.pending.get(m.id)(m);
        bridge.pending.delete(m.id);
      }
    });
    ws.on('close', () => {
      if (bridge.ws === ws) bridge.ws = null;
      log('bridge: editor disconnected');
    });
  });
  wss.on('listening', () => log(`bridge: ws://127.0.0.1:${port}  pairing code ${bridge.code}`));
  wss.on('error', (e) => log('bridge error:', e.message));
}
function viaBridge(name, args, client) {
  return new Promise((resolve) => {
    const id = ++bridge.seq;
    const t = setTimeout(() => {
      bridge.pending.delete(id);
      resolve({ ok: false, text: 'The editor didn’t answer in time.' });
    }, 20000);
    bridge.pending.set(id, (m) => (clearTimeout(t), resolve({ ok: !!m.ok, text: String(m.text) })));
    bridge.ws.send(JSON.stringify({ type: 'call', id, name, args, client }));
  });
}

/* ---------- file tools (only here: a browser can't write files) ---------- */
const S = (props, required = []) => ({ type: 'object', properties: props, required, additionalProperties: false });
const FILE_TOOLS = [
  {
    name: 'save_song_file',
    title: 'Save the song to a file',
    description: 'Save the song as a .song.json file (opens in Music Editor: File → Open).',
    params: S({ path: { type: 'string', description: 'File name, e.g. my-song.song.json' } }, ['path']),
    async run(c, a, call) {
      const f = inRoot(a.path, '.json');
      const json = (await call('get_song_json', {})).text;
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify(JSON.parse(json), null, 1));
      return `Saved to ${f}.`;
    },
  },
  {
    name: 'open_song_file',
    title: 'Open a song file',
    description: 'Open a .song.json (Music Editor) or .turfsong.json file.',
    params: S({ path: { type: 'string' } }, ['path']),
    async run(c, a) {
      const f = inRoot(a.path);
      const s = readSongText(fs.readFileSync(f, 'utf8'));
      if (bridge.ws) return (await viaBridge('_load', { song: s })).text;
      c.song = s;
      c.commit('Open file');
      return `Opened “${s.name}”.\n` + describeSong(c.song);
    },
  },
  {
    name: 'export_midi_file',
    title: 'Export a MIDI file',
    description: 'Write the song as a standard MIDI file, for any music app or score editor.',
    params: S({ path: { type: 'string', description: 'e.g. my-song.mid' } }, ['path']),
    async run(c, a, call) {
      const f = inRoot(a.path, '.mid');
      const song = JSON.parse((await call('get_song_json', {})).text);
      const blob = songMidi(song);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, Buffer.from(await blob.arrayBuffer()));
      return `Wrote ${f} (${song.tracks.length} tracks).`;
    },
  },
  {
    name: 'open_demo',
    title: 'Open a demo song',
    description: `Open one of the demo songs to learn from or remix: ${DEMOS.map((d) => d.name).join(', ')}.`,
    params: S({ name: { type: 'string' } }, ['name']),
    async run(c, a) {
      const d = DEMOS.find((x) => x.name.toLowerCase() === String(a.name).toLowerCase()) || DEMOS.find((x) => x.name.toLowerCase().includes(String(a.name).toLowerCase())); // prettier-ignore
      if (!d) throw new Error(`No demo called “${a.name}”. Demos: ${DEMOS.map((x) => x.name).join(', ')}.`);
      const s = cleanSong(d.make());
      if (bridge.ws) return (await viaBridge('_load', { song: s })).text;
      c.song = s;
      c.commit('Open demo');
      return `Opened the demo “${s.name}”.\n` + describeSong(c.song);
    },
  },
];

/* ---------- the MCP server ---------- */
function makeServer(key = 'local', clientName = () => 'An AI app') {
  const server = new Server(
    { name: 'music-editor', title: 'Music Editor', version: VERSION },
    {
      capabilities: { tools: {}, resources: {}, prompts: {} },
      instructions: SYSTEM_PROMPT + '\n\nFiles: save_song_file, open_song_file and export_midi_file read and write files on the computer running this server.', // prettier-ignore
    },
  );
  const c = () => ctxFor(key);
  // a tool call: to the editor when the bridge is connected, otherwise on the song here
  const call = async (name, args) => {
    if (bridge.ws && key === 'local') return viaBridge(name, args, clientName());
    const r = await runTool(c(), name, args);
    if (r.ok && c().file && !/^(describe|list|get|check)_/.test(name)) fs.writeFileSync(c().file, JSON.stringify(c().song, null, 1)); // prettier-ignore
    return r;
  };
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [...TOOLS, ...FILE_TOOLS].map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description + (t.where === 'app' ? ' (Needs the editor open and connected through the bridge.)' : ''), // prettier-ignore
      inputSchema: t.params,
      annotations: {
        title: t.title,
        readOnlyHint: /^(describe|list|get|check)_/.test(t.name),
        destructiveHint: /^(new_song|remove_|open_)/.test(t.name),
        openWorldHint: false,
      },
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name, arguments: args = {} } = req.params;
    const ft = FILE_TOOLS.find((t) => t.name === name);
    let r;
    if (ft) {
      try {
        r = { ok: true, text: await ft.run(c(), args, call) };
      } catch (e) {
        r = { ok: false, text: e.message };
      }
    } else if (!TOOLS.some((t) => t.name === name)) r = { ok: false, text: `There is no tool called ${name}.` };
    else if (TOOLS.find((t) => t.name === name).where === 'app' && !bridge.ws)
      r = { ok: false, text: `${name} needs the editor open in a browser and connected: start this server with --bridge and connect from the editor (Assistant → Settings → MCP bridge).` }; // prettier-ignore
    else r = await call(name, args);
    return { content: [{ type: 'text', text: r.text }], isError: !r.ok };
  });
  // the song as resources: its description (for reading aloud) and its data
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      { uri: 'song://current/description', name: 'The song, described', mimeType: 'text/plain', description: 'The open song in plain words.' }, // prettier-ignore
      { uri: 'song://current', name: 'The song', mimeType: 'application/json', description: 'The open song in Music Editor’s format.' }, // prettier-ignore
    ],
  }));
  server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
    const uri = req.params.uri;
    const text =
      uri === 'song://current' ? (await call('get_song_json', {})).text : (await call('describe_song', {})).text;
    return { contents: [{ uri, mimeType: uri === 'song://current' ? 'application/json' : 'text/plain', text }] };
  });
  // ready-made requests, accessibility first
  const PROMPTS = [
    { name: 'make_a_song', title: 'Make a song', description: 'Make a whole song from a description, then describe it in words.', arguments: [{ name: 'idea', description: 'Mood, style, instruments, tempo…', required: true }] }, // prettier-ignore
    { name: 'describe_for_listening', title: 'Describe the song for someone who can’t see it', description: 'A spoken-word tour of the song: structure, instruments, melody and rhythm.', arguments: [] }, // prettier-ignore
    { name: 'hum_to_notes', title: 'Turn a tune in words into notes', description: 'Write a melody someone describes (“starts low, climbs up, holds the top note”).', arguments: [{ name: 'tune', description: 'The tune, in words', required: true }] }, // prettier-ignore
  ];
  server.setRequestHandler(ListPromptsRequestSchema, async () => ({ prompts: PROMPTS }));
  server.setRequestHandler(GetPromptRequestSchema, async (req) => {
    const a = req.params.arguments || {};
    const text = {
      make_a_song: `Make a song in Music Editor: ${a.idea || 'something calm'}. Build it with the tools (new_song, tracks, patterns with drums, bass, chords and a melody, arranged over at least 8 bars), check it with describe_song, then tell me in a few plain sentences what you made, for someone who will listen rather than look.`, // prettier-ignore
      describe_for_listening: 'Describe the song open in Music Editor for someone who cannot see the screen. Call describe_song and describe_pattern for the main patterns, then explain in plain spoken sentences: how it starts, which instruments come in when, what the melody does (rising, falling, repeating), the rhythm, and how it ends. No tables or symbols.', // prettier-ignore
      hum_to_notes: `Write this tune into a new pattern on a melody track in the open song: “${a.tune || ''}”. Choose notes in the song's key that follow the description, use add_melody, then describe_pattern and tell me in words what you wrote, and offer to play it.`, // prettier-ignore
    }[req.params.name];
    if (!text) throw new Error('No such prompt');
    return { messages: [{ role: 'user', content: { type: 'text', text } }] };
  });
  return server;
}

/* ---------- start ---------- */
const bridgeOpt = opt('bridge');
if (bridgeOpt) startBridge(bridgeOpt === true ? 7531 : +bridgeOpt);

const httpOpt = opt('http');
if (httpOpt) {
  const port = httpOpt === true ? 3333 : +httpOpt;
  const host = String(opt('host', '127.0.0.1'));
  const tokens = opt('tokens') ? new Set(String(opt('tokens')).split(',').map((s) => s.trim()).filter(Boolean)) : null; // prettier-ignore
  http
    .createServer(async (req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'content-type, authorization, mcp-session-id, mcp-protocol-version',
      );
      res.setHeader('Access-Control-Expose-Headers', 'mcp-session-id');
      if (req.method === 'OPTIONS') return res.writeHead(204).end();
      if (!req.url.startsWith('/mcp')) return res.writeHead(404).end('Music Editor MCP: POST /mcp');
      // each token is its own person with its own song (the base for a hosted, paid version)
      let key = 'local';
      if (tokens) {
        const tok = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
        if (!tokens.has(tok)) return res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end('A valid token is needed.'); // prettier-ignore
        key = 'token:' + crypto.createHash('sha256').update(tok).digest('hex').slice(0, 16);
      }
      let body = '';
      for await (const ch of req) body += ch;
      try {
        const server = makeServer(key);
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });
        res.on('close', () => (transport.close(), server.close()));
        await server.connect(transport);
        await transport.handleRequest(req, res, body ? JSON.parse(body) : undefined);
      } catch (e) {
        log('http error', e.message);
        if (!res.headersSent) res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: e.message }, id: null })); // prettier-ignore
      }
    })
    .listen(port, host, () =>
      log(`MCP over HTTP at http://${host}:${port}/mcp${tokens ? ` (${tokens.size} tokens)` : ''}`),
    );
} else {
  const server = makeServer('local', () => server.getClientVersion()?.name || 'An AI app');
  await server.connect(new StdioServerTransport());
  log(`ready on stdio; files in ${ROOT}${bridgeOpt ? '' : ' (add --bridge to drive the editor in a browser)'}`);
}
