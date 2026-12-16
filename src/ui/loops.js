// The loop library: short loops sorted by what they're for, all in A minor so anything fits next to anything.
// ▶ hears one (with the sound it suits); Add puts it on the selected track (or a new one) at the playhead;
// or drag a loop onto a lane in the arrangement.
import { LOOPS, LOOP_GROUPS } from '../engine/loops.js';
import { fromPreset } from '../engine/instruments.js';
import { playNote } from '../engine/synth.js';
import { app } from '../state.js';
import { audio } from '../audio.js';
import { addLoopAt } from './arrange.js';
import { $, h } from './dom.js';

let previewing = null;
export function initLoops() {
  const pane = $('#pane-loops');
  const find = h('input', {
    type: 'search',
    placeholder: 'Find a loop',
    'aria-label': 'Find a loop',
    oninput: () => draw(),
  });
  const groups = h('div', { class: 'seg' });
  let group = 'all';
  const grid = h('div', { class: 'loopGrid' });
  pane.append(
    h(
      'div',
      { class: 'toolbar' },
      find,
      groups,
      h('span', { class: 'grow' }),
      h('span', { class: 'dim' }, 'Drag a loop onto a track, or press Add'),
    ),
    grid,
  );
  const gbtn = (k, name) =>
    h(
      'button',
      {
        class: 'segB' + (group === k ? ' on' : ''),
        onclick: () => {
          group = k;
          for (const b of groups.children) b.classList.toggle('on', b.dataset.g === k);
          draw();
        },
        'data-g': k,
      },
      name,
    );
  groups.append(gbtn('all', 'All'), ...LOOP_GROUPS.map((g) => gbtn(g.k, g.name)));
  function draw() {
    const q = find.value.trim().toLowerCase();
    grid.innerHTML = '';
    for (const L of LOOPS) {
      if (group !== 'all' && L.g !== group) continue;
      if (q && !L.name.toLowerCase().includes(q)) continue;
      const card = h(
        'div',
        { class: 'loop', draggable: 'true', 'data-id': L.id, title: 'Drag onto a track' },
        mini(L),
        h('b', {}, L.name),
        h(
          'span',
          { class: 'dim' },
          `${LOOP_GROUPS.find((g) => g.k === L.g).name} · ${L.len / 16} bar${L.len > 16 ? 's' : ''}`,
        ),
        h(
          'div',
          { class: 'row' },
          h(
            'button',
            { class: 'btn sm', 'aria-label': 'Hear ' + L.name, onclick: (e) => preview(L, e.currentTarget) },
            '▶',
          ),
          h('button', { class: 'btn sm main', onclick: () => addLoopAt(L.id) }, 'Add'),
        ),
      );
      card.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/x-loop', L.id);
        e.dataTransfer.effectAllowed = 'copy';
      });
      grid.append(card);
    }
  }
  draw();
}
function mini(L) {
  const cv = h('canvas', { class: 'loopMini', width: 120, height: 34 });
  const c = cv.getContext('2d');
  let lo = 127,
    hi = 0;
  for (const n of L.notes) {
    lo = Math.min(lo, n[1]);
    hi = Math.max(hi, n[1]);
  }
  const span = Math.max(6, hi - lo);
  c.fillStyle = L.drums ? '#ffa94d' : '#4dabf7';
  for (const [st, m, len] of L.notes)
    c.fillRect((st / L.len) * 120, 30 - ((m - lo) / span) * 26, Math.max(2, (len / L.len) * 120 - 1), 3);
  return cv;
}
// hear a loop twice through, at the song's tempo
function preview(L, btn) {
  const P = audio();
  if (previewing) {
    previewing.stop();
    if (previewing.L === L) return (previewing = null);
  }
  const ac = P.ac;
  const inst = fromPreset(L.inst);
  const sd = 60 / app.song.bpm / 4;
  const t0 = ac.currentTime + 0.05;
  const g = ac.createGain();
  g.connect(P.mx.masterIn);
  for (let rep = 0; rep < 2; rep++)
    for (const [st, m, len, vel] of L.notes)
      playNote(ac, g, inst, m, t0 + (rep * L.len + st) * sd, len * sd * 0.92, vel);
  btn.textContent = '■';
  const done = setTimeout(() => stop(), (2 * L.len * sd + 0.3) * 1000);
  const stop = () => {
    clearTimeout(done);
    g.gain.setTargetAtTime(0, ac.currentTime, 0.02);
    setTimeout(() => g.disconnect(), 200);
    btn.textContent = '▶';
    if (previewing && previewing.L === L) previewing = null;
  };
  previewing = { L, stop };
}
