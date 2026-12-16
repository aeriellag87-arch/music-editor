// The music studio's loop library: short original loops, sorted by what they're for, all in A minor at
// any tempo, so anything placed next to anything else fits. Chord loops follow Am – F – C – G, one bar each.
//
// A loop here has the song format's pattern shape ({ name, drums, len, notes: [[step, midi, len, vel]] }, see
// song.js) plus the instrument it suits and its group. Placing one in a song copies it into the song.

// Am F C G: bass root, and the chord (three notes, around middle C)
const PROG = [
  [57, [57, 60, 64]],
  [53, [57, 60, 65]],
  [48, [55, 60, 64]],
  [55, [55, 59, 62]],
];
const K = 36,
  SN = 38,
  CL = 39,
  HH = 42,
  OH = 46,
  TL = 45,
  TH = 48,
  CR = 49;

const n = (st, m, l = 1, v = 0.85) => [st, m, l, v];
const hits = (drum, steps, v = 0.9) => steps.map((s) => n(s, drum, 1, v));
const each = (len, f) => {
  const out = [];
  for (let s = 0; s < len; s++) {
    const r = f(s);
    if (r) out.push(...(Array.isArray(r[0]) ? r : [r]));
  }
  return out;
};
const over4 = (f) => PROG.flatMap(([root, tri], b) => f(root, tri, b * 16));

export const LOOP_GROUPS = [
  { k: 'drums', name: 'Drums' },
  { k: 'bass', name: 'Bass' },
  { k: 'chords', name: 'Chords' },
  { k: 'arps', name: 'Arps' },
  { k: 'leads', name: 'Leads' },
  { k: 'fx', name: 'FX' },
];

const L = (id, g, name, inst, len, notes) => ({ id, g, name, inst, drums: inst === 'drums', len, notes });

export const LOOPS = [
  // ---- drums (one bar unless it says) ----
  L('d-four', 'drums', 'Four on the floor', 'drums', 16, [
    ...hits(K, [0, 4, 8, 12], 1),
    ...hits(CL, [4, 12], 0.8),
    ...hits(HH, [2, 6, 10, 14], 0.6),
  ]),
  L('d-break', 'drums', 'Breakbeat', 'drums', 16, [
    ...hits(K, [0, 10], 1),
    n(7, K, 1, 0.6),
    ...hits(SN, [4, 12], 0.95),
    n(15, SN, 1, 0.45),
    ...each(16, (s) => s % 2 === 0 && n(s, HH, 1, s % 4 ? 0.45 : 0.65)),
  ]),
  L('d-half', 'drums', 'Half time', 'drums', 16, [
    n(0, K, 1, 1),
    n(11, K, 1, 0.7),
    n(8, SN, 1, 1),
    ...each(16, (s) => s % 2 === 0 && n(s, HH, 1, 0.5)),
  ]),
  L('d-march', 'drums', 'Riot march', 'drums', 16, [
    ...hits(K, [0, 8], 1),
    ...[0, 3, 4, 6, 8, 11, 12, 13, 14].map((s, i) => n(s, SN, 1, i % 3 === 0 ? 0.95 : 0.55)),
  ]),
  L('d-gallop', 'drums', 'Gallop', 'drums', 16, [
    ...hits(K, [0, 3, 4, 8, 11, 12], 0.95),
    ...hits(SN, [4, 12], 0.9),
    ...hits(OH, [2, 10], 0.5),
  ]),
  L(
    'd-hat8',
    'drums',
    'Hats: eighths',
    'drums',
    16,
    each(16, (s) => s % 2 === 0 && n(s, HH, 1, s % 4 ? 0.45 : 0.7)),
  ),
  L('d-hat16', 'drums', 'Hats: sixteenths', 'drums', 16, [
    ...each(16, (s) => n(s, HH, 1, s % 4 === 0 ? 0.65 : 0.38)),
    ...hits(OH, [6, 14], 0.5),
  ]),
  L('d-fill', 'drums', 'Tom fill', 'drums', 16, [
    n(0, K, 1, 1),
    n(4, SN, 1, 0.9),
    ...[TH, TH, TH, TL, TL, TL, TL].map((d, i) => n(8 + i, d, 1, 0.7 + i * 0.04)),
    n(15, SN, 1, 1),
  ]),
  L('d-crash', 'drums', 'Crash + kick', 'drums', 16, [n(0, CR, 1, 1), n(0, K, 1, 1)]),
  L('d-busy', 'drums', 'Full kit (2 bars)', 'drums', 32, [
    ...each(32, (s) => s % 2 === 1 && n(s, HH, 1, 0.45)),
    ...hits(K, [0, 6, 10, 16, 22, 26, 27], 1),
    ...hits(SN, [4, 12, 20, 28], 0.95),
    n(30, SN, 1, 0.6),
    n(31, SN, 1, 0.8),
    n(0, CR, 1, 0.8),
  ]),

  // ---- bass (four bars over Am F C G, unless it says) ----
  L(
    'b-root',
    'bass',
    'Root eighths',
    'bass',
    64,
    over4((r, t, s) => each(8, (i) => n(s + i * 2, r, 2, i % 2 ? 0.75 : 0.95))),
  ),
  L(
    'b-oct',
    'bass',
    'Octave bounce',
    'bass',
    64,
    over4((r, t, s) => each(8, (i) => n(s + i * 2, r + (i % 2 ? 12 : 0), 2, 0.9))),
  ),
  L(
    'b-gallop',
    'bass',
    'Gallop',
    'bass',
    64,
    over4((r, t, s) => [0, 3, 4, 8, 11, 12].map((i) => n(s + i, r, i % 4 ? 1 : 2, i % 4 ? 0.7 : 0.95))),
  ),
  L(
    'b-long',
    'bass',
    'Long roots',
    'bass',
    64,
    over4((r, t, s) => [n(s, r, 12, 0.9), n(s + 12, r + 7, 4, 0.7)]),
  ),
  L(
    'b-walk',
    'bass',
    'Walking',
    'bass',
    64,
    over4((r, t, s, b) => [0, 4, 8, 12].map((i, k) => n(s + i, [r, r + 3, r + 7, r + 5][k], 4, 0.85))),
  ),
  L(
    'b-stab',
    'bass',
    'Stabs on A (1 bar)',
    'sub',
    16,
    [0, 3, 6, 10, 12].map((i) => n(i, 57, 2, 0.9)),
  ),

  // ---- chords ----
  L(
    'c-pad',
    'chords',
    'Pad: Am F C G',
    'pad',
    64,
    over4((r, t, s) => t.map((m, i) => n(s, m, 16, 0.7 - i * 0.05))),
  ),
  L(
    'c-stab',
    'chords',
    'Stabs: Am F C G',
    'square',
    64,
    over4((r, t, s) => [0, 3, 6, 10].flatMap((i) => t.map((m) => n(s + i, m, 2, 0.6)))),
  ),
  L(
    'c-off',
    'chords',
    'Off-beats: Am F C G',
    'pluck',
    64,
    over4((r, t, s) => [2, 6, 10, 14].flatMap((i) => t.map((m) => n(s + i, m + 12, 1, 0.6)))),
  ),
  L(
    'c-power',
    'chords',
    'Power hits (1 bar)',
    'saw',
    16,
    [0, 6, 12].flatMap((i) => [n(i, 57, 3, 0.8), n(i, 64, 3, 0.7)]),
  ),

  // ---- arps ----
  L(
    'a-climb',
    'arps',
    'Climb: Am F C G',
    'arp',
    64,
    over4((r, t, s) => {
      const up = [t[0], t[1], t[2], t[0] + 12, t[1] + 12, t[2] + 12, t[1] + 12, t[0] + 12];
      return each(16, (i) => n(s + i, up[i % 8] + 12, 1, i % 4 ? 0.55 : 0.8));
    }),
  ),
  L(
    'a-bounce',
    'arps',
    'Bounce: Am F C G',
    'arp',
    64,
    over4((r, t, s) => each(16, (i) => n(s + i, [t[0], t[2], t[1], t[2]][i % 4] + 12, 1, i % 4 ? 0.5 : 0.75))),
  ),
  L(
    'a-trill',
    'arps',
    'Trill on A (1 bar)',
    'thin',
    16,
    each(16, (i) => n(i, i % 2 ? 72 : 69, 1, 0.6)),
  ),
  L(
    'a-run',
    'arps',
    'Scale run (1 bar)',
    'arp',
    16,
    [69, 71, 72, 74, 76, 77, 79, 81, 79, 77, 76, 74, 72, 71, 69, 64].map((m, i) => n(i, m, 1, 0.7)),
  ),

  // ---- leads (two-bar phrases make good kill themes) ----
  L('l-call', 'leads', 'Call (2 bars)', 'lead', 32, [
    n(0, 69, 2),
    n(2, 72, 2),
    n(4, 76, 4),
    n(8, 74, 2),
    n(10, 72, 2),
    n(12, 71, 4),
    n(16, 72, 2),
    n(18, 74, 2),
    n(20, 76, 6),
    n(26, 79, 2),
    n(28, 76, 4),
  ]),
  L('l-answer', 'leads', 'Answer (2 bars)', 'lead', 32, [
    n(0, 77, 4),
    n(4, 76, 2),
    n(6, 74, 2),
    n(8, 72, 4),
    n(12, 71, 4),
    n(16, 72, 2),
    n(18, 71, 2),
    n(20, 69, 8),
    n(28, 64, 4),
  ]),
  L('l-fanfare', 'leads', 'Winner (2 bars)', 'square', 32, [
    n(0, 69, 1, 0.9),
    n(2, 69, 1, 0.9),
    n(4, 69, 1, 0.9),
    n(6, 72, 4, 1),
    n(10, 76, 2),
    n(12, 74, 4),
    n(16, 76, 2),
    n(18, 79, 2),
    n(20, 81, 10, 1),
  ]),
  L('l-taunt', 'leads', 'Taunt (1 bar)', 'thin', 16, [
    n(0, 76, 2),
    n(3, 76, 1),
    n(4, 79, 2),
    n(8, 76, 2),
    n(11, 74, 1),
    n(12, 72, 4),
  ]),
  L('l-toobad', 'leads', 'Too bad (1 bar)', 'lead', 16, [
    n(0, 67, 3, 0.8),
    n(4, 66, 3, 0.8),
    n(8, 65, 3, 0.8),
    n(12, 64, 4, 0.9),
  ]),
  L('l-siren', 'leads', 'Siren (2 bars)', 'thin', 32, [n(0, 81, 8), n(8, 76, 8), n(16, 81, 8), n(24, 76, 8)]),
  L('l-hook', 'leads', 'Street hook (4 bars)', 'lead', 64, [
    n(0, 76, 3),
    n(3, 76, 3),
    n(6, 74, 2),
    n(8, 72, 4),
    n(12, 69, 4),
    n(16, 72, 3),
    n(19, 72, 3),
    n(22, 74, 2),
    n(24, 77, 8),
    n(32, 76, 3),
    n(35, 76, 3),
    n(38, 79, 2),
    n(40, 76, 4),
    n(44, 72, 4),
    n(48, 74, 4),
    n(52, 71, 4),
    n(56, 67, 4),
    n(60, 71, 4),
  ]),

  // ---- fx ----
  L(
    'f-zap',
    'fx',
    'Zaps',
    'zap',
    16,
    [0, 4, 8, 12].map((s) => n(s, 84, 3, 0.8)),
  ),
  L(
    'f-laser',
    'fx',
    'Laser run',
    'zap',
    16,
    each(16, (i) => n(i, 96 - i, 1, 0.5)),
  ),
  L('f-coin', 'fx', 'Coin', 'pluck', 16, [n(0, 83, 1, 0.8), n(1, 88, 6, 0.9)]),
  L(
    'f-alarm',
    'fx',
    'Alarm',
    'thin',
    16,
    each(8, (i) => n(i * 2, i % 2 ? 77 : 81, 2, 0.7)),
  ),
  L(
    'f-rise',
    'fx',
    'Riser',
    'square',
    16,
    each(16, (i) => n(i, 57 + i * 2, 1, 0.3 + i * 0.04)),
  ),
];
export const LOOP = Object.fromEntries(LOOPS.map((l) => [l.id, l]));
