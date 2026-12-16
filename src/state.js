// The app's state: the song being edited, what's selected, undo/redo, the song library and the autosaved draft.
//
// Every edit goes: change app.song in place → commit(label). commit() records an undo step, marks the song
// unsaved, saves a draft (so a closed tab loses nothing) and tells the views to redraw.
import { cleanSong, blankSong } from './engine/song.js';

const LIB_KEY = 'musicEditor.library.v1';
const DRAFT_KEY = 'musicEditor.draft.v1';
const PREF_KEY = 'musicEditor.prefs.v1';

const listeners = new Map();
export function on(ev, fn) {
  if (!listeners.has(ev)) listeners.set(ev, []);
  listeners.get(ev).push(fn);
}
export function emit(ev, ...a) {
  for (const fn of listeners.get(ev) || []) fn(...a);
}

export const app = {
  song: blankSong(),
  songId: null, // its id in the library, once saved
  savedJson: null, // the song as last saved (to tell whether there are unsaved changes)
  sel: { track: 0, pat: -1, clips: new Set() }, // clips: "track:index"
  playhead: 0, // where play starts (step) when stopped
  recording: false,
};

/* ---------- preferences ---------- */
export const prefs = Object.assign(
  { piano: true, follow: true, metronome: false, octave: 4, panelH: 0.46, tab: 'roll', zoomArr: 44, myPresets: {} },
  safeParse(localStorage.getItem(PREF_KEY), {}),
);
export function savePrefs() {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  } catch (e) {}
}
function safeParse(s, d) {
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' ? v : d;
  } catch (e) {
    return d;
  }
}

/* ---------- undo / redo ---------- */
const hist = { stack: [], i: -1, labels: [] };
const MAX_HIST = 300;
export function resetHistory() {
  hist.stack = [JSON.stringify(app.song)];
  hist.labels = ['Open'];
  hist.i = 0;
}
export function commit(label = 'Edit', what = 'song') {
  const j = JSON.stringify(app.song);
  if (j === hist.stack[hist.i]) return emit('change', what);
  hist.stack.length = hist.i + 1;
  hist.labels.length = hist.i + 1;
  hist.stack.push(j);
  hist.labels.push(label);
  if (hist.stack.length > MAX_HIST) {
    hist.stack.shift();
    hist.labels.shift();
  }
  hist.i = hist.stack.length - 1;
  saveDraft();
  emit('change', what);
}
export const canUndo = () => hist.i > 0;
export const canRedo = () => hist.i < hist.stack.length - 1;
export const undoLabel = () => (canUndo() ? hist.labels[hist.i] : '');
export const redoLabel = () => (canRedo() ? hist.labels[hist.i + 1] : '');
export function undo(d = -1) {
  const i = hist.i + d;
  if (i < 0 || i >= hist.stack.length) return false;
  const label = d < 0 ? hist.labels[hist.i] : hist.labels[i];
  hist.i = i;
  app.song = JSON.parse(hist.stack[i]);
  fixSelection();
  saveDraft();
  emit('change', 'all');
  emit('toast', (d < 0 ? 'Undo: ' : 'Redo: ') + label);
  return true;
}
// keep the selection pointing at things that exist
export function fixSelection() {
  const S = app.song;
  app.sel.track = Math.min(Math.max(0, app.sel.track), Math.max(0, S.tracks.length - 1));
  if (app.sel.pat >= S.pats.length) app.sel.pat = S.pats.length - 1;
  for (const k of [...app.sel.clips]) {
    const [t, c] = k.split(':').map(Number);
    if (!S.tracks[t] || !S.tracks[t].clips[c]) app.sel.clips.delete(k);
  }
}

/* ---------- the song being edited ---------- */
export const isDirty = () => JSON.stringify(app.song) !== app.savedJson;
export function openSong(song, id = null, { saved = !!id } = {}) {
  app.song = cleanSong(song) || blankSong();
  app.songId = id;
  app.savedJson = saved ? JSON.stringify(app.song) : null;
  app.sel = { track: 0, pat: app.song.pats.length ? 0 : -1, clips: new Set() };
  app.playhead = 0;
  resetHistory();
  saveDraft();
  emit('change', 'all');
  emit('opened');
}

/* ---------- library ---------- */
// { id: { name, updated, data } }
export function library() {
  return safeParse(localStorage.getItem(LIB_KEY), {});
}
function writeLibrary(lib) {
  try {
    localStorage.setItem(LIB_KEY, JSON.stringify(lib));
    return true;
  } catch (e) {
    emit('toast', 'This browser is out of storage space: export your songs to files to keep them.', true);
    return false;
  }
}
const libId = () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export function saveToLibrary({ asNew = false, name } = {}) {
  const lib = library();
  if (name) app.song.name = name;
  const id = !asNew && app.songId && lib[app.songId] ? app.songId : libId();
  lib[id] = { name: app.song.name, updated: Date.now(), data: app.song };
  if (!writeLibrary(lib)) return false;
  app.songId = id;
  app.savedJson = JSON.stringify(app.song);
  saveDraft();
  emit('change', 'meta');
  return true;
}
export function deleteFromLibrary(id) {
  const lib = library();
  delete lib[id];
  writeLibrary(lib);
  if (app.songId === id) {
    app.songId = null;
    app.savedJson = null;
  }
  emit('change', 'meta');
}
export function renameInLibrary(id, name) {
  const lib = library();
  if (!lib[id]) return;
  lib[id].name = name;
  lib[id].data.name = name;
  lib[id].updated = Date.now();
  writeLibrary(lib);
  if (app.songId === id) {
    app.song.name = name;
    app.savedJson = JSON.stringify(app.song);
  }
  emit('change', 'meta');
}

/* ---------- draft (autosave) ---------- */
let draftTimer = null;
export function saveDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    try {
      localStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({ id: app.songId, saved: app.savedJson, data: app.song, at: Date.now() }),
      );
    } catch (e) {}
  }, 300);
}
export function readDraft() {
  const d = safeParse(localStorage.getItem(DRAFT_KEY), null);
  return d && d.data ? d : null;
}
