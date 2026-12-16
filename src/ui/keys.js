// Playing notes: the computer keyboard (two rows like a piano: Z–M and Q–P, with the black keys above them;
// - and = change octave) and MIDI keyboards (Web MIDI). Notes play on the selected track.
//
// Recording (●): while playing, notes go into the pattern under the playhead on the selected track (a new one if
// there's none there), on the snap grid, with the length you held them. With the transport stopped, each note goes
// in at the pattern editor's cursor, which moves on (step input).
import { app, prefs, commit, emit, savePrefs } from '../state.js';
import { SB, addPat, noteName } from '../engine/song.js';
import { audio, playerIfAny } from '../audio.js';
import { rollState, stepInput, pat } from './roll.js';
import { toast, typing, dialogOpen } from './dom.js';

// key → semitones above the keyboard's C
const MAP = {
  z: 0, s: 1, x: 2, d: 3, c: 4, v: 5, g: 6, b: 7, h: 8, n: 9, j: 10, m: 11, ',': 12, l: 13, '.': 14, ';': 15, '/': 16,
  q: 12, 2: 13, w: 14, 3: 15, e: 16, r: 17, 5: 18, t: 19, 6: 20, y: 21, 7: 22, u: 23, i: 24, 9: 25, o: 26, 0: 27, p: 28,
}; // prettier-ignore
const down = new Map(); // key → { m, voice, rec }

export function initKeys() {
  window.addEventListener('keydown', keyDown);
  window.addEventListener('keyup', keyUp);
  window.addEventListener('blur', () => {
    for (const k of [...down.keys()]) noteOff(k);
  });
}
export const pianoOn = () => prefs.piano;
export function togglePiano() {
  prefs.piano = !prefs.piano;
  savePrefs();
  emit('change', 'meta');
  toast(prefs.piano ? 'Computer keyboard plays notes (Z–M, Q–P)' : 'Computer keyboard piano off');
}
function keyDown(e) {
  if (!prefs.piano || e.ctrlKey || e.metaKey || e.altKey || typing(e) || dialogOpen()) return;
  const k = e.key.toLowerCase();
  if (k === '-' || k === '=') {
    prefs.octave = Math.max(1, Math.min(7, prefs.octave + (k === '=' ? 1 : -1)));
    savePrefs();
    toast('Keyboard from ' + noteName(prefs.octave * 12 + 12));
    e.preventDefault();
    return;
  }
  if (!(k in MAP) || e.shiftKey) return;
  e.preventDefault();
  if (e.repeat || down.has(k)) return;
  noteOn(k, prefs.octave * 12 + 12 + MAP[k], 0.85);
}
function keyUp(e) {
  const k = e.key.toLowerCase();
  if (down.has(k)) noteOff(k);
}

/* ---------- notes from anywhere ---------- */
export function noteOn(id, m, vel) {
  if (m < 12 || m > 120) return;
  const P = audio();
  const ti = app.sel.track;
  const t = app.song.tracks[ti];
  if (!t) return toast('Add a track to play', true);
  const voice = P.live(ti, m, vel);
  const rec = app.recording ? recStart(m, vel) : null;
  down.set(id, { m, voice, rec });
  emit('note', m, true);
}
export function noteOff(id) {
  const n = down.get(id);
  if (!n) return;
  down.delete(id);
  n.voice.release();
  if (n.rec) recEnd(n.rec);
  emit('note', n.m, false);
}

/* ---------- recording ---------- */
let recPending = 0;
function recStart(m, vel) {
  const P = playerIfAny();
  if (!P || !P.playing) {
    // step input into the open pattern
    if (pat() && !app.song.tracks[app.sel.track].inst.kit === !pat().drums) stepInput(m, vel);
    else toast('Open a pattern for this track to step in notes', true);
    return null;
  }
  return { m, vel, at: P.position() };
}
// the clip (and pattern) on the selected track under the step; makes one if there's none
function clipAt(step) {
  const S = app.song;
  const t = S.tracks[app.sel.track];
  let c = t.clips.find((x) => step >= x.at && step < x.at + x.len);
  if (!c) {
    const L = S.loop;
    const len = L.on ? (L.end - L.start) * SB : 4 * SB;
    const at = L.on ? L.start * SB : Math.floor(step / SB) * SB;
    const next = Math.min(...t.clips.filter((x) => x.at > at).map((x) => x.at), Infinity);
    const p = addPat(S, {
      name: 'Take ' + (S.pats.length + 1),
      drums: !!t.inst.kit,
      len: Math.min(256, len),
      color: t.color,
    });
    c = { at, p, len: Math.max(SB, Math.min(len, next - at)) };
    t.clips.push(c);
    app.sel.pat = p;
    emit('change', 'sel');
  }
  return c;
}
function recEnd(r) {
  const P = playerIfAny();
  if (!P) return;
  const S = app.song;
  let end = P.position();
  if (end < r.at) end += P.range()[1] - P.range()[0]; // wrapped round the loop
  const snap = rollState.snap || 1;
  const start = Math.round(r.at / snap) * snap;
  const c = clipAt(Math.min(start, S.bars * SB - 1));
  const p = S.pats[c.p];
  const st = (((start - c.at) % p.len) + p.len) % p.len;
  const len = p.drums ? 1 : Math.max(1, Math.round((end - r.at) / snap) * snap);
  // replace a note already on that step and key (recording over a loop again)
  p.notes = p.notes.filter((n) => !(n[0] === st && n[1] === r.m));
  p.notes.push([st, r.m, Math.min(len, p.len - st), Math.round(r.vel * 100) / 100]);
  recPending++;
  P.refresh(S);
  emit('change', 'rec');
}
// when recording stops: one undo step for the whole take
export function recFinish() {
  if (recPending) commit('Record');
  recPending = 0;
}

/* ---------- MIDI ---------- */
let midi = null;
export async function enableMidi() {
  if (midi) return toast(`MIDI: ${[...midi.inputs.values()].map((i) => i.name).join(', ') || 'no keyboards found'}`);
  if (!navigator.requestMIDIAccess) return toast('This browser has no MIDI support (try Chrome or Edge).', true);
  try {
    midi = await navigator.requestMIDIAccess();
  } catch (e) {
    return toast('MIDI access was refused.', true);
  }
  const hook = () => {
    for (const inp of midi.inputs.values()) inp.onmidimessage = onMidi;
    const n = [...midi.inputs.values()].map((i) => i.name);
    toast(n.length ? 'MIDI: ' + n.join(', ') : 'MIDI is on: plug in a keyboard');
    emit('change', 'meta');
  };
  midi.onstatechange = hook;
  hook();
}
export const midiOn = () => !!midi;
function onMidi(ev) {
  const [st, a, b] = ev.data;
  const kind = st & 0xf0;
  const id = 'midi' + (st & 15) + ':' + a;
  if (kind === 0x90 && b > 0) {
    if (down.has(id)) noteOff(id);
    noteOn(id, a, Math.max(0.1, b / 127));
  } else if (kind === 0x80 || (kind === 0x90 && b === 0)) noteOff(id);
}
void commit;
