// Small DOM helpers: queries, element building, toasts, dialogs, menus, and a canvas that scrolls.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}

/* ---------- toasts ---------- */
export function toast(msg, err = false) {
  const box = $('#toasts');
  const t = h('div', { class: 'toast' + (err ? ' err' : ''), role: 'status' }, msg);
  box.append(t);
  setTimeout(() => t.classList.add('out'), err ? 4200 : 2200);
  setTimeout(() => t.remove(), err ? 4700 : 2700);
}

/* ---------- dialogs ---------- */
let dlgOpen = null;
export const dialogOpen = () => !!dlgOpen;
// a modal with a body element and buttons; resolves with the chosen button's value (null on Esc / outside click)
export function dialog(title, body, buttons = [{ label: 'OK', value: true, main: true }], { wide = false } = {}) {
  closeMenus();
  return new Promise((resolve) => {
    const back = h('div', { class: 'dlgBack' });
    const box = h(
      'div',
      { class: 'dlg' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('h2', {}, title),
      body,
    );
    const row = h('div', { class: 'dlgBtns' });
    const done = (v) => {
      back.remove();
      document.removeEventListener('keydown', key, true);
      dlgOpen = null;
      resolve(v);
    };
    for (const b of buttons)
      row.append(h('button', { class: 'btn' + (b.main ? ' main' : '') + (b.danger ? ' danger' : ''), onclick: () => done(typeof b.value === 'function' ? b.value() : b.value) }, b.label)); // prettier-ignore
    if (buttons.length) box.append(row);
    back.append(box);
    back.addEventListener('pointerdown', (e) => e.target === back && done(null));
    const key = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        done(null);
      } else if (
        e.key === 'Enter' &&
        e.target.tagName !== 'TEXTAREA' &&
        e.target.tagName !== 'BUTTON' &&
        !e.target.dataset.ownEnter
      ) {
        // prettier-ignore
        const m = buttons.find((b) => b.main);
        if (m) {
          e.preventDefault();
          e.stopPropagation();
          done(typeof m.value === 'function' ? m.value() : m.value);
        }
      }
    };
    document.addEventListener('keydown', key, true);
    document.body.append(back);
    dlgOpen = { done };
    setTimeout(() => (box.querySelector('input,select,textarea') || box.querySelector('.btn.main'))?.focus(), 0);
  });
}
export function closeDialog() {
  if (dlgOpen) dlgOpen.done(null);
}
export async function ask(title, label, value = '', { max = 48 } = {}) {
  const inp = h('input', { type: 'text', value, maxlength: max, 'aria-label': label });
  const v = await dialog(title, h('label', { class: 'fld' }, label, inp), [
    { label: 'Cancel', value: null },
    { label: 'OK', value: () => inp.value.trim(), main: true },
  ]);
  return v || null;
}
export function confirm(title, msg, yes = 'OK', danger = false) {
  return dialog(title, h('p', {}, msg), [
    { label: 'Cancel', value: false },
    { label: yes, value: true, main: !danger, danger },
  ]);
}

/* ---------- menus ---------- */
let menuEl = null;
export function closeMenus() {
  if (menuEl) menuEl.remove();
  menuEl = null;
}
// items: [{ label, key, action, disabled, sep, checked }]; at: an element (below it) or {x, y}
export function menu(items, at) {
  closeMenus();
  const m = h('div', { class: 'menu', role: 'menu' });
  for (const it of items) {
    if (it.sep) {
      m.append(h('div', { class: 'sep' }));
      continue;
    }
    if (it.head) {
      m.append(h('div', { class: 'mhead' }, it.head));
      continue;
    }
    m.append(
      h(
        'button',
        {
          role: 'menuitem',
          disabled: it.disabled,
          class: it.checked ? 'checked' : '',
          onclick: () => {
            closeMenus();
            it.action && it.action();
          },
        },
        h('span', {}, it.label),
        it.key ? h('kbd', {}, it.key) : null,
      ),
    );
  }
  document.body.append(m);
  const r = at.getBoundingClientRect ? at.getBoundingClientRect() : { left: at.x, bottom: at.y };
  const W = m.offsetWidth,
    H = m.offsetHeight;
  m.style.left = Math.max(4, Math.min(innerWidth - W - 4, r.left)) + 'px';
  m.style.top = Math.max(4, Math.min(innerHeight - H - 4, r.bottom + 2)) + 'px';
  menuEl = m;
  setTimeout(() => m.querySelector('button:not([disabled])')?.focus(), 0);
  return m;
}
// a press outside the open menu closes it; in the capture phase, so a press that opens a new menu
// (a right-click on a clip, say) closes the old one first instead of closing the new one straight away
document.addEventListener(
  'pointerdown',
  (e) => {
    if (menuEl && !menuEl.contains(e.target)) closeMenus();
  },
  true,
);
document.addEventListener('keydown', (e) => {
  if (!menuEl) return;
  if (e.key === 'Escape') {
    closeMenus();
    e.stopPropagation();
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const bs = [...menuEl.querySelectorAll('button:not([disabled])')];
    const i = bs.indexOf(document.activeElement);
    bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length]?.focus();
    e.preventDefault();
  }
});

/* ---------- a canvas view over a large scrolling area ---------- */
// The canvas stays the size of the box; a spacer gives the scrollbars the content size; draw() gets the scroll.
export class ScrollCanvas {
  constructor(box, { draw, size }) {
    this.box = box;
    this.drawFn = draw;
    this.sizeFn = size;
    box.classList.add('scv');
    this.spacer = h('div', { class: 'scvSpace' });
    this.cv = h('canvas', { class: 'scvCanvas' });
    box.append(this.spacer, this.cv);
    this.ctx = this.cv.getContext('2d');
    this.queued = false;
    box.addEventListener('scroll', () => this.redraw());
    new ResizeObserver(() => this.redraw(true)).observe(box);
  }
  get sx() {
    return this.box.scrollLeft;
  }
  get sy() {
    return this.box.scrollTop;
  }
  // content coordinates of a pointer event
  pt(e) {
    const r = this.box.getBoundingClientRect();
    return {
      x: e.clientX - r.left,
      y: e.clientY - r.top,
      cx: e.clientX - r.left + this.sx,
      cy: e.clientY - r.top + this.sy,
    };
  }
  redraw(now = false) {
    if (now) return this.paint();
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      this.paint();
    });
  }
  paint() {
    const [W, H] = this.sizeFn();
    this.spacer.style.width = W + 'px';
    this.spacer.style.height = H + 'px';
    const w = this.box.clientWidth,
      hh = this.box.clientHeight,
      dpr = window.devicePixelRatio || 1;
    if (this.cv.width !== Math.round(w * dpr) || this.cv.height !== Math.round(hh * dpr)) {
      this.cv.width = Math.round(w * dpr);
      this.cv.height = Math.round(hh * dpr);
      this.cv.style.width = w + 'px';
      this.cv.style.height = hh + 'px';
    }
    this.cv.style.transform = `translate(${this.sx}px, ${this.sy}px)`;
    const c = this.ctx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, hh);
    this.drawFn(c, this.sx, this.sy, w, hh);
  }
}

// a pointer drag: calls move(e) and up(e) until the pointer is released
export function drag(e, move, up) {
  const el = e.target;
  try {
    el.setPointerCapture(e.pointerId);
  } catch (x) {}
  const mv = (ev) => move && move(ev);
  const end = (ev) => {
    el.removeEventListener('pointermove', mv);
    el.removeEventListener('pointerup', end);
    el.removeEventListener('pointercancel', end);
    up && up(ev);
  };
  el.addEventListener('pointermove', mv);
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}
export const typing = (e) => {
  const t = e.target;
  if (t && t.tagName === 'INPUT' && ['range', 'checkbox', 'button', 'color', 'radio'].includes(t.type)) return false;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
};
