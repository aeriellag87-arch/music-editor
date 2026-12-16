// Instrument presets. A track starts from one of these and keeps its own copy, so editing a track's sound never
// changes another track's. The first group are the raw chip voices; the rest go through a filter and sit softer.
const P = (name, group, o) => ({ name, group, ...o });
const LP = (fFrom, fTo, fTime, fQ = 0.5) => ({ fType: 'lowpass', fFrom, fTo, fTime, fQ });
const VIB = (vibD, vibR, vibT) => ({ vibD, vibR, vibT });

export const PRESETS = {
  // ---- chip ----
  lead: P('Lead', 'Chip', { wave: 'p25', a: 0.005, d: 0.12, s: 0.7, r: 0.08, vol: 0.32, ...VIB(22, 5.6, 0.18) }),
  square: P('Square', 'Chip', { wave: 'p50', a: 0.003, d: 0.1, s: 0.6, r: 0.06, vol: 0.22 }),
  thin: P('Thin pulse', 'Chip', { wave: 'p12', a: 0.004, d: 0.15, s: 0.55, r: 0.1, vol: 0.26 }),
  pluck: P('Pluck', 'Chip', { wave: 'p25', a: 0.002, d: 0.09, s: 0.1, r: 0.05, vol: 0.26 }),
  arp: P('Arp', 'Chip', { wave: 'p12', a: 0.002, d: 0.06, s: 0.3, r: 0.04, vol: 0.27 }),
  pad: P('Pulse pad', 'Chip', { wave: 'p12', a: 0.12, d: 0.4, s: 0.6, r: 0.35, vol: 0.19, ...VIB(10, 4.2, 0.3) }),
  bass: P('Tri bass', 'Chip', { wave: 'tri', a: 0.003, d: 0.1, s: 0.85, r: 0.04, vol: 0.4, oct: -1 }),
  sub: P('Pulse bass', 'Chip', { wave: 'p50', a: 0.002, d: 0.08, s: 0.5, r: 0.03, vol: 0.2, oct: -1 }),
  saw: P('Saw', 'Chip', { wave: 'saw', a: 0.004, d: 0.12, s: 0.6, r: 0.07, vol: 0.2 }),
  zap: P('Zap', 'Chip', { wave: 'p25', a: 0.001, d: 0.12, s: 0, r: 0.03, vol: 0.24, drop: 24 }),
  duo: P('Detuned duo', 'Chip', { wave: 'p25', a: 0.004, d: 0.15, s: 0.65, r: 0.1, vol: 0.24, uni: 2, spread: 14 }),
  noise: P('Noise', 'Chip', { wave: 'noise', a: 0.001, d: 0.2, s: 0, r: 0.05, vol: 0.18 }),
  // ---- soft ----
  keys: P('Electric piano', 'Soft', {
    wave: 'keys',
    a: 0.004,
    d: 0.5,
    s: 0.25,
    r: 0.15,
    vol: 0.34,
    ...LP(1800, 900, 0.2),
  }),
  organ: P('Organ', 'Soft', { wave: 'organ', a: 0.008, d: 0.1, s: 0.8, r: 0.06, vol: 0.26, ...LP(1500, 1200, 0.1) }),
  warm: P('Warm pad', 'Soft', { wave: 'saw', a: 0.18, d: 0.5, s: 0.75, r: 0.4, vol: 0.2, ...LP(500, 800, 0.4) }),
  strings: P('Strings', 'Soft', { wave: 'saw', a: 0.03, d: 0.2, s: 0.7, r: 0.12, vol: 0.22, ...LP(900, 650, 0.2) }),
  wide: P('Wide strings', 'Soft', {
    wave: 'saw',
    a: 0.08,
    d: 0.3,
    s: 0.75,
    r: 0.3,
    vol: 0.2,
    uni: 3,
    spread: 10,
    ...LP(1100, 800, 0.3),
  }),
  brass: P('Brass', 'Soft', { wave: 'saw', a: 0.02, d: 0.15, s: 0.7, r: 0.08, vol: 0.24, ...LP(1100, 600, 0.15) }),
  reed: P('Reed', 'Soft', { wave: 'p25', a: 0.02, d: 0.15, s: 0.75, r: 0.1, vol: 0.26, ...LP(900, 700, 0.2) }),
  glow: P('Soft synth', 'Soft', { wave: 'keys', a: 0.012, d: 0.3, s: 0.3, r: 0.2, vol: 0.3, ...LP(900, 500, 0.12) }),
  mute: P('Muted guitar', 'Soft', {
    wave: 'saw',
    a: 0.003,
    d: 0.12,
    s: 0.15,
    r: 0.05,
    vol: 0.34,
    ...LP(1500, 350, 0.08),
  }),
  bell: P('Bell', 'Soft', { wave: 'bell', a: 0.002, d: 0.8, s: 0.0, r: 0.6, vol: 0.26 }),
  flute: P('Flute', 'Soft', { wave: 'sine', a: 0.04, d: 0.2, s: 0.8, r: 0.12, vol: 0.3, ...VIB(12, 5, 0.25) }),
  sweep: P('Filter sweep', 'Soft', {
    wave: 'saw',
    a: 0.01,
    d: 0.4,
    s: 0.6,
    r: 0.2,
    vol: 0.22,
    fType: 'lowpass',
    fFrom: 300,
    fTo: 3200,
    fTime: 0.5,
    fQ: 6,
  }),
  // ---- bass ----
  deep: P('Deep bass', 'Bass', {
    wave: 'tri',
    a: 0.004,
    d: 0.15,
    s: 0.85,
    r: 0.05,
    vol: 0.46,
    oct: -1,
    ...LP(700, 450, 0.1),
  }),
  growl: P('Growl bass', 'Bass', {
    wave: 'saw',
    a: 0.004,
    d: 0.12,
    s: 0.7,
    r: 0.04,
    vol: 0.36,
    oct: -1,
    ...LP(1100, 380, 0.1),
  }),
  boom: P('808 bass', 'Bass', { wave: 'boom', a: 0.004, d: 0.6, s: 0.55, r: 0.12, vol: 0.32, oct: -1 }),
  acid: P('Acid bass', 'Bass', {
    wave: 'saw',
    a: 0.002,
    d: 0.15,
    s: 0.4,
    r: 0.05,
    vol: 0.3,
    oct: -1,
    fType: 'lowpass',
    fFrom: 2400,
    fTo: 300,
    fTime: 0.12,
    fQ: 9,
  }),
  // ---- drums ----
  drums: P('Chip drums', 'Drums', { kit: true, tone: 'chip', vol: 0.7 }),
  drums808: P('808 drums', 'Drums', { kit: true, tone: '808', vol: 0.7 }),
};
export const PRESET_KEYS = Object.keys(PRESETS);
export const PRESET_GROUPS = ['Chip', 'Soft', 'Bass', 'Drums'];

// every setting an instrument can have, with its range: the instrument editor and cleanInst both use this
export const PARAMS = {
  vol: { name: 'Volume', min: 0, max: 1, step: 0.01, d: 0.3 },
  a: { name: 'Attack', min: 0.001, max: 2, step: 0.001, d: 0.005, unit: 's', curve: 3 },
  d: { name: 'Decay', min: 0.001, max: 3, step: 0.001, d: 0.1, unit: 's', curve: 3 },
  s: { name: 'Sustain', min: 0, max: 1, step: 0.01, d: 0.7 },
  r: { name: 'Release', min: 0.005, max: 3, step: 0.001, d: 0.08, unit: 's', curve: 3 },
  oct: { name: 'Octave', min: -3, max: 3, step: 1, d: 0 },
  detune: { name: 'Fine tune', min: -100, max: 100, step: 1, d: 0, unit: '¢' },
  uni: { name: 'Voices', min: 1, max: 3, step: 1, d: 1 },
  spread: { name: 'Spread', min: 0, max: 50, step: 1, d: 12, unit: '¢' },
  drop: { name: 'Pitch drop', min: 0, max: 48, step: 1, d: 0, unit: 'st' },
  vibD: { name: 'Vibrato', min: 0, max: 100, step: 1, d: 0, unit: '¢' },
  vibR: { name: 'Vib. rate', min: 0.5, max: 12, step: 0.1, d: 5, unit: 'Hz' },
  vibT: { name: 'Vib. delay', min: 0, max: 1, step: 0.01, d: 0.15, unit: 's' },
  fFrom: { name: 'Cutoff start', min: 30, max: 18000, step: 1, d: 2000, unit: 'Hz', curve: 4 },
  fTo: { name: 'Cutoff end', min: 30, max: 18000, step: 1, d: 2000, unit: 'Hz', curve: 4 },
  fTime: { name: 'Sweep time', min: 0.005, max: 2, step: 0.005, d: 0.2, unit: 's', curve: 2 },
  fQ: { name: 'Resonance', min: 0.1, max: 20, step: 0.1, d: 0.5, curve: 2 },
};
export const FILTERS = ['off', 'lowpass', 'highpass', 'bandpass'];

// an editable copy of a preset
export function fromPreset(key) {
  const p = PRESETS[key] || PRESETS.square;
  const { group, ...inst } = p;
  return { ...JSON.parse(JSON.stringify(inst)), preset: PRESETS[key] ? key : 'square' };
}
export const isDrumInst = (i) => !!(i && i.kit);
