// Songs to open and learn from: Turf Riot's match soundtracks (all 140 bpm, D minor, nine layers each) and a
// short starter built from the loop library.
import { SOUNDTRACKS } from './soundtracks.js';
import { LOOP } from './loops.js';
import { cleanSong, addPat, addTrack, SB } from './song.js';

const NAMES = {
  gardens: 'Hold the Gardens',
  nightbus: 'Night Bus',
  chase: 'Market Street Chase',
  fog: 'Canal Fog',
  dub: 'Basement Dub',
  house: 'Warehouse Piano',
  stomp: 'Northern Stomp',
  grime: 'Ancoats Grime',
};
// the game fades these layers in and out with the action; here the "boss" layer starts muted
function soundtrack(t) {
  const s = cleanSong(t.song);
  s.key = { root: 2, scale: 'minor' };
  s.tracks.forEach((tr, i) => {
    tr.vol = 0.8;
    if (i === 8) tr.mute = true;
    // pads, arps and tunes had the game's echo and reverb
    if ([0, 5, 6].includes(i)) tr.send = { delay: 0.25, reverb: 0.3 };
  });
  return s;
}

// a loop from the library placed on a new track (or an existing one) at step `at`, `times` times
export function placeLoop(song, loop, ti, at, times = 1) {
  if (ti == null) {
    ti = addTrack(song, loop.inst, loop.name);
  }
  let p = song.pats.findIndex((x) => x.name === loop.name && x.len === loop.len);
  if (p < 0)
    p = addPat(song, {
      name: loop.name,
      drums: loop.drums,
      len: loop.len,
      notes: loop.notes.map((n) => [...n]),
      color: song.tracks[ti].color,
    });
  song.tracks[ti].clips.push({ at, p, len: loop.len * times });
  return ti;
}

export function starterSong() {
  const s = cleanSong({ v: 2, name: 'Starter', bpm: 128, bars: 8, tracks: [], pats: [] });
  s.key = { root: 9, scale: 'minor' };
  const d = placeLoop(s, LOOP['d-break'], null, 0, 7);
  placeLoop(s, LOOP['d-fill'], d, 7 * SB);
  const b = placeLoop(s, LOOP['b-oct'], null, 0, Math.ceil((8 * SB) / LOOP['b-oct'].len));
  s.tracks[b].clips[0].len = 8 * SB;
  const l = placeLoop(s, LOOP['l-fanfare'], null, 4 * SB);
  s.tracks[l].send = { delay: 0.3, reverb: 0.25 };
  return cleanSong(s);
}

export const DEMOS = [
  { id: 'starter', name: 'Starter (loops)', make: starterSong },
  ...SOUNDTRACKS.map((t) => ({
    id: t.id,
    name: NAMES[t.id] || t.id,
    make: () => ({ ...soundtrack(t), name: NAMES[t.id] || t.id }),
  })),
];
