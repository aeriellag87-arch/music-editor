// Songs as files:
//   song file    .song.json: everything, opens again here on any device
//   Turf Riot    .turfsong.json: the game's own song format (its studio and kill themes), as near as it allows
//   audio        WAV, rendered offline with the same synth and mixer you hear
//   MIDI         .mid out (for a DAW or another tracker), and in: any type 0 or 1 MIDI file becomes a song
import { PRESETS } from './instruments.js';
import { SB, cleanSong, addPat, addTrack, COLORS, songEnd } from './song.js';
import { renderSong } from './player.js';

export const SONG_EXT = '.song.json';
export const TURF_EXT = '.turfsong.json';
const FORMAT = 'music-editor-song';
const TURF = 'turf-riot-song';

// a file name from a song name: "My Theme!" → "my-theme"
export const fileBase = (name) =>
  (
    String(name || 'song')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'song'
  ).slice(0, 40);

export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ---------- song files ---------- */
export function songFile(song) {
  return new Blob(
    [JSON.stringify({ format: FORMAT, v: 2, exported: new Date().toISOString(), song: cleanSong(song) })],
    {
      type: 'application/json',
    },
  );
}
// a song from a file's text: ours, a Turf Riot song, or a bare song object. Throws a message to show.
export function readSongText(text) {
  if (text.length > 20e6) throw new Error('That file is too big to be a song.');
  let j;
  try {
    j = JSON.parse(text);
  } catch (e) {
    throw new Error("That file isn't a song.");
  }
  const raw = j && (j.format === FORMAT || j.format === TURF) ? j.song : j;
  const c = raw && typeof raw === 'object' ? cleanSong(raw) : null;
  if (!c || (!c.tracks.length && !c.pats.length)) throw new Error("That file isn't a song (or it's empty).");
  return c;
}

// The game's format: 8 tracks, 48 loops of 16/32/48/64 steps, 64 bars, an instrument by name, clips the length
// of their loop. Longer clips become several; instruments become the nearest of the game's.
const TURF_INST = new Set([
  'lead', 'square', 'thin', 'pluck', 'arp', 'pad', 'bass', 'sub', 'saw', 'zap', 'keys', 'organ', 'warm',
  'strings', 'brass', 'reed', 'glow', 'mute', 'deep', 'growl', 'boom', 'drums',
]); // prettier-ignore
const TURF_NEAR = {
  duo: 'lead',
  noise: 'zap',
  wide: 'strings',
  bell: 'keys',
  flute: 'reed',
  sweep: 'saw',
  acid: 'growl',
  drums808: 'drums',
};
export function turfSong(song) {
  const S = cleanSong(song);
  const pats = [];
  const map = new Map();
  const patFor = (i) => {
    if (map.has(i)) return map.get(i);
    const p = S.pats[i];
    const len = [16, 32, 48, 64].find((l) => l >= Math.min(64, p.len)) || 64;
    const notes = p.notes.filter((n) => n[0] < len).slice(0, 256).map((n) => [n[0], Math.min(108, Math.max(24, n[1])), Math.min(64, n[2]), n[3]]); // prettier-ignore
    if (pats.length >= 48) return -1;
    pats.push({ name: p.name.slice(0, 24), drums: p.drums, len, notes });
    map.set(i, pats.length - 1);
    return pats.length - 1;
  };
  const bars = Math.min(64, S.bars);
  const tracks = S.tracks.slice(0, 8).map((t) => {
    const k = t.inst.kit
      ? 'drums'
      : TURF_INST.has(t.inst.preset)
        ? t.inst.preset
        : TURF_NEAR[t.inst.preset] || 'square';
    const clips = [];
    for (const c of t.clips) {
      const p = patFor(c.p);
      if (p < 0) continue;
      for (let o = 0; o < c.len && clips.length < 128; o += S.pats[c.p].len)
        if (c.at + o < bars * SB) clips.push({ at: c.at + o, p });
    }
    return { name: t.name.slice(0, 20), inst: k, vol: t.vol, mute: t.mute, solo: t.solo, clips };
  });
  const out = {
    v: 1,
    name: S.name.slice(0, 40),
    bpm: Math.round(Math.min(220, Math.max(60, S.bpm))),
    bars,
    tracks,
    pats,
  };
  return new Blob([JSON.stringify({ format: TURF, v: 1, exported: new Date().toISOString(), song: out }, null, 1)], {
    type: 'application/json',
  });
}

/* ---------- audio ---------- */
export async function songWav(song, opts = {}) {
  const buf = await renderSong(cleanSong(song), opts);
  return wavBlob(buf);
}
export function wavBlob(buf) {
  const L = buf.getChannelData(0),
    R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L,
    sr = buf.sampleRate;
  // bring the loudest moment up (or down) to just under full scale
  let pk = 0;
  for (let i = 0; i < L.length; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
  const k = pk > 0.001 ? 0.89 / pk : 1;
  const n = L.length,
    dv = new DataView(new ArrayBuffer(44 + n * 4));
  const str = (o, s) => [...s].forEach((ch, i) => dv.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF');
  dv.setUint32(4, 36 + n * 4, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); // PCM
  dv.setUint16(22, 2, true); // stereo
  dv.setUint32(24, sr, true);
  dv.setUint32(28, sr * 4, true);
  dv.setUint16(32, 4, true);
  dv.setUint16(34, 16, true);
  str(36, 'data');
  dv.setUint32(40, n * 4, true);
  for (let i = 0, o = 44; i < n; i++, o += 4) {
    dv.setInt16(o, Math.max(-1, Math.min(1, L[i] * k)) * 32767, true);
    dv.setInt16(o + 2, Math.max(-1, Math.min(1, R[i] * k)) * 32767, true);
  }
  return new Blob([dv.buffer], { type: 'audio/wav' });
}

/* ---------- MIDI out ---------- */
// the nearest General MIDI sound to each preset
// prettier-ignore
const GM = {
  lead: 80, square: 80, thin: 80, pluck: 45, arp: 81, pad: 89, bass: 38, sub: 38, saw: 81, zap: 98, duo: 80,
  noise: 122, keys: 4, organ: 16, warm: 89, strings: 48, wide: 49, brass: 61, reed: 22, mute: 28, glow: 81,
  bell: 14, flute: 73, sweep: 90, deep: 38, growl: 39, boom: 39, acid: 38,
};
const PPQ = 96,
  TPS = PPQ / 4; // ticks a step (a sixteenth)
function vlq(n) {
  const b = [n & 0x7f];
  while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80);
  return b;
}
function chunk(id, bytes) {
  const n = bytes.length;
  return [
    ...[...id].map((c) => c.charCodeAt(0)),
    (n >>> 24) & 255,
    (n >>> 16) & 255,
    (n >>> 8) & 255,
    n & 255,
    ...bytes,
  ];
}
const metaText = (type, s) => {
  const b = [...new TextEncoder().encode(s)].slice(0, 120);
  return [0xff, type, ...vlq(b.length), ...b];
};
function trackBytes(events) {
  // events: [tick, order, bytes]; note-offs before note-ons at the same tick
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  let last = 0;
  for (const [t, , bytes] of events) {
    out.push(...vlq(t - last), ...bytes);
    last = t;
  }
  out.push(0, 0xff, 0x2f, 0);
  return chunk('MTrk', out);
}
export function songMidi(song) {
  const S = cleanSong(song),
    total = S.bars * SB;
  const solo = S.tracks.some((t) => t.solo);
  const usPerQ = Math.round(60000000 / S.bpm);
  const tracks = [
    trackBytes([
      [0, 0, metaText(3, S.name)],
      [0, 0, [0xff, 0x51, 3, (usPerQ >> 16) & 255, (usPerQ >> 8) & 255, usPerQ & 255]],
      [0, 0, [0xff, 0x58, 4, 4, 2, 24, 8]],
    ]),
  ];
  let ch = 0;
  S.tracks.forEach((t) => {
    if ((solo ? !t.solo : t.mute) || t.vol <= 0) return;
    const drums = !!t.inst.kit,
      c = drums ? 9 : ((k) => (k >= 9 ? k + 1 : k))(ch++ % 15); // channel 10 is the drums'
    const shift = drums ? 0 : 12 * (t.inst.oct || 0),
      vol = Math.round(Math.max(0, Math.min(1, t.vol)) * 127),
      pan = Math.round((t.pan + 1) * 63.5);
    const ev = [
      [0, 0, metaText(3, t.name)],
      [0, 0, [0xb0 | c, 7, vol]],
      [0, 0, [0xb0 | c, 10, Math.min(127, pan)]],
    ];
    if (!drums) ev.push([0, 0, [0xc0 | c, GM[t.inst.preset] ?? 80]]);
    for (const cl of t.clips) {
      const p = S.pats[cl.p];
      if (!p) continue;
      for (let o = 0; o < cl.len; o += p.len)
        for (const [st, m, l, vel] of p.notes) {
          const rel = o + st,
            at = cl.at + rel;
          if (rel >= cl.len || at >= total) continue;
          const key = Math.max(0, Math.min(127, m + shift)),
            v = Math.max(1, Math.min(127, Math.round(vel * 127))),
            end = Math.min(total, at + (drums ? 1 : Math.min(l, cl.len - rel)));
          ev.push([at * TPS, 1, [0x90 | c, key, v]]);
          ev.push([end * TPS - (drums ? TPS / 2 : 1), 0, [0x80 | c, key, 0]]);
        }
    }
    tracks.push(trackBytes(ev));
  });
  const head = chunk('MThd', [0, 1, 0, tracks.length, (PPQ >> 8) & 255, PPQ & 255]);
  return new Blob([new Uint8Array([...head, ...tracks.flat()])], { type: 'audio/midi' });
}

/* ---------- MIDI in ---------- */
// GM program → the nearest preset here
function presetForProgram(p) {
  if (p < 8) return 'keys';
  if (p < 16) return 'bell';
  if (p < 24) return 'organ';
  if (p < 32) return 'mute';
  if (p < 40) return 'deep';
  if (p < 48) return 'strings';
  if (p < 56) return 'wide';
  if (p < 64) return 'brass';
  if (p < 72) return 'reed';
  if (p < 80) return 'flute';
  if (p < 88) return 'lead';
  if (p < 96) return 'warm';
  if (p < 104) return 'sweep';
  return 'square';
}
// Reads a Standard MIDI File into a song: one track per MIDI channel in use (drums on channel 10), notes put on
// the sixteenth-note grid, chopped into patterns of `barsPerPat` bars (repeated bars share one pattern).
export function readMidi(bytes, name = 'Imported MIDI', { barsPerPat = 4 } = {}) {
  const d = new Uint8Array(bytes);
  let pos = 0;
  const u32 = () => ((d[pos++] << 24) | (d[pos++] << 16) | (d[pos++] << 8) | d[pos++]) >>> 0;
  const u16 = () => (d[pos++] << 8) | d[pos++];
  const str4 = () => String.fromCharCode(d[pos++], d[pos++], d[pos++], d[pos++]);
  const vl = () => {
    let v = 0,
      b;
    do {
      b = d[pos++];
      v = (v << 7) | (b & 0x7f);
    } while (b & 0x80 && pos < d.length);
    return v;
  };
  if (d.length < 14 || str4() !== 'MThd') throw new Error("That isn't a MIDI file.");
  const hlen = u32();
  u16(); // format
  const ntr = u16();
  const div = u16();
  pos = 8 + hlen;
  if (div & 0x8000) throw new Error('MIDI files timed in SMPTE frames are not supported.');
  const tps = div / 4; // ticks a sixteenth
  let bpm = 120,
    title = '';
  const chans = new Map(); // channel → { notes: [[tick, key, lenTicks, vel]], prog, name }
  for (let tr = 0; tr < ntr && pos < d.length; tr++) {
    if (str4() !== 'MTrk') break;
    const end = pos + u32() + 0;
    let tick = 0,
      run = 0,
      trName = '';
    const open = new Map(); // ch*128+key → [tick, vel]
    while (pos < end) {
      tick += vl();
      let st = d[pos];
      if (st & 0x80) pos++;
      else st = run;
      if (st === 0xff) {
        const type = d[pos++],
          len = vl();
        const data = d.subarray(pos, pos + len);
        if (type === 0x51 && len === 3) bpm = 60000000 / ((data[0] << 16) | (data[1] << 8) | data[2]);
        if (type === 0x03) {
          const s = new TextDecoder().decode(data).trim();
          if (tr === 0 && !title) title = s;
          trName = s;
        }
        pos += len;
        continue;
      }
      if (st === 0xf0 || st === 0xf7) {
        pos += vl();
        continue;
      }
      run = st;
      const kind = st & 0xf0,
        ch = st & 15;
      const a = d[pos++],
        b = kind === 0xc0 || kind === 0xd0 ? 0 : d[pos++];
      const C = chans.get(ch) || { notes: [], prog: 0, name: '' };
      chans.set(ch, C);
      if (trName && !C.name) C.name = trName;
      if (kind === 0xc0) C.prog = a;
      else if (kind === 0x90 && b > 0) open.set(ch * 128 + a, [tick, b]);
      else if (kind === 0x80 || (kind === 0x90 && b === 0)) {
        const o = open.get(ch * 128 + a);
        if (o) {
          C.notes.push([o[0], a, tick - o[0], o[1] / 127]);
          open.delete(ch * 128 + a);
        }
      }
    }
    pos = end;
  }
  const used = [...chans.entries()].filter(([, c]) => c.notes.length).slice(0, 16);
  if (!used.length) throw new Error('That MIDI file has no notes in it.');
  let last = 0;
  for (const [, c] of used) for (const n of c.notes) last = Math.max(last, Math.round(n[0] / tps) + 1);
  const bars = Math.min(512, Math.max(1, Math.ceil(last / SB)));
  const song = cleanSong({
    v: 2,
    name: (title || name).slice(0, 48),
    bpm: Math.round(bpm),
    bars,
    tracks: [],
    pats: [],
  });
  const patLen = barsPerPat * SB;
  for (const [ch, c] of used) {
    const drums = ch === 9;
    const ti = addTrack(
      song,
      drums ? 'drums' : presetForProgram(c.prog),
      c.name || (drums ? 'Drums' : 'Channel ' + (ch + 1)),
    );
    const t = song.tracks[ti];
    t.inst.oct = 0; // MIDI notes are already where they should sound
    const byChunk = new Map();
    for (const [tk, key, lt, vel] of c.notes) {
      const s = Math.round(tk / tps);
      if (s >= bars * SB) continue;
      const k = Math.floor(s / patLen);
      if (!byChunk.has(k)) byChunk.set(k, []);
      byChunk
        .get(k)
        .push([
          s - k * patLen,
          Math.min(120, Math.max(12, key)),
          drums ? 1 : Math.max(1, Math.round(lt / tps)),
          Math.round(vel * 100) / 100,
        ]);
    }
    const seen = new Map(); // identical chunks share a pattern
    for (const [k, notes] of [...byChunk.entries()].sort((a, b) => a[0] - b[0])) {
      notes.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const sig = JSON.stringify(notes);
      let p = seen.get(sig);
      if (p === undefined) {
        p = addPat(song, { name: `${t.name} ${seen.size + 1}`, drums, len: patLen, notes, color: t.color });
        seen.set(sig, p);
      }
      t.clips.push({ at: k * patLen, p, len: Math.min(patLen, bars * SB - k * patLen) });
    }
  }
  song.bars = Math.max(song.bars, Math.ceil(songEnd(song) / SB));
  void COLORS;
  void PRESETS;
  return song;
}
