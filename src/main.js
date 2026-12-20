// Music Editor: boot, the top bar (menus, transport, song settings), the tabs, keyboard shortcuts.
import './styles.css';
import {
  app,
  prefs,
  on,
  emit,
  commit,
  undo,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  isDirty,
  readDraft,
  openSong,
  resetHistory,
  savePrefs,
} from './state.js';
import { SB, NOTE_NAMES, SCALES, songEnd, stepDur, cleanSong, prunePats } from './engine/song.js';
import { starterSong, DEMOS } from './engine/demos.js';
import { Player } from './engine/player.js';
import { audio, playerIfAny } from './audio.js';
import { $, $$, h, menu, dialog, toast, typing, dialogOpen, closeMenus, closeDialog } from './ui/dom.js';
import { initArrange, follow, zoom, deleteClips, duplicateClips, copyClips, cutClips, pasteClips, setPlayhead, addTrackMenu, hasClipSel } from './ui/arrange.js'; // prettier-ignore
import { initRoll, rollKey, setTool, newPattern, rollState } from './ui/roll.js';
import { initInst } from './ui/inst.js';
import { initMixer, drawMeters, meter } from './ui/mixer.js';
import { initLoops } from './ui/loops.js';
import { tutorial } from './ui/tutorial.js';
import { initAssistant, toggleAssistant, talk } from './ui/assistant.js';
import { initKeys, togglePiano, enableMidi, midiOn, recFinish } from './ui/keys.js';
import { browse, newSong, saveSong, importFile, openFile, exportAs, openDemo } from './ui/library.js';

/* ---------- top bar ---------- */
function initTop() {
  $('#keyRoot').append(...NOTE_NAMES.map((n, i) => h('option', { value: i }, n)));
  $('#keyScale').append(...Object.entries(SCALES).map(([k, s]) => h('option', { value: k }, s.name)));
  $('#songName').addEventListener('change', (e) => {
    app.song.name = e.target.value.trim().slice(0, 48) || 'Untitled';
    commit('Rename song', 'meta');
  });
  $('#bpm').addEventListener('change', (e) => {
    app.song.bpm = Math.min(300, Math.max(40, Math.round(+e.target.value) || 120));
    commit('Tempo', 'meta');
  });
  $('#swing').addEventListener('input', (e) => {
    app.song.swing = +e.target.value;
    playerIfAny()?.mixOnly(app.song);
  });
  $('#swing').addEventListener('change', () => commit('Swing', 'meta'));
  $('#keyRoot').addEventListener('change', (e) => ((app.song.key.root = +e.target.value), commit('Key', 'meta')));
  $('#keyScale').addEventListener('change', (e) => ((app.song.key.scale = e.target.value), commit('Scale', 'meta')));
  $('#bars').addEventListener('change', (e) => {
    const S = app.song;
    const need = Math.ceil(songEnd(S) / SB);
    let b = Math.min(512, Math.max(1, Math.round(+e.target.value) || S.bars));
    if (b < need) {
      toast(`Clips run to bar ${need}: the song can’t be shorter`, true);
      b = need;
    }
    S.bars = b;
    S.loop.end = Math.min(S.loop.end, b);
    S.loop.start = Math.min(S.loop.start, b - 1);
    commit('Song length', 'meta');
  });
  $('#tPlay').addEventListener('click', togglePlay);
  $('#tStart').addEventListener('click', toStart);
  $('#tRec').addEventListener('click', toggleRec);
  $('#tLoop').addEventListener('click', toggleLoop);
  $('#tMetro').addEventListener('click', toggleMetro);
  $('#pianoB').addEventListener('click', togglePiano);
  $('#midiB').addEventListener('click', enableMidi);
  $('#mFile').addEventListener('click', (e) => fileMenu(e.currentTarget));
  $('#mEdit').addEventListener('click', (e) => editMenu(e.currentTarget));
  $('#mView').addEventListener('click', (e) => viewMenu(e.currentTarget));
  $('#mHelp').addEventListener('click', (e) => helpMenu(e.currentTarget));
  $('#mAsk').addEventListener('click', () => toggleAssistant());
  on('change', drawTop);
  on('transport', drawTop);
  drawTop();
}
function drawTop() {
  const S = app.song;
  const P = playerIfAny();
  if (document.activeElement !== $('#songName')) $('#songName').value = S.name;
  if (document.activeElement !== $('#bpm')) $('#bpm').value = Math.round(S.bpm * 100) / 100;
  $('#swing').value = S.swing;
  $('#keyRoot').value = S.key.root;
  $('#keyScale').value = S.key.scale;
  if (document.activeElement !== $('#bars')) $('#bars').value = S.bars;
  const playing = !!(P && P.playing);
  $('#tPlay').textContent = playing ? '■' : '▶';
  $('#tPlay').setAttribute('aria-label', playing ? 'Stop' : 'Play');
  $('#tPlay').classList.toggle('on', playing);
  $('#tRec').classList.toggle('on', app.recording);
  $('#tLoop').classList.toggle('on', S.loop.on);
  $('#tMetro').classList.toggle('on', prefs.metronome);
  $('#pianoB').classList.toggle('on', prefs.piano);
  $('#midiB').classList.toggle('on', midiOn());
  const dirty = isDirty();
  $('#saveState').textContent = app.songId
    ? dirty
      ? 'Unsaved changes'
      : 'Saved'
    : dirty || S.tracks.length
      ? 'Not saved'
      : '';
  $('#saveState').classList.toggle('warn', dirty);
  document.title = (dirty ? '• ' : '') + S.name + ' · Music Editor';
  const t = S.tracks[app.sel.track];
  const p = S.pats[app.sel.pat];
  $('#tabInfo').textContent = [t && 'Track: ' + t.name, p && 'Pattern: ' + p.name].filter(Boolean).join('  ·  ');
}
function drawPos() {
  const P = playerIfAny();
  const S = app.song;
  let s = P && P.playing ? P.position() : app.playhead;
  const st = Math.floor(s);
  const bar = Math.floor(st / SB) + 1,
    beat = Math.floor((st % SB) / 4) + 1,
    six = (st % 4) + 1;
  const sec = s * stepDur(S);
  const el = $('#pos');
  const txt = `${bar}.${beat}.${six}`;
  const tm = `${Math.floor(sec / 60)}:${(sec % 60).toFixed(1).padStart(4, '0')}`;
  if (el.dataset.v !== txt + tm) {
    el.dataset.v = txt + tm;
    el.innerHTML = '';
    el.append(txt, h('small', {}, tm));
  }
}

/* ---------- transport ---------- */
export function togglePlay() {
  const P = audio();
  if (P.playing) {
    P.stop();
    recFinish();
  } else {
    P.metronome = prefs.metronome;
    P.load(app.song);
    P.start(app.playhead);
  }
  emit('transport');
  emit('pos');
}
function toStart() {
  const L = app.song.loop;
  setPlayhead(L.on ? L.start * SB : 0);
  $('#arrView').scrollLeft = 0;
}
function toggleRec() {
  app.recording = !app.recording;
  if (!app.recording) recFinish();
  emit('transport');
  emit('pos');
  if (app.recording)
    toast(
      playerIfAny()?.playing
        ? 'Recording: play notes on the keyboard or MIDI'
        : 'Recording: press play, or play notes to step them in at the cursor',
    );
}
function toggleLoop() {
  const L = app.song.loop;
  L.on = !L.on;
  if (L.on && L.end <= L.start) L.end = Math.min(app.song.bars, L.start + 4);
  commit(L.on ? 'Loop on' : 'Loop off', 'meta');
}
function toggleMetro() {
  prefs.metronome = !prefs.metronome;
  savePrefs();
  const P = playerIfAny();
  if (P) P.metronome = prefs.metronome;
  drawTop();
}

/* ---------- menus ---------- */
function fileMenu(at) {
  menu(
    [
      { label: 'New song', key: 'Ctrl+Alt+N', action: newSong },
      { label: 'Songs & demos…', key: 'Ctrl+O', action: browse },
      { label: 'Import file (song, Turf Riot song, MIDI)…', action: importFile },
      { sep: true },
      { label: 'Save', key: 'Ctrl+S', action: () => saveSong() },
      { label: 'Save a copy…', key: 'Ctrl+Shift+S', action: () => saveSong(true) },
      { sep: true },
      { head: 'Export' },
      { label: 'Song file (.song.json)', action: () => exportAs('song') },
      { label: 'Audio (WAV)', action: () => exportAs('wav') },
      { label: 'Audio of the loop region (WAV)', disabled: !app.song.loop.on, action: () => exportAs('loop') },
      { label: 'MIDI (.mid)', action: () => exportAs('midi') },
      { label: 'Turf Riot song (.turfsong.json)', action: () => exportAs('turf') },
      { sep: true },
      { label: 'Tidy up: remove unused patterns', action: tidy },
    ],
    at,
  );
}
function editMenu(at) {
  menu(
    [
      { label: 'Undo ' + undoLabel(), key: 'Ctrl+Z', disabled: !canUndo(), action: () => undo(-1) },
      { label: 'Redo ' + redoLabel(), key: 'Ctrl+Y', disabled: !canRedo(), action: () => undo(1) },
      { sep: true },
      { label: 'Cut clips', key: 'Ctrl+X', disabled: !hasClipSel(), action: cutClips },
      { label: 'Copy clips', key: 'Ctrl+C', disabled: !hasClipSel(), action: copyClips },
      { label: 'Paste clips at the playhead', key: 'Ctrl+V', action: () => pasteClips() },
      { label: 'Duplicate clips', key: 'Ctrl+D', disabled: !hasClipSel(), action: duplicateClips },
      { label: 'Delete clips', key: 'Del', disabled: !hasClipSel(), action: deleteClips },
      { sep: true },
      { label: 'Add track…', action: () => addTrackMenu(at) },
      { label: 'New melody pattern', action: () => newPattern(false) },
      { label: 'New beat', action: () => newPattern(true) },
    ],
    at,
  );
}
function viewMenu(at) {
  menu(
    [
      { label: 'Zoom in', key: 'Ctrl+wheel', action: () => zoom(1.25) },
      { label: 'Zoom out', action: () => zoom(0.8) },
      {
        label: 'Follow the playhead',
        checked: prefs.follow,
        action: () => ((prefs.follow = !prefs.follow), savePrefs()),
      },
      { sep: true },
      { label: 'Pattern editor', key: '1', action: () => tab('roll') },
      { label: 'Instrument', key: '2', action: () => tab('inst') },
      { label: 'Mixer', key: '3', action: () => tab('mixer') },
      { label: 'Loops', key: '4', action: () => tab('loops') },
    ],
    at,
  );
}
function helpMenu(at) {
  menu(
    [
      { label: 'Ask the assistant', key: 'Ctrl+K', action: toggleAssistant },
      { label: 'Talk to the assistant', key: 'Ctrl+Shift+K', action: talk },
      { label: 'Watch the video tutorial', action: watch },
      { label: 'Keyboard shortcuts & how-to', key: '?', action: help },
      { label: 'Open a demo song', action: browse },
    ],
    at,
  );
}
// the video tutorial; the song stops so the two don't play over each other
function watch() {
  if (playerIfAny()?.playing) togglePlay();
  tutorial();
}
function tidy() {
  const n = app.song.pats.length;
  prunePats(app.song, app.sel.pat);
  app.sel.clips.clear();
  const gone = n - app.song.pats.length;
  if (app.sel.pat >= app.song.pats.length) app.sel.pat = app.song.pats.length - 1;
  commit('Tidy up');
  toast(gone ? `Removed ${gone} unused pattern${gone > 1 ? 's' : ''}` : 'Nothing unused');
}
function help() {
  const rows = [
    ['Space', 'Play / stop'],
    ['Home', 'Back to the start'],
    ['Shift+R · Shift+L · Shift+M', 'Record · loop · metronome'],
    ['Ctrl+Z · Ctrl+Y', 'Undo · redo'],
    ['Ctrl+S · Ctrl+O', 'Save · songs & demos'],
    ['Ctrl+K', 'Ask the assistant (type or speak; it can describe the song in words)'],
    ['Ctrl+Shift+K', 'Talk to the assistant: it listens, answers out loud, and (hands-free) listens again'],
    ['1 2 3 4 (keys off) / Alt+1–4', 'Pattern · instrument · mixer · loops'],
    ['Z–M, Q–P rows', 'Play notes (⌨ Keys on); - and = change octave'],
    ['Del · Ctrl+D · Ctrl+C/X/V', 'Delete · duplicate · copy/cut/paste (clips or notes)'],
    ['Arrows', 'Move selected notes (Shift: by bar / octave)'],
    ['Ctrl+wheel', 'Zoom'],
    ['Right-click', 'Delete notes · clip options'],
    ['Drag the yellow handle', 'Make a pattern longer or shorter (or + Bar)'],
  ];
  const body = h(
    'div',
    { class: 'help' },
    h(
      'button',
      { class: 'btn main tutBtn', onclick: () => (closeDialog(), setTimeout(watch, 0)) },
      '▶ Watch the video tutorial: making a song from start to finish (12 min)',
    ),
    h('table', {}, ...rows.map(([k, v]) => h('tr', {}, h('td', {}, h('kbd', {}, k)), h('td', {}, v)))),
    h('h3', {}, 'How songs are made'),
    h(
      'p',
      {},
      'A song has tracks (one instrument each). Tracks play clips; a clip plays a pattern of notes, repeated if the clip is longer than the pattern. Edit a pattern and every clip of it changes; “Make unique” on a clip gives it its own copy.',
    ),
    h(
      'p',
      {},
      'Click an empty bar on a track to put a pattern there, then draw notes in the Pattern tab. Drag clips to move them (Alt copies), drag their right edge to repeat them. To make a pattern itself longer, drag the yellow handle at its end in the Pattern tab, press + Bar, or right-click a stretched clip and choose “Extend the pattern to fill the clip”. Drag on the ruler to set a loop. Songs autosave as a draft; Ctrl+S keeps them in your library in this browser. Export to WAV, MIDI or a song file to keep them anywhere.',
    ),
  );
  dialog('Help', body, [{ label: 'Close', value: null, main: true }], { wide: true });
}

/* ---------- tabs & layout ---------- */
function tab(name) {
  prefs.tab = name;
  savePrefs();
  for (const b of $$('.tab')) {
    b.classList.toggle('on', b.dataset.tab === name);
    b.setAttribute('aria-selected', b.dataset.tab === name);
  }
  for (const p of $$('.pane')) p.classList.toggle('on', p.id === 'pane-' + name);
  emit('change', 'tab');
}
function initLayout() {
  for (const b of $$('.tab')) b.addEventListener('click', () => tab(b.dataset.tab));
  on('tab', tab);
  const setH = (f) => {
    prefs.panelH = Math.min(0.8, Math.max(0.18, f));
    $('#main').style.setProperty('--panel-h', prefs.panelH * 100 + '%');
  };
  setH(prefs.panelH);
  const sp = $('#split');
  sp.addEventListener('pointerdown', (e) => {
    sp.setPointerCapture(e.pointerId);
    const r = $('#main').getBoundingClientRect();
    const mv = (ev) => setH(1 - (ev.clientY - r.top) / r.height);
    const up = () => {
      sp.removeEventListener('pointermove', mv);
      sp.removeEventListener('pointerup', up);
      savePrefs();
    };
    sp.addEventListener('pointermove', mv);
    sp.addEventListener('pointerup', up);
  });
  sp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp') setH(prefs.panelH + 0.04);
    if (e.key === 'ArrowDown') setH(prefs.panelH - 0.04);
  });
  tab(prefs.tab || 'roll');
}

/* ---------- shortcuts ---------- */
function shortcuts(e) {
  if (dialogOpen()) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key;
  const lk = k.toLowerCase();
  if (mod && e.shiftKey && lk === 'k') {
    e.preventDefault();
    return talk();
  }
  if (mod && lk === 'k') {
    e.preventDefault();
    return toggleAssistant();
  }
  if (mod && lk === 's') {
    e.preventDefault();
    return saveSong(e.shiftKey);
  }
  if (mod && lk === 'o') {
    e.preventDefault();
    return browse();
  }
  if (mod && e.altKey && lk === 'n') {
    e.preventDefault();
    return newSong();
  }
  if (typing(e)) return;
  if (mod && (lk === 'z' || lk === 'y')) {
    e.preventDefault();
    return undo(lk === 'y' || e.shiftKey ? 1 : -1);
  }
  if (k === ' ') {
    e.preventDefault();
    closeMenus();
    return togglePlay();
  }
  if (k === 'Home') return (e.preventDefault(), toStart());
  if (e.shiftKey && !mod && lk === 'r') return (e.preventDefault(), toggleRec());
  if (e.shiftKey && !mod && lk === 'l') return (e.preventDefault(), toggleLoop());
  if (e.shiftKey && !mod && lk === 'm') return (e.preventDefault(), toggleMetro());
  if (k === '?') return help();
  if ((e.altKey || !prefs.piano) && ['1', '2', '3', '4'].includes(k)) {
    e.preventDefault();
    return tab(['roll', 'inst', 'mixer', 'loops'][+k - 1]);
  }
  if (!prefs.piano && !mod && (lk === 'd' || lk === 's') && app.zone === 'roll')
    return setTool(lk === 'd' ? 'draw' : 'select');
  // the area last clicked gets the editing keys
  if (app.zone === 'roll' && prefs.tab === 'roll') {
    if (rollKey(e)) return e.preventDefault();
  } else if (app.zone === 'arr') {
    if (k === 'Delete' || k === 'Backspace') return deleteClips() && e.preventDefault();
    if (mod && lk === 'd') return (e.preventDefault(), duplicateClips());
    if (mod && lk === 'c') return copyClips() && e.preventDefault();
    if (mod && lk === 'x') return cutClips() && e.preventDefault();
    if (mod && lk === 'v') return pasteClips() && e.preventDefault();
    if (k === 'Escape' && app.sel.clips.size) return (app.sel.clips.clear(), emit('change', 'sel'));
  }
}

/* ---------- every frame ---------- */
let lastStep = -1;
function frame() {
  const P = playerIfAny();
  if (P && P.playing) {
    const s = P.position();
    if (Math.floor(s * 4) !== lastStep) {
      lastStep = Math.floor(s * 4);
      emit('pos');
      if (prefs.follow) follow(s);
    }
  }
  drawPos();
  if (P) {
    meter($('#masterMeter'), Player.level(P.mx.meter), 'master', false);
    if (prefs.tab === 'mixer') drawMeters();
  }
  requestAnimationFrame(frame);
}

/* ---------- boot ---------- */
function boot() {
  // the last session's song, or the starter
  const d = readDraft();
  if (d) {
    const s = cleanSong(d.data);
    openSong(s, d.id || null);
    // compare like with like: the saved copy goes through the same clean-up as the song
    let saved = null;
    try {
      saved = d.saved ? JSON.stringify(cleanSong(JSON.parse(d.saved))) : null;
    } catch {}
    app.savedJson = saved;
  } else {
    openSong(starterSong(), null);
    app.savedJson = JSON.stringify(app.song);
  }
  resetHistory();
  initTop();
  initArrange();
  initRoll();
  initInst();
  initMixer();
  initLoops();
  initKeys();
  initLayout();
  initAssistant({ togglePlay, setPlayhead, exportAs });
  window.addEventListener('keydown', shortcuts);
  emit('change', 'all');
  // files dropped anywhere on the page
  window.addEventListener('dragover', (e) => {
    if ([...e.dataTransfer.types].includes('Files')) e.preventDefault();
  });
  window.addEventListener('drop', (e) => {
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!f) return;
    e.preventDefault();
    openFile(f);
  });
  window.addEventListener('beforeunload', (e) => {
    // the draft keeps the work; only warn when it's never been saved anywhere
    if (isDirty() && app.songId) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  requestAnimationFrame(frame);
  // for tests and the curious
  window.__me = { app, audio, playerIfAny, commit, emit, undo, openDemo, DEMOS, rollState };
}
boot();
