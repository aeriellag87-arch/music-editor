// The pattern editor: a piano roll for melodies, and the same grid with one row per drum for beats.
//
//   Draw tool  click: add a note (drag sideways to set its length) · click a note: select it · drag it: move
//              (Alt copies) · drag its right end: resize · right-click or double-click: delete
//   drums      click and drag paints hits on and off
//   Shift+drag (or the Select tool): select notes in a box
//   keys       the piano keys (or drum names) on the left play the sound; the strip at the bottom sets velocity
//   keyboard   Delete, arrows (move; Shift+↑↓ an octave), Ctrl+A / C / X / V / D
import { app, prefs, commit, emit, on, savePrefs } from '../state.js';
import { SB, PAT_LENS, LIMITS, SCALES, noteName, inScale, addPat, addTrack } from '../engine/song.js';
import { DRUMS, DRUM_NAME } from '../engine/synth.js';
import { fromPreset } from '../engine/instruments.js';
import { audio, playerIfAny } from '../audio.js';
import { playNote } from '../engine/synth.js';
import { $, h, ScrollCanvas, drag, menu, ask, confirm, toast } from './dom.js';

const KEYS = 70,
  RUL = 22,
  VELH = 58;
const LO = 12,
  HI = 120;
const BLACKW = Math.round(KEYS * 0.6); // black keys are this wide in the keyboard column
const isBlack = (m) => [1, 3, 6, 8, 10].includes(m % 12);
const R = {
  stepW: 22,
  rowH: 15,
  tool: 'draw',
  snap: 1,
  noteLen: 4,
  vel: 0.8,
  scaleLock: false,
  sel: new Set(),
  cursor: 0,
  held: new Map(), // live notes by row midi, for the keys' highlight
  band: null,
};
let view = null;
let clip = null; // copied notes: [[dstep, midi, len, vel]]

export const pat = () => app.song.pats[app.sel.pat] || null;
const drumsMode = () => !!(pat() && pat().drums);
const rowH = () => (drumsMode() ? 19 : R.rowH);
// rows top to bottom: midi numbers
function rows() {
  const p = pat();
  if (!p || !p.drums) {
    const out = [];
    for (let m = HI; m >= LO; m--) out.push(m);
    return out;
  }
  const kit = [49, 51, 46, 42, 70, 56, 48, 45, 39, 38, 37, 36];
  const extra = [...new Set(p.notes.map((n) => n[1]).filter((m) => !DRUM_NAME[m]))].sort((a, b) => b - a);
  return [...extra, ...kit];
}
let rowCache = null;
const rowList = () => rowCache || (rowCache = rows());
const rowOf = (m) => rowList().indexOf(m);

export function initRoll() {
  // notes played from the computer keyboard or a MIDI keyboard light up the keys here too
  on('note', (m, down) => {
    const n = (R.held.get(m) || 0) + (down ? 1 : -1);
    if (n > 0) R.held.set(m, n);
    else R.held.delete(m);
    view && view.redraw();
  });
  const pane = $('#pane-roll');
  pane.append(
    h(
      'div',
      { class: 'toolbar', id: 'rollBar' },
      h('select', { id: 'rPat', title: 'Pattern being edited', 'aria-label': 'Pattern' }),
      h('button', { class: 'btn sm', id: 'rNew', title: 'New pattern' }, '+ New'),
      h('button', { class: 'btn sm', id: 'rMore', title: 'Pattern options' }, 'Pattern ▾'),
      h('span', { class: 'sep' }),
      h('label', { class: 'mini' }, 'Length', h('select', { id: 'rLen', 'aria-label': 'Pattern length' })),
      h(
        'button',
        { class: 'btn sm', id: 'rAddBar', title: 'Make the pattern a bar longer (or drag its end in the grid)' },
        '+ Bar',
      ),
      h(
        'label',
        { class: 'mini' },
        'Snap',
        h(
          'select',
          { id: 'rSnap', 'aria-label': 'Snap' },
          ...[
            [1, '1/16'],
            [2, '1/8'],
            [4, '1/4'],
            [8, '1/2'],
            [16, 'Bar'],
          ].map(([v, t]) => h('option', { value: v }, t)),
        ),
      ),
      h(
        'label',
        { class: 'mini notDrums' },
        'Note',
        h(
          'select',
          { id: 'rNote', 'aria-label': 'New note length' },
          ...[
            [1, '1/16'],
            [2, '1/8'],
            [3, '3/16'],
            [4, '1/4'],
            [6, '3/8'],
            [8, '1/2'],
            [12, '3/4'],
            [16, '1 bar'],
            [32, '2 bars'],
          ].map(([v, t]) => h('option', { value: v }, t)),
        ),
      ),
      h(
        'label',
        { class: 'mini' },
        'Velocity',
        h('input', { id: 'rVel', type: 'range', min: 0.05, max: 1, step: 0.01, 'aria-label': 'New note velocity' }),
      ),
      h('span', { class: 'sep' }),
      h('div', { class: 'seg' }, h('button', { class: 'segB', 'data-tool': 'draw', title: 'Draw notes (D)' }, '✎ Draw'), h('button', { class: 'segB', 'data-tool': 'select', title: 'Select notes (S)' }, '⬚ Select')), // prettier-ignore
      h(
        'label',
        { class: 'mini notDrums', title: 'Keep new and moved notes in the song’s key' },
        h('input', { type: 'checkbox', id: 'rLock' }),
        'Scale lock',
      ),
      h('button', { class: 'btn sm', id: 'rTools', title: 'Change the notes' }, 'Transform ▾'),
      h('span', { class: 'grow' }),
      h('button', { class: 'btn sm icon', id: 'rZoomOut', title: 'Zoom out', 'aria-label': 'Zoom out' }, '−'),
      h('button', { class: 'btn sm icon', id: 'rZoomIn', title: 'Zoom in', 'aria-label': 'Zoom in' }, '+'),
    ),
    h('div', { class: 'rollView', id: 'rollView' }),
    h('div', { class: 'empty hidden', id: 'rollEmpty' }),
  );
  $('#rLen').append(
    ...PAT_LENS.map((l) => h('option', { value: l }, l % 16 ? l + ' steps' : l / 16 + (l === 16 ? ' bar' : ' bars'))),
  );
  view = new ScrollCanvas($('#rollView'), { draw, size });
  const box = $('#rollView');
  box.addEventListener('pointerdown', down);
  box.addEventListener('contextmenu', (e) => e.preventDefault());
  box.addEventListener('pointermove', (e) => {
    if (e.buttons || R.lenDrag != null) return;
    const q = at(e);
    const on = q.x > KEYS && q.y < box.clientHeight - VELH && nearEnd(q);
    box.style.cursor = on ? 'ew-resize' : '';
    if (on !== !!R.endHover) {
      R.endHover = on;
      view.redraw();
    }
  });
  box.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    },
    { passive: false },
  );
  $('#rPat').addEventListener('change', (e) => openPat(+e.target.value));
  $('#rNew').addEventListener('click', (e) => newPatMenu(e.currentTarget));
  $('#rMore').addEventListener('click', (e) => patMenu(e.currentTarget));
  $('#rTools').addEventListener('click', (e) => transformMenu(e.currentTarget));
  $('#rLen').addEventListener('change', (e) => setLen(+e.target.value));
  $('#rAddBar').addEventListener('click', () => {
    const p = pat();
    if (p) setLen(Math.min(LIMITS.patLen, (Math.floor(p.len / SB) + 1) * SB));
  });
  $('#rSnap').addEventListener('change', (e) => (R.snap = +e.target.value));
  $('#rNote').addEventListener('change', (e) => (R.noteLen = +e.target.value));
  $('#rVel').addEventListener('input', (e) => {
    R.vel = +e.target.value;
    // with notes selected, the slider sets theirs
    const p = pat();
    if (p && R.sel.size) {
      for (const i of R.sel) if (p.notes[i]) p.notes[i][3] = R.vel;
      view.redraw();
    }
  });
  $('#rVel').addEventListener('change', () => R.sel.size && commit('Velocity'));
  $('#rLock').addEventListener('change', (e) => (R.scaleLock = e.target.checked));
  $('#rZoomIn').addEventListener('click', () => zoom(1.25));
  $('#rZoomOut').addEventListener('click', () => zoom(0.8));
  for (const b of pane.querySelectorAll('[data-tool]')) b.addEventListener('click', () => setTool(b.dataset.tool));
  $('#rSnap').value = R.snap;
  $('#rNote').value = R.noteLen;
  $('#rVel').value = R.vel;
  setTool('draw');
  let lastPat = -2;
  on('change', (what) => {
    rowCache = null;
    if (app.sel.pat !== lastPat) {
      lastPat = app.sel.pat;
      R.sel.clear();
      refreshBar();
      centerNotes();
    } else if (what !== 'pos') refreshBar();
    view.redraw();
  });
  on('pos', () => view.redraw());
  refreshBar();
}
export const redrawRoll = () => view && view.redraw();
export function setTool(t) {
  R.tool = t;
  for (const b of document.querySelectorAll('[data-tool]')) b.classList.toggle('on', b.dataset.tool === t);
}
function zoom(f) {
  R.stepW = Math.min(80, Math.max(5, R.stepW * f));
  view.redraw();
}
function size() {
  const p = pat();
  const len = p ? Math.max(p.len, R.lenDrag || 0) : 16;
  return [KEYS + (len + 2 * SB) * R.stepW + 60, RUL + rowList().length * rowH() + VELH + 10];
}
// scroll so the pattern's notes (or middle C) are in view
function centerNotes() {
  const p = pat();
  if (!p) return;
  requestAnimationFrame(() => {
    view.paint();
    const box = $('#rollView');
    let mid;
    if (p.drums) mid = 0;
    else if (p.notes.length)
      mid = (rowOf(Math.round(p.notes.reduce((s, n) => s + n[1], 0) / p.notes.length)) + 0.5) * rowH();
    else mid = (rowOf(60) + 0.5) * rowH();
    box.scrollTop = p.drums ? 0 : Math.max(0, RUL + mid - (box.clientHeight - VELH) / 2);
    box.scrollLeft = 0;
  });
}
function refreshBar() {
  const S = app.song;
  const p = pat();
  const sel = $('#rPat');
  sel.innerHTML = '';
  if (!S.pats.length) sel.append(h('option', { value: -1 }, 'No patterns yet'));
  S.pats.forEach((q, i) => sel.append(h('option', { value: i }, (q.drums ? '🥁 ' : '♪ ') + q.name)));
  sel.value = app.sel.pat;
  $('#rLen').value = p ? p.len : 16;
  if (p && !PAT_LENS.includes(p.len)) $('#rLen').append(h('option', { value: p.len }, p.len + ' steps'));
  $('#rLen').value = p ? p.len : 16;
  $('#rollBar').classList.toggle('drums', drumsMode());
  for (const el of document.querySelectorAll('#rollBar select, #rollBar input, #rollBar button'))
    if (!['rPat', 'rNew'].includes(el.id)) el.disabled = !p;
  const empty = $('#rollEmpty');
  empty.classList.toggle('hidden', !!p);
  $('#rollView').classList.toggle('hidden', !p);
  if (!p) {
    empty.innerHTML = '';
    empty.append(
      h(
        'p',
        {},
        'No pattern open. Click an empty bar in a track above to make one, or double-click a clip to edit it.',
      ),
      h('div', { class: 'row' }, h('button', { class: 'btn main', onclick: () => newPattern(false) }, 'New melody'), h('button', { class: 'btn', onclick: () => newPattern(true) }, 'New beat')), // prettier-ignore
    );
  }
}
export function openPat(i) {
  app.sel.pat = i;
  emit('change', 'sel');
}
// a new pattern, placed at the playhead on the selected track (or a new track of the right kind)
export function newPattern(drums, len = 16) {
  const S = app.song;
  let ti = app.sel.track;
  const t = S.tracks[ti];
  if (!t || !!t.inst.kit !== drums) {
    ti = S.tracks.findIndex((x) => !!x.inst.kit === drums);
    if (ti < 0) ti = addTrack(S, drums ? 'drums' : 'lead');
  }
  const tr = S.tracks[ti];
  const p = addPat(S, { drums, len, color: tr.color });
  let at = Math.floor(app.playhead / SB) * SB;
  while (tr.clips.some((c) => c.at < at + len && c.at + c.len > at)) at += SB;
  tr.clips.push({ at, p, len });
  S.bars = Math.max(S.bars, Math.ceil((at + len) / SB));
  app.sel.track = ti;
  app.sel.pat = p;
  commit(drums ? 'New beat' : 'New pattern');
}
function newPatMenu(at) {
  menu(
    [
      { label: 'New melody pattern', action: () => newPattern(false) },
      { label: 'New beat', action: () => newPattern(true) },
      { label: 'New melody, 4 bars', action: () => newPattern(false, 64) },
    ],
    at,
  );
}
function patMenu(at) {
  const p = pat();
  if (!p) return;
  menu(
    [
      { label: 'Rename…', action: renamePat },
      { label: 'Duplicate (a copy to edit separately)', action: dupPat },
      { label: 'Use on the selected track at the playhead', action: placeHere },
      { sep: true },
      { label: 'Delete pattern', action: delPat },
    ],
    at,
  );
}
async function renamePat() {
  const p = pat();
  const n = await ask('Rename pattern', 'Name', p.name, { max: 32 });
  if (!n) return;
  p.name = n;
  commit('Rename pattern');
}
function dupPat() {
  const S = app.song;
  const p = pat();
  app.sel.pat = addPat(S, {
    name: (p.name + ' copy').slice(0, 32),
    drums: p.drums,
    len: p.len,
    notes: p.notes.map((n) => [...n]),
    color: p.color,
  });
  commit('Duplicate pattern');
  toast('Copied: place it from the arrangement');
}
function placeHere() {
  const S = app.song;
  const p = pat();
  const t = S.tracks[app.sel.track];
  if (!t || !!t.inst.kit !== p.drums)
    return toast(p.drums ? 'Select a drum track first' : 'Select a melody track first', true);
  const at = Math.floor(app.playhead / SB) * SB;
  t.clips.push({ at, p: app.sel.pat, len: p.len });
  S.bars = Math.max(S.bars, Math.ceil((at + p.len) / SB));
  commit('Place pattern');
}
async function delPat() {
  const S = app.song;
  const i = app.sel.pat;
  const uses = S.tracks.reduce((n, t) => n + t.clips.filter((c) => c.p === i).length, 0);
  if (uses && !(await confirm('Delete pattern', `“${S.pats[i].name}” is used by ${uses} clip${uses > 1 ? 's' : ''}. Delete it and them?`, 'Delete', true))) return; // prettier-ignore
  S.pats.splice(i, 1);
  for (const t of S.tracks) {
    t.clips = t.clips.filter((c) => c.p !== i);
    for (const c of t.clips) if (c.p > i) c.p--;
  }
  app.sel.clips.clear();
  app.sel.pat = Math.min(i, S.pats.length - 1);
  commit('Delete pattern');
}
function setLen(len) {
  const p = pat();
  if (!p) return;
  const old = p.len;
  p.len = len;
  p.notes = p.notes.filter((n) => n[0] < len);
  // clips that showed exactly one pass of the pattern follow its new length
  for (const t of app.song.tracks) for (const c of t.clips) if (c.p === app.sel.pat && c.len === old) c.len = len;
  R.sel.clear();
  commit('Pattern length');
}

/* ---------- transform ---------- */
function transformMenu(at) {
  const p = pat();
  if (!p) return;
  const scope = R.sel.size ? 'selected notes' : 'all notes';
  const T = (label, fn) => ({
    label,
    action: () => {
      const idx = R.sel.size ? [...R.sel] : p.notes.map((_, i) => i);
      fn(idx.map((i) => p.notes[i]).filter(Boolean), idx);
      p.notes = p.notes.filter((n) => n[0] >= 0 && n[0] < p.len && n[1] >= LO && n[1] <= HI);
      R.sel.clear();
      commit(label);
    },
  });
  menu(
    [
      { head: 'On ' + scope },
      T('Transpose up a semitone', (ns) => ns.forEach((n) => n[1]++)),
      T('Transpose down a semitone', (ns) => ns.forEach((n) => n[1]--)),
      T('Up an octave', (ns) => ns.forEach((n) => (n[1] += 12))),
      T('Down an octave', (ns) => ns.forEach((n) => (n[1] -= 12))),
      T('Snap to the key', (ns) =>
        ns.forEach((n) => {
          for (let d = 0; d < 6 && !inScale(app.song, n[1]); d++) n[1] += d % 2 ? -d - 1 : d + 1;
        }),
      ),
      { sep: true },
      T('Reverse', (ns) => {
        const a = Math.min(...ns.map((n) => n[0])),
          b = Math.max(...ns.map((n) => n[0] + n[2]));
        ns.forEach((n) => (n[0] = a + b - n[0] - n[2]));
      }),
      T('Double speed', (ns) => {
        const a = Math.min(...ns.map((n) => n[0]));
        ns.forEach((n) => ((n[0] = a + Math.floor((n[0] - a) / 2)), (n[2] = Math.max(1, Math.round(n[2] / 2)))));
      }),
      T('Half speed', (ns) => {
        const a = Math.min(...ns.map((n) => n[0]));
        ns.forEach((n) => ((n[0] = a + (n[0] - a) * 2), (n[2] = n[2] * 2)));
      }),
      T('Legato (notes reach the next)', (ns) => {
        const sorted = [...ns].sort((x, y) => x[0] - y[0]);
        sorted.forEach((n, i) => {
          const next = sorted.slice(i + 1).find((m) => m[0] > n[0]);
          n[2] = Math.max(1, (next ? next[0] : p.len) - n[0]);
        });
      }),
      T('Humanize velocity', (ns) => ns.forEach((n) => (n[3] = Math.round(Math.min(1, Math.max(0.1, n[3] + (Math.random() - 0.5) * 0.25)) * 100) / 100))), // prettier-ignore
      T('Accent the beats', (ns) => ns.forEach((n) => (n[3] = n[0] % 4 === 0 ? 0.95 : 0.65))),
      { sep: true },
      T('Delete', (ns, idx) => {
        const kill = new Set(idx);
        p.notes = p.notes.filter((_, i) => !kill.has(i));
      }),
    ],
    at,
  );
}

/* ---------- drawing ---------- */
function playStep() {
  const P = playerIfAny();
  const p = pat();
  if (!P || !P.playing || !p) return null;
  const pos = P.position();
  for (const t of app.song.tracks)
    for (const c of t.clips) if (c.p === app.sel.pat && pos >= c.at && pos < c.at + c.len) return (pos - c.at) % p.len;
  return null;
}
function draw(c, sx, sy, w, hh) {
  const p = pat();
  if (!p) return;
  const S = app.song,
    sw = R.stepW,
    rh = rowH(),
    rl = rowList();
  const css = getComputedStyle(document.documentElement);
  const C = (n) => css.getPropertyValue(n).trim();
  const x0 = KEYS - sx,
    gridB = hh - VELH;
  const scaleOn = !p.drums && S.key.scale !== 'chromatic';
  // rows
  const r0 = Math.max(0, Math.floor(sy / rh)),
    r1 = Math.min(rl.length - 1, Math.ceil((sy + hh) / rh));
  for (let r = r0; r <= r1; r++) {
    const y = RUL + r * rh - sy;
    const m = rl[r];
    const black = !p.drums && [1, 3, 6, 8, 10].includes(m % 12);
    let col = black ? C('--row-black') : C('--row-white');
    if (scaleOn && !inScale(S, m)) col = C('--row-out');
    if (p.drums) col = r % 2 ? C('--row-black') : C('--row-white');
    c.fillStyle = col;
    c.fillRect(KEYS, y, w, rh);
    if (!p.drums && m % 12 === 0) {
      c.fillStyle = 'rgba(255,255,255,.14)';
      c.fillRect(KEYS, y + rh - 1, w, 1);
    }
    if (!p.drums && scaleOn && (m - S.key.root) % 12 === 0) {
      c.fillStyle = 'rgba(56,217,169,.07)';
      c.fillRect(KEYS, y, w, rh);
    }
  }
  // columns
  const s0 = Math.max(0, Math.floor(sx / sw)),
    s1 = Math.ceil((sx + w) / sw);
  for (let s = s0; s <= s1; s++) {
    const x = Math.round(x0 + s * sw) + 0.5;
    c.fillStyle =
      s % SB === 0 ? 'rgba(255,255,255,.22)' : s % 4 === 0 ? 'rgba(255,255,255,.09)' : 'rgba(255,255,255,.035)';
    c.fillRect(x, RUL, 1, gridB - RUL);
  }
  // past the end
  c.fillStyle = 'rgba(0,0,0,.5)';
  c.fillRect(x0 + p.len * sw, RUL, w, gridB);
  // notes
  c.font = '600 10px system-ui, sans-serif';
  c.textBaseline = 'middle';
  p.notes.forEach((n, i) => {
    const r = rowOf(n[1]);
    if (r < 0) return;
    const x = x0 + n[0] * sw,
      y = RUL + r * rh - sy,
      nw = Math.max(3, (p.drums ? 1 : n[2]) * sw - 1);
    if (y > gridB || y + rh < RUL || x > w || x + nw < KEYS) return;
    const sel = R.sel.has(i);
    c.globalAlpha = 0.45 + 0.55 * n[3];
    c.fillStyle = sel ? '#fff' : p.color;
    c.fillRect(x + 0.5, y + 1, nw, rh - 2);
    c.globalAlpha = 1;
    c.fillStyle = 'rgba(0,0,0,.35)';
    if (!p.drums) c.fillRect(x + nw - 3, y + 1, 3, rh - 2);
    if (sel) {
      c.strokeStyle = p.color;
      c.lineWidth = 1.5;
      c.strokeRect(x + 1, y + 1.5, nw - 1, rh - 3);
    }
    if (!p.drums && nw > 26 && rh >= 12) {
      c.fillStyle = 'rgba(0,0,0,.75)';
      c.fillText(noteName(n[1]), x + 4, y + rh / 2);
    }
  });
  // rubber band
  if (R.band) {
    const b = R.band;
    c.fillStyle = 'rgba(77,171,247,.15)';
    c.strokeStyle = '#4dabf7';
    c.fillRect(b.x - sx, b.y - sy, b.w, b.h);
    c.strokeRect(b.x - sx + 0.5, b.y - sy + 0.5, b.w, b.h);
  }
  // step cursor (step recording)
  if (app.recording && !(playerIfAny() && playerIfAny().playing)) {
    c.fillStyle = '#ff6b6b';
    c.fillRect(Math.round(x0 + R.cursor * sw), RUL, 2, gridB - RUL);
  }
  // playhead
  const ps = playStep();
  if (ps != null) {
    c.fillStyle = '#fff';
    c.fillRect(Math.round(x0 + ps * sw), RUL, 1.5, gridB - RUL);
  }
  // keys
  c.fillStyle = C('--panel');
  c.fillRect(0, RUL, KEYS, gridB - RUL);
  c.font = '10px system-ui, sans-serif';
  c.save();
  c.beginPath();
  c.rect(0, RUL, KEYS, gridB - RUL);
  c.clip();
  if (p.drums) {
    for (let r = r0; r <= r1; r++) {
      const y = RUL + r * rh - sy;
      const m = rl[r];
      const held = R.held.has(m);
      c.fillStyle = held ? p.color : r % 2 ? '#262833' : '#2c2f3b';
      c.fillRect(0, y, KEYS - 1, rh - 1);
      c.fillStyle = held ? '#000' : C('--text');
      c.fillText(DRUM_NAME[m] || noteName(m), 6, y + rh / 2);
    }
  } else {
    // a real piano on its side: each white key is one block that reaches into the gaps beside the black keys,
    // with a line between every pair of white keys; the black keys sit on top
    const top = (r) => RUL + r * rh - sy;
    for (let r = r0 - 1; r <= r1 + 1; r++) {
      const m = rl[r];
      if (m == null || isBlack(m)) continue;
      const above = rl[r - 1],
        below = rl[r + 1];
      const y0 = top(r) - (above != null && isBlack(above) ? rh / 2 : 0);
      const y1 = top(r) + rh + (below != null && isBlack(below) ? rh / 2 : 0);
      c.fillStyle = R.held.has(m) ? p.color : '#eceef3';
      c.fillRect(0, y0, KEYS - 1, y1 - y0);
      c.fillStyle = '#9a9caa';
      c.fillRect(0, Math.round(y1) - 1, KEYS - 1, 1);
      if (m % 12 === 0) {
        c.fillStyle = R.held.has(m) ? '#000' : '#555';
        c.fillText(noteName(m), KEYS - 26, top(r) + rh / 2);
      }
    }
    for (let r = r0; r <= r1; r++) {
      const m = rl[r];
      if (!isBlack(m)) continue;
      const y = top(r);
      c.fillStyle = R.held.has(m) ? p.color : '#1b1c22';
      c.fillRect(0, y + 1, BLACKW, rh - 2);
      if (!R.held.has(m)) {
        c.fillStyle = 'rgba(255,255,255,.1)';
        c.fillRect(BLACKW - 3, y + 2, 2, rh - 4);
      }
    }
  }
  c.restore();
  c.fillStyle = 'rgba(255,255,255,.12)';
  c.fillRect(KEYS - 1, RUL, 1, gridB);
  // ruler
  c.fillStyle = C('--ruler');
  c.fillRect(0, 0, w, RUL);
  c.fillStyle = C('--dim');
  c.textBaseline = 'middle';
  for (let s = s0; s <= Math.min(p.len, s1); s++) {
    if (s % 4) continue;
    const x = Math.round(x0 + s * sw) + 0.5;
    if (x < KEYS) continue;
    c.fillStyle = s % SB === 0 ? C('--text') : C('--dim');
    if (s % SB === 0 || sw >= 9)
      c.fillText(s % SB === 0 ? String(s / SB + 1) : `${(s / SB + 1) | 0}.${(s % SB) / 4 + 1}`, x + 3, RUL / 2);
    c.fillRect(x, s % SB === 0 ? 2 : RUL - 6, 1, s % SB === 0 ? RUL - 2 : 6);
  }
  c.fillStyle = C('--ruler');
  c.fillRect(0, 0, KEYS, RUL);
  c.fillStyle = C('--dim');
  c.fillText(p.drums ? 'Drum' : 'Note', 6, RUL / 2);
  // velocity lane
  c.fillStyle = C('--ruler');
  c.fillRect(0, gridB, w, VELH);
  c.fillStyle = 'rgba(255,255,255,.12)';
  c.fillRect(0, gridB, w, 1);
  c.fillStyle = C('--dim');
  c.fillText('Velocity', 6, gridB + 12);
  const vh = VELH - 14;
  p.notes.forEach((n, i) => {
    const x = x0 + n[0] * sw;
    if (x < KEYS - 2 || x > w) return;
    const sel = R.sel.has(i);
    c.fillStyle = sel ? '#fff' : p.color;
    const bh = vh * n[3];
    c.fillRect(x + 1, hh - 4 - bh, Math.max(2, Math.min(sw - 2, 6)), bh);
  });
  // the end of the pattern: a line with a handle in the ruler; drag it to make the pattern longer or shorter
  const ex = Math.round(x0 + (R.lenDrag ?? p.len) * sw);
  if (ex >= KEYS - 2 && ex <= w + 2) {
    const hot = R.lenDrag != null || R.endHover;
    c.fillStyle = hot ? '#ffd43b' : 'rgba(255,212,59,.7)';
    c.fillRect(ex - 1, RUL, 2, gridB - RUL);
    c.beginPath();
    c.roundRect(ex - 9, 2, 18, RUL - 4, 4);
    c.fill();
    c.fillStyle = '#1b1c22';
    for (const dx of [-3, 0, 3]) c.fillRect(ex + dx - 0.5, 7, 1, RUL - 14);
    if (R.lenDrag != null) {
      const L = R.lenDrag;
      const txt = L % SB ? `${(L / SB).toFixed(2).replace(/0$/, '')} bars` : L / SB + (L === SB ? ' bar' : ' bars');
      c.font = '600 12px system-ui, sans-serif';
      const tw = c.measureText(txt).width + 14;
      c.fillStyle = 'rgba(14,15,22,.92)';
      c.fillRect(ex + 12, RUL + 6, tw, 22);
      c.fillStyle = '#ffd43b';
      c.fillText(txt, ex + 19, RUL + 17);
    } else if (!p.notes.length || R.endHover) {
      c.font = '12px system-ui, sans-serif';
      c.fillStyle = 'rgba(255,255,255,.45)';
      c.fillText('← drag to change the length', ex + 14, RUL + 16);
    }
  }
}

/* ---------- pointer ---------- */
function at(e) {
  const p = view.pt(e);
  const rh = rowH();
  const step = (p.cx - KEYS) / R.stepW;
  const row = Math.floor((p.cy - RUL) / rh);
  return { ...p, step, row, midi: rowList()[row] };
}
// is the pointer on the end-of-pattern line (or its handle in the ruler)?
const nearEnd = (q) => {
  const P = pat();
  return P && Math.abs(q.cx - (KEYS + P.len * R.stepW)) <= (q.y < RUL ? 10 : 5);
};
// drag the end of the pattern: snaps to beats (to steps with Alt); clips that played one pass follow
function lenDrag(e, q0) {
  const P = pat();
  const old = P.len;
  R.lenDrag = old;
  view.redraw();
  drag(
    e,
    (ev) => {
      const q = at(ev);
      const g = ev.altKey ? 1 : 4;
      R.lenDrag = Math.max(g, Math.min(LIMITS.patLen, Math.round(q.step / g) * g));
      // scroll along when dragging past the edge
      const box = $('#rollView');
      if (q.x > box.clientWidth - 30) box.scrollLeft += 14;
      else if (q.x < KEYS + 20) box.scrollLeft -= 14;
      view.redraw();
    },
    () => {
      const len = R.lenDrag;
      R.lenDrag = null;
      if (len === old) return view.redraw();
      setLen(len);
      toast(`Pattern is ${len % SB ? len + ' steps' : len / SB + (len === SB ? ' bar' : ' bars')} long`);
    },
  );
}
function hit(q) {
  const P = pat();
  for (let i = P.notes.length - 1; i >= 0; i--) {
    const n = P.notes[i];
    const len = P.drums ? 1 : n[2];
    if (n[1] === q.midi && q.step >= n[0] && q.step < n[0] + len) {
      const edge = !P.drums && (n[0] + len) * R.stepW - (q.cx - KEYS) < 7 && len * R.stepW > 12;
      return { i, n, edge };
    }
  }
  return null;
}
const snapDown = (s) => Math.floor(s / R.snap) * R.snap;
const lockKey = (m) => {
  if (!R.scaleLock || drumsMode() || inScale(app.song, m)) return m;
  for (let d = 1; d < 6; d++) {
    if (inScale(app.song, m + d)) return m + d;
    if (inScale(app.song, m - d)) return m - d;
  }
  return m;
};
let lastDown = { t: 0, i: -1 };
function down(e) {
  const P = pat();
  if (!P) return;
  app.zone = 'roll';
  const q = at(e);
  const hh = $('#rollView').clientHeight;
  if (e.button === 0 && q.x > KEYS && q.y < hh - VELH && nearEnd(q)) return lenDrag(e, q);
  if (q.y < RUL) {
    R.cursor = Math.max(0, Math.min(P.len - 1, snapDown(q.step)));
    return view.redraw();
  }
  if (q.y > hh - VELH) return velDown(e);
  if (q.x < KEYS) return keysDown(e, q);
  if (q.midi == null) return;
  const H = hit(q);
  // delete: right button, or a double-click on a note
  if (e.button === 2) return eraseDrag(e, H);
  if (H) {
    const now = performance.now();
    if (now - lastDown.t < 300 && lastDown.i === H.i && R.tool === 'draw') {
      lastDown = { t: 0, i: -1 };
      P.notes.splice(H.i, 1);
      R.sel.clear();
      return commit('Delete note');
    }
    lastDown = { t: now, i: H.i };
  }
  if (P.drums && R.tool === 'draw' && !e.shiftKey) return paintDrums(e, q, H);
  if (H) return noteDrag(e, q, H);
  if (R.tool === 'select' || e.shiftKey) return boxSelect(e, q);
  // add a note, drag to set its length
  const st = snapDown(q.step);
  if (st < 0 || st >= P.len) return;
  const m = lockKey(q.midi);
  const n = [st, m, Math.min(R.noteLen, P.len - st), R.vel];
  P.notes.push(n);
  R.sel = new Set([P.notes.length - 1]);
  R.noteLenFrom = n;
  audition(m);
  view.redraw();
  drag(
    e,
    (ev) => {
      const r = at(ev);
      const end = Math.max(st + 1, Math.ceil(r.step / R.snap) * R.snap);
      n[2] = Math.min(P.len - st, Math.max(1, end - st));
      view.redraw();
    },
    () => {
      R.noteLen = n[2];
      $('#rNote').value = [1, 2, 3, 4, 6, 8, 12, 16, 32].includes(n[2]) ? n[2] : $('#rNote').value;
      commit('Add note');
    },
  );
}
function noteDrag(e, q, H) {
  const P = pat();
  if (e.shiftKey) {
    if (R.sel.has(H.i)) R.sel.delete(H.i);
    else R.sel.add(H.i);
  } else if (!R.sel.has(H.i)) R.sel = new Set([H.i]);
  audition(H.n[1], H.n[3]);
  $('#rVel').value = H.n[3];
  view.redraw();
  const orig = [...R.sel].map((i) => ({ i, n: [...P.notes[i]] }));
  const copy = e.altKey;
  let moved = false,
    copied = false,
    lastM = H.n[1];
  drag(
    e,
    (ev) => {
      const r = at(ev);
      const ds = r.step - q.step;
      if (!moved && Math.abs(ds * R.stepW) < 4 && r.row === q.row) return;
      moved = true;
      if (H.edge) {
        for (const o of orig) {
          const n = P.notes[o.i];
          const end = Math.round((o.n[0] + o.n[2] + ds) / R.snap) * R.snap;
          n[2] = Math.max(1, Math.min(P.len - n[0], end - o.n[0]));
        }
      } else {
        if (copy && !copied) {
          for (const o of orig) P.notes.push([...o.n]);
          copied = true;
        }
        const minS = Math.min(...orig.map((o) => o.n[0])),
          maxS = Math.max(...orig.map((o) => o.n[0]));
        const d = Math.max(-minS, Math.min(P.len - 1 - maxS, Math.round(ds / R.snap) * R.snap));
        let dr = r.row - q.row;
        const rl = rowList();
        for (const o of orig) {
          const n = P.notes[o.i];
          n[0] = o.n[0] + d;
          if (P.drums) {
            const ri = Math.max(0, Math.min(rl.length - 1, rowOf(o.n[1]) + dr));
            n[1] = rl[ri];
          } else n[1] = Math.max(LO, Math.min(HI, lockKey(o.n[1] - dr)));
        }
        const m = P.notes[H.i][1];
        if (m !== lastM) {
          lastM = m;
          audition(m, H.n[3]);
        }
      }
      view.redraw();
    },
    () => {
      if (moved) commit(H.edge ? 'Resize notes' : copied ? 'Copy notes' : 'Move notes');
    },
  );
}
function boxSelect(e, q) {
  const P = pat();
  const x0 = q.cx,
    y0 = q.cy;
  if (!e.shiftKey) R.sel.clear();
  const before = new Set(R.sel);
  drag(
    e,
    (ev) => {
      const r = at(ev);
      R.band = { x: Math.min(x0, r.cx), y: Math.min(y0, r.cy), w: Math.abs(r.cx - x0), h: Math.abs(r.cy - y0) };
      R.sel = new Set(before);
      const rh = rowH();
      P.notes.forEach((n, i) => {
        const x = KEYS + n[0] * R.stepW,
          y = RUL + rowOf(n[1]) * rh,
          nw = (P.drums ? 1 : n[2]) * R.stepW;
        if (x < R.band.x + R.band.w && x + nw > R.band.x && y < R.band.y + R.band.h && y + rh > R.band.y) R.sel.add(i);
      });
      view.redraw();
    },
    () => {
      R.band = null;
      view.redraw();
      emit('change', 'sel-notes');
    },
  );
}
function paintDrums(e, q, H) {
  const P = pat();
  const adding = !H;
  const done = new Set();
  const apply = (r) => {
    if (r.midi == null || r.step < 0 || r.step >= P.len) return;
    const st = snapDown(r.step);
    const k = st + ':' + r.midi;
    if (done.has(k)) return;
    done.add(k);
    const i = P.notes.findIndex((n) => n[0] === st && n[1] === r.midi);
    if (adding && i < 0) {
      P.notes.push([st, r.midi, 1, R.vel]);
      audition(r.midi, R.vel);
    } else if (!adding && i >= 0) P.notes.splice(i, 1);
    view.redraw();
  };
  R.sel.clear();
  if (H && !adding) {
    P.notes.splice(H.i, 1);
    done.add(H.n[0] + ':' + H.n[1]);
    view.redraw();
  } else apply(q);
  drag(
    e,
    (ev) => apply(at(ev)),
    () => commit(adding ? 'Add hits' : 'Remove hits'),
  );
}
function eraseDrag(e, H) {
  const P = pat();
  let n = 0;
  const kill = (h2) => {
    if (!h2) return;
    // right-click on a selected note deletes the whole selection
    if (R.sel.has(h2.i) && R.sel.size > 1) {
      P.notes = P.notes.filter((_, i) => !R.sel.has(i));
      R.sel.clear();
      n += 2;
    } else {
      P.notes.splice(h2.i, 1);
      R.sel.clear();
      n++;
    }
    view.redraw();
  };
  kill(H);
  drag(
    e,
    (ev) => kill(hit(at(ev))),
    () => n && commit('Delete notes'),
  );
}
function velDown(e) {
  const P = pat();
  const set = (ev) => {
    const q = at(ev);
    const hh = $('#rollView').clientHeight;
    const v = Math.round(Math.min(1, Math.max(0.05, (hh - 4 - q.y) / (VELH - 14))) * 100) / 100;
    P.notes.forEach((n, i) => {
      if (R.sel.size && !R.sel.has(i)) return;
      if (Math.abs(n[0] + 0.25 - q.step) < Math.max(0.6, 4 / R.stepW)) n[3] = v;
    });
    view.redraw();
  };
  set(e);
  drag(e, set, () => commit('Velocity'));
}
// the key under the pointer in the keyboard column: beside a black key, the white key above or below it
function keyAt(q) {
  const m = q.midi;
  if (m == null || drumsMode() || !isBlack(m) || q.x < BLACKW) return m;
  const frac = (q.cy - RUL) / rowH() - q.row;
  const w = frac < 0.5 ? m + 1 : m - 1;
  return w >= LO && w <= HI ? w : m;
}
function keysDown(e, q) {
  let cur = keyAt(q);
  if (cur == null) return;
  let v = liveDown(cur);
  drag(
    e,
    (ev) => {
      const r = { ...at(ev), midi: keyAt(at(ev)) };
      if (r.midi != null && r.midi !== cur) {
        liveUp(cur, v);
        cur = r.midi;
        v = liveDown(cur);
      }
    },
    () => liveUp(cur, v),
  );
}

/* ---------- sound ---------- */
// the track that plays the open pattern (to hear it with the right instrument)
export function patTrack() {
  const S = app.song;
  const t = S.tracks[app.sel.track];
  const p = pat();
  if (t && p && t.clips.some((c) => c.p === app.sel.pat)) return app.sel.track;
  const i = S.tracks.findIndex((x) => x.clips.some((c) => c.p === app.sel.pat));
  if (i >= 0) return i;
  if (t && p && !!t.inst.kit === p.drums) return app.sel.track;
  return -1;
}
export function liveDown(m, vel = R.vel) {
  const P = audio();
  const ti = patTrack();
  let v;
  if (ti >= 0) v = P.live(ti, m, vel);
  else {
    const inst = fromPreset(drumsMode() ? 'drums' : 'lead');
    v = playNote(P.ac, P.mx.masterIn, inst, m, P.ac.currentTime + 0.005, null, vel);
  }
  R.held.set(m, (R.held.get(m) || 0) + 1);
  view.redraw();
  return v;
}
export function liveUp(m, v) {
  if (v) v.release();
  const n = (R.held.get(m) || 1) - 1;
  if (n <= 0) R.held.delete(m);
  else R.held.set(m, n);
  view.redraw();
}
function audition(m, vel = R.vel) {
  const v = liveDown(m, vel);
  setTimeout(() => liveUp(m, v), drumsMode() ? 60 : 220);
}

/* ---------- step input & recording ---------- */
// a note played while recording with the transport stopped: goes in at the cursor, which moves on
export function stepInput(m, vel) {
  const P = pat();
  if (!P) return false;
  const len = P.drums ? 1 : R.noteLen;
  P.notes.push([R.cursor, m, Math.min(len, P.len - R.cursor), vel]);
  R.cursor = (R.cursor + (P.drums ? R.snap : len)) % P.len;
  commit('Step input');
  return true;
}
export const rollState = R;

/* ---------- keyboard ---------- */
export function rollKey(e) {
  const P = pat();
  if (!P) return false;
  const k = e.key;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && k.toLowerCase() === 'a') {
    R.sel = new Set(P.notes.map((_, i) => i));
    view.redraw();
    return true;
  }
  if (mod && k.toLowerCase() === 'c') return copyNotes();
  if (mod && k.toLowerCase() === 'x') return copyNotes() && delSel('Cut notes');
  if (mod && k.toLowerCase() === 'v') return pasteNotes();
  if (mod && k.toLowerCase() === 'd') return dupNotes();
  if (k === 'Delete' || k === 'Backspace') return R.sel.size ? delSel('Delete notes') : false;
  if (k === 'Escape' && R.sel.size) {
    R.sel.clear();
    view.redraw();
    return true;
  }
  if (!R.sel.size) return false;
  const ns = [...R.sel].map((i) => P.notes[i]);
  if (k === 'ArrowLeft' || k === 'ArrowRight') {
    const d = (k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? SB : R.snap);
    if (ns.every((n) => n[0] + d >= 0 && n[0] + d < P.len)) ns.forEach((n) => (n[0] += d));
    commit('Move notes');
    return true;
  }
  if (k === 'ArrowUp' || k === 'ArrowDown') {
    const d = (k === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 12 : 1);
    if (P.drums) {
      const rl = rowList();
      ns.forEach((n) => (n[1] = rl[Math.max(0, Math.min(rl.length - 1, rowOf(n[1]) - d))]));
    } else if (ns.every((n) => n[1] + d >= LO && n[1] + d <= HI)) ns.forEach((n) => (n[1] += d));
    if (ns.length === 1) audition(ns[0][1], ns[0][3]);
    commit('Move notes');
    return true;
  }
  return false;
}
function delSel(label) {
  const P = pat();
  P.notes = P.notes.filter((_, i) => !R.sel.has(i));
  R.sel.clear();
  commit(label);
  return true;
}
function copyNotes() {
  const P = pat();
  const ns = R.sel.size ? [...R.sel].map((i) => P.notes[i]) : [];
  if (!ns.length) return false;
  const a = Math.min(...ns.map((n) => n[0]));
  clip = ns.map((n) => [n[0] - a, n[1], n[2], n[3]]);
  toast(`Copied ${ns.length} note${ns.length > 1 ? 's' : ''}`);
  return true;
}
function pasteNotes() {
  const P = pat();
  if (!clip) return false;
  // at the cursor, or right after the selection
  let at0 = R.cursor;
  if (R.sel.size) at0 = Math.max(...[...R.sel].map((i) => P.notes[i][0] + (P.drums ? 1 : P.notes[i][2])));
  const add = clip.map((n) => [n[0] + at0, n[1], n[2], n[3]]).filter((n) => n[0] < P.len);
  const first = P.notes.length;
  P.notes.push(...add);
  R.sel = new Set(add.map((_, i) => first + i));
  if (add.length) R.cursor = Math.min(P.len - 1, Math.max(...add.map((n) => n[0] + 1)));
  commit('Paste notes');
  return true;
}
function dupNotes() {
  const P = pat();
  if (!R.sel.size) return false;
  const ns = [...R.sel].map((i) => P.notes[i]);
  const a = Math.min(...ns.map((n) => n[0])),
    b = Math.max(...ns.map((n) => n[0] + (P.drums ? 1 : n[2])));
  const span = Math.ceil((b - a) / R.snap) * R.snap || R.snap;
  const add = ns.map((n) => [n[0] + span, n[1], n[2], n[3]]).filter((n) => n[0] < P.len);
  const first = P.notes.length;
  P.notes.push(...add);
  R.sel = new Set(add.map((_, i) => first + i));
  commit('Duplicate notes');
  return true;
}
void SCALES;
void DRUMS;
void prefs;
void savePrefs;
