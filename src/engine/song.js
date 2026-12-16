// The song format, and the one place anything from outside (a file, local storage, an old Turf Riot song) is
// made safe to use.
//
//   {
//     v: 2, name, bpm, swing,        swing 0..0.5: how late every second sixteenth lands, as a share of a step
//     bars,                          length (16 steps a bar, 4/4)
//     key: { root, scale },          for the piano roll's scale highlighting and snapping
//     loop: { on, start, end },      loop region, in bars (end exclusive)
//     master: { vol, delay: { time, fb, tone }, reverb: { size, tone } },
//     tracks: [{ id, name, color, inst, vol, pan, mute, solo, send: { delay, reverb }, clips: [{ at, p, len }] }],
//     pats:   [{ id, name, color, drums, len, notes: [[step, midi, len, vel]] }],
//   }
//
// A track is one instrument (engine/synth.js; its own editable copy) and plays the patterns placed on it as clips.
// A clip starts at step `at`, plays pattern `p` and lasts `len` steps: a clip longer than its pattern repeats it.
// The same pattern can be placed many times, on any track; editing it changes every clip of it.
import { PARAMS, FILTERS, PRESETS, fromPreset } from './instruments.js';
import { WAVE_KEYS } from './synth.js';

export const SB = 16; // steps a bar
export const LIMITS = { tracks: 32, pats: 256, notes: 4096, bars: 512, clips: 1024, patLen: 256 };
export const PAT_LENS = [16, 32, 48, 64, 96, 128, 192, 256];
export const COLORS = [
  '#ff6b6b',
  '#ffa94d',
  '#ffd43b',
  '#69db7c',
  '#38d9a9',
  '#4dabf7',
  '#748ffc',
  '#da77f2',
  '#f783ac',
];
export const SCALES = {
  chromatic: { name: 'Chromatic', steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  major: { name: 'Major', steps: [0, 2, 4, 5, 7, 9, 11] },
  minor: { name: 'Minor', steps: [0, 2, 3, 5, 7, 8, 10] },
  harmonic: { name: 'Harmonic minor', steps: [0, 2, 3, 5, 7, 8, 11] },
  dorian: { name: 'Dorian', steps: [0, 2, 3, 5, 7, 9, 10] },
  phrygian: { name: 'Phrygian', steps: [0, 1, 3, 5, 7, 8, 10] },
  mixolydian: { name: 'Mixolydian', steps: [0, 2, 4, 5, 7, 9, 10] },
  pentaMinor: { name: 'Minor pentatonic', steps: [0, 3, 5, 7, 10] },
  pentaMajor: { name: 'Major pentatonic', steps: [0, 2, 4, 7, 9] },
  blues: { name: 'Blues', steps: [0, 3, 5, 6, 7, 10] },
};
export const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const noteName = (m) => NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
export const inScale = (song, m) => SCALES[song.key.scale].steps.includes((((m - song.key.root) % 12) + 12) % 12);

const num = (v, lo, hi, d) => {
  v = +v;
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
};
const int = (v, lo, hi, d) => Math.round(num(v, lo, hi, d));
const txt = (v, n, d) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').slice(0, n) : d);
const color = (v, i) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : COLORS[i % COLORS.length]);
export const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');

// a safe instrument (a preset key from an old song becomes that preset's settings)
export function cleanInst(i) {
  if (typeof i === 'string') return fromPreset(i);
  if (!i || typeof i !== 'object') return fromPreset('square');
  const out = { name: txt(i.name, 24, 'Instrument'), preset: PRESETS[i.preset] ? i.preset : null };
  if (i.kit) return { ...out, kit: true, tone: i.tone === '808' ? '808' : 'chip', vol: num(i.vol, 0, 1, 0.7) };
  out.wave = WAVE_KEYS.includes(i.wave) ? i.wave : i.wave === 'square' ? 'p50' : 'p50';
  for (const [k, p] of Object.entries(PARAMS)) out[k] = num(i[k], p.min, p.max, p.d);
  out.oct = Math.round(out.oct);
  out.uni = Math.round(out.uni);
  out.fType = FILTERS.includes(i.fType) ? i.fType : 'off';
  return out;
}

function cleanPat(p, i) {
  p = p && typeof p === 'object' ? p : {};
  const len = int(p.len, 1, LIMITS.patLen, 16);
  const notes = (Array.isArray(p.notes) ? p.notes : [])
    .filter((n) => Array.isArray(n))
    .slice(0, LIMITS.notes)
    .map((n) => [
      int(n[0], 0, len - 1, 0),
      int(n[1], 12, 120, 60),
      int(n[2], 1, LIMITS.patLen, 1),
      Math.round(num(n[3], 0.05, 1, 0.8) * 100) / 100,
    ]);
  return {
    id: typeof p.id === 'string' && /^[a-z0-9]{4,16}$/.test(p.id) ? p.id : newId(),
    name: txt(p.name, 32, 'Pattern'),
    color: color(p.color, i),
    drums: !!p.drums,
    len,
    notes,
  };
}

// a safe copy of a song from anywhere (v1 Turf Riot songs too), or null
export function cleanSong(s) {
  if (!s || typeof s !== 'object') return null;
  const pats = (Array.isArray(s.pats) ? s.pats : []).slice(0, LIMITS.pats).map(cleanPat);
  const bars = int(s.bars, 1, LIMITS.bars, 8);
  const total = bars * SB;
  const tracks = (Array.isArray(s.tracks) ? s.tracks : []).slice(0, LIMITS.tracks).map((t, i) => {
    t = t && typeof t === 'object' ? t : {};
    const send = t.send && typeof t.send === 'object' ? t.send : {};
    const inst = cleanInst(t.inst);
    return {
      id: typeof t.id === 'string' && /^[a-z0-9]{4,16}$/.test(t.id) ? t.id : newId(),
      name: txt(t.name, 24, 'Track'),
      color: color(t.color, i),
      inst,
      vol: num(t.vol, 0, 1, 0.8),
      pan: num(t.pan, -1, 1, 0),
      mute: !!t.mute,
      solo: !!t.solo,
      // old songs had a fixed echo on pads, arps and tunes: give those a little of each
      send: { delay: num(send.delay, 0, 1, 0), reverb: num(send.reverb, 0, 1, s.v === 2 ? 0 : 0.12) },
      clips: (Array.isArray(t.clips) ? t.clips : [])
        .slice(0, LIMITS.clips)
        .map((c) => {
          const p = int(c && c.p, 0, Math.max(0, pats.length - 1), 0);
          const plen = pats[p] ? pats[p].len : 16;
          return { at: int(c && c.at, 0, total - 1, 0), p, len: int(c && c.len, 1, LIMITS.bars * SB, plen) };
        })
        .filter((c) => pats.length && c.at < total),
    };
  });
  const key = s.key && typeof s.key === 'object' ? s.key : {};
  const loop = s.loop && typeof s.loop === 'object' ? s.loop : {};
  const m = s.master && typeof s.master === 'object' ? s.master : {};
  const dl = m.delay && typeof m.delay === 'object' ? m.delay : {};
  const rv = m.reverb && typeof m.reverb === 'object' ? m.reverb : {};
  const start = int(loop.start, 0, bars - 1, 0);
  return {
    v: 2,
    name: txt(s.name, 48, 'Untitled'),
    bpm: num(s.bpm, 40, 300, 128),
    swing: num(s.swing, 0, 0.5, 0),
    bars,
    key: { root: int(key.root, 0, 11, 9), scale: SCALES[key.scale] ? key.scale : 'minor' },
    loop: { on: !!loop.on, start, end: int(loop.end, start + 1, bars, bars) },
    master: {
      vol: num(m.vol, 0, 1.5, 0.8),
      delay: { time: int(dl.time, 1, 16, 3), fb: num(dl.fb, 0, 0.9, 0.4), tone: num(dl.tone, 200, 12000, 1800) },
      reverb: { size: num(rv.size, 0.3, 6, 2), tone: num(rv.tone, 0.02, 0.9, 0.2) },
    },
    tracks,
    pats,
  };
}

export const stepDur = (song) => 60 / song.bpm / 4;
export const songSeconds = (song) => song.bars * SB * stepDur(song);

export function blankSong() {
  return cleanSong({ v: 2, name: 'New song', bpm: 120, bars: 8, tracks: [], pats: [] });
}

// a new pattern in the song; returns its index
export function addPat(song, { name, drums = false, len = 16, notes = [], color } = {}) {
  const i = song.pats.length;
  song.pats.push({
    id: newId(),
    name: name || (drums ? 'Beat ' : 'Pattern ') + (i + 1),
    color: color || COLORS[i % COLORS.length],
    drums,
    len,
    notes,
  });
  return i;
}
export function addTrack(song, presetKey = 'lead', name) {
  const inst = fromPreset(presetKey);
  const i = song.tracks.length;
  song.tracks.push({
    id: newId(),
    name: name || inst.name,
    color: COLORS[(i * 2) % COLORS.length],
    inst,
    vol: 0.8,
    pan: 0,
    mute: false,
    solo: false,
    send: { delay: 0, reverb: inst.kit ? 0 : 0.15 },
    clips: [],
  });
  return i;
}
// everything the clips reach, so the song is at least that long
export function songEnd(song) {
  let e = 0;
  for (const t of song.tracks) for (const c of t.clips) e = Math.max(e, c.at + c.len);
  return e;
}
// drop patterns nothing uses and renumber the clips (keeps files small); keeps `keep` (the open pattern)
export function prunePats(song, keep = -1) {
  const used = new Set(song.tracks.flatMap((t) => t.clips.map((c) => c.p)));
  if (keep >= 0) used.add(keep);
  const map = new Map();
  const pats = [];
  song.pats.forEach((p, i) => {
    if (used.has(i)) {
      map.set(i, pats.length);
      pats.push(p);
    }
  });
  song.pats = pats;
  for (const t of song.tracks) for (const c of t.clips) c.p = map.get(c.p);
  return map;
}
