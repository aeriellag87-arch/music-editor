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
import { PROVIDERS, loadSettings, saveSettings, listModels, knownModels, runTurn, urlOf, modelOf, keyOf, viaProxy, proxyOf, defaultProxy, checkProxy, PROXY_SOURCE } from '../assistant/llm.js'; // prettier-ignore
import { EL, STT_ABOUT, voiceOf, elKey, listVoices, listVoiceModels, synth, transcribe, record } from '../assistant/voice.js'; // prettier-ignore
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
  stopB = h('button', { class: 'btn danger', type: 'button', hidden: true, onclick: () => ((conversing = false), stopSpeaking(), busy?.abort()) }, 'Stop'); // prettier-ignore
  micB = h('button', { class: 'btn icon asMic', type: 'button', 'aria-label': 'Speak your message (Ctrl+Shift+K)', 'aria-pressed': 'false', title: 'Speak (Ctrl+Shift+K). Press again to send now.', hidden: !canHear(), onclick: () => listen() }, '🎤'); // prettier-ignore
  speakB = h('button', { class: 'btn icon', type: 'button', 'aria-label': 'Read replies aloud', 'aria-pressed': String(!!S.speak), title: 'Read replies aloud', onclick: () => { unlockAudio(); S.speak = !S.speak; saveSettings(S); speakB.setAttribute('aria-pressed', String(S.speak)); if (!S.speak) stopSpeaking(); toast(S.speak ? 'Replies will be read aloud' : 'Replies won’t be read aloud'); } }, '🔊'); // prettier-ignore
  statusEl = h('p', { class: 'asStatus', role: 'status' });
  const form = h(
    'form',
    { class: 'asForm', onsubmit: (e) => (e.preventDefault(), unlockAudio(), send(input.value)) },
    input,
    h('div', { class: 'asBtns' }, micB, speakB, h('span', { class: 'grow' }), stopB, sendB),
  );
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      unlockAudio();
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
    h('div', { class: 'asModelRow' }, h('p', { class: 'asModel', id: 'asModel' }), quickModel()),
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
// open the assistant and start listening (Ctrl+Shift+K)
export function talk() {
  if (!assistantOpen()) openPanel();
  if (!listening && canHear()) listen();
}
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
  conversing = false;
  listening?.stop(false);
  stopSpeaking();
  panel.hidden = true;
  document.body.classList.remove('asOpen');
  document.getElementById('mAsk')?.focus();
}
// switch models from the panel, among the ones the provider listed (Settings loads the list)
let quick;
function quickModel() {
  quick = h('select', { id: 'asQuick', class: 'asQuick', 'aria-label': 'Model', title: 'Switch model' });
  quick.addEventListener('change', () => {
    if (quick.value === '__more') return (fillQuick(), settings());
    S.models[S.provider] = quick.value;
    saveSettings(S);
    showModel();
    toast('Model: ' + quick.selectedOptions[0].textContent);
  });
  return quick;
}
function fillQuick() {
  if (!quick) return;
  const cur = modelOf(S);
  const list = knownModels(S.provider).filter((m) => m.tools);
  if (!list.some((m) => m.id === cur)) list.unshift({ id: cur, name: cur });
  quick.innerHTML = '';
  quick.append(
    ...list.slice(0, 300).map((m) => h('option', { value: m.id, title: m.about || '' }, m.name + (m.free && S.provider === 'openrouter' ? ' (free)' : ''))), // prettier-ignore
    h('option', { value: '__more' }, list.length > 1 ? 'More models and details…' : 'Choose from all models…'),
  );
  quick.value = cur;
}
function showModel() {
  fillQuick();
  const p = PROVIDERS[S.provider];
  const el = $('#asModel');
  if (!el) return;
  const ready = !p.needsKey || keyOf(S);
  el.textContent = ready
    ? `${p.name.split(' (')[0]} · ${modelOf(S)}${viaProxy(S) ? ' · through the key proxy' : ''}`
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

function add(role, text, { tools = [], quiet = false, speak = S.speak } = {}) {
  const el = h('div', { class: 'asMsg r-' + role }, h('span', { class: 'sr' }, role === 'user' ? 'You: ' : role === 'error' ? 'Problem: ' : 'Assistant: '), h('div', { class: 'asText' }, text)); // prettier-ignore
  if (tools.length) {
    // edits, lookups (describe, list, get) and calls that failed and were tried again
    const look = (t) => /^(describe|list|get|check)_/.test(t.name);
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
  if (role !== 'user' && speak && !quiet) speakNow(text);
  return el;
}

async function send(text, { spoken = false } = {}) {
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
  let carrying = '';
  try {
    const r = await runTurn(S, history, text, appCtx, {
      signal: busy.signal,
      onEvent: (e) => {
        if (e.type === 'tool') {
          tools.push(e);
          carrying = '';
          statusEl.textContent = (e.ok ? 'Working: ' : 'Retrying: ') + e.text.split('\n')[0];
        } else if (e.type === 'nudge') statusEl.textContent = carrying = e.text;
        else statusEl.textContent = carrying || 'Thinking…'; // "carrying on: …" stays up while the model thinks
      },
    });
    history = r.history.slice(-40);
    add('assistant', r.reply, { tools, speak: S.speak || (spoken && voiceOf(S).handsFree) });
  } catch (e) {
    if (e.name === 'AbortError')
      add('error', 'Stopped.' + (tools.length ? ` ${tools.filter((t) => t.ok).length} changes were made; Ctrl+Z undoes them.` : '')); // prettier-ignore
    else add('error', explain(e), { tools, speak: S.speak || spoken });
  } finally {
    busy = null;
    sendB.disabled = false;
    stopB.hidden = true;
    statusEl.textContent = '';
    input.focus();
  }
  // hands-free: once the reply has been spoken, listen for the next thing
  if (spoken && conversing && voiceOf(S).handsFree) {
    await speaking;
    if (conversing && assistantOpen() && !listening && !busy) listen();
  }
}
// errors in words a person can act on
function explain(e, st = S) {
  const m = String(e && (e.message || e));
  const p = PROVIDERS[st.provider];
  if (/401|unauthori|invalid.*key|api key/i.test(m)) return `${p.name.split(' (')[0]} didn’t accept the API key. Check it in Settings.`; // prettier-ignore
  if (/402|credit|insufficient/i.test(m))
    return 'The account has run out of credit for this model. Pick a free model or add credit.';
  if (/429|rate/i.test(m)) return 'Too many requests just now. Wait a moment and try again, or pick another model.';
  if (/404|not found/i.test(m) && /model/i.test(m))
    return `The model “${modelOf(st)}” wasn’t found. Pick another in Settings.`;
  if (/does not support tools|tool use|tools are not supported/i.test(m)) return `The model “${modelOf(st)}” can’t use tools, so it can’t edit music. Pick one that can (Settings lists them first).`; // prettier-ignore
  if (/Failed to fetch|NetworkError|Load failed|ECONNREFUSED|CORS/i.test(m))
    return st.provider === 'ollama'
      ? `I couldn’t reach Ollama at ${urlOf(st)}. Is it running, and does it allow this site? Start it with OLLAMA_ORIGINS set to ${location.origin} (or *).` // prettier-ignore
      : `I couldn’t reach ${p.name.split(' (')[0]} at ${urlOf(st)}. Check your connection${st.provider === 'ollama-cloud' ? ', or use a local Ollama signed in to Ollama Cloud (see Settings)' : ''}.`; // prettier-ignore
  return 'Something went wrong: ' + m.slice(0, 300);
}

/* ---------- voice: speaking the replies, hearing you ---------- */
let audioEl = null;
let speaking = Promise.resolve();
let speakAbort = null;
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
const audio = () => audioEl || (audioEl = new Audio());
// Some browsers (Safari) only let a page play sound it started in a click or key press; the replies come later, so
// the one audio element is started (silently) on the first press, and reused.
function unlockAudio() {
  const a = audio();
  if (a.dataset.unlocked) return;
  a.dataset.unlocked = '1';
  a.src = SILENT_WAV;
  a.play().catch(() => {});
}
function stopSpeaking() {
  speakAbort?.abort();
  window.speechSynthesis?.cancel();
  if (audioEl && !audioEl.paused) audioEl.pause();
}
// Speak a reply: with your ElevenLabs voice if you set one up, otherwise this browser's voice. Resolves when done.
function speakNow(text) {
  stopSpeaking();
  const plain = String(text)
    .replace(/[*_`#>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2500);
  const ac = (speakAbort = new AbortController());
  const aborted = new Promise((res) => ac.signal.addEventListener('abort', res));
  speaking = (async () => {
    const v = voiceOf(S);
    if (v.engine === 'elevenlabs' && elKey(S)) {
      try {
        const hadVoice = !!v.voiceId;
        const blob = await synth(S, plain, ac.signal);
        if (!hadVoice) saveSettings(S); // the first voice of the account was picked
        if (ac.signal.aborted) return;
        const a = audio();
        const url = URL.createObjectURL(blob);
        a.src = url;
        await Promise.race([aborted, new Promise((res) => ((a.onended = a.onerror = res), a.play().catch(res)))]);
        URL.revokeObjectURL(url);
        return;
      } catch (e) {
        if (ac.signal.aborted) return;
        toast('ElevenLabs couldn’t speak (' + e.message + '), so this browser’s voice is used.');
      }
    }
    if (!window.speechSynthesis) return;
    await Promise.race([
      aborted,
      new Promise((res) => {
        const u = new SpeechSynthesisUtterance(plain);
        if (S.voiceLang) u.lang = S.voiceLang;
        u.onend = u.onerror = res;
        speechSynthesis.speak(u);
      }),
    ]);
  })();
  return speaking;
}

// Hearing: this browser's speech recognition, or ElevenLabs (Scribe) with your key – that one works in every browser.
let listening = null; // { stop(keep) } while the microphone is on
let conversing = false; // hands-free: keep listening after each reply
const browserRec = () => window.SpeechRecognition || window.webkitSpeechRecognition;
const elHears = () => !!(elKey(S) && window.MediaRecorder && navigator.mediaDevices) && (voiceOf(S).listen === 'elevenlabs' || !browserRec()); // prettier-ignore
const canHear = () => !!browserRec() || elHears();
const STOP_WORDS = /^(stop listening|stop|goodbye|bye|that'?s all|thank you,? that'?s all)[.!]?$/i;
function micOn(on, text = '') {
  micB.setAttribute('aria-pressed', String(on));
  micB.classList.toggle('on', on);
  statusEl.textContent = text;
}
function heard(text) {
  text = String(text || '').trim();
  if (!text) return ((conversing = false), micOn(false, 'I didn’t hear anything.'));
  if (STOP_WORDS.test(text)) return ((conversing = false), micOn(false, 'Stopped listening.'));
  send(text, { spoken: true });
}
async function listen() {
  if (listening) return listening.stop(true); // pressed again: finish now and send
  unlockAudio();
  stopSpeaking();
  conversing = true;
  if (elHears()) {
    micOn(true, 'Listening… stop talking to send, or press 🎤.');
    try {
      const r = await record();
      listening = r;
      const blob = await r.done;
      listening = null;
      if (!blob) return heard('');
      micOn(true, 'Writing down what you said…');
      const text = await transcribe(S, blob);
      micOn(false);
      input.value = text;
      heard(text);
    } catch (e) {
      listening = null;
      conversing = false;
      micOn(false);
      add('error', e.name === 'NotAllowedError' ? 'The microphone isn’t allowed for this site.' : 'ElevenLabs couldn’t hear that: ' + e.message); // prettier-ignore
    }
    return;
  }
  const rec = new (browserRec())();
  rec.lang = S.voiceLang || navigator.language || 'en-GB';
  rec.interimResults = true;
  micOn(true, 'Listening…');
  let final = '';
  let keep = true;
  listening = { stop: (k = true) => ((keep = k), rec.stop()) };
  rec.onresult = (e) => {
    let interim = '';
    for (const r of e.results) r.isFinal ? (final = r[0].transcript) : (interim += r[0].transcript);
    input.value = final || interim;
  };
  rec.onend = () => {
    listening = null;
    micOn(false);
    if (keep) heard(final);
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
  // the model picker: a search box (or any model name) over the provider's list
  const model = h('input', { id: 'asModelIn', 'aria-label': 'Model: type to search, or type a model name', spellcheck: 'false', autocomplete: 'off' }); // prettier-ignore
  const mList = h('select', { id: 'asModelList', size: 8, 'aria-label': 'Models', 'data-own-enter': '1' }); // Enter chooses, then back to the search box
  const toolsOnly = h('input', { id: 'asToolsOnly', type: 'checkbox', checked: true });
  const freeOnly = h('input', { id: 'asFreeOnly', type: 'checkbox' });
  const mCount = h('span', { class: 'asHelp', id: 'asModelCount' });
  const mInfo = h('p', { class: 'asHelp', id: 'asModelInfo', 'aria-live': 'polite' });
  const freeRow = h('label', { class: 'chk' }, freeOnly, ' Only free models');
  let models = [];
  let query = ''; // what was typed in the model box to search (not the saved model's name)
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
  // voice: ElevenLabs (your key, your voices) or this browser's own
  const v0 = voiceOf(s);
  const vEngine = h('select', { id: 'asVoiceEngine', 'aria-label': 'Voice for replies' }, h('option', { value: 'browser' }, 'This browser’s voice (free)'), h('option', { value: 'elevenlabs' }, 'ElevenLabs (your API key)')); // prettier-ignore
  const vListen = h('select', { id: 'asListen', 'aria-label': 'Hearing what you say' }, h('option', { value: 'browser' }, browserRec() ? 'This browser’s speech recognition (free)' : 'This browser (can’t: use ElevenLabs)'), h('option', { value: 'elevenlabs' }, 'ElevenLabs Scribe (your API key; any browser)')); // prettier-ignore
  const elKeyIn = h('input', { id: 'asElKey', type: 'password', 'aria-label': 'ElevenLabs API key', autocomplete: 'off', spellcheck: 'false' }); // prettier-ignore
  const elVia = h('input', { id: 'asElProxy', type: 'checkbox' });
  const elVoice = h('select', { id: 'asElVoice', 'aria-label': 'ElevenLabs voice' });
  const elModel = h('select', { id: 'asElModel', 'aria-label': 'ElevenLabs voice model' });
  const elStt = h('select', { id: 'asElStt', 'aria-label': 'ElevenLabs speech to text model' }, ...EL.stts.map((m) => h('option', { value: m }, `${m}${STT_ABOUT[m] ? ': ' + STT_ABOUT[m] : ''}`))); // prettier-ignore
  const showVoiceModels = (list, sel) => {
    if (!list.some((m) => m.id === sel)) list = [{ id: sel, name: sel, about: '' }, ...list];
    elModel.innerHTML = '';
    elModel.append(...list.map((m) => h('option', { value: m.id, title: m.about }, `${m.name}${m.name !== m.id ? ` (${m.id})` : ''}${m.about ? ': ' + m.about : ''}`))); // prettier-ignore
    elModel.value = sel;
  };
  showVoiceModels(EL.models.map((id) => ({ id, name: id, about: id === EL.model ? 'starts talking fastest' : '' })), voiceOf(s).model); // prettier-ignore
  const handsFree = h('input', { id: 'asHandsFree', type: 'checkbox' });
  const vTest = h('p', { class: 'asTest', id: 'asVoiceTest', role: 'status' });
  let voices = [];
  const showVoices = (sel) => {
    elVoice.innerHTML = '';
    const list = voices.length
      ? voices
      : sel
        ? [{ id: sel, name: v0.voiceName || 'Your chosen voice', about: '' }]
        : [];
    if (!list.length) elVoice.append(h('option', { value: '' }, 'The first voice in your account (press “Load my voices”)')); // prettier-ignore
    elVoice.append(...list.map((x) => h('option', { value: x.id }, x.name + (x.about ? ' — ' + x.about : ''))));
    elVoice.value = sel || (list[0] ? list[0].id : '');
  };
  // the settings as they are in the dialog, for trying the voice before saving
  const voiceNow = () => {
    const name = voices.find((x) => x.id === elVoice.value)?.name || (elVoice.value === v0.voiceId ? v0.voiceName : '');
    return {
      ...s,
      keys: { ...(s.keys || {}), elevenlabs: elKeyIn.value.trim() },
      voice: { ...v0, engine: vEngine.value, listen: vListen.value, voiceId: elVoice.value, voiceName: name, model: elModel.value || EL.model, stt: elStt.value || EL.stt, via: elVia.checked ? 'proxy' : 'direct', handsFree: handsFree.checked }, // prettier-ignore
    };
  };
  const loadVoices = h('button', { class: 'btn sm', type: 'button', onclick: async () => {
    vTest.textContent = 'Asking ElevenLabs…';
    try {
      const keepSel = elVoice.value;
      voices = await listVoices(voiceNow());
      showVoices(voices.some((x) => x.id === keepSel) ? keepSel : voices[0]?.id);
      let vm = '';
      try {
        const ms = await listVoiceModels(voiceNow());
        if (ms.length) showVoiceModels(ms, elModel.value), (vm = ` and ${ms.length} voice models`);
      } catch {}
      vTest.textContent = `${voices.length} voices${vm}. Pick one, then “Hear this voice”.`;
    } catch (e) {
      vTest.textContent = /401/.test(e.message) ? 'ElevenLabs didn’t accept that key.' : 'Couldn’t load the voices: ' + e.message; // prettier-ignore
    }
  } }, 'Load my voices'); // prettier-ignore
  const preview = h('button', { class: 'btn sm', type: 'button', onclick: async () => {
    unlockAudio();
    vTest.textContent = 'Getting the voice…';
    try {
      const sv = voiceNow();
      const blob = await synth(sv, `Hello! I’m ${sv.voice.voiceName || 'your assistant'}. Tell me what music you’d like.`); // prettier-ignore
      const a = audio();
      a.src = URL.createObjectURL(blob);
      await a.play();
      vTest.textContent = 'Playing the voice.';
    } catch (e) {
      vTest.textContent = 'Couldn’t play the voice: ' + e.message;
    }
  } }, 'Hear this voice'); // prettier-ignore
  const elBox = h(
    'fieldset',
    { class: 'asProxy', id: 'asElBox' },
    h('legend', {}, 'ElevenLabs'),
    h('label', { class: 'fld' }, 'ElevenLabs API key (from elevenlabs.io → API keys)', elKeyIn),
    h('label', { class: 'chk' }, elVia, ' Send ElevenLabs requests through the key proxy'),
    h('label', { class: 'fld' }, 'Voice', elVoice),
    h('div', { class: 'row' }, loadVoices, preview),
    vTest,
    h('label', { class: 'fld' }, 'Voice model', elModel),
    h('label', { class: 'fld' }, 'Speech to text model', elStt),
  );
  const showEl = () => (elBox.hidden = vEngine.value !== 'elevenlabs' && vListen.value !== 'elevenlabs');
  vEngine.addEventListener('change', showEl);
  vListen.addEventListener('change', showEl);
  vEngine.value = v0.engine;
  vListen.value = v0.listen;
  elKeyIn.value = (s.keys || {}).elevenlabs || '';
  elVia.checked = v0.via === 'proxy';
  elStt.value = EL.stts.includes(v0.stt) ? v0.stt : EL.stt;
  handsFree.checked = !!v0.handsFree;
  showVoices(v0.voiceId);
  showEl();
  // the key proxy (worker/proxy.js), for the providers with keys
  const via = h('input', { id: 'asViaProxy', type: 'checkbox' });
  const pUrl = h('input', { id: 'asProxyUrl', type: 'url', placeholder: defaultProxy(), 'aria-label': 'Key proxy address', spellcheck: 'false' }); // prettier-ignore
  const pCheck = h('button', { class: 'btn sm', type: 'button', onclick: async () => {
    keep();
    test.textContent = 'Asking the proxy…';
    try {
      const a = await checkProxy(s);
      const name = s.provider === 'openrouter' ? 'openrouter' : 'ollama';
      test.textContent = `The proxy at ${proxyOf(s)} passes on only ${((a.passes_on || {})[name] || []).join(', ')} to ${((a.forwards || {})[name] || []).join(' and ')}; it says it logs ${a.logs || '?'}. Its code: ${a.source}. To be sure, run your own copy (see that page).`; // prettier-ignore
    } catch (e) {
      test.textContent = 'Couldn’t reach the proxy: ' + explain(e);
    }
  } }, 'Check the proxy'); // prettier-ignore
  const proxyBox = h(
    'fieldset',
    { class: 'asProxy' },
    h('legend', {}, 'Key proxy'),
    h('label', { class: 'chk' }, via, ' Send requests through the key proxy'),
    h('p', { class: 'asHelp' }, 'It passes on only your key, the content type and the request itself. Your cookies, IP address and browser details are dropped, and it keeps no logs. ', h('a', { href: PROXY_SOURCE, target: '_blank', rel: 'noopener' }, 'Read its code, check it, or run your own'), ' (a free Cloudflare Worker, or “node worker/sidecar.mjs” on your computer).'), // prettier-ignore
    h('label', { class: 'fld' }, 'Proxy address (empty: the hosted one)', pUrl),
    h('div', { class: 'row' }, pCheck),
  );
  const fill = () => {
    const p = PROVIDERS[s.provider];
    prov.value = s.provider;
    url.value = s.urls[s.provider] || p.url;
    key.value = (s.keys || {})[s.provider] || '';
    keyRow.firstChild.textContent = p.needsKey ? 'API key' : 'API key (only if your Ollama needs one)';
    model.value = s.models[s.provider] || p.model;
    query = '';
    models = knownModels(s.provider);
    freeRow.hidden = s.provider !== 'openrouter';
    if (freeRow.hidden) freeOnly.checked = false;
    renderModels();
    help.textContent = p.help;
    proxyBox.hidden = s.provider === 'ollama';
    via.checked = viaProxy(s);
    url.disabled = via.checked && !proxyBox.hidden;
    test.textContent = '';
  };
  function renderModels() {
    const typed = query.trim().toLowerCase();
    const exact = models.some((m) => m.id.toLowerCase() === typed);
    const words = exact ? [] : typed.split(/\s+/).filter(Boolean);
    const ok = models.filter((m) => (!toolsOnly.checked || m.tools) && (!freeOnly.checked || m.free));
    const shown = ok.filter((m) => words.every((w) => (m.id + ' ' + m.name).toLowerCase().includes(w))).slice(0, 400);
    mList.innerHTML = '';
    mList.append(...shown.map((m) => h('option', { value: m.id, title: m.about }, `${m.name}${m.name !== m.id ? ` (${m.id})` : ''}: ${m.about}`))); // prettier-ignore
    mList.value = model.value.trim();
    mList.hidden = !models.length;
    mCount.textContent = models.length
      ? `${shown.length} of ${models.length} models${toolsOnly.checked ? ' that can edit music' : ''}${freeOnly.checked ? ', free' : ''}${words.length ? ` matching “${model.value.trim()}”` : ''}` // prettier-ignore
      : 'Press “Test & list models” to see what you can use.';
    const cur = models.find((m) => m.id === model.value.trim());
    mInfo.textContent = cur ? `${cur.name}: ${cur.about}.` : model.value.trim() ? 'Not in the list: it will be tried as typed.' : ''; // prettier-ignore
  }
  model.addEventListener('input', () => ((query = model.value), renderModels()));
  model.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && mList.options.length) (e.preventDefault(), mList.focus(), mList.selectedIndex < 0 && (mList.selectedIndex = 0), pick()); // prettier-ignore
  });
  const pick = () => {
    if (!mList.value) return;
    model.value = mList.value;
    const cur = models.find((m) => m.id === mList.value);
    mInfo.textContent = cur ? `${cur.name}: ${cur.about}.` : '';
  };
  mList.addEventListener('change', pick);
  mList.addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), pick(), model.focus()));
  toolsOnly.addEventListener('change', renderModels);
  freeOnly.addEventListener('change', renderModels);
  const keep = () => {
    s.urls[s.provider] =
      url.value.trim() && url.value.trim() !== PROVIDERS[s.provider].url ? url.value.trim() : undefined;
    s.keys = { ...(s.keys || {}), [s.provider]: key.value.trim() };
    s.models[s.provider] = model.value.trim() || PROVIDERS[s.provider].model;
    if (s.provider !== 'ollama') s.via = { ...(s.via || {}), [s.provider]: via.checked ? 'proxy' : 'direct' };
    s.proxyUrl = pUrl.value.trim();
  };
  via.addEventListener('change', () => (url.disabled = via.checked));
  prov.addEventListener('change', () => (keep(), (s.provider = prov.value), fill()));
  fill();
  remember.checked = !!s.remember;
  pUrl.value = s.proxyUrl || '';
  temp.value = s.temperature;
  speak.checked = !!s.speak;
  lang.value = s.voiceLang || '';
  bUrl.value = s.bridge?.url || 'ws://127.0.0.1:7531';
  bCode.value = s.bridge?.code || '';
  bAuto.checked = !!s.bridge?.auto;
  let loading = 0;
  async function loadModels() {
    keep();
    const n = ++loading;
    test.textContent = 'Connecting…';
    try {
      const ms = await listModels(s);
      if (n !== loading) return;
      models = ms;
      renderModels();
      const tools = ms.filter((m) => m.tools).length;
      test.textContent = `Connected: ${ms.length} models${ms.length !== tools ? `, ${tools} can use tools` : ''}. Pick one from the list, or type to search.`; // prettier-ignore
    } catch (e) {
      if (n === loading) test.textContent = explain(e, s);
    }
  }
  const load = h('button', { class: 'btn sm', type: 'button', onclick: loadModels }, 'Test & list models');
  // the list loads by itself when the dialog opens and when the provider, key or address changes
  const ready = () => !PROVIDERS[s.provider].needsKey || key.value.trim();
  let later;
  const soon = () => (clearTimeout(later), (later = setTimeout(() => ready() && loadModels(), 700)));
  key.addEventListener('input', soon);
  url.addEventListener('input', soon);
  via.addEventListener('change', soon);
  pUrl.addEventListener('change', soon);
  prov.addEventListener('change', () => ready() && loadModels());
  if (ready()) setTimeout(loadModels, 0);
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
    proxyBox,
    h('label', { class: 'fld' }, 'Model (type to search)', model),
    h('div', { class: 'row' }, h('label', { class: 'chk' }, toolsOnly, ' Only models that can edit music (use tools)'), freeRow), // prettier-ignore
    mList,
    h('div', { class: 'row' }, load, mCount),
    mInfo,
    test,
    h('label', { class: 'fld' }, 'Creativity', temp),
    h('h3', {}, 'Voice'),
    h('label', { class: 'chk' }, speak, ' Read replies aloud'),
    h('label', { class: 'fld' }, 'Voice for replies', vEngine),
    h('label', { class: 'fld' }, 'Hearing what you say (🎤 or Ctrl+Shift+K)', vListen),
    h('label', { class: 'chk' }, handsFree, ' Hands-free: after each spoken reply, listen again (say “stop listening” to end)'), // prettier-ignore
    elBox,
    h('label', { class: 'fld' }, 'Language for speaking and listening', lang),
    h('h3', {}, 'MCP bridge'),
    h('p', { class: 'asHelp' }, 'Let an AI app on this computer (Claude Desktop, an IDE, any MCP client) use this editor through the Music Editor MCP server. Start it with “node mcp/server.js --bridge” (see the README), then enter the pairing code it shows.'), // prettier-ignore
    h('label', { class: 'fld' }, 'Bridge address', bUrl),
    h('label', { class: 'fld' }, 'Pairing code', bCode),
    h('label', { class: 'chk' }, bAuto, ' Connect automatically when the editor opens'),
    h('div', { class: 'row' }, connect, h('button', { class: 'btn sm', type: 'button', onclick: () => (bridge.close(), (bState.textContent = bridge.state())) }, 'Disconnect')), // prettier-ignore
    bState,
    h(
      'p',
      { class: 'asHelp' },
      'Your keys are only sent to the provider you pick: straight from this browser, or through the key proxy if it is ticked.',
    ),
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
  const sv = voiceNow();
  s.keys = sv.keys;
  s.voice = sv.voice;
  s.bridge = { url: bUrl.value.trim(), code: bCode.value.trim(), auto: bAuto.checked };
  S = s;
  saveSettings(S);
  speakB.setAttribute('aria-pressed', String(!!S.speak));
  micB.hidden = !canHear();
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
