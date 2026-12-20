// The editor's operations as tools a language model (or anything else) can call: one list, used by the in-app
// assistant (through LangChain) and by the MCP server (mcp/server.js), so both can do exactly the same things.
//
// Plain JavaScript on the song object (engine/song.js), no DOM: it runs in the browser and in Node.
//
//   TOOLS: [{ name, title, description, params (JSON Schema), where: 'any' | 'app' | 'file', run(ctx, args) }]
//   ctx:   { song (get/set), commit(label), app?: { play, stop, undo, redo, save, exportWav, exportMidi, select } }
//
// People and models count from 1: track 1, pattern 1, bar 1, beat 1. Inside the song everything counts from 0 in
// sixteenth-note steps (16 a bar). Notes can be named ("A4", "C#5", "Bb3") or numbered (MIDI, 60 = C4); on a drum
// track they can be drum names ("kick", "snare", "hat"). Every tool returns a short plain-language result,
// written to be read aloud by a screen reader as well as read by a model.
import {
  SB,
  LIMITS,
  SCALES,
  NOTE_NAMES,
  noteName,
  cleanSong,
  blankSong,
  addPat,
  addTrack,
  songEnd,
  stepDur,
  prunePats,
} from '../engine/song.js';
import { PRESETS, PRESET_KEYS, PARAMS } from '../engine/instruments.js';
import { DRUMS, DRUM_NAME } from '../engine/synth.js';
import { LOOPS, LOOP } from '../engine/loops.js';
import { placeLoop } from '../engine/demos.js';

/* ---------- reading what people and models write ---------- */
const PC = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const DRUM_WORDS = {
  kick: 36, bd: 36, bass: 36, 'bass drum': 36, rim: 37, rimshot: 37, snare: 38, sd: 38, clap: 39,
  hat: 42, hihat: 42, 'hi-hat': 42, 'hi hat': 42, 'closed hat': 42, ch: 42, 'open hat': 46, openhat: 46, oh: 46,
  'tom low': 45, 'low tom': 45, tom: 45, 'tom high': 48, 'high tom': 48, crash: 49, cymbal: 49, ride: 51,
  cowbell: 56, shaker: 70,
}; // prettier-ignore

export class ToolError extends Error {}
const fail = (m) => {
  throw new ToolError(m);
};

// "A4", "c#5", "Bb3", "F♯2", 69, "69", "kick" → MIDI number
export function parseNote(v, drums = false) {
  if (typeof v === 'number' && Number.isFinite(v)) return clampNote(Math.round(v));
  const s = String(v ?? '')
    .trim()
    .toLowerCase()
    .replace('♯', '#')
    .replace('♭', 'b');
  if (/^\d+$/.test(s)) return clampNote(+s);
  if (DRUM_WORDS[s] != null) return DRUM_WORDS[s];
  const m = /^([a-g])([#b]?)(-?\d)$/.exec(s);
  if (m) return clampNote((+m[3] + 1) * 12 + PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0));
  // a note name with no octave: octave 4 (3 for drums makes no sense, so drums never get here)
  const n = /^([a-g])([#b]?)$/.exec(s);
  if (n && !drums) return 60 + PC[n[1]] + (n[2] === '#' ? 1 : n[2] === 'b' ? -1 : 0);
  fail(`“${v}” is not a note. Use a name and octave like A4, C#5 or Bb3, a MIDI number (60 is C4)${drums ? ', or a drum: ' + DRUMS.map((d) => d.name.toLowerCase()).join(', ') : ''}.`); // prettier-ignore
}
const clampNote = (m) => (m < 12 || m > 120 ? fail(`Note ${m} is out of range (12–120).`) : m);
const nn = (m, drums) => (drums ? DRUM_NAME[m] || noteName(m) : noteName(m)).replace('♯', '#');

const KEY_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function parseKey(v) {
  const s = String(v).trim().toLowerCase().replace('♯', '#').replace('♭', 'b');
  const m = /^([a-g])([#b]?)$/.exec(s);
  if (!m) fail(`“${v}” is not a key. Use a note name like A, C#, Eb.`);
  return (PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
}
function parseScale(v) {
  const s = String(v).trim().toLowerCase();
  const k = Object.keys(SCALES).find((k) => k === s || SCALES[k].name.toLowerCase() === s);
  if (s === 'major' || s === 'ionian') return 'major';
  if (s === 'minor' || s === 'aeolian' || s === 'natural minor') return 'minor';
  return k || fail(`“${v}” is not a scale. Use one of: ${Object.values(SCALES).map((x) => x.name).join(', ')}.`); // prettier-ignore
}
// flat keys are spelled with flats (B♭ in D minor, not A♯)
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const isFlatKey = (song) =>
  (['major', 'lydian', 'mixolydian'].includes(song.key.scale) ? [5, 10, 3, 8, 1, 6] : [2, 7, 0, 5, 10, 3, 8]).includes(song.key.root); // prettier-ignore
const names = (song) => (song && isFlatKey(song) ? FLAT_NAMES : KEY_NAMES);
const keyText = (song) => `${names(song)[song.key.root]} ${SCALES[song.key.scale].name.toLowerCase()}`;

// track by number (from 1) or name
function trackIx(song, t) {
  if (t == null || t === '') fail('Say which track (its number, from 1, or its name).');
  if (typeof t === 'number' || /^\d+$/.test(String(t))) {
    const i = +t - 1;
    if (!song.tracks[i]) fail(`There is no track ${t}. ${tracksLine(song)}`);
    return i;
  }
  const s = String(t).toLowerCase();
  let i = song.tracks.findIndex((x) => x.name.toLowerCase() === s);
  if (i < 0) i = song.tracks.findIndex((x) => x.name.toLowerCase().includes(s));
  if (i < 0) fail(`There is no track called “${t}”. ${tracksLine(song)}`);
  return i;
}
function patIx(song, p) {
  if (p == null || p === '') fail('Say which pattern (its number, from 1, or its name).');
  if (typeof p === 'number' || /^\d+$/.test(String(p))) {
    const i = +p - 1;
    if (!song.pats[i]) fail(`There is no pattern ${p}. ${patsLine(song)}`);
    return i;
  }
  const s = String(p).toLowerCase();
  let i = song.pats.findIndex((x) => x.name.toLowerCase() === s);
  if (i < 0) i = song.pats.findIndex((x) => x.name.toLowerCase().includes(s));
  if (i < 0) fail(`There is no pattern called “${p}”. ${patsLine(song)}`);
  return i;
}
const tracksLine = (song) =>
  song.tracks.length ? 'Tracks: ' + song.tracks.map((t, i) => `${i + 1} ${t.name}`).join(', ') + '.' : 'The song has no tracks yet.'; // prettier-ignore
const patsLine = (song) =>
  song.pats.length ? 'Patterns: ' + song.pats.map((p, i) => `${i + 1} ${p.name}`).join(', ') + '.' : 'The song has no patterns yet.'; // prettier-ignore
const num = (v, lo, hi, what) => {
  const n = +v;
  if (!Number.isFinite(n)) fail(`${what} must be a number.`);
  if (n < lo || n > hi) fail(`${what} must be between ${lo} and ${hi}.`);
  return n;
};
const pct = (v) => Math.round(v * 100) + '%';
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const barsText = (steps) => {
  const b = steps / SB;
  return Number.isInteger(b) ? plural(b, 'bar') : plural(steps / 4, 'beat');
};
// a position: { step } (from 0, within the pattern) or { bar, beat } (from 1)
function posOf(o, fallback = 0) {
  if (o.step != null) return Math.round(num(o.step, 0, LIMITS.patLen - 1, 'step'));
  if (o.bar != null || o.beat != null) {
    const bar = num(o.bar ?? 1, 1, LIMITS.patLen / SB, 'bar');
    const beat = num(o.beat ?? 1, 1, 4.999, 'beat');
    return Math.round((bar - 1) * SB + (beat - 1) * 4);
  }
  return fallback;
}
// a length: { steps } or { beats } (default one beat)
function lenOf(o, d = 4) {
  if (o.steps != null) return Math.max(1, Math.round(num(o.steps, 0.25, LIMITS.patLen, 'steps')));
  if (o.beats != null) return Math.max(1, Math.round(num(o.beats, 0.0625, LIMITS.patLen / 4, 'beats') * 4));
  return d;
}
// make a pattern long enough for notes that reach `end` (whole bars), so nothing is cut off
function fit(p, end) {
  if (end > p.len) p.len = Math.min(LIMITS.patLen, Math.ceil(end / SB) * SB);
}
// make the song long enough for its clips
function fitSong(song) {
  const end = songEnd(song);
  if (end > song.bars * SB) song.bars = Math.min(LIMITS.bars, Math.ceil(end / SB));
}
// the track a pattern is on (its first clip), if any
const patTrack = (song, pi) => song.tracks.findIndex((t) => t.clips.some((c) => c.p === pi));
const patIsDrums = (song, pi) => {
  const p = song.pats[pi];
  const ti = patTrack(song, pi);
  return !!(p.drums || (ti >= 0 && song.tracks[ti].inst.kit));
};

/* ---------- chords ---------- */
const QUAL = {
  '': [0, 4, 7], maj: [0, 4, 7], m: [0, 3, 7], min: [0, 3, 7], '-': [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8], '+': [0, 4, 8],
  sus2: [0, 2, 7], sus4: [0, 5, 7], sus: [0, 5, 7], 5: [0, 7, 12], 6: [0, 4, 7, 9], m6: [0, 3, 7, 9], 7: [0, 4, 7, 10],
  maj7: [0, 4, 7, 11], M7: [0, 4, 7, 11], m7: [0, 3, 7, 10], min7: [0, 3, 7, 10], dim7: [0, 3, 6, 9], m7b5: [0, 3, 6, 10],
  9: [0, 4, 7, 10, 14], maj9: [0, 4, 7, 11, 14], m9: [0, 3, 7, 10, 14], add9: [0, 4, 7, 14], madd9: [0, 3, 7, 14],
}; // prettier-ignore
export function parseChord(sym, octave = 4) {
  const m = /^\s*([A-Ga-g])([#b♯♭]?)(.*?)(?:\/([A-Ga-g][#b♯♭]?))?\s*$/.exec(String(sym));
  if (!m) fail(`“${sym}” is not a chord. Use names like Am, F, C, G7, Dm7, Fmaj7, Esus4.`);
  const root = PC[m[1].toLowerCase()] + (/[#♯]/.test(m[2]) ? 1 : /[b♭]/.test(m[2]) ? -1 : 0);
  const q = m[3].trim();
  const iv = QUAL[q] ?? QUAL[q.toLowerCase()];
  if (!iv) fail(`“${sym}”: “${q}” is not a chord type I know. Try m, 7, maj7, m7, dim, aug, sus2, sus4, add9.`);
  let base = (octave + 1) * 12 + ((root + 12) % 12);
  const notes = iv.map((x) => base + x);
  if (m[4]) notes.unshift(parseNote(m[4] + (octave - 1)));
  return notes;
}
// a name for notes sounding together (for describing music)
function chordName(ms, song) {
  const KN = names(song);
  const pcs = [...new Set(ms.map((m) => ((m % 12) + 12) % 12))];
  if (pcs.length < 2) return null;
  const NAMES = [['', [0, 4, 7]], ['m', [0, 3, 7]], ['dim', [0, 3, 6]], ['aug', [0, 4, 8]], ['sus4', [0, 5, 7]], ['sus2', [0, 2, 7]], ['7', [0, 4, 7, 10]], ['maj7', [0, 4, 7, 11]], ['m7', [0, 3, 7, 10]], ['5', [0, 7]]]; // prettier-ignore
  const bass = ((Math.min(...ms) % 12) + 12) % 12;
  for (const r of [bass, ...pcs]) {
    const set = pcs.map((p) => (p - r + 12) % 12).sort((a, b) => a - b);
    for (const [n, iv] of NAMES)
      if (iv.length === set.length && iv.every((x, i) => x === set[i]))
        return KN[r] + n + (r !== bass ? '/' + KN[bass] : '');
  }
  return null;
}

/* ---------- describing music in words ---------- */
const durWord = (steps) =>
  ({ 1: 'a sixteenth', 2: 'an eighth', 3: 'a dotted eighth', 4: 'one beat', 6: 'a beat and a half', 8: 'two beats', 12: 'three beats', 16: 'a whole bar', 32: 'two bars' })[steps] || `${steps / 4} beats`; // prettier-ignore
const where = (step) => `bar ${Math.floor(step / SB) + 1} beat ${(Math.floor(step % SB) / 4 + 1).toString()}`;
const range = (ms, drums) => (ms.length ? `${nn(Math.min(...ms), drums)} to ${nn(Math.max(...ms), drums)}` : '');

export function describePattern(song, pi, { detail = true } = {}) {
  const p = song.pats[pi];
  const drums = patIsDrums(song, pi);
  const ti = patTrack(song, pi);
  const head = `Pattern ${pi + 1}, “${p.name}”: ${barsText(p.len)}, ${plural(p.notes.length, 'note')}${ti >= 0 ? `, on track ${ti + 1} (${song.tracks[ti].name})` : ', not placed on any track'}.`; // prettier-ignore
  if (!p.notes.length) return head + ' It is empty.';
  const notes = [...p.notes].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (drums) {
    // a grid a line per drum: x = hit, o = soft hit, - = rest; one group of 4 a beat
    const rows = [...new Set(notes.map((n) => n[1]))].sort((a, b) => a - b);
    const bars = Math.ceil(p.len / SB);
    const lines = rows.map((r) => {
      let g = '';
      for (let s = 0; s < p.len; s++) {
        const n = notes.find((x) => x[0] === s && x[1] === r);
        g += (s && s % 4 === 0 ? ' ' : '') + (s && s % SB === 0 ? '| ' : '') + (n ? (n[3] < 0.6 ? 'o' : 'x') : '-');
      }
      const count = notes.filter((x) => x[1] === r).length;
      return `${nn(r, true)} (${count}): ${g}`;
    });
    return head + ` Drums over ${plural(bars, 'bar')}, x is a hit, o a soft hit, - a rest, one group a beat:\n` + lines.join('\n'); // prettier-ignore
  }
  // melodic: group notes starting together (chords)
  const groups = [];
  for (const n of notes) {
    const g = groups[groups.length - 1];
    if (g && g.step === n[0]) g.notes.push(n);
    else groups.push({ step: n[0], notes: [n] });
  }
  const chordy = groups.filter((g) => g.notes.length >= 3).length >= groups.length / 2;
  const ms = notes.map((n) => n[1]);
  let out = head + ` Range ${range(ms)}.`;
  if (chordy) {
    const names = groups.map(
      (g) =>
        chordName(
          g.notes.map((n) => n[1]),
          song,
        ) || g.notes.map((n) => nn(n[1])).join('+'),
    );
    out += ` Chords: ${groups.map((g, i) => `${names[i]} at ${where(g.step)} for ${durWord(g.notes[0][2])}`).join('; ')}.`; // prettier-ignore
  } else {
    // the shape of the line
    const tops = groups.map((g) => Math.max(...g.notes.map((n) => n[1])));
    let up = 0,
      down = 0;
    for (let i = 1; i < tops.length; i++) tops[i] > tops[i - 1] ? up++ : tops[i] < tops[i - 1] ? down++ : 0;
    const shape = up > down * 2 ? 'mostly rising' : down > up * 2 ? 'mostly falling' : up + down === 0 ? 'on one note' : 'moving up and down'; // prettier-ignore
    out += ` The line is ${shape}.`;
    if (detail) {
      const shown = groups.slice(0, 64);
      out += ` Notes: ${shown.map((g) => `${g.notes.map((n) => nn(n[1])).join('+')} at ${where(g.step)} for ${durWord(g.notes[0][2])}`).join('; ')}${groups.length > shown.length ? `; and ${groups.length - shown.length} more` : ''}.`; // prettier-ignore
    }
  }
  return out;
}

// which tracks play in each bar, grouped into sections where that stays the same
function sections(song) {
  const bars = song.bars;
  const playing = [];
  for (let b = 0; b < bars; b++) {
    const on = [];
    song.tracks.forEach((t, ti) => {
      if (t.mute) return;
      if (t.clips.some((c) => c.at < (b + 1) * SB && c.at + c.len > b * SB)) on.push(ti);
    });
    playing.push(on.join(','));
  }
  const out = [];
  for (let b = 0; b < bars; b++) {
    const last = out[out.length - 1];
    if (last && last.key === playing[b]) last.to = b + 1;
    else out.push({ from: b + 1, to: b + 1, key: playing[b] });
  }
  return out.map((s) => ({ ...s, tracks: s.key ? s.key.split(',').map(Number) : [] }));
}

// What still needs doing before a song is finished, in words the model can act on, each with the exact tool calls
// to make next ([] when nothing is missing). The assistant uses this to send the model back to work when it stops
// early ("Done." after two empty tracks). Options: full (a full song: four parts and some variation), melodies (at
// least this many melodic parts with notes), parts (at least this many tracks with notes).
export function songGaps(song, { full = false, melodies = 0, parts = 0 } = {}) {
  const gaps = [];
  const bars = song.bars;
  const fillHint = (t, p) =>
    t.inst.kit
      ? `add_drum_pattern {"pattern": ${p}, "grid": {"kick": "x---x---x---x---", "snare": "----x-------x---", "hat": "x-x-x-x-x-x-x-x-"}}`
      : `add_melody {"pattern": ${p}, "melody": "<notes in ${keyText(song)}, e.g. ${exampleLine(song, t)}>"}`;
  if (!song.tracks.length) return ['The song has no tracks yet: add_track for drums, bass, chords and a melody.'];
  const hasNotes = (c) => (song.pats[c.p]?.notes || []).some((n) => n[0] < c.len);
  const playing = (t) => t.clips.filter(hasNotes);
  song.tracks.forEach((t, i) => {
    const name = `Track ${i + 1} “${t.name}”`;
    if (!t.clips.length)
      return gaps.push(`${name} is silent (nothing placed). Next: create_pattern {"track": ${i + 1}, "name": "${t.name} part", "bars": 4, "repeat_to_bar": ${bars}}, then ${fillHint(t, '<the number it returns>')}.`); // prettier-ignore
    const empty = [...new Set(t.clips.filter((c) => !hasNotes(c)).map((c) => c.p))];
    for (const p of empty)
      if (song.pats[p]?.notes.length) {
        const c = t.clips.find((c) => c.p === p && !hasNotes(c));
        gaps.push(`Pattern ${p + 1} “${song.pats[p].name}” on ${name} is silent where it is placed (bar ${c.at / SB + 1}): its notes start at pattern bar ${Math.floor(song.pats[p].notes[0][0] / SB) + 1}, after the clip ends, because song bars were used inside the pattern. Next: remove_notes {"pattern": ${p + 1}} then write it again from bar 1 (note tools count bars from the pattern’s own start).`); // prettier-ignore
      } else gaps.push(`Pattern ${p + 1} “${song.pats[p]?.name}” on ${name} has no notes, so it is silent. Next: ${fillHint(t, p + 1)}.`); // prettier-ignore
    const on = new Set();
    for (const c of playing(t)) for (let b = Math.floor(c.at / SB); b < Math.ceil((c.at + c.len) / SB); b++) on.add(b);
    if (playing(t).length && bars >= 4 && on.size < bars / 2) {
      const last = playing(t).reduce((a, c) => (c.at + c.len > a.at + a.len ? c : a));
      const end = Math.ceil((last.at + last.len) / SB);
      gaps.push(`${name} plays only ${plural(on.size, 'bar')} of ${bars}${end < bars ? ` and stops after bar ${end}` : ''}. Next: place_pattern {"track": ${i + 1}, "pattern": ${last.p + 1}, "at_bar": ${Math.min(end + 1, bars)}, "repeat_to_bar": ${bars}} (or a new pattern for a different section there).`); // prettier-ignore
    }
  });
  const melodic = song.tracks.filter((t) => !t.inst.kit && playing(t).length).length;
  const withNotes = song.tracks.filter((t) => playing(t).length).length;
  if (melodies && melodic < melodies)
    gaps.push(`You were asked for at least ${melodies} melodies, and ${melodic} melodic part${melodic === 1 ? '' : 's'} (not drums) play notes. Next: for each missing one, add_track {"instrument": "lead"} (or flute, bell, keys, strings, pluck…), create_pattern on it with repeat_to_bar ${bars}, and add_melody with its own tune.`); // prettier-ignore
  if (parts && withNotes < parts)
    gaps.push(`You were asked for ${parts} parts, and ${withNotes} play notes. Add and fill the missing ones.`);
  if (full) {
    if (withNotes < 4) gaps.push(`Only ${plural(withNotes, 'track')} with notes: a full, detailed song usually has drums, bass, chords or a pad, and a lead melody (and maybe an arpeggio or counter-melody).`); // prettier-ignore
    const pats = new Set(song.tracks.flatMap((t) => playing(t).map((c) => c.p)));
    if (bars >= 8 && pats.size < song.tracks.length + 1)
      gaps.push('Every part repeats one pattern the whole way: add variation, such as a different chorus pattern placed later in the song, a drum fill at the end of sections, or a melody that changes in the second half.'); // prettier-ignore
  }
  return gaps;
}
// a short example line in the song's key, for the hints (bass low, others in the middle)
function exampleLine(song, t) {
  const low = /bass|sub|deep|growl|boom|acid/.test(t.inst.preset || '') || /bass/i.test(t.name);
  const oct = low ? 2 : 4;
  const sc = (SCALES[song.key.scale] || SCALES.minor).steps;
  const nm = names(song);
  const n = (d, o = oct) => nm[(song.key.root + sc[d % sc.length]) % 12] + (o + Math.floor((song.key.root + sc[d % sc.length]) / 12)); // prettier-ignore
  return low ? `${n(0)}:1 ${n(0)}:0.5 ${n(4)}:0.5 ${n(3)}:1 ${n(4)}:1` : `${n(0)}:1 ${n(2)}:0.5 ${n(4)}:0.5 ${n(5)}:1 ${n(4)}:2 r:1 ${n(2)}:1`; // prettier-ignore
}

export function describeSong(song) {
  const secs = song.bars * SB * stepDur(song);
  const time = secs >= 60 ? `${Math.floor(secs / 60)} min ${Math.round(secs % 60)} s` : `${Math.round(secs)} seconds`;
  const lines = [
    `“${song.name}”: ${Math.round(song.bpm)} beats a minute, in ${keyText(song)}, ${plural(song.bars, 'bar')} long (about ${time})${song.swing > 0.02 ? `, with ${pct(song.swing * 2)} swing` : ''}.`, // prettier-ignore
  ];
  if (!song.tracks.length) return lines[0] + ' It is empty: no tracks yet.';
  lines.push(`${plural(song.tracks.length, 'track')}:`);
  song.tracks.forEach((t, i) => {
    const pats = [...new Set(t.clips.map((c) => c.p))];
    const bars = t.clips.length
      ? t.clips.map((c) => `${Math.floor(c.at / SB) + 1}–${Math.ceil((c.at + c.len) / SB)}`).join(', ')
      : 'nowhere yet';
    const flags = [t.mute && 'muted', t.solo && 'solo', t.pan < -0.2 && 'panned left', t.pan > 0.2 && 'panned right', t.send.reverb > 0.3 && 'with reverb', t.send.delay > 0.2 && 'with echo'].filter(Boolean); // prettier-ignore
    const ms = pats.flatMap((p) => song.pats[p]?.notes.map((n) => n[1]) || []);
    lines.push(
      `${i + 1}. ${t.name} (${t.inst.kit ? 'drums' : PRESETS[t.inst.preset]?.name || t.inst.name}), volume ${pct(t.vol)}${flags.length ? ', ' + flags.join(', ') : ''}: plays bars ${bars}${pats.length ? `, pattern${pats.length > 1 ? 's' : ''} ${pats.map((p) => `${p + 1} “${song.pats[p]?.name}”`).join(', ')}` : ''}${ms.length && !t.inst.kit ? `, notes ${range(ms)}` : ''}.`, // prettier-ignore
    );
  });
  const secs2 = sections(song);
  if (secs2.length > 1 || secs2[0]?.tracks.length) {
    lines.push('How it unfolds:');
    for (const s of secs2)
      lines.push(
        `bars ${s.from}${s.to > s.from ? '–' + s.to : ''}: ${s.tracks.length ? s.tracks.map((t) => song.tracks[t].name).join(', ') : 'silence'}.`,
      );
  }
  if (song.loop.on) lines.push(`Looping bars ${song.loop.start + 1}–${song.loop.end}.`);
  return lines.join('\n');
}

/* ---------- the tools ---------- */
const S = (props, required = []) => ({ type: 'object', properties: props, required, additionalProperties: false });
const T = { type: ['integer', 'string'], description: 'Track number (from 1) or name' };
const P = { type: ['integer', 'string'], description: 'Pattern number (from 1) or name' };
const NOTE = { type: ['string', 'integer'], description: 'Note name and octave (A4, C#5, Bb3), MIDI number (60 = C4), or on drums a drum name (kick, snare, hat, open hat, clap, rim, tom low, tom high, crash, ride, cowbell, shaker)' }; // prettier-ignore
const PRESET_LIST = PRESET_KEYS.map((k) => `${k} (${PRESETS[k].name})`).join(', ');
const PARAM_WORDS = { volume: 'vol', attack: 'a', decay: 'd', sustain: 's', release: 'r', octave: 'oct', 'fine tune': 'detune', detune: 'detune', voices: 'uni', spread: 'spread', 'pitch drop': 'drop', vibrato: 'vibD', 'vibrato depth': 'vibD', 'vibrato rate': 'vibR', 'vibrato delay': 'vibT', cutoff: 'fFrom', 'cutoff start': 'fFrom', 'cutoff end': 'fTo', 'sweep time': 'fTime', resonance: 'fQ' }; // prettier-ignore

function newPattern(song, { name, bars = 1, drums = false, track }) {
  const len = Math.round(num(bars, 0.25, LIMITS.patLen / SB, 'bars') * SB);
  if (song.pats.length >= LIMITS.pats) fail('The song has as many patterns as it can hold.');
  const color = track != null ? song.tracks[track].color : undefined;
  return addPat(song, { name, drums, len, color });
}
// add notes to pattern pi; if the pattern grows, clips that played all of it grow too (up to the next clip on
// their track), so the new notes are heard. Returns a sentence about that for the tool's answer ('' if nothing).
function pushNotes(song, pi, notes) {
  const p = song.pats[pi];
  if (p.notes.length + notes.length > LIMITS.notes) fail('That would be more notes than a pattern can hold.');
  const was = p.len;
  for (const n of notes) {
    fit(p, n[0] + 1);
    p.notes.push(n);
  }
  p.notes.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.len === was) return '';
  let short = 0;
  for (const t of song.tracks)
    for (const c of t.clips) {
      if (c.p !== pi) continue;
      if (c.len !== was) {
        if (c.len < p.len) short++;
        continue;
      }
      const next = t.clips.filter((x) => x !== c && x.at > c.at).reduce((m, x) => Math.min(m, x.at), LIMITS.bars * SB);
      c.len = Math.min(p.len, next - c.at);
      if (c.len < p.len) short++;
    }
  fitSong(song);
  return ` The pattern grew to ${barsText(p.len)}${short ? `; ${plural(short, 'clip')} of it still play${short === 1 ? 's' : ''} only part of it (place_pattern again with repeat_to_bar to hear all of it)` : ''}.`; // prettier-ignore
}
// Models often give a song bar where a pattern bar is meant ("bar 5" for a pattern placed at bar 5). If a start
// lies past the end of the pattern but inside one of its clips, read it as a song position. Returns the start
// inside the pattern and a note saying so.
function patStart(song, pi, start) {
  const p = song.pats[pi];
  if (start < p.len) return [start, ''];
  for (const t of song.tracks)
    for (const c of t.clips)
      if (c.p === pi && start >= c.at && start < c.at + c.len) {
        const inside = (start - c.at) % p.len;
        return [inside, ` (Bar ${start / SB + 1} is a bar of the song, where the pattern plays; inside the pattern that is ${where(inside)}. Bars in note tools count from the pattern’s own start.)`]; // prettier-ignore
      }
  return [start, ''];
}

export const TOOLS = [
  // ---- reading ----
  {
    name: 'describe_song',
    title: 'Describe the song',
    description: 'Describe the whole song in plain words: tempo, key, length, every track (what instrument, where it plays, its notes range), and how the song unfolds bar by bar. Use this first to see what is there, and to tell someone who cannot see the screen what the song is like.', // prettier-ignore
    params: S({}),
    run: (ctx) => describeSong(ctx.song),
  },
  {
    name: 'check_song',
    title: 'Check the song is finished',
    description: 'List what is still missing: silent tracks, empty patterns, parts that play too little of the song, and (with full: true) whether it has enough parts and variation for a full song. Call it before you say you are done.', // prettier-ignore
    params: S({ full: { type: 'boolean', description: 'Also check it is a full song: four or more parts and some variation.' } }), // prettier-ignore
    run: (ctx, a) => {
      const gaps = songGaps(ctx.song, { full: !!a.full });
      return gaps.length
        ? 'Still to do:\n- ' + gaps.join('\n- ')
        : 'Nothing missing: every track plays notes across the song.';
    },
  },
  {
    name: 'describe_pattern',
    title: 'Describe a pattern',
    description: 'Describe one pattern in words: its length, range and every note (or, for drums, a grid per drum: x hit, o soft hit, - rest). Use it to check notes you wrote or to read music aloud to someone.', // prettier-ignore
    params: S({ pattern: P }, ['pattern']),
    run: (ctx, a) => describePattern(ctx.song, patIx(ctx.song, a.pattern)),
  },
  {
    name: 'get_song_json',
    title: 'Get the song as JSON',
    description: 'The whole song as JSON (the editor’s own format: tracks with clips, patterns with notes as [step, midi, length, velocity], 16 steps a bar). For tools that want exact data.', // prettier-ignore
    params: S({}),
    run: (ctx) => JSON.stringify(ctx.song),
  },
  {
    name: 'list_instruments',
    title: 'List the instruments',
    description: 'The instrument presets a track can use, by group (Chip, Soft, Bass, Drums).',
    params: S({}),
    run: () =>
      ['Chip', 'Soft', 'Bass', 'Drums']
        .map(
          (g) =>
            `${g}: ${PRESET_KEYS.filter((k) => PRESETS[k].group === g)
              .map((k) => `${k} (${PRESETS[k].name})`)
              .join(', ')}`,
        ) // prettier-ignore
        .join('\n'),
  },
  {
    name: 'list_loops',
    title: 'List the loop library',
    description: 'Ready-made loops (drums, bass, chords, arps, leads, fx), all in A minor; add one with add_loop.',
    params: S({ group: { type: 'string', description: 'Only this group: drums, bass, chords, arps, leads or fx' } }),
    run: (ctx, a) =>
      LOOPS.filter((l) => !a.group || l.g === String(a.group).toLowerCase())
        .map((l) => `${l.id}: ${l.name} (${l.g}, ${barsText(l.len)}, ${PRESETS[l.inst]?.name || l.inst})`)
        .join('\n') || 'No loops in that group.',
  },
  {
    name: 'list_drums',
    title: 'List the drums',
    description: 'The drum sounds a drum track can play and their note numbers.',
    params: S({}),
    run: () => DRUMS.map((d) => `${d.name.toLowerCase()} = ${d.n}`).join(', '),
  },

  // ---- the song ----
  {
    name: 'new_song',
    title: 'Start a new song',
    description: 'Start a new, empty song (replaces the one open; it can be undone in the app).',
    params: S({
      name: { type: 'string' },
      bpm: { type: 'number', description: 'Tempo, 40–300 beats a minute (default 120)' },
      bars: { type: 'integer', description: 'Length in bars, 1–512 (default 8)' },
      key: { type: 'string', description: 'Key note, e.g. A, C, F#, Eb (default A)' },
      scale: { type: 'string', description: 'major, minor, harmonic minor, dorian, phrygian, … (default minor)' },
    }),
    run: (ctx, a) => {
      const s = blankSong();
      s.name = String(a.name || 'New song').slice(0, 48);
      if (a.bpm != null) s.bpm = num(a.bpm, 40, 300, 'bpm');
      if (a.bars != null) s.bars = Math.round(num(a.bars, 1, LIMITS.bars, 'bars'));
      s.key = { root: a.key != null ? parseKey(a.key) : 9, scale: a.scale != null ? parseScale(a.scale) : 'minor' };
      ctx.song = s;
      ctx.commit('New song');
      return `Started “${s.name}”: ${s.bpm} bpm, ${keyText(s)}, ${plural(s.bars, 'bar')}, no tracks yet.`;
    },
  },
  {
    name: 'set_song',
    title: 'Change the song settings',
    description: 'Change the song’s name, tempo, swing, length or key. Give only what changes.',
    params: S({
      name: { type: 'string' },
      bpm: { type: 'number', description: '40–300' },
      swing: { type: 'number', description: '0–100 (%): how late every second sixteenth plays' },
      bars: { type: 'integer', description: '1–512' },
      key: { type: 'string' },
      scale: { type: 'string' },
    }),
    run: (ctx, a) => {
      const s = ctx.song;
      const did = [];
      if (a.name != null) ((s.name = String(a.name).slice(0, 48)), did.push(`named “${s.name}”`));
      if (a.bpm != null) ((s.bpm = num(a.bpm, 40, 300, 'bpm')), did.push(`${s.bpm} bpm`));
      if (a.swing != null) ((s.swing = num(a.swing, 0, 100, 'swing') / 200), did.push(`swing ${pct(s.swing * 2)}`));
      if (a.bars != null) ((s.bars = Math.round(num(a.bars, 1, LIMITS.bars, 'bars'))), did.push(plural(s.bars, 'bar')));
      if (a.key != null) s.key.root = parseKey(a.key);
      if (a.scale != null) s.key.scale = parseScale(a.scale);
      if (a.key != null || a.scale != null) did.push(`key ${keyText(s)}`);
      if (!did.length) fail('Nothing to change: give a name, bpm, swing, bars, key or scale.');
      if (s.loop.end > s.bars) s.loop = { ...s.loop, start: Math.min(s.loop.start, s.bars - 1), end: s.bars };
      ctx.commit('Song settings');
      return 'Song is now ' + did.join(', ') + '.';
    },
  },
  {
    name: 'set_loop',
    title: 'Set the loop',
    description: 'Loop playback over some bars (on), or turn looping off.',
    params: S({ on: { type: 'boolean' }, from_bar: { type: 'integer' }, to_bar: { type: 'integer', description: 'Last bar of the loop (inclusive)' } }, ['on']), // prettier-ignore
    run: (ctx, a) => {
      const s = ctx.song;
      if (!a.on) {
        s.loop.on = false;
        ctx.commit('Loop off');
        return 'Looping is off.';
      }
      const from = Math.round(num(a.from_bar ?? 1, 1, s.bars, 'from_bar'));
      const to = Math.round(num(a.to_bar ?? s.bars, from, s.bars, 'to_bar'));
      s.loop = { on: true, start: from - 1, end: to };
      ctx.commit('Loop');
      return `Looping bars ${from}–${to}.`;
    },
  },

  // ---- tracks ----
  {
    name: 'add_track',
    title: 'Add a track',
    description: `Add a track with an instrument preset. Presets: ${PRESET_LIST}. Use drums or drums808 for a drum track.`,
    params: S({ instrument: { type: 'string', description: 'Preset key, e.g. drums808, keys, bass, lead, pad' }, name: { type: 'string' } }, ['instrument']), // prettier-ignore
    run: (ctx, a) => {
      const s = ctx.song;
      if (s.tracks.length >= LIMITS.tracks) fail('The song has as many tracks as it can hold.');
      const key = presetKey(a.instrument);
      const ti = addTrack(s, key, a.name ? String(a.name).slice(0, 24) : undefined);
      ctx.commit('Add track');
      ctx.app?.select?.({ track: ti });
      return `Added track ${ti + 1}, “${s.tracks[ti].name}” (${PRESETS[key].name}${PRESETS[key].kit ? ', drums' : ''}).`;
    },
  },
  {
    name: 'remove_track',
    title: 'Remove a track',
    description: 'Remove a track and its clips.',
    params: S({ track: T }, ['track']),
    run: (ctx, a) => {
      const s = ctx.song;
      const ti = trackIx(s, a.track);
      const [t] = s.tracks.splice(ti, 1);
      ctx.commit('Remove track');
      return `Removed track ${ti + 1}, “${t.name}”. ${tracksLine(s)}`;
    },
  },
  {
    name: 'set_track',
    title: 'Change a track',
    description: 'Change a track’s name, instrument preset, or its mix: volume, pan, reverb, echo, mute, solo. Give only what changes.', // prettier-ignore
    params: S({
      track: T,
      name: { type: 'string' },
      instrument: { type: 'string', description: 'A preset key (replaces the sound)' },
      volume: { type: 'number', description: '0–100 (%)' },
      pan: { type: 'number', description: '-100 (left) to 100 (right), 0 centre' },
      reverb: { type: 'number', description: '0–100 (%)' },
      echo: { type: 'number', description: '0–100 (%)' },
      mute: { type: 'boolean' },
      solo: { type: 'boolean' },
    }, ['track']), // prettier-ignore
    run: (ctx, a) => {
      const s = ctx.song;
      const t = s.tracks[trackIx(s, a.track)];
      const did = [];
      if (a.name != null) ((t.name = String(a.name).slice(0, 24)), did.push(`named “${t.name}”`));
      if (a.instrument != null) {
        const key = presetKey(a.instrument);
        const was = t.inst;
        t.inst = JSON.parse(JSON.stringify({ ...PRESETS[key], preset: key }));
        delete t.inst.group;
        did.push(`sound ${PRESETS[key].name}`);
        if (!!was.kit !== !!t.inst.kit) did.push('(note: it changed between drums and notes, so its notes will sound different)'); // prettier-ignore
      }
      if (a.volume != null) ((t.vol = num(a.volume, 0, 100, 'volume') / 100), did.push(`volume ${pct(t.vol)}`));
      if (a.pan != null) (t.pan = num(a.pan, -100, 100, 'pan') / 100), did.push(t.pan ? `panned ${pct(Math.abs(t.pan))} ${t.pan < 0 ? 'left' : 'right'}` : 'centred'); // prettier-ignore
      if (a.reverb != null) (t.send.reverb = num(a.reverb, 0, 100, 'reverb') / 100), did.push(`reverb ${pct(t.send.reverb)}`); // prettier-ignore
      if (a.echo != null) ((t.send.delay = num(a.echo, 0, 100, 'echo') / 100), did.push(`echo ${pct(t.send.delay)}`));
      if (a.mute != null) ((t.mute = !!a.mute), did.push(t.mute ? 'muted' : 'unmuted'));
      if (a.solo != null) ((t.solo = !!a.solo), did.push(t.solo ? 'solo' : 'not solo'));
      if (!did.length) fail('Nothing to change.');
      ctx.commit('Track');
      return `Track “${t.name}”: ${did.join(', ')}.`;
    },
  },
  {
    name: 'set_sound',
    title: 'Shape a track’s sound',
    description: `Change one setting of a track's synth: ${Object.entries(PARAMS).map(([k, p]) => `${p.name.toLowerCase()} (${p.min}–${p.max}${p.unit ? ' ' + p.unit : ''})`).join(', ')}. Times are in seconds.`, // prettier-ignore
    params: S({ track: T, setting: { type: 'string', description: 'e.g. attack, release, sustain, vibrato, cutoff, octave' }, value: { type: 'number' } }, ['track', 'setting', 'value']), // prettier-ignore
    run: (ctx, a) => {
      const s = ctx.song;
      const t = s.tracks[trackIx(s, a.track)];
      if (t.inst.kit) {
        if (/^vol/.test(String(a.setting).toLowerCase())) {
          t.inst.vol = num(a.value, 0, 1, 'volume');
          ctx.commit('Sound');
          return `Drum kit volume ${pct(t.inst.vol)}.`;
        }
        fail('A drum track only has a volume; use set_track to change its mix.');
      }
      const w = String(a.setting).toLowerCase().trim();
      const k = PARAMS[a.setting] ? a.setting : PARAM_WORDS[w] || Object.keys(PARAMS).find((k) => PARAMS[k].name.toLowerCase() === w); // prettier-ignore
      if (!k) fail(`“${a.setting}” is not a setting. Settings: ${Object.values(PARAMS).map((p) => p.name.toLowerCase()).join(', ')}.`); // prettier-ignore
      const p = PARAMS[k];
      let v = num(a.value, p.min, p.max, p.name);
      if (p.step >= 1) v = Math.round(v);
      t.inst[k] = v;
      if ((k === 'fFrom' || k === 'fTo') && (!t.inst.fType || t.inst.fType === 'off')) t.inst.fType = 'lowpass';
      ctx.commit('Sound');
      return `Track “${t.name}”: ${p.name.toLowerCase()} ${v}${p.unit ? ' ' + p.unit : ''}.`;
    },
  },

  // ---- patterns and notes ----
  {
    name: 'create_pattern',
    title: 'Create a pattern',
    description: 'Create an empty pattern (a block of notes that clips play). Give a track to place it there at a bar straight away. Returns its number.', // prettier-ignore
    params: S({
      name: { type: 'string' },
      bars: { type: 'number', description: 'Length in bars (default 1, up to 16)' },
      track: { ...T, description: 'Place it on this track (optional)' },
      at_bar: { type: 'integer', description: 'Where to place it on the track (default 1)' },
      repeat_to_bar: { type: 'integer', description: 'Repeat it until the end of this bar (optional)' },
    }),
    run: (ctx, a) => {
      const s = ctx.song;
      const ti = a.track != null ? trackIx(s, a.track) : null;
      const drums = ti != null && !!s.tracks[ti].inst.kit;
      const pi = newPattern(s, { name: a.name ? String(a.name).slice(0, 32) : undefined, bars: a.bars ?? 1, drums, track: ti }); // prettier-ignore
      let placed = '';
      if (ti != null) placed = ' ' + place(s, ti, pi, a.at_bar ?? 1, a.repeat_to_bar);
      ctx.commit('New pattern');
      ctx.app?.select?.({ track: ti ?? undefined, pat: pi });
      return `Created pattern ${pi + 1}, “${s.pats[pi].name}” (${barsText(s.pats[pi].len)}${drums ? ', drums' : ''}).${placed}`;
    },
  },
  {
    name: 'add_notes',
    title: 'Add notes',
    description: 'Add notes to a pattern at exact places. Each note: note, where (bar and beat from 1, beats can be fractions like 2.5; or step from 0, 16 steps a bar), length (beats, or steps; default 1 beat) and velocity (0.05–1, default 0.8). The pattern grows to fit.', // prettier-ignore
    params: S({
      pattern: P,
      notes: {
        type: 'array',
        items: S({ note: NOTE, bar: { type: 'number' }, beat: { type: 'number' }, step: { type: 'integer' }, beats: { type: 'number' }, steps: { type: 'integer' }, velocity: { type: 'number' } }, ['note']), // prettier-ignore
      },
    }, ['pattern', 'notes']), // prettier-ignore
    run: (ctx, a) => {
      const s = ctx.song;
      const pi = patIx(s, a.pattern);
      const drums = patIsDrums(s, pi);
      if (!Array.isArray(a.notes) || !a.notes.length) fail('Give at least one note.');
      const notes = a.notes.map((n) => [posOf(n), parseNote(n.note, drums), drums ? 1 : lenOf(n), vel(n.velocity)]);
      const first = Math.min(...notes.map((n) => n[0]));
      const [moved, said] = patStart(s, pi, first);
      if (moved !== first) notes.forEach((n) => (n[0] += moved - first));
      const grew = pushNotes(s, pi, notes);
      ctx.commit('Add notes');
      ctx.app?.select?.({ pat: pi });
      return `Added ${plural(notes.length, 'note')} to pattern ${pi + 1} (${notes.slice(0, 12).map((n) => `${nn(n[1], drums)} at ${where(n[0])}`).join(', ')}${notes.length > 12 ? ', …' : ''}).${said}${grew}`; // prettier-ignore
    },
  },
  {
    name: 'add_melody',
    title: 'Write a melody',
    description: 'Write a line of notes one after another, the easy way: a string of note:beats, with r for a rest. Example: "A4:1 C5:0.5 D5:0.5 E5:2 r:1 G4:1". Starts at a bar and beat of the pattern (default bar 1 beat 1). Two notes joined with + sound together (C4+E4+G4:2). Good for melodies and bass lines.', // prettier-ignore
    params: S({ pattern: P, melody: { type: 'string' }, bar: { type: 'number' }, beat: { type: 'number' }, velocity: { type: 'number' } }, ['pattern', 'melody']), // prettier-ignore
    run: (ctx, a) => {
      const s = ctx.song;
      const pi = patIx(s, a.pattern);
      const drums = patIsDrums(s, pi);
      let [at, said] = patStart(s, pi, posOf(a));
      const out = [];
      for (const tok of String(a.melody)
        .trim()
        .split(/[\s,]+/)
        .filter(Boolean)) {
        const [what, b = '1'] = tok.split(':');
        const len = Math.max(1, Math.round(num(b, 0.0625, 64, `length in “${tok}”`) * 4));
        if (!/^(r|rest|-|_)$/i.test(what)) for (const w of what.split('+')) out.push([at, parseNote(w, drums), len, vel(a.velocity)]); // prettier-ignore
        at += len;
      }
      if (!out.length) fail('That melody has no notes. Example: "A4:1 C5:0.5 E5:2 r:1".');
      const grew = pushNotes(s, pi, out);
      ctx.commit('Melody');
      ctx.app?.select?.({ pat: pi });
      return `Wrote ${plural(out.length, 'note')} into pattern ${pi + 1}, ${range(out.map((n) => n[1]), drums)}, ending at ${where(at)}.${said}${grew}`; // prettier-ignore
    },
  },
  {
    name: 'add_chords',
    title: 'Write chords',
    description: 'Write a chord progression into a pattern: chord names like Am F C G, Dm7, Fmaj7, Esus4, C/E. Each chord lasts beats_per_chord (default 4, a bar). Style: block (held), stabs (short, on every beat), arpeggio (notes one at a time, as eighths), or broken (root then the rest).', // prettier-ignore
    params: S({
      pattern: P,
      chords: { type: 'array', items: { type: 'string' } },
      beats_per_chord: { type: 'number' },
      octave: { type: 'integer', description: 'Octave of the chords’ roots (default 4)' },
      style: { type: 'string', enum: ['block', 'stabs', 'arpeggio', 'broken'] },
      bar: { type: 'number', description: 'Start bar inside the pattern (default 1): the pattern’s own bars, not the song’s' },
      velocity: { type: 'number' },
    }, ['pattern', 'chords']), // prettier-ignore
    run: (ctx, a) => {
      const s = ctx.song;
      const pi = patIx(s, a.pattern);
      if (patIsDrums(s, pi)) fail('That pattern is on a drum track; put chords on a track with notes (keys, pad, …).');
      const per = Math.max(1, Math.round(num(a.beats_per_chord ?? 4, 0.25, 64, 'beats_per_chord') * 4));
      const oct = Math.round(num(a.octave ?? 4, 1, 7, 'octave'));
      const style = a.style || 'block';
      const v = vel(a.velocity ?? 0.7);
      let [at, said] = patStart(s, pi, posOf({ bar: a.bar ?? 1 }));
      const out = [];
      const chords = (Array.isArray(a.chords) ? a.chords : String(a.chords).split(/[\s,]+/)).filter(Boolean);
      if (!chords.length) fail('Give some chords, like ["Am", "F", "C", "G"].');
      for (const c of chords) {
        const ns = parseChord(c, oct);
        if (style === 'arpeggio') {
          for (let t = 0, k = 0; t < per; t += 2, k++) out.push([at + t, ns[k % ns.length], 2, v]);
        } else if (style === 'stabs') {
          for (let t = 0; t < per; t += 4) for (const m of ns) out.push([at + t, m, 2, v]);
        } else if (style === 'broken') {
          out.push([at, ns[0], Math.min(per, 4), v]);
          for (let t = 4; t < per; t += 4) for (const m of ns.slice(1)) out.push([at + t, m, 3, v * 0.9]);
          if (per <= 4) for (const m of ns.slice(1)) out.push([at + 2, m, 2, v * 0.9]);
        } else for (const m of ns) out.push([at, m, per, v]);
        at += per;
      }
      const grew = pushNotes(
        s,
        pi,
        out.map((n) => [n[0], n[1], n[2], Math.round(n[3] * 100) / 100]),
      );
      ctx.commit('Chords');
      ctx.app?.select?.({ pat: pi });
      return `Wrote ${plural(chords.length, 'chord')} (${chords.join(' ')}) into pattern ${pi + 1}, ${style}, ${durWord(per)} each.${said}${grew}`; // prettier-ignore
    },
  },
  {
    name: 'add_drum_pattern',
    title: 'Write a drum beat',
    description: 'Write drums as a grid, one line per drum: x = hit, o = soft hit, - or . = rest, one character per sixteenth (16 a bar; spaces and | are ignored). A grid shorter than the pattern repeats. Example: {"kick": "x---x---x---x---", "snare": "----x-------x---", "hat": "x-x-x-x-x-x-x-x-"}.', // prettier-ignore
    params: S({ pattern: P, grid: { type: 'object', additionalProperties: { type: 'string' }, description: 'drum name → grid string' }, bar: { type: 'number', description: 'Start bar inside the pattern (default 1): the pattern’s own bars, not the song’s' } }, ['pattern', 'grid']), // prettier-ignore
    run: (ctx, a) => {
      const s = ctx.song;
      const pi = patIx(s, a.pattern);
      const p = s.pats[pi];
      if (!a.grid || typeof a.grid !== 'object' || !Object.keys(a.grid).length) fail('Give a grid: {"kick": "x---x---x---x---"}.'); // prettier-ignore
      const [start, said] = patStart(s, pi, posOf({ bar: a.bar ?? 1 }));
      const out = [];
      let longest = 0;
      for (const [drum, g] of Object.entries(a.grid)) {
        const m = parseNote(drum, true);
        const cells = String(g).replace(/[\s|]/g, '');
        if (!/^[xo.\-_*X0]+$/.test(cells)) fail(`The grid for ${drum} can only have x, o, - and . in it.`);
        longest = Math.max(longest, cells.length);
        const span = Math.max(cells.length, p.len - start);
        for (let st = 0; st < span; st++) {
          const c = cells[st % cells.length];
          if (/[xX*]/.test(c)) out.push([start + st, m, 1, 0.9]);
          else if (/[o0]/.test(c)) out.push([start + st, m, 1, 0.5]);
        }
      }
      // drums replace what was on the same drum in that span
      const rows = new Set(out.map((n) => n[1]));
      const end = Math.max(p.len, start + longest);
      p.notes = p.notes.filter((n) => !(rows.has(n[1]) && n[0] >= start && n[0] < end));
      const grew = pushNotes(s, pi, out);
      p.drums = true;
      ctx.commit('Drums');
      ctx.app?.select?.({ pat: pi });
      return `Wrote ${plural(out.length, 'drum hit')} into pattern ${pi + 1}: ${[...rows].map((r) => `${nn(r, true)} ${out.filter((n) => n[1] === r).length}`).join(', ')}.${said}${grew}`; // prettier-ignore
    },
  },
  {
    name: 'remove_notes',
    title: 'Remove notes',
    description: 'Remove notes from a pattern: all of them, or only those in some bars, or only one pitch or drum.',
    params: S({ pattern: P, from_bar: { type: 'number' }, to_bar: { type: 'number', description: 'inclusive' }, note: NOTE }, ['pattern']), // prettier-ignore
    run: (ctx, a) => {
      const s = ctx.song;
      const pi = patIx(s, a.pattern);
      const p = s.pats[pi];
      const from = a.from_bar != null ? (num(a.from_bar, 1, 999, 'from_bar') - 1) * SB : 0;
      const to = a.to_bar != null ? num(a.to_bar, 1, 999, 'to_bar') * SB : Infinity;
      const m = a.note != null ? parseNote(a.note, patIsDrums(s, pi)) : null;
      const before = p.notes.length;
      p.notes = p.notes.filter((n) => !(n[0] >= from && n[0] < to && (m == null || n[1] === m)));
      ctx.commit('Remove notes');
      return `Removed ${plural(before - p.notes.length, 'note')} from pattern ${pi + 1}; ${plural(p.notes.length, 'note')} left.`; // prettier-ignore
    },
  },
  {
    name: 'transform_pattern',
    title: 'Transform a pattern',
    description: 'Change a pattern: transpose by semitones, set its length in bars, rename it, make it louder or softer (velocity_scale), or copy it to a new pattern first (copy: true; the copy is changed instead).', // prettier-ignore
    params: S({ pattern: P, transpose: { type: 'integer' }, bars: { type: 'number' }, name: { type: 'string' }, velocity_scale: { type: 'number', description: 'e.g. 0.8 softer, 1.2 louder' }, copy: { type: 'boolean' } }, ['pattern']), // prettier-ignore
    run: (ctx, a) => {
      const s = ctx.song;
      let pi = patIx(s, a.pattern);
      const did = [];
      if (a.copy) {
        const src = s.pats[pi];
        pi = addPat(s, { name: (a.name || src.name + ' copy').slice(0, 32), drums: src.drums, len: src.len, notes: src.notes.map((n) => [...n]), color: src.color }); // prettier-ignore
        did.push(`copied to pattern ${pi + 1}`);
      }
      const p = s.pats[pi];
      if (a.transpose) {
        const t = Math.round(num(a.transpose, -48, 48, 'transpose'));
        if (p.notes.some((n) => n[1] + t < 12 || n[1] + t > 120)) fail('That would move notes out of range.');
        p.notes.forEach((n) => (n[1] += t));
        did.push(`transposed ${t > 0 ? 'up' : 'down'} ${plural(Math.abs(t), 'semitone')}`);
      }
      if (a.bars != null) {
        p.len = Math.round(num(a.bars, 0.25, LIMITS.patLen / SB, 'bars') * SB);
        p.notes = p.notes.filter((n) => n[0] < p.len);
        did.push(`length ${barsText(p.len)}`);
      }
      if (a.name != null && !a.copy) ((p.name = String(a.name).slice(0, 32)), did.push(`named “${p.name}”`));
      if (a.velocity_scale != null) {
        const k = num(a.velocity_scale, 0.1, 4, 'velocity_scale');
        p.notes.forEach((n) => (n[3] = Math.round(Math.max(0.05, Math.min(1, n[3] * k)) * 100) / 100));
        did.push(k < 1 ? 'softer' : 'louder');
      }
      if (!did.length) fail('Nothing to change.');
      ctx.commit('Pattern');
      ctx.app?.select?.({ pat: pi });
      return `Pattern ${pi + 1}: ${did.join(', ')}.`;
    },
  },

  // ---- arrangement ----
  {
    name: 'place_pattern',
    title: 'Place a pattern on a track',
    description: 'Put a pattern on a track at a bar, as a clip. A clip longer than the pattern repeats it: give repeat_to_bar to fill up to that bar. The song grows to fit.', // prettier-ignore
    params: S({ track: T, pattern: P, at_bar: { type: 'integer' }, repeat_to_bar: { type: 'integer', description: 'Repeat until the end of this bar (inclusive)' } }, ['track', 'pattern', 'at_bar']), // prettier-ignore
    run: (ctx, a) => {
      const s = ctx.song;
      const r = place(s, trackIx(s, a.track), patIx(s, a.pattern), a.at_bar, a.repeat_to_bar);
      ctx.commit('Place');
      return r;
    },
  },
  {
    name: 'remove_clips',
    title: 'Remove clips',
    description: 'Remove clips from a track: all of them, or those starting in some bars.',
    params: S({ track: T, from_bar: { type: 'integer' }, to_bar: { type: 'integer', description: 'inclusive' } }, ['track']), // prettier-ignore
    run: (ctx, a) => {
      const s = ctx.song;
      const t = s.tracks[trackIx(s, a.track)];
      const from = a.from_bar != null ? (a.from_bar - 1) * SB : 0;
      const to = a.to_bar != null ? a.to_bar * SB : Infinity;
      const before = t.clips.length;
      t.clips = t.clips.filter((c) => !(c.at >= from && c.at < to));
      ctx.commit('Remove clips');
      return `Removed ${plural(before - t.clips.length, 'clip')} from “${t.name}”.`;
    },
  },
  {
    name: 'copy_bars',
    title: 'Copy bars',
    description: 'Copy everything that starts in some bars (every track) to another place, e.g. to repeat a verse.',
    params: S({ from_bar: { type: 'integer' }, bars: { type: 'integer' }, to_bar: { type: 'integer' }, times: { type: 'integer', description: 'How many copies, one after another (default 1)' } }, ['from_bar', 'bars', 'to_bar']), // prettier-ignore
    run: (ctx, a) => {
      const s = ctx.song;
      const from = (a.from_bar - 1) * SB,
        len = Math.round(num(a.bars, 1, LIMITS.bars, 'bars')) * SB,
        to = (a.to_bar - 1) * SB,
        times = Math.round(num(a.times ?? 1, 1, 64, 'times'));
      let n = 0;
      for (const t of s.tracks) {
        const src = t.clips.filter((c) => c.at >= from && c.at < from + len);
        for (let k = 0; k < times; k++)
          for (const c of src) {
            if (t.clips.length >= LIMITS.clips) fail('A track has as many clips as it can hold.');
            const at = to + k * len + (c.at - from);
            if (at >= LIMITS.bars * SB) continue;
            t.clips = t.clips.filter((x) => !(x.at === at)); // replace a clip at the same place
            t.clips.push({ at, p: c.p, len: c.len });
            n++;
          }
      }
      if (!n) fail(`Nothing starts in bars ${a.from_bar}–${a.from_bar + a.bars - 1}.`);
      fitSong(s);
      ctx.commit('Copy bars');
      return `Copied ${plural(n, 'clip')} from bars ${a.from_bar}–${a.from_bar + a.bars - 1} to bar ${a.to_bar}${times > 1 ? `, ${times} times` : ''}. The song is ${plural(s.bars, 'bar')}.`; // prettier-ignore
    },
  },
  {
    name: 'add_loop',
    title: 'Add a loop from the library',
    description:
      'Add a ready-made loop (see list_loops) on a new track, or an existing one, at a bar, repeated some times.',
    params: S({ loop: { type: 'string', description: 'Loop id, e.g. d-four, b-oct, c-pad' }, at_bar: { type: 'integer' }, times: { type: 'integer' }, track: { ...T, description: 'An existing track (optional; default a new track)' } }, ['loop']), // prettier-ignore
    run: (ctx, a) => {
      const s = ctx.song;
      const id = String(a.loop).toLowerCase();
      const l = LOOP[id] || LOOPS.find((x) => x.name.toLowerCase() === id);
      if (!l) fail(`There is no loop “${a.loop}”. Use list_loops to see them.`);
      const ti = placeLoop(s, l, a.track != null ? trackIx(s, a.track) : null, ((a.at_bar ?? 1) - 1) * SB, Math.round(num(a.times ?? 1, 1, 64, 'times'))); // prettier-ignore
      fitSong(s);
      ctx.commit('Add loop');
      return `Added “${l.name}” on track ${ti + 1} (${s.tracks[ti].name}) at bar ${a.at_bar ?? 1}${(a.times ?? 1) > 1 ? `, ${a.times} times` : ''}.`; // prettier-ignore
    },
  },
  {
    name: 'tidy_song',
    title: 'Tidy up',
    description: 'Remove patterns nothing uses, and make the song exactly as long as its clips.',
    params: S({}),
    run: (ctx) => {
      const s = ctx.song;
      const n = s.pats.length;
      prunePats(s);
      const end = songEnd(s);
      if (end) s.bars = Math.ceil(end / SB);
      ctx.commit('Tidy');
      return `Removed ${plural(n - s.pats.length, 'unused pattern')}; the song is ${plural(s.bars, 'bar')}.`;
    },
  },

  // ---- the app: playing, undo, saving (only when the editor is open) ----
  {
    name: 'play',
    title: 'Play',
    where: 'app',
    description: 'Play the song from a bar (default the start), so the person can hear it.',
    params: S({ from_bar: { type: 'integer' } }),
    run: (ctx, a) => ctx.app.play(a.from_bar ?? 1),
  },
  {
    name: 'stop',
    title: 'Stop',
    where: 'app',
    description: 'Stop playing.',
    params: S({}),
    run: (ctx) => ctx.app.stop(),
  },
  {
    name: 'undo',
    title: 'Undo',
    where: 'any',
    description: 'Undo the last change (steps times).',
    params: S({ steps: { type: 'integer' } }),
    run: (ctx, a) => ctx.undo(Math.round(num(a.steps ?? 1, 1, 50, 'steps'))),
  },
  {
    name: 'save_song',
    title: 'Save the song',
    where: 'app',
    description: 'Save the song in the browser’s song library.',
    params: S({}),
    run: (ctx) => ctx.app.save(),
  },
  {
    name: 'export_song',
    title: 'Export the song',
    where: 'app',
    description: 'Download the song as audio (wav), MIDI (mid) or a song file (song).',
    params: S({ format: { type: 'string', enum: ['wav', 'mid', 'song'] } }, ['format']),
    run: (ctx, a) => ctx.app.export(a.format),
  },
];

function presetKey(v) {
  const s = String(v ?? '')
    .toLowerCase()
    .trim();
  const k =
    PRESET_KEYS.find((k) => k.toLowerCase() === s) ||
    PRESET_KEYS.find((k) => PRESETS[k].name.toLowerCase() === s) ||
    {
      drum: 'drums808',
      'drum kit': 'drums808',
      piano: 'keys',
      'electric piano': 'keys',
      synth: 'lead',
      strings: 'pad',
    }[s] || // prettier-ignore
    PRESET_KEYS.find((k) => PRESETS[k].name.toLowerCase().includes(s));
  if (!k) fail(`There is no instrument “${v}”. Instruments: ${PRESET_LIST}.`);
  return k;
}
const vel = (v) => (v == null ? 0.8 : Math.round(num(v, 0.05, 1, 'velocity') * 100) / 100);
function place(s, ti, pi, atBar, toBar) {
  const t = s.tracks[ti];
  const p = s.pats[pi];
  const at = (Math.round(num(atBar, 1, LIMITS.bars, 'at_bar')) - 1) * SB;
  let len = p.len;
  if (toBar != null) {
    const end = Math.round(num(toBar, atBar, LIMITS.bars, 'repeat_to_bar')) * SB;
    len = Math.max(p.len, end - at);
  }
  if (t.clips.length >= LIMITS.clips) fail('That track has as many clips as it can hold.');
  // a clip there already is replaced; one that starts earlier and runs into this one is cut short
  t.clips = t.clips.filter((c) => !(c.at >= at && c.at < at + len));
  let cut = '';
  for (const c of t.clips)
    if (c.at < at && c.at + c.len > at) {
      c.len = at - c.at;
      cut = ` The clip at bar ${c.at / SB + 1} ran into it, so it now ends at bar ${Math.ceil(at / SB)}.`;
    }
  t.clips.push({ at, p: pi, len });
  t.clips.sort((a, b) => a.at - b.at);
  if (!p.drums && t.inst.kit) p.drums = true;
  fitSong(s);
  return `Placed pattern ${pi + 1} on track ${ti + 1} (${t.name}) at bar ${atBar}, playing ${len <= SB ? `bar ${at / SB + 1}` : `bars ${at / SB + 1}–${Math.ceil((at + len) / SB)}`}${len > p.len ? ' (repeating it)' : ''}.${cut}`; // prettier-ignore
}

// run a tool by name with checked arguments; always resolves to { ok, text }
export async function runTool(ctx, name, args = {}) {
  const t = TOOLS.find((x) => x.name === name);
  if (!t) return { ok: false, text: `There is no tool called ${name}.` };
  if (t.where === 'app' && !ctx.app) return { ok: false, text: `${t.title} needs the editor open in a browser.` };
  try {
    if (typeof args === 'string') args = args.trim() ? JSON.parse(args) : {};
    const text = await t.run(ctx, args || {});
    return { ok: true, text: String(text) };
  } catch (e) {
    return { ok: false, text: e instanceof ToolError ? e.message : `Something went wrong: ${e.message}` };
  }
}

// the tools as OpenAI-style function definitions (what LangChain's bindTools takes)
export const toolDefs = (forApp = true) =>
  TOOLS.filter((t) => forApp || t.where !== 'app').map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.params },
  }));

// a context on a plain song (the MCP server without a browser, tests): undo is kept here
export function songContext(song = blankSong()) {
  const hist = [JSON.stringify(song)];
  const ctx = {
    song: cleanSong(song),
    commit(label) {
      ctx.song = cleanSong(ctx.song);
      hist.push(JSON.stringify(ctx.song));
      if (hist.length > 200) hist.shift();
    },
    undo(n = 1) {
      let k = 0;
      while (k < n && hist.length > 1) (hist.pop(), k++);
      ctx.song = JSON.parse(hist[hist.length - 1]);
      return k ? `Undid ${plural(k, 'change')}.` : 'Nothing to undo.';
    },
  };
  return ctx;
}

// what a model is told about the editor before it starts
export const SYSTEM_PROMPT = `You are the assistant inside Music Editor, a music sequencer in the browser. You help people make music by calling tools that edit the song they have open. Many people using you are blind, have low vision, or cannot use a mouse, so:
- Do the work with tools rather than telling the person how to click.
- Finish the job before you answer. When asked for a song, make a complete one: drums, bass, chords or a pad, and a melody, every part filled with notes and placed across the whole song, with some variation (an intro, a different chorus or second half, a drum fill, an ending). Adding a track or an empty pattern makes no sound: a track only plays once a pattern on it has notes. Call many tools at once and keep going until it is done; there is no hurry and no limit to stop at.
- When the person asks for detail, go further: more parts (arpeggio, counter-melody, percussion), sections that differ, changes in velocity, and mixing (volume, pan, reverb).
- When you have finished, say in two to four short sentences what you made, in plain words (no tables, no markdown, no emoji): the instruments, how the song unfolds, how it sounds. Offer to play it.
- When asked what the song is like, call describe_song (and describe_pattern for detail) and explain it in words.
- If a tool says something went wrong, fix the arguments and try again.

How songs work: a song has tracks, one instrument each. Patterns hold notes; placing a pattern on a track at a bar makes a clip, and a clip longer than its pattern repeats it. 4/4 time, 16 steps a bar, bars and beats counted from 1. Notes are names with octaves (A4 is the A above middle C, C4 is middle C); drums are names (kick, snare, hat, open hat, clap…).
A good way to build a song: new_song (or set_song) → add_track for each part (drums808, then bass, keys or pad, then a lead) → create_pattern with track and repeat_to_bar for each → add_drum_pattern / add_melody / add_chords to fill every pattern → more patterns for other sections, placed with place_pattern → check_song with full: true → fix what it lists → then answer.
Bars in note tools (add_melody, add_drum_pattern, add_chords, add_notes) count from the start of the pattern, not the song: to make a variation for bars 5–8, create a new pattern placed at bar 5 and write it from bar 1. To make a second section, copy a pattern with transform_pattern copy: true, change the copy, and place it after the first.
Keep bass in octaves 1–2, chords in 3–4, melodies in 4–5. Stay in the song's key unless asked.`;

export { NOTE_NAMES };
