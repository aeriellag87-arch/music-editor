// The mixer: a strip per track (level meter, volume, pan, echo and reverb sends, mute, solo) and the master
// (volume, the shared echo and reverb, and the output meter).
import { app, commit, on, emit } from '../state.js';
import { Player } from '../engine/player.js';
import { playerIfAny } from '../audio.js';
import { $, h } from './dom.js';

let built = '';
let builtFor = []; // the objects the controls edit (undo and redo replace the song with a copy)
const objs = () => [app.song.master, ...app.song.tracks];
export function initMixer() {
  on('change', (what) => {
    if (what === 'pos') return;
    const k = sig();
    const o = objs();
    if (k !== built || o.length !== builtFor.length || o.some((x, i) => x !== builtFor[i])) draw();
  });
  draw();
}
const sig = () =>
  JSON.stringify([
    app.sel.track,
    app.song.tracks.map((t) => [t.id, t.name, t.color, t.vol, t.pan, t.mute, t.solo, t.send]),
    app.song.master,
  ]);
const live = () => playerIfAny()?.mixOnly(app.song);
function knob(label, value, min, max, step, onInput, fmt, title) {
  const out = h('output', {}, fmt(value));
  return h(
    'label',
    { class: 'mk', title: title || label },
    h('span', {}, label),
    h('input', {
      type: 'range',
      min,
      max,
      step,
      value,
      'aria-label': label,
      oninput: (e) => {
        onInput(+e.target.value);
        out.textContent = fmt(+e.target.value);
        built = sig();
        live();
      },
      onchange: () => commit(label, 'mix'),
    }),
    out,
  );
}
const pct = (v) => Math.round(v * 100) + '%';
const panF = (v) => (Math.abs(v) < 0.02 ? 'C' : (v < 0 ? 'L' : 'R') + Math.round(Math.abs(v) * 100));
function draw() {
  built = sig();
  builtFor = objs();
  const S = app.song;
  const pane = $('#pane-mixer');
  pane.innerHTML = '';
  const strips = h('div', { class: 'strips' });
  S.tracks.forEach((t, ti) => {
    const vol = h('input', {
      type: 'range',
      class: 'vert',
      min: 0,
      max: 1,
      step: 0.01,
      value: t.vol,
      'aria-label': t.name + ' volume',
      oninput: (e) => {
        t.vol = +e.target.value;
        vv.textContent = pct(t.vol);
        built = sig();
        live();
      },
      onchange: () => commit('Volume', 'mix'),
    });
    const vv = h('output', {}, pct(t.vol));
    strips.append(
      h(
        'div',
        {
          class: 'strip' + (ti === app.sel.track ? ' sel' : ''),
          style: { '--c': t.color },
          onpointerdown: (e) => {
            if (app.sel.track !== ti && !e.target.closest('input,button')) {
              app.sel.track = ti;
              emit('change', 'sel');
            }
          },
        },
        h('div', { class: 'sname', title: t.name }, t.name),
        h('div', { class: 'sinst' }, t.inst.name || ''),
        knob('Pan', t.pan, -1, 1, 0.01, (v) => (t.pan = v), panF),
        knob('Echo', t.send.delay, 0, 1, 0.01, (v) => (t.send.delay = v), pct, 'Send to the echo'),
        knob('Reverb', t.send.reverb, 0, 1, 0.01, (v) => (t.send.reverb = v), pct, 'Send to the reverb'),
        h('div', { class: 'fader' }, h('canvas', { class: 'meterV', width: 8, height: 120, 'data-t': ti }), vol),
        vv,
        h(
          'div',
          { class: 'msRow' },
          h('button', { class: 'ms' + (t.mute ? ' on' : ''), 'aria-pressed': t.mute, onclick: () => ((t.mute = !t.mute), commit('Mute', 'mix')) }, 'M'), // prettier-ignore
          h('button', { class: 'ms solo' + (t.solo ? ' on' : ''), 'aria-pressed': t.solo, onclick: () => ((t.solo = !t.solo), commit('Solo', 'mix')) }, 'S'), // prettier-ignore
        ),
      ),
    );
  });
  if (!S.tracks.length) strips.append(h('p', { class: 'dim' }, 'No tracks yet.'));
  const M = S.master;
  const mvol = h('output', {}, pct(M.vol));
  const master = h(
    'div',
    { class: 'strip master' },
    h('div', { class: 'sname' }, 'Master'),
    h('div', { class: 'sinst' }, 'Output'),
    h('div', { class: 'fx' }, h('b', {}, 'Echo')),
    knob(
      'Time',
      M.delay.time,
      1,
      16,
      1,
      (v) => (M.delay.time = v),
      (v) => v + ' steps',
      'Echo time in sixteenths',
    ),
    knob('Repeats', M.delay.fb, 0, 0.9, 0.01, (v) => (M.delay.fb = v), pct, 'Echo feedback'),
    knob('Tone', M.delay.tone, 200, 12000, 10, (v) => (M.delay.tone = v), (v) => (v >= 1000 ? (v / 1000).toFixed(1) + 'k' : v), 'Echo brightness'), // prettier-ignore
    h('div', { class: 'fx' }, h('b', {}, 'Reverb')),
    knob(
      'Size',
      M.reverb.size,
      0.3,
      6,
      0.1,
      (v) => (M.reverb.size = v),
      (v) => v.toFixed(1) + ' s',
      'Reverb length',
    ),
    knob('Tone', M.reverb.tone, 0.02, 0.9, 0.01, (v) => (M.reverb.tone = v), pct, 'Reverb brightness'),
    h(
      'div',
      { class: 'fader' },
      h('canvas', { class: 'meterV', width: 8, height: 120, 'data-t': 'm' }),
      h('input', {
        type: 'range',
        class: 'vert',
        min: 0,
        max: 1.5,
        step: 0.01,
        value: M.vol,
        'aria-label': 'Master volume',
        oninput: (e) => {
          M.vol = +e.target.value;
          mvol.textContent = pct(M.vol);
          built = sig();
          live();
        },
        onchange: () => commit('Master volume', 'mix'),
      }),
    ),
    mvol,
  );
  pane.append(h('div', { class: 'mixer' }, strips, master));
}
// level meters (called every frame while the mixer is visible)
const peaks = new Map();
export function drawMeters() {
  const P = playerIfAny();
  for (const cv of document.querySelectorAll('#pane-mixer .meterV')) {
    const k = cv.dataset.t;
    const an = !P ? null : k === 'm' ? P.mx.meter : P.mx.strips[+k] && P.mx.strips[+k].meter;
    meter(cv, an ? Player.level(an) : 0, k, true);
  }
}
export function meter(cv, lv, k, vert) {
  const c = cv.getContext('2d');
  const W = cv.width,
    H = cv.height;
  const pk = Math.max(lv, (peaks.get(k) || 0) * 0.94);
  peaks.set(k, pk);
  c.fillStyle = '#0c0d12';
  c.fillRect(0, 0, W, H);
  const db = (v) => Math.max(0, Math.min(1, (20 * Math.log10(Math.max(1e-5, v)) + 48) / 48));
  const v = db(lv),
    p = db(pk);
  const g = vert ? c.createLinearGradient(0, H, 0, 0) : c.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, '#38d9a9');
  g.addColorStop(0.75, '#ffd43b');
  g.addColorStop(1, '#ff6b6b');
  c.fillStyle = g;
  if (vert) {
    c.fillRect(0, H - v * H, W, v * H);
    c.fillStyle = '#fff';
    c.fillRect(0, H - p * H, W, 1.5);
  } else {
    c.fillRect(0, 0, v * W, H);
    c.fillStyle = '#fff';
    c.fillRect(p * W, 0, 1.5, H);
  }
}
