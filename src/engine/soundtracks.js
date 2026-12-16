// The match soundtracks. There are several, and they're made to be blended: all of them are at 140 bpm over the
// same 16-bar chord grid (D minor), and all of them have the same nine layers in the same order. So the music
// director can play any layer of any of them against any layer of another, and swap one track for another on
// the bar without a clash. What makes each its own: the instruments, the grooves, the tunes and the feel.
//
//   Hold the Gardens     the main theme: driving bass, a big lead
//   Night Bus            half-time and moody, a deep bass and a slow, sung lead
//   Market Street Chase  four on the floor, sixteenth-note bass, a busy string lead
//   Canal Fog            calm and wide: long pads, an echoing arp; the music between fights
//   Basement Dub         one-drop drums, organ chops off the beat, a deep bass line
//   Warehouse Piano      house: four on the floor, piano chords, an off-beat bass
//   Northern Stomp       a snare on every beat, walking bass, muted guitar and brass
//   Ancoats Grime        half-time drums, 808 bass, short bowed strings
//
// Nothing here goes above TOP, and tunes and chords use the filtered instruments in chip.js: no shrill leads.
//
// Layers (track order): pad, slow bass, hats, driving bass, drums, arp, lead, peak, boss.
export const L = { pad: 0, bassLow: 1, hats: 2, bassDrive: 3, drums: 4, arp: 5, lead: 6, peak: 7, boss: 8 };
const LAYER_NAMES = ['Pad', 'Slow bass', 'Hats', 'Driving bass', 'Drums', 'Arp', 'Lead', 'Peak', 'Boss'];

// the highest note a layer may play: anything above it comes down an octave. Tunes stop at B♭4 (466 Hz), and the
// arps lower still (E4, 330 Hz), so they sit inside the music instead of sparkling over it
export const TOP = 70;
export const TOP_ARP = 64;
const cap = (m, top) => {
  while (m > top) m -= 12;
  return m;
};
// a soundtrack song from its nine layers: [instrument, notes]
function assemble(name, parts) {
  const len = CH.length * 16;
  parts = parts.map(([inst, notes], i) => [
    inst,
    inst === 'drums' ? notes : notes.map(([st, m, l, v]) => [st, cap(m, i === L.arp ? TOP_ARP : TOP), l, v]),
  ]);
  return {
    v: 1,
    name,
    bpm: 140,
    bars: CH.length,
    pats: parts.map(([inst, notes], i) => ({ name: LAYER_NAMES[i], drums: inst === 'drums', len, notes })),
    tracks: parts.map(([inst], i) => ({
      name: LAYER_NAMES[i],
      inst,
      vol: 1,
      mute: false,
      solo: false,
      clips: [{ at: 0, p: i }],
    })),
  };
}

// D minor, 140 bpm, 16 bars: an A section and a B section
export const A_CH = ['Dm', 'Bb', 'F', 'C', 'Dm', 'Bb', 'Gm', 'A'];
export const B_CH = ['Gm', 'Dm', 'Bb', 'C', 'Gm', 'Dm', 'Bb', 'A'];
export const CHORD = {
  // root (bass, octave 3) and the triad for the pad and arps (octave 4)
  Dm: [50, [62, 65, 69]],
  Bb: [46, [58, 62, 65]],
  F: [53, [60, 65, 69]],
  C: [48, [60, 64, 67]],
  Gm: [55, [62, 67, 70]],
  A: [45, [61, 64, 69]],
};
export const CH = [...A_CH, ...B_CH];
// the tune: [bar, step, note, length]
// prettier-ignore
const LEAD = [
  [0, 0, 69, 4], [0, 4, 74, 4], [0, 8, 77, 2], [0, 10, 76, 2], [0, 12, 74, 4],
  [1, 0, 77, 6], [1, 6, 74, 2], [1, 8, 70, 4], [1, 12, 74, 4],
  [2, 0, 72, 4], [2, 4, 77, 4], [2, 8, 81, 6], [2, 14, 79, 2],
  [3, 0, 79, 8], [3, 8, 76, 4], [3, 12, 72, 4],
  [4, 0, 74, 2], [4, 2, 74, 2], [4, 4, 81, 4], [4, 8, 77, 2], [4, 10, 81, 2], [4, 12, 86, 4],
  [5, 0, 84, 4], [5, 4, 82, 4], [5, 8, 81, 4], [5, 12, 77, 4],
  [6, 0, 79, 4], [6, 4, 82, 4], [6, 8, 74, 4], [6, 12, 79, 4],
  [7, 0, 81, 6], [7, 6, 79, 2], [7, 8, 77, 2], [7, 10, 76, 2], [7, 12, 73, 4],
  [8, 0, 86, 6], [8, 6, 84, 2], [8, 8, 82, 4], [8, 12, 79, 4],
  [9, 0, 81, 6], [9, 6, 77, 2], [9, 8, 74, 8],
  [10, 0, 77, 2], [10, 2, 79, 2], [10, 4, 81, 2], [10, 6, 82, 2], [10, 8, 86, 8],
  [11, 0, 84, 6], [11, 6, 82, 2], [11, 8, 79, 4], [11, 12, 76, 4],
  [12, 0, 79, 2], [12, 2, 82, 2], [12, 4, 86, 4], [12, 8, 82, 2], [12, 10, 79, 2], [12, 12, 74, 4],
  [13, 0, 77, 4], [13, 4, 81, 4], [13, 8, 86, 6], [13, 14, 84, 2],
  [14, 0, 82, 4], [14, 4, 81, 4], [14, 8, 77, 4], [14, 12, 74, 4],
  [15, 0, 76, 4], [15, 4, 73, 4], [15, 8, 76, 2], [15, 10, 79, 2], [15, 12, 81, 4],
];
// the boss riff, two bars round and round
const BOSS = [
  [62, 62, 65, 62, 68, 62, 69, 68],
  [62, 62, 65, 62, 67, 65, 63, 61],
];

function buildGardens() {
  const pad = [],
    bassLow = [],
    hats = [],
    bassDrive = [],
    drums = [],
    arp = [],
    lead = [],
    peak = [],
    boss = [];
  CH.forEach((c, b) => {
    const [root, tri] = CHORD[c];
    const s = b * 16;
    pad.push([s, tri[0], 16, 0.7], [s, tri[2], 16, 0.55]);
    bassLow.push([s, root, 6, 0.9], [s + 8, root + 7, 6, 0.75]);
    for (let i = 0; i < 16; i += 2) hats.push([s + i, 42, 1, i % 4 === 2 ? 0.75 : 0.45]);
    const drive = [0, 0, 12, 0, 0, 0, 12, 7];
    drive.forEach((o, i) => bassDrive.push([s + i * 2, root + o, 2, i % 2 ? 0.7 : 0.95]));
    // drums: kick and snare, a busier last bar of each 8 with a tom fill
    if (b % 8 === 7) {
      drums.push([s, 36, 1, 1], [s + 4, 38, 1, 0.9], [s + 6, 36, 1, 0.8]);
      [45, 45, 48, 48, 45, 48].forEach((n, i) => drums.push([s + 8 + i, n, 1, 0.75 + i * 0.04]));
      drums.push([s + 14, 38, 1, 1], [s + 15, 38, 1, 0.8]);
    } else {
      drums.push([s, 36, 1, 1], [s + 4, 38, 1, 0.9], [s + 7, 36, 1, 0.6], [s + 8, 36, 1, 0.95], [s + 12, 38, 1, 0.9]);
      if (b % 2) drums.push([s + 14, 36, 1, 0.55]);
    }
    // picked chord tones, low and muted, off the straight 16ths so it grooves rather than trills
    const up = [tri[0], tri[1], tri[2], tri[1], tri[0], tri[2]];
    [0, 3, 6, 8, 11, 14].forEach((i, k) => arp.push([s + i, up[k] - 12, 2, i % 8 ? 0.65 : 0.85]));
    // peak: 16th hats, a crash every four bars, open hats on the off-beats
    for (let i = 0; i < 16; i++) if (i % 2) peak.push([s + i, 42, 1, 0.5]);
    for (const i of [2, 6, 10, 14]) peak.push([s + i, 46, 1, 0.55]);
    if (b % 4 === 0) peak.push([s, 49, 1, 0.9]);
    BOSS[b % 2].forEach((n, i) => boss.push([s + i * 2, n - (c === 'A' ? 1 : 0), 2, i % 2 ? 0.75 : 1]));
  });
  // two octaves below where it's written: up there the high notes were piercing
  for (const [b, st, n, len] of LEAD) lead.push([b * 16 + st, n - 24, len, 0.9]);
  return assemble('Hold the Gardens', [
    ['warm', pad],
    ['deep', bassLow],
    ['drums', hats],
    ['deep', bassDrive],
    ['drums', drums],
    ['glow', arp],
    ['organ', lead],
    ['drums', peak],
    ['growl', boss],
  ]);
}

// ---- tunes from chord tones ----
// A tune is written as chord-tone positions, so it follows the chords by itself: 0, 1, 2 are the chord's three
// notes an octave below the pad, 3, 4, 5 the pad's own. A half (1.5) is the scale note in between.
// One phrase is four bars of [step, length, position]; a tune is four phrases.
const SCALE = [2, 4, 5, 7, 9, 10, 0]; // D natural minor (pitch classes)
function tone(chord, pos) {
  const tri = CHORD[chord][1];
  const ts = [...tri.map((m) => m - 12), ...tri].sort((a, b) => a - b);
  const i = Math.floor(pos);
  if (pos === i) return ts[Math.max(0, Math.min(5, i))];
  // a passing note: the scale note between two chord tones (C♯ over the A chord)
  const lo = ts[Math.max(0, Math.min(5, i))],
    hi = ts[Math.max(0, Math.min(5, i + 1))];
  const sc = chord === 'A' ? SCALE.map((p) => (p === 0 ? 1 : p)) : SCALE;
  for (let m = lo + 1; m < hi; m++) if (sc.includes(m % 12)) return m;
  return lo;
}
function tune(phrases, order, vel = 0.85) {
  const out = [];
  CH.forEach((c, b) => {
    const bar = phrases[order[Math.floor(b / 4)]][b % 4];
    for (const [st, len, pos] of bar) out.push([b * 16 + st, tone(c, pos), len, vel]);
  });
  return out;
}
// every bar of the grid: f(root, triad, first step, bar, chord) → notes
const perBar = (f) => CH.flatMap((c, b) => f(CHORD[c][0], CHORD[c][1], b * 16, b, c));
const n = (st, m, len = 1, vel = 0.85) => [st, m, len, vel];

// ---------------------------------------------------------------- Night Bus
// prettier-ignore
const NIGHT_TUNE = [
  [[[0, 6, 2], [6, 2, 3], [8, 8, 1]], [[0, 4, 4], [4, 4, 3], [8, 8, 2]], [[0, 6, 1], [6, 2, 2], [8, 4, 3], [12, 4, 4]], [[0, 12, 2], [12, 4, 1]]],
  [[[0, 4, 3], [4, 4, 4], [8, 6, 5], [14, 2, 4]], [[0, 8, 3], [8, 4, 2], [12, 4, 1]], [[0, 4, 2], [4, 2, 1.5], [6, 2, 1], [8, 8, 0]], [[0, 6, 1], [6, 2, 2], [8, 8, 3]]],
  [[[0, 2, 4], [2, 2, 3], [4, 4, 2], [8, 8, 3]], [[0, 6, 4], [6, 2, 5], [8, 8, 4]], [[0, 4, 3], [4, 4, 2], [8, 4, 1], [12, 4, 2]], [[0, 16, 3]]],
];
function buildNightBus() {
  return assemble('Night Bus', [
    ['warm', perBar((r, t, s) => [t[0], t[1], t[2], t[1]].map((m, i) => n(s + i * 4, m, 4, 0.55)))],
    ['deep', perBar((r, t, s) => [n(s, r, 3, 0.9), n(s + 6, r, 2, 0.7), n(s + 10, r + 7, 4, 0.75)])],
    [
      'drums',
      perBar((r, t, s) => Array.from({ length: 16 }, (_, i) => n(s + i, 42, 1, [0.3, 0.16, 0.45, 0.16][i % 4]))),
    ],
    [
      'deep',
      perBar((r, t, s) =>
        [0, 3, 6, 8, 11, 14].map((i, k) => n(s + i, r + [0, 0, 12, 0, 7, 12][k], 2, k % 2 ? 0.7 : 0.95)),
      ),
    ],
    [
      'drums',
      perBar((r, t, s, b) => [
        n(s, 36, 1, 1),
        n(s + 10, 36, 1, 0.8),
        ...(b % 2 ? [n(s + 3, 36, 1, 0.5)] : []),
        n(s + 8, 38, 1, 1),
        n(s + 8, 39, 1, 0.6),
        n(s + 14, 38, 1, 0.35),
      ]),
    ],
    [
      'keys',
      perBar((r, t, s) =>
        [t[2], t[0], t[1], t[0], t[2], t[1], t[0], t[1]].map((m, i) => n(s + i * 2, m, 2, i % 2 ? 0.45 : 0.6)),
      ),
    ],
    ['reed', tune(NIGHT_TUNE, [0, 1, 2, 1], 0.8)],
    [
      'drums',
      perBar((r, t, s, b) => [
        ...[0, 4, 8, 12].map((i) => n(s + i, 46, 1, 0.4)),
        n(s + 6, 46, 1, 0.5),
        ...(b % 8 === 0 ? [n(s, 49, 1, 0.9)] : []),
        ...(b % 4 === 3 ? [n(s + 13, 48, 1, 0.7), n(s + 14, 45, 1, 0.75), n(s + 15, 45, 1, 0.8)] : []),
      ]),
    ],
    [
      'growl',
      perBar((r, t, s) => [0, 12, 1, 12, 0, 7, 6, 5].map((o, i) => n(s + i * 2, r + 12 + o, 2, i % 2 ? 0.7 : 1))),
    ],
  ]);
}

// ---------------------------------------------------------------- Market Street Chase
// prettier-ignore
const CHASE_TUNE = [
  [[[0, 2, 3], [2, 2, 3], [4, 2, 4], [6, 2, 3], [8, 4, 2], [12, 2, 1], [14, 2, 2]], [[0, 2, 3], [2, 2, 4], [4, 4, 5], [8, 2, 4], [10, 2, 3], [12, 4, 2]],
   [[0, 2, 2], [2, 2, 2], [4, 2, 3], [6, 2, 2], [8, 4, 1], [12, 4, 0]], [[0, 4, 1], [4, 2, 2], [6, 2, 3], [8, 8, 4]]],
  [[[0, 1, 5], [1, 1, 4], [2, 2, 3], [4, 2, 4], [6, 2, 5], [8, 8, 4]], [[0, 2, 3], [2, 2, 2], [4, 2, 3], [6, 2, 4], [8, 4, 3], [12, 4, 2]],
   [[0, 2, 4], [2, 2, 3], [4, 2, 2], [6, 2, 1], [8, 4, 2], [12, 4, 3]], [[0, 8, 4], [8, 2, 3], [10, 2, 2], [12, 4, 1]]],
];
function buildChase() {
  return assemble('Market Street Chase', [
    ['organ', perBar((r, t, s) => [2, 6, 10, 14].flatMap((i) => t.map((m) => n(s + i, m, 1, 0.45))))],
    ['deep', perBar((r, t, s) => [n(s, r, 8, 0.9), n(s + 8, r + 12, 4, 0.7), n(s + 12, r + 7, 4, 0.7)])],
    ['drums', perBar((r, t, s) => Array.from({ length: 8 }, (_, i) => n(s + i * 2, 42, 1, i % 2 ? 0.6 : 0.3)))],
    [
      'growl',
      perBar((r, t, s) =>
        Array.from({ length: 16 }, (_, i) => n(s + i, r + (i % 4 === 2 ? 12 : 0), 1, i % 4 ? 0.6 : 0.95)),
      ),
    ],
    [
      'drums',
      perBar((r, t, s, b) =>
        b % 8 === 7
          ? [
              ...[0, 4].map((i) => n(s + i, 36, 1, 1)),
              n(s + 4, 39, 1, 0.8),
              ...Array.from({ length: 8 }, (_, i) => n(s + 8 + i, 38, 1, 0.5 + i * 0.06)),
            ]
          : [
              ...[0, 4, 8, 12].map((i) => n(s + i, 36, 1, 1)),
              n(s + 4, 39, 1, 0.8),
              n(s + 12, 39, 1, 0.8),
              n(s + 12, 38, 1, 0.7),
            ],
      ),
    ],
    [
      'glow',
      perBar((r, t, s) => {
        const down = [t[2], t[1], t[0], t[2] - 12, t[2], t[1], t[0], t[1]];
        return down.map((m, i) => n(s + i * 2, m, 1, i % 4 ? 0.6 : 0.85));
      }),
    ],
    ['keys', tune(CHASE_TUNE, [0, 1, 0, 1], 0.9)],
    [
      'drums',
      perBar((r, t, s, b) => [
        ...[2, 6, 10, 14].map((i) => n(s + i, 46, 1, 0.55)),
        ...(b % 4 === 0 ? [n(s, 49, 1, 0.9)] : []),
        ...(b % 2 ? [n(s + 14, 48, 1, 0.6), n(s + 15, 45, 1, 0.7)] : []),
      ]),
    ],
    [
      'growl',
      perBar((r, t, s) =>
        [0, 0, 12, 0, 3, 0, 12, 1, 0, 0, 12, 0, 3, 0, 13, 12].map((o, i) =>
          n(s + i, r + 12 + o, 1, i % 4 ? 0.65 : 0.95),
        ),
      ),
    ],
  ]);
}

// ---------------------------------------------------------------- Canal Fog
// prettier-ignore
const FOG_TUNE = [
  [[[0, 16, 2]], [[0, 8, 3], [8, 8, 2]], [[0, 12, 1], [12, 4, 2]], [[0, 16, 3]]],
  [[[0, 8, 4], [8, 8, 3]], [[0, 16, 2]], [[0, 8, 1], [8, 4, 2], [12, 4, 3]], [[0, 16, 2]]],
];
function buildFog() {
  return assemble('Canal Fog', [
    ['warm', perBar((r, t, s) => [...t, t[0] - 12].map((m, i) => n(s, m, 16, 0.5 - i * 0.05)))],
    ['deep', perBar((r, t, s) => [n(s, r, 16, 0.8)])],
    [
      'drums',
      perBar((r, t, s, b) => [n(s + 4, 42, 1, 0.3), n(s + 12, 42, 1, 0.3), ...(b % 2 ? [n(s + 14, 46, 1, 0.25)] : [])]),
    ],
    ['deep', perBar((r, t, s) => [0, 7, 12, 7].map((o, i) => n(s + i * 4, r + o, 4, i ? 0.75 : 0.9)))],
    [
      'drums',
      perBar((r, t, s) => [
        n(s, 36, 1, 0.95),
        n(s + 7, 36, 1, 0.6),
        n(s + 8, 36, 1, 0.9),
        n(s + 4, 38, 1, 0.6),
        n(s + 12, 38, 1, 0.8),
        n(s + 10, 39, 1, 0.35),
      ]),
    ],
    [
      'keys',
      // a slow arp with an echo three steps behind
      perBar((r, t, s) =>
        [0, 4, 8, 12].flatMap((i, k) => {
          const m = [t[0], t[2], t[1], t[2]][k];
          return [n(s + i, m, 2, 0.55), n(s + i + 3, m, 1, 0.22)];
        }),
      ),
    ],
    ['reed', tune(FOG_TUNE, [0, 1, 0, 1], 0.7)],
    [
      'drums',
      perBar((r, t, s, b) => [
        n(s + 12, 45, 1, 0.6),
        n(s + 13, 48, 1, 0.55),
        n(s + 14, 45, 1, 0.65),
        n(s + 15, 48, 1, 0.7),
        ...(b % 4 === 0 ? [n(s, 49, 1, 0.8)] : []),
      ]),
    ],
    ['growl', perBar((r, t, s) => [n(s, r + 12, 8, 0.9), n(s + 8, r + 13, 6, 0.8), n(s + 14, r + 12, 2, 0.9)])],
  ]);
}

// ---------------------------------------------------------------- Basement Dub
// prettier-ignore
const DUB_TUNE = [
  [[[0, 3, 2], [3, 3, 3], [6, 6, 2]], [[4, 4, 3], [8, 6, 2]], [[0, 3, 1], [3, 3, 2], [6, 8, 3]], [[8, 4, 2], [12, 4, 1]]],
  [[[0, 6, 4], [6, 6, 3]], [[2, 2, 2], [4, 8, 3]], [[0, 3, 2], [3, 3, 1.5], [6, 6, 1]], [[0, 12, 2]]],
];
function buildDub() {
  return assemble('Basement Dub', [
    ['organ', perBar((r, t, s) => t.map((m) => n(s, m, 14, 0.28)))],
    ['deep', perBar((r, t, s) => [n(s, r, 5, 0.95), n(s + 6, r, 2, 0.7), n(s + 10, r + 7, 3, 0.8)])],
    ['drums', perBar((r, t, s) => [2, 6, 10, 14].flatMap((i) => [n(s + i, 42, 1, 0.65), n(s + i + 1, 42, 1, 0.25)]))],
    [
      'deep',
      perBar((r, t, s, b) =>
        (b % 2
          ? [
              [0, 0, 3],
              [3, 0, 2],
              [6, 7, 2],
              [8, 12, 3],
              [12, 7, 2],
              [14, 5, 2],
            ]
          : [
              [0, 0, 4],
              [6, 0, 2],
              [8, 7, 2],
              [11, 0, 3],
            ]
        ).map(([i, o, l]) => n(s + i, r + o, l, i % 8 ? 0.8 : 1)),
      ),
    ],
    [
      'drums', // a one-drop: the weight is on the third beat
      perBar((r, t, s, b) => [
        n(s + 8, 36, 1, 1),
        n(s + 8, 38, 1, 0.9),
        n(s, 36, 1, 0.5),
        n(s + 3, 38, 1, 0.25),
        ...(b % 4 === 3 ? [n(s + 12, 48, 1, 0.7), n(s + 13, 48, 1, 0.5), n(s + 14, 45, 1, 0.8)] : []),
      ]),
    ],
    // the skank: organ chops off the beat, with an echo
    [
      'organ',
      perBar((r, t, s) =>
        [
          [4, 0.75],
          [7, 0.3],
          [12, 0.75],
          [15, 0.3],
        ].flatMap(([i, v]) => t.map((m) => n(s + i, m, 1, v))),
      ),
    ],
    ['reed', tune(DUB_TUNE, [0, 1, 0, 1], 0.8)],
    [
      'drums',
      perBar((r, t, s, b) => [
        ...[0, 4, 12].map((i) => n(s + i, 36, 1, 0.7)),
        ...[3, 6, 11].map((i, k) => n(s + i, k % 2 ? 45 : 48, 1, 0.5)),
        ...(b % 4 === 0 ? [n(s, 49, 1, 0.7)] : []),
      ]),
    ],
    [
      'growl',
      perBar((r, t, s) => [0, 0, 1, 0, 6, 5, 1, 0].map((o, i) => n(s + i * 2, r + 12 + o, 2, i % 2 ? 0.7 : 1))),
    ],
  ]);
}

// ---------------------------------------------------------------- Warehouse Piano
// prettier-ignore
const HOUSE_TUNE = [
  [[[0, 3, 3], [3, 3, 3], [6, 4, 4], [12, 4, 3]], [[0, 3, 3], [3, 3, 2], [6, 8, 3]], [[0, 3, 2], [3, 3, 3], [6, 4, 4], [12, 4, 5]], [[0, 10, 4]]],
  [[[0, 2, 5], [3, 3, 4], [6, 6, 3]], [[0, 3, 4], [3, 3, 3], [6, 6, 2]], [[0, 3, 3], [3, 3, 2], [6, 4, 1], [12, 4, 2]], [[0, 12, 3]]],
];
function buildHouse() {
  return assemble('Warehouse Piano', [
    ['warm', perBar((r, t, s) => t.map((m) => n(s, m, 16, 0.6)))],
    ['deep', perBar((r, t, s) => [n(s, r, 4, 0.8), n(s + 6, r, 4, 0.8), n(s + 12, r, 3, 0.7)])],
    ['drums', perBar((r, t, s) => [2, 6, 10, 14].map((i) => n(s + i, 46, 1, 0.6)))],
    [
      'growl',
      perBar((r, t, s) =>
        [2, 3, 6, 7, 10, 11, 14, 15].map((i, k) => n(s + i, r + (k === 5 ? 12 : 0), 1, k % 2 ? 0.7 : 0.95)),
      ),
    ],
    [
      'drums',
      perBar((r, t, s, b) => [
        ...[0, 4, 8, 12].map((i) => n(s + i, 36, 1, 1)),
        ...[4, 12].map((i) => n(s + i, 39, 1, 0.8)),
        ...(b % 4 === 3 ? [n(s + 14, 38, 1, 0.6), n(s + 15, 38, 1, 0.7)] : []),
      ]),
    ],
    // the piano riff
    [
      'keys',
      perBar((r, t, s, b) =>
        (b % 2 ? [0, 3, 6, 8, 11, 14] : [0, 3, 6, 10, 13]).flatMap((i) =>
          t.map((m) => n(s + i, m, 2, i % 4 ? 0.5 : 0.65)),
        ),
      ),
    ],
    ['organ', tune(HOUSE_TUNE, [0, 1, 0, 1], 0.75)],
    [
      'drums',
      perBar((r, t, s, b) => [
        ...Array.from({ length: 16 }, (_, i) => n(s + i, 42, 1, i % 4 === 2 ? 0.6 : 0.35)),
        n(s + 7, 39, 1, 0.5),
        ...(b % 4 === 0 ? [n(s, 49, 1, 0.8)] : []),
      ]),
    ],
    [
      'growl',
      perBar((r, t, s) => [0, 3, 6, 8, 11, 14].map((i, k) => n(s + i, r + 12 + [0, 0, 1, 0, 6, 5][k], 2, 0.9))),
    ],
  ]);
}

// ---------------------------------------------------------------- Northern Stomp
// prettier-ignore
const STOMP_TUNE = [
  [[[0, 4, 2], [4, 2, 3], [6, 4, 4], [12, 4, 3]], [[0, 4, 3], [4, 2, 2], [6, 6, 1]], [[0, 4, 2], [4, 2, 3], [6, 4, 4], [12, 4, 5]], [[0, 4, 4], [4, 8, 3]]],
  [[[0, 2, 4], [2, 2, 4], [4, 4, 5], [8, 6, 4]], [[0, 2, 3], [2, 2, 3], [4, 4, 4], [8, 6, 3]], [[0, 4, 3], [4, 4, 2], [8, 8, 1]], [[0, 4, 1], [4, 4, 2], [8, 6, 3]]],
];
function buildStomp() {
  return assemble('Northern Stomp', [
    ['strings', perBar((r, t, s) => [n(s, t[0], 16, 0.4), n(s, t[2], 16, 0.4)])],
    ['deep', perBar((r, t, s) => [0, 7, 12, 7].map((o, i) => n(s + i * 4, r + o, 3, i ? 0.75 : 0.95)))],
    ['drums', perBar((r, t, s) => Array.from({ length: 8 }, (_, i) => n(s + i * 2, 42, 1, i % 2 ? 0.4 : 0.6)))],
    [
      'deep',
      perBar((r, t, s) =>
        [
          [0, 0],
          [3, 0],
          [4, 0],
          [6, 7],
          [8, 12],
          [10, 7],
          [12, 5],
          [14, 7],
        ].map(([i, o]) => n(s + i, r + o, 2, i % 4 ? 0.75 : 1)),
      ),
    ],
    [
      'drums', // a snare on every beat
      perBar((r, t, s, b) => [
        ...[0, 4, 8, 12].map((i) => n(s + i, 38, 1, i % 8 ? 0.85 : 0.55)),
        ...[0, 6, 8].map((i) => n(s + i, 36, 1, 0.95)),
        ...(b % 4 === 3 ? [n(s + 13, 48, 1, 0.7), n(s + 14, 48, 1, 0.75), n(s + 15, 45, 1, 0.8)] : []),
      ]),
    ],
    [
      'mute',
      perBar((r, t, s) => [2, 4, 7, 10, 12, 15].flatMap((i) => t.map((m) => n(s + i, m, 1, i % 4 ? 0.5 : 0.75)))),
    ],
    ['brass', tune(STOMP_TUNE, [0, 1, 0, 1], 0.8)],
    [
      'drums',
      perBar((r, t, s, b) => [
        ...[4, 12].map((i) => n(s + i, 39, 1, 0.8)),
        ...[2, 6, 10, 14].map((i) => n(s + i, 46, 1, 0.45)),
        ...(b % 4 === 0 ? [n(s, 49, 1, 0.8)] : []),
      ]),
    ],
    [
      'brass',
      perBar((r, t, s) =>
        [
          [0, 0, 3],
          [4, 0, 2],
          [6, 1, 4],
          [12, 6, 2],
          [14, 5, 2],
        ].map(([i, o, l]) => n(s + i, r + 12 + o, l, 0.9)),
      ),
    ],
  ]);
}

// ---------------------------------------------------------------- Ancoats Grime
// prettier-ignore
const GRIME_TUNE = [
  [[[0, 8, 2], [8, 3, 3], [11, 5, 2]], [[0, 12, 1]], [[0, 8, 2], [8, 3, 3], [11, 5, 4]], [[0, 12, 3]]],
  [[[0, 6, 4], [6, 6, 3], [12, 4, 2]], [[0, 12, 3]], [[0, 6, 3], [6, 6, 2], [12, 4, 1]], [[0, 14, 2]]],
];
function buildGrime() {
  return assemble('Ancoats Grime', [
    ['warm', perBar((r, t, s) => [n(s, t[0], 16, 0.7), n(s, t[1], 16, 0.55)])],
    ['boom', perBar((r, t, s) => [n(s, r, 10, 0.85), n(s + 12, r, 3, 0.6)])],
    [
      'drums',
      perBar((r, t, s, b) =>
        [0, 3, 6, 8, 11, 14, ...(b % 2 ? [15] : [])].map((i) => n(s + i, 42, 1, i % 8 ? 0.45 : 0.65)),
      ),
    ],
    [
      'boom',
      perBar((r, t, s, b) =>
        [
          [0, 0, 3],
          [3, 0, 3],
          [6, b % 2 ? 12 : 7, 2],
          [10, 0, 4],
          [14, 0, 2],
        ].map(([i, o, l]) => n(s + i, r + o, l, i ? 0.8 : 1)),
      ),
    ],
    [
      'drums',
      perBar((r, t, s, b) => [
        ...[0, 6, 10].map((i) => n(s + i, 36, 1, i ? 0.8 : 1)),
        n(s + 8, 38, 1, 1),
        n(s + 8, 39, 1, 0.6),
        ...(b % 2 ? [n(s + 3, 36, 1, 0.6), n(s + 14, 38, 1, 0.45)] : []),
      ]),
    ],
    // short bowed strings, round and round
    [
      'strings',
      perBar((r, t, s) =>
        [
          [0, 0],
          [3, 0],
          [6, 1],
          [8, 2],
          [11, 1],
          [14, 0],
        ].map(([i, k]) => n(s + i, t[k], 2, i % 8 ? 0.65 : 0.9)),
      ),
    ],
    ['strings', tune(GRIME_TUNE, [0, 1, 0, 1], 0.85)],
    [
      'drums',
      perBar((r, t, s, b) => [
        ...[4, 12].map((i) => n(s + i, 39, 1, 0.6)),
        ...[2, 5, 7, 13].map((i, k) => n(s + i, k % 2 ? 45 : 48, 1, 0.55)),
        ...(b % 4 === 0 ? [n(s, 49, 1, 0.8)] : []),
      ]),
    ],
    [
      'growl',
      perBar((r, t, s) =>
        [
          [0, 0, 4],
          [6, 0, 2],
          [8, 1, 4],
          [12, 6, 4],
        ].map(([i, o, l]) => n(s + i, r + 12 + o, l, 1)),
      ),
    ],
  ]);
}

// The first four are the originals. `added` ones are made to play along with them: the director pairs one of
// each by default (music.js).
export const SOUNDTRACKS = [
  { id: 'gardens', song: buildGardens() },
  { id: 'nightbus', song: buildNightBus() },
  { id: 'chase', song: buildChase() },
  { id: 'fog', song: buildFog() },
  { id: 'dub', added: true, song: buildDub() },
  { id: 'house', added: true, song: buildHouse() },
  { id: 'stomp', added: true, song: buildStomp() },
  { id: 'grime', added: true, song: buildGrime() },
];
export const TRACK = Object.fromEntries(SOUNDTRACKS.map((t, i) => [t.id, i]));
