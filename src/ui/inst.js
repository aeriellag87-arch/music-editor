// The instrument editor: the selected track's sound. Pick a preset, then change anything: the wave, the envelope,
// pitch, unison, vibrato and the filter. "Save as my sound" keeps it for any song (it shows under My sounds).
import { app, prefs, commit, on, savePrefs } from '../state.js';
import { PRESETS, PRESET_GROUPS, PARAMS, FILTERS, fromPreset } from '../engine/instruments.js';
import { WAVES, DRUMS } from '../engine/synth.js';
import { noteName } from '../engine/song.js';
import { audio } from '../audio.js';
import { $, h, ask, toast } from './dom.js';

const track = () => app.song.tracks[app.sel.track];
let built = null; // the track id + preset the panel was built for
let builtFor = null; // and the very object its controls edit (undo and redo replace the song with a copy)

export function initInst() {
  on('change', (what) => {
    if (what === 'pos') return;
    const t = track();
    const k = t ? t.id + '/' + JSON.stringify(t.inst) : '';
    if (k !== built || (t ? t.inst : null) !== builtFor) draw();
  });
  draw();
}
export function drawInst() {
  built = null;
  draw();
}
function draw() {
  const pane = $('#pane-inst');
  const t = track();
  built = t ? t.id + '/' + JSON.stringify(t.inst) : '';
  builtFor = t ? t.inst : null;
  pane.innerHTML = '';
  if (!t) {
    pane.append(h('div', { class: 'empty' }, h('p', {}, 'Add a track to edit its instrument.')));
    return;
  }
  const I = t.inst;
  // presets
  const sel = h('select', { id: 'iPreset', 'aria-label': 'Preset', onchange: (e) => loadPreset(e.target.value) });
  sel.append(h('option', { value: '' }, '— Presets —'));
  for (const g of PRESET_GROUPS) {
    const og = h('optgroup', { label: g });
    for (const [k, p] of Object.entries(PRESETS)) if (p.group === g) og.append(h('option', { value: k }, p.name));
    sel.append(og);
  }
  const mine = Object.keys(prefs.myPresets || {});
  if (mine.length) {
    const og = h('optgroup', { label: 'My sounds' });
    for (const n of mine) og.append(h('option', { value: 'my:' + n }, n));
    sel.append(og);
  }
  const head = h(
    'div',
    { class: 'instHead' },
    h('span', { class: 'chip', style: { background: t.color } }),
    h('b', {}, t.name),
    h('label', { class: 'mini' }, 'Sound', sel),
    h('input', {
      class: 'iName',
      value: I.name || '',
      maxlength: 24,
      'aria-label': 'Sound name',
      onchange: (e) => {
        I.name = e.target.value.trim().slice(0, 24) || 'Instrument';
        commit('Rename sound');
      },
    }),
    h('button', { class: 'btn sm', onclick: saveMine, title: 'Keep this sound for other songs' }, 'Save as my sound'),
    I.preset && PRESETS[I.preset]
      ? h('button', { class: 'btn sm', onclick: () => loadPreset(I.preset), title: 'Back to the preset' }, 'Reset')
      : null,
  );
  pane.append(head);
  if (I.kit) {
    pane.append(
      h(
        'div',
        { class: 'instBody' },
        h(
          'section',
          { class: 'card' },
          h('h3', {}, 'Drum kit'),
          h(
            'div',
            { class: 'seg' },
            ...['chip', '808'].map((k) =>
              h(
                'button',
                { class: 'segB' + (I.tone === k ? ' on' : ''), onclick: () => set('tone', k, true) },
                k === 'chip' ? 'Chip kit' : '808 kit',
              ),
            ),
          ),
          slider('vol', I),
        ),
        h(
          'section',
          { class: 'card grow' },
          h('h3', {}, 'Try it'),
          h('div', { class: 'pads' }, ...DRUMS.map((d) => h('button', { class: 'pad', onpointerdown: (e) => (e.preventDefault(), hit(d.n)) }, d.name))), // prettier-ignore
        ),
      ),
    );
    return;
  }
  const waveSeg = h(
    'div',
    { class: 'waves' },
    ...WAVES.map((w) =>
      h('button', { class: 'segB' + (I.wave === w.k ? ' on' : ''), onclick: () => set('wave', w.k, true) }, w.name),
    ),
  );
  const filt = h(
    'select',
    { 'aria-label': 'Filter', onchange: (e) => set('fType', e.target.value, true) },
    ...FILTERS.map((f) =>
      h('option', { value: f, selected: I.fType === f }, f === 'off' ? 'Off' : f[0].toUpperCase() + f.slice(1)),
    ),
  );
  const env = h('canvas', { class: 'envCv', width: 260, height: 90, 'aria-label': 'Envelope' });
  pane.append(
    h(
      'div',
      { class: 'instBody' },
      h('section', { class: 'card' }, h('h3', {}, 'Wave'), waveSeg, slider('vol', I)),
      h(
        'section',
        { class: 'card' },
        h('h3', {}, 'Envelope'),
        env,
        ...['a', 'd', 's', 'r'].map((k) => slider(k, I, () => drawEnv(env, I))),
      ),
      h(
        'section',
        { class: 'card' },
        h('h3', {}, 'Pitch'),
        ...['oct', 'detune', 'uni', 'spread', 'drop'].map((k) => slider(k, I)),
      ),
      h('section', { class: 'card' }, h('h3', {}, 'Vibrato'), ...['vibD', 'vibR', 'vibT'].map((k) => slider(k, I))),
      h(
        'section',
        { class: 'card' },
        h('h3', {}, 'Filter ', filt),
        ...['fFrom', 'fTo', 'fTime', 'fQ'].map((k) => slider(k, I, null, I.fType === 'off')),
      ),
    ),
    keyboard(),
  );
  drawEnv(env, I);
}

// a labelled slider for one setting; curve > 1 gives fine control at the low end
function slider(k, I, after, disabled = false) {
  const P = PARAMS[k];
  const cv = P.curve || 1;
  const toT = (v) => Math.pow((v - P.min) / (P.max - P.min), 1 / cv);
  const fromT = (t) => {
    const v = P.min + (P.max - P.min) * Math.pow(t, cv);
    return P.step >= 1 ? Math.round(v) : Math.round(v / P.step) * P.step;
  };
  const val = h('output', {}, fmt(k, I[k] ?? P.d));
  const inp = h('input', {
    type: 'range',
    min: 0,
    max: 1,
    step: P.step >= 1 ? 1 / (P.max - P.min) : 0.005,
    value: toT(I[k] ?? P.d),
    disabled,
    'aria-label': P.name,
    oninput: (e) => {
      I[k] = fromT(+e.target.value);
      val.textContent = fmt(k, I[k]);
      after && after();
      built = track().id + '/' + JSON.stringify(I);
    },
    onchange: () => commit('Sound: ' + P.name.toLowerCase(), 'inst'),
    ondblclick: () => {
      I[k] = P.d;
      commit('Sound: ' + P.name.toLowerCase(), 'inst');
    },
  });
  return h(
    'label',
    { class: 'sl' + (disabled ? ' off' : ''), title: 'Double-click to reset' },
    h('span', {}, P.name),
    inp,
    val,
  );
}
function fmt(k, v) {
  const P = PARAMS[k];
  if (k === 'vol' || k === 's') return Math.round(v * 100) + '%';
  if (P.unit === 's') return v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s';
  if (P.unit === 'Hz')
    return v >= 1000 ? (v / 1000).toFixed(1) + ' kHz' : (v < 20 ? v.toFixed(1) : Math.round(v)) + ' Hz';
  if (k === 'oct') return (v > 0 ? '+' : '') + v;
  if (k === 'fQ') return v.toFixed(1);
  return Math.round(v) + (P.unit ? ' ' + P.unit : '');
}
function set(k, v, redraw) {
  track().inst[k] = v;
  commit('Sound: ' + k, 'inst');
  if (redraw) drawInst();
}
function loadPreset(v) {
  const t = track();
  if (!v) return;
  if (v.startsWith('my:')) t.inst = JSON.parse(JSON.stringify(prefs.myPresets[v.slice(3)]));
  else {
    if (!!PRESETS[v].kit !== !!t.inst.kit)
      return toast(
        t.inst.kit ? 'This is a drum track: pick a drum kit' : 'Drum kits go on drum tracks: add a new track for one',
        true,
      );
    t.inst = fromPreset(v);
  }
  commit('Sound: preset');
  drawInst();
}
async function saveMine() {
  const t = track();
  const n = await ask('Save sound', 'Name for this sound', t.inst.name || t.name, { max: 24 });
  if (!n) return;
  prefs.myPresets = prefs.myPresets || {};
  prefs.myPresets[n] = { ...JSON.parse(JSON.stringify(t.inst)), name: n };
  savePrefs();
  t.inst.name = n;
  commit('Save sound');
  drawInst();
  toast(`Saved “${n}” under My sounds`);
}
function drawEnv(cv, I) {
  const c = cv.getContext('2d');
  const W = cv.width,
    H = cv.height;
  c.clearRect(0, 0, W, H);
  const hold = 0.35;
  const total = I.a + I.d + hold + I.r;
  const sx = (W - 10) / total;
  const y = (v) => H - 6 - v * (H - 14);
  c.strokeStyle = '#38d9a9';
  c.fillStyle = 'rgba(56,217,169,.15)';
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(5, y(0));
  let x = 5 + I.a * sx;
  c.lineTo(x, y(1));
  x += I.d * sx;
  c.lineTo(x, y(I.s));
  x += hold * sx;
  c.lineTo(x, y(I.s));
  x += I.r * sx;
  c.lineTo(x, y(0));
  c.stroke();
  c.lineTo(5, y(0));
  c.fill();
}
function hit(n) {
  const v = audio().live(app.sel.track, n, 0.9, 0.2);
  void v;
}
const isBlack = (m) => [1, 3, 6, 8, 10].includes(m % 12);
// light up keys played from the computer keyboard or a MIDI keyboard
on('note', (m, down) => document.querySelector(`.kbKeys .key[data-m="${m}"]`)?.classList.toggle('on', down));

// two octaves to try the sound on (the computer keyboard plays it too)
function keyboard() {
  const box = h('div', { class: 'kb' });
  const oct = () => (prefs.octave || 4) * 12 + 12;
  const draw = () => {
    box.innerHTML = '';
    const lo = oct();
    box.append(
      h(
        'div',
        { class: 'kbOct' },
        h('button', { class: 'btn sm icon', 'aria-label': 'Octave down', onclick: () => ((prefs.octave = Math.max(1, prefs.octave - 1)), savePrefs(), draw()) }, '−'), // prettier-ignore
        h('span', {}, noteName(lo)),
        h('button', { class: 'btn sm icon', 'aria-label': 'Octave up', onclick: () => ((prefs.octave = Math.min(7, prefs.octave + 1)), savePrefs(), draw()) }, '+'), // prettier-ignore
      ),
    );
    // white keys side by side; each black key sits over the line between two white keys
    const keys = h('div', { class: 'kbKeys' });
    const whites = [];
    for (let m = lo; m < lo + 25; m++) if (!isBlack(m)) whites.push(m);
    const ww = 100 / whites.length;
    for (let m = lo; m < lo + 25; m++) {
      const label = m % 12 === 0 ? noteName(m) : '';
      if (isBlack(m)) {
        const left = whites.indexOf(m + 1) * ww;
        keys.append(
          h('div', {
            class: 'key black',
            'data-m': m,
            title: noteName(m),
            style: `left:calc(${left}% - ${ww * 0.31}%);width:${ww * 0.62}%`,
          }),
        );
      } else keys.append(h('div', { class: 'key white', 'data-m': m, title: noteName(m) }, h('span', {}, label)));
    }
    // press, and slide across the keys to play them in turn
    let cur = null,
      voice = null;
    const up = () => {
      if (cur == null) return;
      keys.querySelector(`[data-m="${cur}"]`)?.classList.remove('on');
      voice && voice.release();
      cur = voice = null;
    };
    const press = (el) => {
      const m = el ? +el.dataset.m : null;
      if (m === cur) return;
      up();
      if (m == null || Number.isNaN(m)) return;
      cur = m;
      el.classList.add('on');
      voice = audio().live(app.sel.track, m, 0.85);
    };
    const keyAt = (e) => document.elementFromPoint(e.clientX, e.clientY)?.closest('.kbKeys .key');
    keys.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      keys.setPointerCapture(e.pointerId);
      press(e.target.closest('.key'));
    });
    keys.addEventListener('pointermove', (e) => cur != null && press(keyAt(e)));
    keys.addEventListener('pointerup', up);
    keys.addEventListener('pointercancel', up);
    keys.addEventListener('lostpointercapture', up);
    box.append(keys);
  };
  draw();
  return box;
}
