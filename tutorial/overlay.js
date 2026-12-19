// Video overlays: a visible mouse cursor with click ripples, a badge for keys pressed, chapter titles and cards.
// None of it takes pointer events, so the app behaves exactly as without it.
(() => {
  const css = `
  #__cur{position:fixed;left:0;top:0;width:26px;height:26px;pointer-events:none;z-index:2147483647;transform:translate(-3px,-2px);filter:drop-shadow(0 2px 3px rgba(0,0,0,.6))}
  #__ring{position:fixed;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:3px solid #ffd43b;pointer-events:none;z-index:2147483646;opacity:0;transform:scale(.4);transition:transform .25s ease-out,opacity .35s ease-out}
  #__ring.on{opacity:.95;transform:scale(1)}
  #__keys{position:fixed;left:50%;top:66px;transform:translateX(-50%);pointer-events:none;z-index:2147483645;display:flex;gap:8px}
  #__keys .k{font:600 20px/1 system-ui,sans-serif;color:#fff;background:rgba(20,22,30,.88);border:1px solid rgba(255,255,255,.25);border-radius:9px;padding:9px 16px;box-shadow:0 6px 18px rgba(0,0,0,.45);transition:opacity .4s}
  #__chap{position:fixed;left:50%;bottom:28px;transform:translate(-50%,20px);pointer-events:none;z-index:2147483645;opacity:0;transition:opacity .45s,transform .45s;
    font:700 26px/1.2 system-ui,sans-serif;color:#fff;background:rgba(14,15,22,.9);border:1px solid rgba(56,217,169,.6);border-radius:14px;padding:12px 26px;box-shadow:0 10px 30px rgba(0,0,0,.5)}
  #__chap small{display:block;font:600 13px/1.4 system-ui,sans-serif;color:#38d9a9;letter-spacing:.12em;text-transform:uppercase}
  #__chap.on{opacity:1;transform:translate(-50%,0)}
  #__card{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;pointer-events:none;z-index:2147483644;
    background:radial-gradient(ellipse at center,rgba(16,18,28,.93),rgba(8,9,14,.97));color:#fff;opacity:0;transition:opacity .8s;font-family:system-ui,sans-serif;text-align:center}
  #__card.on{opacity:1}
  #__card h1{margin:0;font-size:64px;font-weight:800;letter-spacing:-.01em}
  #__card p{margin:0;font-size:26px;color:#b9bccb}
  #__card .bar{width:120px;height:6px;border-radius:3px;background:linear-gradient(90deg,#ffd43b,#38d9a9,#f783ac)}
  `;
  const ready = () => {
    const st = document.createElement('style');
    st.textContent = css;
    document.head.append(st);
    const cur = document.createElement('div');
    cur.id = '__cur';
    cur.innerHTML =
      '<svg viewBox="0 0 26 26" width="26" height="26"><path d="M3 2 L3 21 L8 16.5 L11.5 24 L15 22.4 L11.6 15 L18 15 Z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    const ring = document.createElement('div');
    ring.id = '__ring';
    const keys = document.createElement('div');
    keys.id = '__keys';
    const chap = document.createElement('div');
    chap.id = '__chap';
    const card = document.createElement('div');
    card.id = '__card';
    document.body.append(cur, ring, keys, chap, card);
    const at = (x, y) => {
      cur.style.left = x + 'px';
      cur.style.top = y + 'px';
      ring.style.left = x + 'px';
      ring.style.top = y + 'px';
    };
    at(innerWidth / 2, innerHeight / 2);
    for (const ev of ['mousemove', 'pointermove', 'dragover', 'drag'])
      addEventListener(ev, (e) => e.clientX && at(e.clientX, e.clientY), { capture: true, passive: true });
    addEventListener('mousedown', (e) => (at(e.clientX, e.clientY), ring.classList.add('on')), { capture: true });
    addEventListener('mouseup', () => setTimeout(() => ring.classList.remove('on'), 120), { capture: true });
    addEventListener('dragend', () => ring.classList.remove('on'), { capture: true });
    // key badges
    const NAMES = {
      ' ': 'Space',
      ArrowUp: '↑',
      ArrowDown: '↓',
      ArrowLeft: '←',
      ArrowRight: '→',
      Escape: 'Esc',
      Enter: 'Enter',
      Delete: 'Delete',
      Backspace: '⌫',
      Home: 'Home',
    };
    let last = null;
    addEventListener(
      'keydown',
      (e) => {
        if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key) || window.__noKeys) return;
        if (
          document.activeElement &&
          /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName) &&
          document.activeElement.type !== 'range'
        )
          return;
        let k = NAMES[e.key] || (e.key.length === 1 ? e.key.toUpperCase() : e.key);
        if (e.key === '?') k = '?';
        const label = [
          e.ctrlKey && 'Ctrl',
          e.altKey && 'Alt',
          e.shiftKey && e.key.length > 1 && 'Shift',
          e.shiftKey && /^[A-Z]$/.test(k) && e.key !== e.key.toLowerCase() && 'Shift',
          k,
        ]
          .filter(Boolean)
          .join(' + ');
        const now = performance.now();
        if (last && last.label === label && now - last.t < 900) {
          last.n++;
          last.el.textContent = label + '  ×' + last.n;
          last.t = now;
          clearTimeout(last.to);
        } else {
          const el = document.createElement('div');
          el.className = 'k';
          el.textContent = label;
          keys.append(el);
          while (keys.children.length > 4) keys.firstChild.remove();
          last = { label, el, n: 1, t: now };
        }
        const L = last;
        L.to = setTimeout(() => {
          L.el.style.opacity = 0;
          setTimeout(() => L.el.remove(), 450);
          if (last === L) last = null;
        }, 1300);
      },
      { capture: true },
    );
    window.__chapter = (n, t) => {
      chap.innerHTML = `<small>${n}</small>${t}`;
      chap.classList.add('on');
      clearTimeout(chap.to);
      chap.to = setTimeout(() => chap.classList.remove('on'), 4200);
    };
    window.__card = (h, p) => {
      if (!h) return card.classList.remove('on');
      card.innerHTML = `<div class="bar"></div><h1>${h}</h1><p>${p || ''}</p>`;
      card.classList.add('on');
    };
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', ready);
  else ready();
})();
