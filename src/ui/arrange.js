// The arrangement: one lane per track, clips of patterns laid out in bars.
//
//   ruler           click: move the playhead · drag: set the loop region
//   empty lane      click: place the selected pattern (or a new empty one) · drag: select clips in a box
//   clip            click: select (Shift adds) · drag: move (Alt/Ctrl copies) · drag its right edge: resize
//                   (a clip longer than its pattern repeats it) · double-click: open it · right-click: more
//   Delete removes, Ctrl+D duplicates, Ctrl+C / Ctrl+V copy and paste at the playhead
import { app, prefs, commit, emit, on, savePrefs } from '../state.js';
import { SB, LIMITS, COLORS, addPat, addTrack, songEnd, noteName } from '../engine/song.js';
import { PRESETS, PRESET_GROUPS, fromPreset } from '../engine/instruments.js';
import { audio, playerIfAny } from '../audio.js';
import { LOOP } from '../engine/loops.js';
import { placeLoop } from '../engine/demos.js';
import { $, h, esc, ScrollCanvas, drag, menu, ask, confirm, toast } from './dom.js';

export const ROW = 46;
export const RULER = 26;
let view = null;
const barW = () => prefs.zoomArr;
const stepW = () => barW() / SB;
const snap = () => +$('#arrSnap').value || SB;
const isDrums = (t) => !!(t && t.inst.kit);
const key = (ti, ci) => ti + ':' + ci;
let clipboard = null;

export function initArrange() {
  view = new ScrollCanvas($('#arrView'), { draw, size });
  const box = $('#arrView');
  box.addEventListener('scroll', () => ($('#heads').scrollTop = box.scrollTop));
  box.addEventListener('pointerdown', down);
  box.addEventListener('pointermove', hover);
  box.addEventListener('pointerleave', () => hoverEdge && ((hoverEdge = null), view.redraw()));
  box.addEventListener('contextmenu', (e) => e.preventDefault());
  box.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, view.pt(e).x);
    },
    { passive: false },
  );
  // loops dragged in from the Loops tab
  box.addEventListener('dragover', (e) => {
    if ([...e.dataTransfer.types].includes('text/x-loop')) e.preventDefault();
  });
  box.addEventListener('drop', (e) => {
    const id = e.dataTransfer.getData('text/x-loop');
    if (!LOOP[id]) return;
    e.preventDefault();
    const p = view.pt(e);
    const ti = Math.floor((p.cy - RULER) / ROW);
    dropLoop(id, ti, Math.max(0, Math.floor(p.cx / stepW() / SB) * SB));
  });
  $('#addTrack').addEventListener('click', (e) => addTrackMenu(e.currentTarget));
  $('#arrSnap').addEventListener('change', () => ($('#arrSnap').dataset.v = $('#arrSnap').value));
  on('change', (what) => {
    if (what !== 'pos') drawHeads();
    view.redraw();
  });
  on('pos', () => view.redraw());
  drawHeads();
}
export const redrawArr = () => view && view.redraw();
export function zoom(f, anchorX = null) {
  const box = $('#arrView');
  const ax = anchorX ?? box.clientWidth / 2;
  const at = (box.scrollLeft + ax) / barW();
  prefs.zoomArr = Math.min(200, Math.max(8, prefs.zoomArr * f));
  savePrefs();
  view.paint();
  box.scrollLeft = at * barW() - ax;
  view.redraw();
}
function size() {
  return [(app.song.bars + 8) * barW(), RULER + (app.song.tracks.length + 1) * ROW + 40];
}
// keep the playhead in view while playing
export function follow(step) {
  const box = $('#arrView');
  const x = step * stepW();
  if (x < box.scrollLeft || x > box.scrollLeft + box.clientWidth - 40) box.scrollLeft = Math.max(0, x - 40);
}

/* ---------- track headers ---------- */
export function drawHeads() {
  const S = app.song;
  const box = $('#heads');
  box.innerHTML = '';
  S.tracks.forEach((t, ti) => {
    const row = h(
      'div',
      {
        class: 'head' + (ti === app.sel.track ? ' sel' : ''),
        style: { height: ROW + 'px', '--c': t.color },
        'data-t': ti,
        onpointerdown: (e) => {
          if (e.target.closest('button,input')) return;
          selectTrack(ti);
        },
      },
      h('span', { class: 'chip', title: 'Colour', onclick: (e) => colorMenu(ti, e.currentTarget) }),
      h(
        'div',
        { class: 'hname' },
        h('b', { title: 'Double-click to rename', ondblclick: () => renameTrack(ti) }, t.name),
        h(
          'button',
          {
            class: 'instB',
            title: 'Edit this track’s instrument',
            onclick: () => {
              selectTrack(ti);
              emit('tab', 'inst');
            },
          },
          t.inst.name || 'Instrument',
        ),
      ),
      h(
        'button',
        {
          class: 'ms' + (t.mute ? ' on' : ''),
          title: 'Mute',
          'aria-pressed': t.mute,
          onclick: () => toggle(ti, 'mute'),
        },
        'M',
      ),
      h(
        'button',
        {
          class: 'ms solo' + (t.solo ? ' on' : ''),
          title: 'Solo',
          'aria-pressed': t.solo,
          onclick: () => toggle(ti, 'solo'),
        },
        'S',
      ),
      h('input', {
        type: 'range',
        class: 'hvol',
        min: 0,
        max: 1,
        step: 0.01,
        value: t.vol,
        title: 'Volume',
        'aria-label': t.name + ' volume',
        oninput: (e) => {
          t.vol = +e.target.value;
          playerIfAny()?.mixOnly(app.song);
        },
        onchange: () => commit('Volume', 'mix'),
      }),
      h(
        'button',
        {
          class: 'more',
          title: 'Track options',
          'aria-label': 'Track options',
          onclick: (e) => trackMenu(ti, e.currentTarget),
        },
        '⋯',
      ),
    );
    box.append(row);
  });
  box.append(h('div', { style: { height: '120px' } }));
  box.scrollTop = $('#arrView').scrollTop;
}
export function selectTrack(ti) {
  if (app.sel.track === ti) return;
  app.sel.track = ti;
  emit('change', 'sel');
}
function toggle(ti, k) {
  app.song.tracks[ti][k] = !app.song.tracks[ti][k];
  commit(k === 'mute' ? 'Mute' : 'Solo', 'mix');
}
async function renameTrack(ti) {
  const t = app.song.tracks[ti];
  const n = await ask('Rename track', 'Name', t.name, { max: 24 });
  if (!n) return;
  t.name = n;
  commit('Rename track');
}
function colorMenu(ti, at) {
  const m = menu([], at);
  m.classList.add('swatches');
  for (const c of COLORS)
    m.append(
      h('button', {
        class: 'sw',
        style: { background: c },
        'aria-label': c,
        onclick: () => {
          app.song.tracks[ti].color = c;
          m.remove();
          commit('Track colour');
        },
      }),
    );
}
function trackMenu(ti, at) {
  const S = app.song;
  menu(
    [
      { label: 'Rename…', action: () => renameTrack(ti) },
      { label: 'Edit instrument', action: () => (selectTrack(ti), emit('tab', 'inst')) },
      { label: 'Duplicate track', action: () => dupTrack(ti) },
      { sep: true },
      { label: 'Move up', disabled: ti === 0, action: () => moveTrack(ti, -1) },
      { label: 'Move down', disabled: ti === S.tracks.length - 1, action: () => moveTrack(ti, 1) },
      { sep: true },
      { label: 'Delete track', action: () => delTrack(ti) },
    ],
    at,
  );
}
function dupTrack(ti) {
  const S = app.song;
  const t = JSON.parse(JSON.stringify(S.tracks[ti]));
  t.id = Math.random().toString(36).slice(2, 10);
  t.name = (t.name + ' copy').slice(0, 24);
  S.tracks.splice(ti + 1, 0, t);
  app.sel.track = ti + 1;
  app.sel.clips.clear();
  commit('Duplicate track');
}
function moveTrack(ti, d) {
  const S = app.song;
  const [t] = S.tracks.splice(ti, 1);
  S.tracks.splice(ti + d, 0, t);
  app.sel.track = ti + d;
  app.sel.clips.clear();
  commit('Move track');
}
async function delTrack(ti) {
  const S = app.song;
  if (
    S.tracks[ti].clips.length &&
    !(await confirm('Delete track', `Delete “${S.tracks[ti].name}” and its clips?`, 'Delete', true))
  )
    return;
  S.tracks.splice(ti, 1);
  app.sel.clips.clear();
  app.sel.track = Math.max(0, Math.min(ti, S.tracks.length - 1));
  commit('Delete track');
}
export function addTrackMenu(at) {
  const items = [];
  for (const g of PRESET_GROUPS) {
    items.push({ head: g });
    for (const [k, p] of Object.entries(PRESETS))
      if (p.group === g) items.push({ label: p.name, action: () => newTrack(k) });
  }
  const mine = Object.entries(prefs.myPresets || {});
  if (mine.length) {
    items.push({ head: 'My sounds' });
    for (const [name, inst] of mine) items.push({ label: name, action: () => newTrack(null, inst) });
  }
  menu(items, at).classList.add('tall');
}
export function newTrack(presetKey, inst = null) {
  const S = app.song;
  const ti = addTrack(S, presetKey || (inst && inst.kit ? 'drums' : 'lead'));
  if (inst) {
    S.tracks[ti].inst = JSON.parse(JSON.stringify(inst));
    S.tracks[ti].name = inst.name || S.tracks[ti].name;
  }
  app.sel.track = ti;
  commit('Add track');
  requestAnimationFrame(() => ($('#arrView').scrollTop = RULER + ti * ROW - 60));
  return ti;
}
function dropLoop(id, ti, at) {
  const S = app.song;
  const L = LOOP[id];
  const t = S.tracks[ti];
  const ok = t && isDrums(t) === L.drums;
  const nt = placeLoop(S, L, ok ? ti : null, at);
  if (!ok) S.tracks[nt].inst = fromPreset(L.inst);
  S.bars = Math.max(S.bars, Math.ceil(songEnd(S) / SB));
  app.sel.track = nt;
  app.sel.pat = S.tracks[nt].clips.at(-1).p;
  commit('Add loop');
  toast(`Added “${L.name}”`);
}
export function addLoopAt(id) {
  const S = app.song;
  const L = LOOP[id];
  const t = S.tracks[app.sel.track];
  const ti = t && isDrums(t) === L.drums ? app.sel.track : -1;
  // at the playhead, or after the last clip on that track
  let at = Math.floor(app.playhead / SB) * SB;
  if (ti >= 0) {
    const busy = t.clips.some((c) => c.at < at + L.len && c.at + c.len > at);
    if (busy) at = Math.ceil(Math.max(0, ...t.clips.map((c) => c.at + c.len)) / SB) * SB;
  }
  dropLoop(id, ti, at);
}

/* ---------- drawing ---------- */
function draw(c, sx, sy, w, hh) {
  const S = app.song,
    bw = barW(),
    sw = stepW();
  const css = getComputedStyle(document.documentElement);
  const C = (n) => css.getPropertyValue(n).trim();
  const P = playerIfAny();
  // lanes
  for (let ti = 0; ti <= S.tracks.length; ti++) {
    const y = RULER + ti * ROW - sy;
    if (y > hh || y + ROW < RULER) continue;
    c.fillStyle =
      ti === S.tracks.length
        ? 'transparent'
        : ti === app.sel.track
          ? C('--lane-sel')
          : ti % 2
            ? C('--lane2')
            : C('--lane1');
    c.fillRect(0, y, w, ROW);
  }
  const songW = S.bars * bw - sx;
  // past the end of the song
  c.fillStyle = 'rgba(0,0,0,.35)';
  c.fillRect(Math.max(0, songW), RULER, w, hh);
  // loop region
  if (S.loop.on) {
    c.fillStyle = 'rgba(255,212,59,.06)';
    c.fillRect(S.loop.start * bw - sx, RULER, (S.loop.end - S.loop.start) * bw, hh);
  }
  // grid
  const b0 = Math.floor(sx / bw),
    b1 = Math.ceil((sx + w) / bw);
  for (let b = b0; b <= b1; b++) {
    const x = Math.round(b * bw - sx) + 0.5;
    c.fillStyle = b % 4 === 0 ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.07)';
    c.fillRect(x, RULER, 1, hh);
    if (bw >= 40)
      for (let q = 1; q < 4; q++) {
        c.fillStyle = 'rgba(255,255,255,.03)';
        c.fillRect(Math.round(x + (q * bw) / 4), RULER, 1, hh);
      }
  }
  // clips
  c.font = '600 11px system-ui, sans-serif';
  c.textBaseline = 'top';
  S.tracks.forEach((t, ti) => {
    const y = RULER + ti * ROW - sy + 3;
    if (y > hh || y + ROW < RULER) return;
    const silent = S.tracks.some((x) => x.solo) ? !t.solo : t.mute;
    t.clips.forEach((cl, ci) => {
      const x = cl.at * sw - sx,
        cw = cl.len * sw;
      if (x > w || x + cw < 0) return;
      const p = S.pats[cl.p];
      const sel = app.sel.clips.has(key(ti, ci));
      const col = p ? p.color : '#888';
      c.globalAlpha = silent ? 0.4 : 1;
      c.fillStyle = col + (cl.p === app.sel.pat ? 'ee' : 'b0');
      roundRect(c, x + 1, y, Math.max(3, cw - 2), ROW - 6, 4);
      c.fill();
      if (sel) {
        c.strokeStyle = '#fff';
        c.lineWidth = 2;
        roundRect(c, x + 1, y, Math.max(3, cw - 2), ROW - 6, 4);
        c.stroke();
      }
      if (p) {
        // where the pattern repeats
        c.fillStyle = 'rgba(0,0,0,.35)';
        for (let o = p.len; o < cl.len; o += p.len) c.fillRect(x + o * sw, y + 2, 1, ROW - 10);
        // a picture of the notes
        if (p.notes.length && cw > 6) {
          let lo = 127,
            hi = 0;
          for (const n of p.notes) {
            lo = Math.min(lo, n[1]);
            hi = Math.max(hi, n[1]);
          }
          const span = Math.max(6, hi - lo),
            top = y + 15,
            ht = ROW - 24;
          c.fillStyle = 'rgba(0,0,0,.55)';
          c.save();
          c.beginPath();
          c.rect(x + 1, y, cw - 2, ROW - 6);
          c.clip();
          for (let o = 0; o < cl.len; o += p.len)
            for (const [st, m, l] of p.notes) {
              if (o + st >= cl.len) continue;
              const nx = x + (o + st) * sw,
                ny = top + ht - ((m - lo) / span) * ht;
              c.fillRect(nx, ny - 1, Math.max(1.5, Math.min(l, cl.len - o - st) * sw - 1), 2.5);
            }
          c.restore();
        }
        if (cw > 24) {
          c.fillStyle = 'rgba(0,0,0,.8)';
          c.save();
          c.beginPath();
          c.rect(x + 1, y, cw - 4, ROW - 6);
          c.clip();
          c.fillText(p.name, x + 5, y + 3);
          c.restore();
        }
      }
      // a grip on the right edge: drag it to make the clip longer
      const hot = hoverEdge && hoverEdge.ti === ti && hoverEdge.ci === ci;
      if ((sel || hot) && cw > 16) {
        c.fillStyle = hot ? '#fff' : 'rgba(255,255,255,.85)';
        roundRect(c, x + cw - 7, y + 6, 5, ROW - 18, 2);
        c.fill();
      }
      c.globalAlpha = 1;
    });
  });
  // rubber band
  if (band) {
    c.fillStyle = 'rgba(77,171,247,.15)';
    c.strokeStyle = '#4dabf7';
    c.lineWidth = 1;
    c.fillRect(band.x - sx, band.y - sy, band.w, band.h);
    c.strokeRect(band.x - sx + 0.5, band.y - sy + 0.5, band.w, band.h);
  }
  // ruler
  c.fillStyle = C('--ruler');
  c.fillRect(0, 0, w, RULER);
  if (S.loop.on || true) {
    const lx = S.loop.start * bw - sx,
      lw = (S.loop.end - S.loop.start) * bw;
    c.fillStyle = S.loop.on ? 'rgba(255,212,59,.75)' : 'rgba(255,255,255,.12)';
    c.fillRect(lx, RULER - 7, lw, 5);
  }
  c.fillStyle = C('--dim');
  c.font = '11px system-ui, sans-serif';
  c.textBaseline = 'middle';
  const every = bw < 18 ? 4 : bw < 30 ? 2 : 1;
  for (let b = b0; b <= b1; b++) {
    const x = Math.round(b * bw - sx) + 0.5;
    if (b % every === 0) {
      c.fillStyle = b % 4 === 0 ? C('--text') : C('--dim');
      c.fillText(String(b + 1), x + 4, 9);
      c.fillRect(x, 3, 1, RULER - 3);
    }
  }
  c.fillStyle = 'rgba(255,255,255,.15)';
  c.fillRect(0, RULER - 1, w, 1);
  // song end
  c.fillStyle = '#ff6b6b';
  c.fillRect(Math.round(songW), 0, 2, hh);
  // playhead
  const pos = P && P.playing ? P.position() : app.playhead;
  const px = Math.round(pos * sw - sx);
  c.fillStyle = P && P.playing ? '#fff' : '#38d9a9';
  c.fillRect(px, 0, 1.5, hh);
  c.beginPath();
  c.moveTo(px - 5, 0);
  c.lineTo(px + 6, 0);
  c.lineTo(px + 0.5, 7);
  c.fill();
  void esc;
  void noteName;
}
// make the clip's pattern as long as the clip, copying its notes into the repeats, so each one can be changed
function extendPattern(ti, ci) {
  const S = app.song;
  const c = S.tracks[ti].clips[ci];
  const p = S.pats[c.p];
  const len = Math.min(LIMITS.patLen, c.len);
  if (len <= p.len) return;
  const add = [];
  for (let o = p.len; o < len; o += p.len)
    for (const n of p.notes) if (o + n[0] < len) add.push([o + n[0], n[1], Math.min(n[2], len - o - n[0]), n[3]]);
  // other clips of this pattern sound the same: the new bars are copies of what they repeated
  p.len = len;
  p.notes.push(...add);
  app.sel.pat = c.p;
  commit('Extend pattern');
  toast(`“${p.name}” is now ${len % SB ? len + ' steps' : len / SB + ' bars'} long`);
}
function roundRect(c, x, y, w, hh, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + hh, r);
  c.arcTo(x + w, y + hh, x, y + hh, r);
  c.arcTo(x, y + hh, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

/* ---------- pointer ---------- */
let band = null;
let lastDown = { t: 0, k: '' };
let hoverEdge = null;
// the pointer over a clip: a resize cursor on its right edge, a move cursor elsewhere
function hover(e) {
  if (e.buttons) return;
  const p = view.pt(e);
  const ti = Math.floor((p.cy - RULER) / ROW);
  const hit = p.y > RULER ? hitClip(ti, p.cx / stepW(), p.cx) : null;
  view.box.style.cursor = hit ? (hit.edge ? 'ew-resize' : 'grab') : '';
  const he = hit && hit.edge ? { ti, ci: hit.ci } : null;
  if (JSON.stringify(he) !== JSON.stringify(hoverEdge)) {
    hoverEdge = he;
    view.redraw();
  }
}
function hitClip(ti, step, px) {
  const t = app.song.tracks[ti];
  if (!t) return null;
  // the last drawn (topmost) first
  for (let ci = t.clips.length - 1; ci >= 0; ci--) {
    const c = t.clips[ci];
    if (step >= c.at && step < c.at + c.len) {
      const edge = (c.at + c.len) * stepW() - px < 10 && c.len * stepW() > 16;
      return { ci, c, edge };
    }
  }
  return null;
}
function down(e) {
  if (e.target !== view.cv && e.target !== view.box && e.target !== view.spacer) return;
  app.zone = 'arr';
  const S = app.song;
  const p = view.pt(e);
  const sw = stepW();
  if (p.y < RULER) return rulerDown(e, p);
  const ti = Math.floor((p.cy - RULER) / ROW);
  const step = p.cx / sw;
  if (ti >= S.tracks.length) {
    if (e.button === 0) addTrackMenu({ x: e.clientX, y: e.clientY });
    return;
  }
  const hit = hitClip(ti, step, p.cx);
  if (e.button === 2) return contextMenu(e, ti, hit, step);
  if (hit) {
    const k = key(ti, hit.ci);
    const now = performance.now();
    if (now - lastDown.t < 320 && lastDown.k === k) {
      lastDown = { t: 0, k: '' };
      openClip(ti, hit.ci);
      return;
    }
    lastDown = { t: now, k };
    if (e.shiftKey) {
      if (app.sel.clips.has(k)) app.sel.clips.delete(k);
      else app.sel.clips.add(k);
    } else if (!app.sel.clips.has(k)) {
      app.sel.clips.clear();
      app.sel.clips.add(k);
    }
    app.sel.track = ti;
    app.sel.pat = hit.c.p;
    emit('change', 'sel');
    return clipDrag(e, p, ti, hit);
  }
  // empty lane: a click places a clip, a drag selects
  const x0 = p.cx,
    y0 = p.cy;
  let moved = false;
  drag(
    e,
    (ev) => {
      const q = view.pt(ev);
      if (!moved && Math.hypot(q.cx - x0, q.cy - y0) < 5) return;
      moved = true;
      band = { x: Math.min(x0, q.cx), y: Math.min(y0, q.cy), w: Math.abs(q.cx - x0), h: Math.abs(q.cy - y0) };
      if (!ev.shiftKey) app.sel.clips.clear();
      S.tracks.forEach((t, i) => {
        const ly = RULER + i * ROW;
        if (ly + ROW < band.y || ly > band.y + band.h) return;
        t.clips.forEach((c, ci) => {
          if (c.at * sw < band.x + band.w && (c.at + c.len) * sw > band.x) app.sel.clips.add(key(i, ci));
        });
      });
      view.redraw();
    },
    () => {
      if (moved) {
        band = null;
        emit('change', 'sel');
        return;
      }
      app.sel.clips.clear();
      app.sel.track = ti;
      placeAt(ti, Math.floor(step / snap()) * snap());
    },
  );
}
// place the selected pattern (or a new one) on a track
function placeAt(ti, at) {
  const S = app.song;
  const t = S.tracks[ti];
  // the selected pattern if it belongs on this track (it's on it already, or on no track yet);
  // otherwise the last pattern used on this track, or a new one
  let p = app.sel.pat;
  const usedHere = t.clips.some((c) => c.p === p);
  const usedAnywhere = S.tracks.some((x) => x.clips.some((c) => c.p === p));
  if (p < 0 || !S.pats[p] || S.pats[p].drums !== isDrums(t) || (!usedHere && usedAnywhere)) {
    const used = t.clips.length ? t.clips[t.clips.length - 1].p : -1;
    p = used >= 0 ? used : addPat(S, { drums: isDrums(t), len: SB, color: t.color });
  }
  let len = S.pats[p].len;
  const next = Math.min(...t.clips.filter((c) => c.at > at).map((c) => c.at), Infinity);
  len = Math.max(1, Math.min(len, next - at));
  t.clips.push({ at, p, len });
  app.sel.pat = p;
  app.sel.clips = new Set([key(ti, t.clips.length - 1)]);
  S.bars = Math.max(S.bars, Math.ceil((at + len) / SB));
  commit('Add clip');
}
function clipDrag(e, p0, ti0, hit) {
  const S = app.song;
  const sw = stepW();
  const sn = snap();
  const copy = e.altKey || e.ctrlKey || e.metaKey;
  const sel = [...app.sel.clips].map((k) => k.split(':').map(Number));
  const orig = sel.map(([t, c]) => ({ t, c, at: S.tracks[t].clips[c].at, len: S.tracks[t].clips[c].len }));
  let moved = false,
    copied = false;
  drag(
    e,
    (ev) => {
      const q = view.pt(ev);
      const dx = (q.cx - p0.cx) / sw;
      if (!moved && Math.abs(q.cx - p0.cx) < 4 && Math.abs(q.cy - p0.cy) < 4) return;
      if (!moved) lastDown = { t: 0, k: '' }; // a drag is not half of a double-click
      moved = true;
      if (hit.edge) {
        // resize every selected clip by the same amount, on the snap grid
        for (const o of orig) {
          const cl = S.tracks[o.t].clips[o.c];
          const end = Math.round((o.at + o.len + dx) / sn) * sn;
          cl.len = Math.max(1, Math.min(end - o.at, S.bars * SB + 64 * SB));
        }
      } else {
        if (copy && !copied) {
          // copies stay where the originals were; the originals move
          for (const o of orig) S.tracks[o.t].clips.push({ ...S.tracks[o.t].clips[o.c] });
          copied = true;
        }
        const dAt = Math.round(dx / sn) * sn;
        const minAt = Math.min(...orig.map((o) => o.at));
        const d = Math.max(-minAt, dAt);
        let dt = Math.floor((q.cy - RULER) / ROW) - ti0;
        // only to tracks of the same kind (drums with drums), all or none
        const okRows = orig.every((o) => {
          const nt = S.tracks[o.t + dt];
          return nt && isDrums(nt) === isDrums(S.tracks[o.t]);
        });
        if (!okRows) dt = 0;
        for (const o of orig) {
          const cl = S.tracks[o.t].clips[o.c];
          cl.at = o.at + d;
          cl._dt = dt;
        }
      }
      playerIfAny()?.refresh(S);
      view.redraw();
    },
    () => {
      if (!moved) return;
      // clips that changed track
      const moves = [];
      for (const o of orig) {
        const cl = S.tracks[o.t].clips[o.c];
        if (cl._dt) moves.push({ from: o.t, ci: o.c, to: o.t + cl._dt, cl });
        delete cl._dt;
      }
      if (moves.length) {
        const rm = new Map();
        for (const m of moves) (rm.get(m.from) || rm.set(m.from, []).get(m.from)).push(m.ci);
        for (const [t, cis] of rm) cis.sort((a, b) => b - a).forEach((ci) => S.tracks[t].clips.splice(ci, 1));
        app.sel.clips.clear();
        for (const m of moves) {
          S.tracks[m.to].clips.push(m.cl);
          app.sel.clips.add(key(m.to, S.tracks[m.to].clips.length - 1));
        }
        app.sel.track = moves[0].to;
      }
      S.bars = Math.max(S.bars, Math.ceil(songEnd(S) / SB));
      commit(hit.edge ? 'Resize clip' : copied ? 'Copy clips' : 'Move clips');
    },
  );
}
function rulerDown(e, p) {
  const S = app.song;
  const bw = barW();
  const b0 = Math.max(0, Math.floor(p.cx / bw));
  let moved = false;
  drag(
    e,
    (ev) => {
      const q = view.pt(ev);
      if (!moved && Math.abs(q.cx - p.cx) < 5) return;
      moved = true;
      const b1 = Math.max(0, Math.floor(q.cx / bw));
      S.loop.start = Math.min(b0, b1);
      S.loop.end = Math.min(S.bars, Math.max(b0, b1) + 1);
      if (S.loop.end <= S.loop.start) S.loop.end = S.loop.start + 1;
      S.loop.on = true;
      view.redraw();
    },
    () => {
      if (moved) return commit('Loop region');
      const step = Math.max(0, Math.round(p.cx / stepW() / snap()) * snap());
      setPlayhead(Math.min(step, S.bars * SB - 1));
    },
  );
}
export function setPlayhead(step) {
  app.playhead = step;
  const P = playerIfAny();
  if (P && P.playing) P.seek(step);
  emit('pos');
}
function openClip(ti, ci) {
  const c = app.song.tracks[ti].clips[ci];
  app.sel.track = ti;
  app.sel.pat = c.p;
  emit('change', 'sel');
  emit('tab', 'roll');
}
function contextMenu(e, ti, hit, step) {
  const at = { x: e.clientX, y: e.clientY };
  if (hit) {
    const k = key(ti, hit.ci);
    if (!app.sel.clips.has(k)) app.sel.clips = new Set([k]);
    app.sel.track = ti;
    app.sel.pat = hit.c.p;
    emit('change', 'sel');
    menu(
      [
        { label: 'Open in editor', action: () => openClip(ti, hit.ci) },
        { label: 'Duplicate', key: 'Ctrl+D', action: duplicateClips },
        { label: 'Make unique', action: () => makeUnique(ti, hit.ci) },
        { label: 'Fit to pattern', action: () => ((hit.c.len = app.song.pats[hit.c.p].len), commit('Fit clip')) },
        {
          label: 'Extend the pattern to fill the clip',
          disabled: hit.c.len <= app.song.pats[hit.c.p].len,
          action: () => extendPattern(ti, hit.ci),
        },
        { label: 'Rename pattern…', action: () => renamePat(hit.c.p) },
        { label: 'Copy', key: 'Ctrl+C', action: copyClips },
        { sep: true },
        { label: 'Delete', key: 'Del', action: deleteClips },
      ],
      at,
    );
  } else
    menu(
      [
        {
          label: 'Paste here',
          key: 'Ctrl+V',
          disabled: !clipboard,
          action: () => pasteClips(Math.floor(step / snap()) * snap(), ti),
        },
        {
          label: 'New pattern here',
          action: () => ((app.sel.pat = -1), (app.sel.track = ti), placeNew(ti, Math.floor(step / snap()) * snap())),
        },
        { label: 'Add track…', action: () => addTrackMenu(at) },
      ],
      at,
    );
}
function placeNew(ti, at) {
  const S = app.song;
  const t = S.tracks[ti];
  app.sel.pat = addPat(S, { drums: isDrums(t), len: SB, color: t.color });
  placeAt(ti, at);
}
async function renamePat(p) {
  const P = app.song.pats[p];
  const n = await ask('Rename pattern', 'Name', P.name, { max: 32 });
  if (!n) return;
  P.name = n;
  commit('Rename pattern');
}
// the clip gets its own copy of the pattern, so editing it leaves the others alone
export function makeUnique(ti, ci) {
  const S = app.song;
  const c = S.tracks[ti].clips[ci];
  const src = S.pats[c.p];
  const p = addPat(S, {
    name: (src.name + ' b').slice(0, 32),
    drums: src.drums,
    len: src.len,
    notes: src.notes.map((n) => [...n]),
  });
  c.p = p;
  app.sel.pat = p;
  commit('Make unique');
}

/* ---------- clip commands (Delete, Ctrl+D, Ctrl+C/V) ---------- */
export function deleteClips() {
  const S = app.song;
  if (!app.sel.clips.size) return false;
  const byT = new Map();
  for (const k of app.sel.clips) {
    const [t, c] = k.split(':').map(Number);
    (byT.get(t) || byT.set(t, []).get(t)).push(c);
  }
  for (const [t, cs] of byT) cs.sort((a, b) => b - a).forEach((c) => S.tracks[t].clips.splice(c, 1));
  app.sel.clips.clear();
  commit('Delete clips');
  return true;
}
export function duplicateClips() {
  const S = app.song;
  if (!app.sel.clips.size) return false;
  const sel = [...app.sel.clips].map((k) => k.split(':').map(Number));
  const cl = sel.map(([t, c]) => [t, S.tracks[t].clips[c]]);
  const start = Math.min(...cl.map(([, c]) => c.at)),
    end = Math.max(...cl.map(([, c]) => c.at + c.len));
  const span = Math.ceil((end - start) / snap()) * snap();
  app.sel.clips.clear();
  for (const [t, c] of cl) {
    S.tracks[t].clips.push({ ...c, at: c.at + span });
    app.sel.clips.add(key(t, S.tracks[t].clips.length - 1));
  }
  S.bars = Math.max(S.bars, Math.ceil(songEnd(S) / SB));
  commit('Duplicate clips');
  return true;
}
export function copyClips() {
  const S = app.song;
  if (!app.sel.clips.size) return false;
  const sel = [...app.sel.clips].map((k) => k.split(':').map(Number));
  const start = Math.min(...sel.map(([t, c]) => S.tracks[t].clips[c].at));
  const t0 = Math.min(...sel.map(([t]) => t));
  clipboard = sel.map(([t, c]) => ({
    dt: t - t0,
    clip: { ...S.tracks[t].clips[c], at: S.tracks[t].clips[c].at - start },
  }));
  toast(`Copied ${sel.length} clip${sel.length > 1 ? 's' : ''}`);
  return true;
}
export function cutClips() {
  return copyClips() && deleteClips();
}
export function pasteClips(at = Math.floor(app.playhead / snap()) * snap(), ti0 = app.sel.track) {
  const S = app.song;
  if (!clipboard) return false;
  app.sel.clips.clear();
  for (const { dt, clip } of clipboard) {
    const t = S.tracks[ti0 + dt];
    if (!t || !S.pats[clip.p] || S.pats[clip.p].drums !== isDrums(t)) continue;
    t.clips.push({ ...clip, at: at + clip.at });
    app.sel.clips.add(key(ti0 + dt, t.clips.length - 1));
  }
  S.bars = Math.max(S.bars, Math.ceil(songEnd(S) / SB));
  commit('Paste clips');
  return true;
}
export const hasClipSel = () => app.sel.clips.size > 0;
void audio;
void esc;
