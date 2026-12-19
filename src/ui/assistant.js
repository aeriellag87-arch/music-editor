// The assistant: a panel where you ask for music in words (typed or spoken) and a language model makes it with the
// editor's tools. Built to be used without seeing the screen or using a mouse: every reply is announced to screen
// readers and can be read aloud, you can talk to it, it describes the song in words, and Ctrl+K opens it from
// anywhere. It can also take orders from outside: a local MCP server (mcp/server.js) can drive this editor
// through a WebSocket bridge, and browsers with WebMCP get the same tools.
import { app, commit, emit, on, undo, saveToLibrary } from '../state.js';
import { cleanSong } from '../engine/song.js';
import { SB } from '../engine/song.js';
import { playerIfAny } from '../audio.js';
import { TOOLS, runTool, describeSong } from '../assistant/ops.js';
import { PROVIDERS, loadSettings, saveSettings, listModels, runTurn, urlOf, modelOf, keyOf } from '../assistant/llm.js';
import { h, $, dialog, toast } from './dom.js';

let S = loadSettings();
let hooks; // { togglePlay, setPlayhead, exportAs }
let history = [];
let busy = null; // AbortController of the running turn
let panel, log, input, sendB, stopB, micB, statusEl, speakB;

/* ---------- the tools, on the song in the editor ---------- */
export const appCtx = {
  get song() {
    return app.song;
  },
  set song(s) {
    app.song = cleanSong(s);
    app.songId = null;
    app.sel.track = 0;
    app.sel.pat = -1;
    app.sel.clips.clear();
  },
  commit(label) {
    app.song = cleanSong(app.song);
    if (app.sel.pat >= app.song.pats.length) app.sel.pat = app.song.pats.length - 1;
    if (app.sel.track >= app.song.tracks.length) app.sel.track = Math.max(0, app.song.tracks.length - 1);
    commit('Assistant: ' + label);
    emit('change', 'all');
  },
  undo(n = 1) {
    let k = 0;
    while (k < n && undo(-1)) k++;
    return k ? `Undid ${k} change${k > 1 ? 's' : ''}.` : 'Nothing to undo.';
  },
  app: {
    select({ track, pat } = {}) {
      if (track != null && app.song.tracks[track]) app.sel.track = track;
      if (pat != null && app.song.pats[pat]) app.sel.pat = pat;
      emit('change', 'sel');
    },
    play(fromBar = 1) {
      const P = playerIfAny();
      if (P && P.playing) hooks.togglePlay();
      hooks.setPlayhead(Math.max(0, (fromBar - 1) * SB));
      hooks.togglePlay();
      return `Playing from bar ${fromBar}.`;
    },
    stop() {
      const P = playerIfAny();
      if (P && P.playing) hooks.togglePlay();
      return 'Stopped.';
    },
    save() {
      if (!saveToLibrary({})) throw new Error('The song could not be saved (is the browser’s storage full?).');
      emit('change', 'meta');
      return `Saved “${app.song.name}” in your song library.`;
    },
    async export(format) {
      await hooks.exportAs(format === 'mid' ? 'midi' : format);
      return format === 'wav' ? 'Rendering the song as audio; the download starts when it’s ready.' : `Downloaded the song as a ${format === 'mid' ? 'MIDI' : 'song'} file.`; // prettier-ignore
    },
  },
};

/* ---------- the panel ---------- */
export function initAssistant(h_) {
  hooks = h_;
  const SUGGEST = [
    'Describe my song',
    'Make a calm 8-bar song with drums, bass and chords',
    'Write a melody for it',
    'Play it',
    'Make the drums busier',
  ];
  log = h('div', { class: 'asLog', role: 'log', 'aria-live': 'polite', 'aria-relevant': 'additions', 'aria-label': 'Conversation', tabindex: '0' }); // prettier-ignore
  input = h('textarea', { class: 'asInput', rows: 2, 'aria-label': 'Message the assistant', placeholder: 'Ask for music, e.g. “a slow sad tune in D minor”…' }); // prettier-ignore
  sendB = h('button', { class: 'btn main', type: 'submit' }, 'Send');
  stopB = h('button', { class: 'btn danger', type: 'button', hidden: true, onclick: () => busy?.abort() }, 'Stop');
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  micB = h('button', { class: 'btn icon asMic', type: 'button', 'aria-label': 'Speak your message', 'aria-pressed': 'false', title: 'Speak (hold a conversation by voice)', hidden: !Rec, onclick: listen }, '🎤'); // prettier-ignore
  speakB = h('button', { class: 'btn icon', type: 'button', 'aria-label': 'Read replies aloud', 'aria-pressed': String(!!S.speak), title: 'Read replies aloud', onclick: () => { S.speak = !S.speak; saveSettings(S); speakB.setAttribute('aria-pressed', String(S.speak)); if (!S.speak) speechSynthesis?.cancel(); toast(S.speak ? 'Replies will be read aloud' : 'Replies won’t be read aloud'); } }, '🔊'); // prettier-ignore
  statusEl = h('p', { class: 'asStatus', role: 'status' });
  const form = h(
    'form',
    { class: 'asForm', onsubmit: (e) => (e.preventDefault(), send(input.value)) },
    input,
    h('div', { class: 'asBtns' }, micB, speakB, h('span', { class: 'grow' }), stopB, sendB),
  );
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send(input.value);
    }
    if (e.key === 'Escape') closePanel();
  });
  panel = h(
    'aside',
    { id: 'assistant', class: 'assistant', 'aria-label': 'Assistant', hidden: true },
    h(
      'header',
      { class: 'asHead' },
      h('h2', {}, '✦ Assistant'),
      h('button', { class: 'btn sm', type: 'button', onclick: newChat, title: 'Start a new conversation' }, 'New chat'),
      h('button', { class: 'btn sm', type: 'button', onclick: settings, 'aria-label': 'Assistant settings', title: 'Model, API key, MCP bridge' }, '⚙ Settings'), // prettier-ignore
      h('button', { class: 'btn sm icon', type: 'button', onclick: closePanel, 'aria-label': 'Close the assistant', title: 'Close (Esc)' }, '✕'), // prettier-ignore
    ),
    h('p', { class: 'asModel', id: 'asModel' }),
    log,
    h('div', { class: 'asSuggest', role: 'group', 'aria-label': 'Suggestions' }, ...SUGGEST.map((t) => h('button', { class: 'chip', type: 'button', onclick: () => send(t) }, t))), // prettier-ignore
    statusEl,
    form,
  );
  document.body.append(panel);
  showModel();
  hello();
  on('change', () => bridge.sendSong?.());
  webMcp();
  if (S.bridge?.auto && S.bridge.url) bridge.connect(S.bridge.url, S.bridge.code, true);
}
export const assistantOpen = () => panel && !panel.hidden;
export function toggleAssistant() {
  if (assistantOpen()) closePanel();
  else openPanel();
}
function openPanel() {
  panel.hidden = false;
  document.body.classList.add('asOpen');
  input.focus();
}
function closePanel() {
  panel.hidden = true;
  document.body.classList.remove('asOpen');
  document.getElementById('mAsk')?.focus();
}
function showModel() {
  const p = PROVIDERS[S.provider];
  const el = $('#asModel');
  if (!el) return;
  const ready = !p.needsKey || keyOf(S);
  el.textContent = ready
    ? `${p.name.split(' (')[0]} · ${modelOf(S)}`
    : `${p.name.split(' (')[0]}: add an API key in Settings to start`;
  el.classList.toggle('warn', !ready);
}
function hello() {
  add('assistant', 'Hi! Tell me what music you’d like and I’ll make it in the editor: a mood, a style, an instrument, a tune you can hum in words. I can also describe what’s in the song, change the mix, and play it. Choose a model in Settings first (Ollama or OpenRouter).', { quiet: true }); // prettier-ignore
}
function newChat() {
  busy?.abort();
  history = [];
  log.innerHTML = '';
  hello();
  input.focus();
}

function add(role, text, { tools = [], quiet = false } = {}) {
  const el = h('div', { class: 'asMsg r-' + role }, h('span', { class: 'sr' }, role === 'user' ? 'You: ' : role === 'error' ? 'Problem: ' : 'Assistant: '), h('div', { class: 'asText' }, text)); // prettier-ignore
  if (tools.length) {
    // edits, lookups (describe, list, get) and calls that failed and were tried again
    const look = (t) => /^(describe|list|get)_/.test(t.name);
    const changes = tools.filter((t) => t.ok && !look(t)).length;
    const looked = tools.filter((t) => t.ok && look(t)).length;
    const failed = tools.length - changes - looked;
    const parts = [`${changes} change${changes === 1 ? '' : 's'}`];
    if (looked) parts.push(`${looked} look${looked === 1 ? '' : 's'} at the song`);
    if (failed) parts.push(`${failed} retried`);
    el.append(
      h(
        'details',
        { class: 'asTools' },
        h('summary', {}, parts.join(', ')),
        h(
          'ul',
          {},
          ...tools.map((t) => h('li', { class: t.ok ? '' : 'bad' }, (t.ok ? '✓ ' : '✗ ') + t.text.split('\n')[0])),
        ),
      ),
    );
  }
  if (quiet) el.setAttribute('aria-hidden', 'false');
  log.append(el);
  log.scrollTop = log.scrollHeight;
  if (role === 'assistant' && S.speak && !quiet && window.speechSynthesis) {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    if (S.voiceLang) u.lang = S.voiceLang;
    speechSynthesis.speak(u);
  }
  return el;
}

async function send(text) {
  text = String(text || '').trim();
  if (!text || busy) return;
  if (!assistantOpen()) openPanel();
  input.value = '';
  add('user', text);
  const p = PROVIDERS[S.provider];
  if (p.needsKey && !keyOf(S)) {
    add('error', `To use ${p.name.split(' (')[0]}, add your API key in Settings.`);
    return settings();
  }
  busy = new AbortController();
  sendB.disabled = true;
  stopB.hidden = false;
  const tools = [];
  statusEl.textContent = 'Thinking…';
  try {
    const r = await runTurn(S, history, text, appCtx, {
      signal: busy.signal,
      onEvent: (e) => {
        if (e.type === 'tool') {
          tools.push(e);
          statusEl.textContent = (e.ok ? 'Working: ' : 'Retrying: ') + e.text.split('\n')[0];
        } else statusEl.textContent = 'Thinking…';
      },
    });
    history = r.history.slice(-40);
    add('assistant', r.reply, { tools });
  } catch (e) {
    if (e.name === 'AbortError')
      add('error', 'Stopped.' + (tools.length ? ` ${tools.filter((t) => t.ok).length} changes were made; Ctrl+Z undoes them.` : '')); // prettier-ignore
    else add('error', explain(e), { tools });
  } finally {
    busy = null;
    sendB.disabled = false;
    stopB.hidden = true;
    statusEl.textContent = '';
    input.focus();
  }
}
// errors in words a person can act on
function explain(e) {
  const m = String(e && (e.message || e));
  const p = PROVIDERS[S.provider];
  if (/401|unauthori|invalid.*key|api key/i.test(m)) return `${p.name.split(' (')[0]} didn’t accept the API key. Check it in Settings.`; // prettier-ignore
  if (/402|credit|insufficient/i.test(m))
    return 'The account has run out of credit for this model. Pick a free model or add credit.';
  if (/429|rate/i.test(m)) return 'Too many requests just now. Wait a moment and try again, or pick another model.';
  if (/404|not found/i.test(m) && /model/i.test(m))
    return `The model “${modelOf(S)}” wasn’t found. Pick another in Settings.`;
  if (/does not support tools|tool use|tools are not supported/i.test(m)) return `The model “${modelOf(S)}” can’t use tools, so it can’t edit music. Pick one that can (Settings lists them first).`; // prettier-ignore
  if (/Failed to fetch|NetworkError|Load failed|ECONNREFUSED|CORS/i.test(m))
    return S.provider === 'ollama'
      ? `I couldn’t reach Ollama at ${urlOf(S)}. Is it running, and does it allow this site? Start it with OLLAMA_ORIGINS set to ${location.origin} (or *).` // prettier-ignore
      : `I couldn’t reach ${p.name.split(' (')[0]} at ${urlOf(S)}. Check your connection${S.provider === 'ollama-cloud' ? ', or use a local Ollama signed in to Ollama Cloud (see Settings)' : ''}.`; // prettier-ignore
  return 'Something went wrong: ' + m.slice(0, 300);
}

// talk instead of typing
let rec = null;
function listen() {
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (rec) return rec.stop();
  rec = new Rec();
  rec.lang = S.voiceLang || navigator.language || 'en-GB';
  rec.interimResults = true;
  micB.setAttribute('aria-pressed', 'true');
  micB.classList.add('on');
  statusEl.textContent = 'Listening…';
  let final = '';
  rec.onresult = (e) => {
    let interim = '';
    for (const r of e.results) r.isFinal ? (final = r[0].transcript) : (interim += r[0].transcript);
    input.value = final || interim;
  };
  rec.onend = () => {
    micB.setAttribute('aria-pressed', 'false');
    micB.classList.remove('on');
    statusEl.textContent = '';
    rec = null;
    if (final.trim()) send(final);
  };
  rec.onerror = (e) => (statusEl.textContent = e.error === 'not-allowed' ? 'The microphone isn’t allowed for this site.' : ''); // prettier-ignore
  rec.start();
}

/* ---------- settings ---------- */
async function settings() {
  const s = JSON.parse(JSON.stringify(S));
  const prov = h('select', { id: 'asProv', 'aria-label': 'Model provider' }, ...Object.entries(PROVIDERS).map(([k, p]) => h('option', { value: k }, p.name))); // prettier-ignore
  const url = h('input', { id: 'asUrl', type: 'url', 'aria-label': 'Address', spellcheck: 'false' });
  const key = h('input', { id: 'asKey', type: 'password', 'aria-label': 'API key', autocomplete: 'off', spellcheck: 'false' }); // prettier-ignore
  const remember = h('input', { id: 'asRemember', type: 'checkbox' });
  const model = h('input', { id: 'asModelIn', 'aria-label': 'Model', list: 'asModels', spellcheck: 'false' });
  const list = h('datalist', { id: 'asModels' });
  const help = h('p', { class: 'asHelp' });
  const test = h('p', { class: 'asTest', role: 'status' });
  const temp = h('input', { id: 'asTemp', type: 'range', min: 0, max: 1, step: 0.05, 'aria-label': 'Creativity' });
  const speak = h('input', { id: 'asSpeak', type: 'checkbox' });
  const lang = h('input', { id: 'asLang', placeholder: navigator.language || 'en-GB', 'aria-label': 'Voice language', spellcheck: 'false' }); // prettier-ignore
  const bUrl = h('input', { id: 'asBridgeUrl', placeholder: 'ws://127.0.0.1:7531', 'aria-label': 'MCP bridge address', spellcheck: 'false' }); // prettier-ignore
  const bCode = h('input', {
    id: 'asBridgeCode',
    'aria-label': 'Pairing code',
    spellcheck: 'false',
    autocomplete: 'off',
  });
  const bAuto = h('input', { id: 'asBridgeAuto', type: 'checkbox' });
  const bState = h('p', { class: 'asTest', id: 'asBridgeState', role: 'status' }, bridge.state());
  const keyRow = h('label', { class: 'fld' }, 'API key', key);
  const fill = () => {
    const p = PROVIDERS[s.provider];
    prov.value = s.provider;
    url.value = s.urls[s.provider] || p.url;
    key.value = (s.keys || {})[s.provider] || '';
    keyRow.firstChild.textContent = p.needsKey ? 'API key' : 'API key (only if your Ollama needs one)';
    model.value = s.models[s.provider] || p.model;
    help.textContent = p.help;
    list.innerHTML = '';
    test.textContent = '';
  };
  const keep = () => {
    s.urls[s.provider] =
      url.value.trim() && url.value.trim() !== PROVIDERS[s.provider].url ? url.value.trim() : undefined;
    s.keys = { ...(s.keys || {}), [s.provider]: key.value.trim() };
    s.models[s.provider] = model.value.trim() || PROVIDERS[s.provider].model;
  };
  prov.addEventListener('change', () => (keep(), (s.provider = prov.value), fill()));
  fill();
  remember.checked = !!s.remember;
  temp.value = s.temperature;
  speak.checked = !!s.speak;
  lang.value = s.voiceLang || '';
  bUrl.value = s.bridge?.url || 'ws://127.0.0.1:7531';
  bCode.value = s.bridge?.code || '';
  bAuto.checked = !!s.bridge?.auto;
  const load = h('button', { class: 'btn sm', type: 'button', onclick: async () => {
    keep();
    test.textContent = 'Connecting…';
    try {
      const ms = await listModels(s);
      list.innerHTML = '';
      list.append(...ms.slice(0, 400).map((m) => h('option', { value: m.id }, `${m.name}${m.tools ? '' : ' (no tools)'}${m.free ? ' · free' : ''}`)));
      const tools = ms.filter((m) => m.tools).length;
      test.textContent = `Connected: ${ms.length} models${ms.length !== tools ? `, ${tools} can use tools` : ''}. Type in the model box to pick one.`;
    } catch (e) {
      test.textContent = explain(e);
    }
  } }, 'Test & list models'); // prettier-ignore
  const connect = h('button', { class: 'btn sm', type: 'button', onclick: () => {
    bridge.connect(bUrl.value.trim(), bCode.value.trim(), false, (st) => (bState.textContent = st));
  } }, 'Connect'); // prettier-ignore
  const body = h(
    'div',
    { class: 'asSettings' },
    h('label', { class: 'fld' }, 'Model provider', prov),
    help,
    h('label', { class: 'fld' }, 'Address', url),
    keyRow,
    h('div', { class: 'row' },
      h('label', { class: 'chk' }, remember, ' Remember keys in this browser (localStorage); off: forget them when the tab closes'),
      h('button', { class: 'btn sm', type: 'button', onclick: () => { key.value = ''; s.keys = { ...(s.keys || {}), [s.provider]: '' }; test.textContent = 'Key removed; press Save.'; } }, 'Forget this key'),
    ), // prettier-ignore
    h('label', { class: 'fld' }, 'Model', model, list),
    h('div', { class: 'row' }, load),
    test,
    h('label', { class: 'fld' }, 'Creativity', temp),
    h('h3', {}, 'Accessibility'),
    h('label', { class: 'chk' }, speak, ' Read replies aloud'),
    h('label', { class: 'fld' }, 'Language for speaking and listening', lang),
    h('h3', {}, 'MCP bridge'),
    h('p', { class: 'asHelp' }, 'Let an AI app on this computer (Claude Desktop, an IDE, any MCP client) use this editor through the Music Editor MCP server. Start it with “node mcp/server.js --bridge” (see the README), then enter the pairing code it shows.'), // prettier-ignore
    h('label', { class: 'fld' }, 'Bridge address', bUrl),
    h('label', { class: 'fld' }, 'Pairing code', bCode),
    h('label', { class: 'chk' }, bAuto, ' Connect automatically when the editor opens'),
    h('div', { class: 'row' }, connect, h('button', { class: 'btn sm', type: 'button', onclick: () => (bridge.close(), (bState.textContent = bridge.state())) }, 'Disconnect')), // prettier-ignore
    bState,
    h('p', { class: 'asHelp' }, 'Your keys are only sent to the provider you pick, straight from this browser.'),
  );
  const ok = await dialog('Assistant settings', body, [
    { label: 'Cancel', value: null },
    { label: 'Save', value: true, main: true },
  ], { wide: true }); // prettier-ignore
  if (!ok) return;
  keep();
  s.remember = remember.checked;
  s.temperature = +temp.value;
  s.speak = speak.checked;
  s.voiceLang = lang.value.trim();
  s.bridge = { url: bUrl.value.trim(), code: bCode.value.trim(), auto: bAuto.checked };
  S = s;
  saveSettings(S);
  speakB.setAttribute('aria-pressed', String(!!S.speak));
  showModel();
  toast('Assistant settings saved');
}

/* ---------- the MCP bridge: a local MCP server drives this editor ---------- */
// The server (mcp/server.js --bridge) listens on 127.0.0.1; the page connects to it with the pairing code the
// server printed, then runs the tool calls it forwards and sends back the results.
const bridge = (() => {
  let ws = null;
  let st = 'Not connected.';
  let report = () => {};
  const set = (s) => (st = s, report(s)); // prettier-ignore
  return {
    state: () => st,
    connect(url, code, quiet = false, cb = () => {}) {
      report = cb;
      this.close();
      if (!url) return set('Enter the bridge address.');
      let u;
      try {
        u = new URL(url);
        u.searchParams.set('code', code || '');
      } catch {
        return set('That address isn’t valid. It looks like ws://127.0.0.1:7531');
      }
      set('Connecting…');
      try {
        ws = new WebSocket(u.href);
      } catch (e) {
        return set('Couldn’t connect: ' + e.message);
      }
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'hello', app: 'music-editor', song: app.song.name }));
      };
      ws.onmessage = async (ev) => {
        let m;
        try {
          m = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (m.type === 'welcome') {
          set(`Connected to ${m.server || 'the MCP server'}. AI apps using it now edit this song.`);
          if (!quiet) toast('MCP bridge connected');
        } else if (m.type === 'call') {
          // _load: the server opened a file or a demo for the editor
          const r =
            m.name === '_load'
              ? (() => {
                  appCtx.song = m.args.song;
                  appCtx.commit('Open');
                  return { ok: true, text: `Opened “${app.song.name}” in the editor.\n` + describeSong(app.song) };
                })()
              : await runTool(appCtx, m.name, m.args || {});
          ws?.send(JSON.stringify({ type: 'result', id: m.id, ...r }));
          if (r.ok) announce(`${m.client || 'An AI app'}: ${r.text.split('\n')[0]}`);
        }
      };
      ws.onclose = (e) => {
        ws = null;
        set(e.code === 4001 ? 'The pairing code was wrong. Check the code the server printed.' : 'Not connected.');
      };
      ws.onerror = () => set(`Couldn’t reach the bridge at ${url}. Is the MCP server running with --bridge?`);
    },
    close() {
      if (ws) ws.close();
      ws = null;
      set('Not connected.');
    },
    sendSong() {},
  };
})();
// tell screen readers about changes made from outside (an MCP client)
function announce(text) {
  let el = document.getElementById('asAnnounce');
  if (!el) document.body.append((el = h('div', { id: 'asAnnounce', class: 'sr', 'aria-live': 'polite' })));
  el.textContent = text;
}

/* ---------- WebMCP: browsers and extensions that let AI agents use a page's tools ---------- */
function webMcp() {
  const mc = navigator.modelContext;
  if (!mc) return;
  const tools = TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.params,
    async execute(args) {
      const r = await runTool(appCtx, t.name, args);
      return { content: [{ type: 'text', text: r.text }], isError: !r.ok };
    },
  }));
  try {
    if (mc.provideContext) mc.provideContext({ tools });
    else if (mc.registerTool) tools.forEach((t) => mc.registerTool(t));
  } catch (e) {
    console.warn('WebMCP', e);
  }
}

export { describeSong };
