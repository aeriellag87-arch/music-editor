const { chromium } = require('playwright');
const SP = __dirname + '/';
let pass = 0,
  fail = 0;
const ok = (c, m, x) => {
  c ? pass++ : fail++;
  console.log((c ? 'PASS ' : 'FAIL ') + m + (c || x === undefined ? '' : '  → ' + JSON.stringify(x).slice(0, 400)));
};
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(process.env.URL || 'http://localhost:4173/');
  await p.evaluate(() => localStorage.clear());
  await p.goto(process.env.URL || 'http://localhost:4173/');
  await p.waitForTimeout(600);
  const S = () => p.evaluate(() => JSON.parse(JSON.stringify(__me.app.song)));
  // open the "Winner" pattern (track 2), a 2-bar pattern
  await p.evaluate(() => {
    __me.app.sel.track = 2;
    __me.app.sel.pat = __me.app.song.tracks[2].clips[0].p;
    __me.emit('change', 'sel');
  });
  await p.click('.tab[data-tab="roll"]');
  await p.waitForTimeout(300);
  let s = await S();
  const pi = s.tracks[2].clips[0].p;
  const len0 = s.pats[pi].len,
    clipLen0 = s.tracks[2].clips[0].len;
  const endX = () =>
    p.evaluate((pi) => {
      const box = document.querySelector('#rollView'),
        r = box.getBoundingClientRect();
      return {
        x: r.left + 70 + __me.app.song.pats[pi].len * __me.rollState.stepW - box.scrollLeft,
        y: r.top,
        sw: __me.rollState.stepW,
      };
    }, pi);
  let e = await endX();
  // drag the handle in the ruler two bars to the right
  await p.mouse.move(e.x, e.y + 11);
  await p.mouse.down();
  await p.mouse.move(e.x + 16 * e.sw, e.y + 11, { steps: 8 });
  await p.screenshot({
    path: SP + 'len-drag.png',
    clip: { x: 0, y: (await p.locator('#rollView').boundingBox()).y - 40, width: 1400, height: 300 },
  });
  await p.mouse.move(e.x + 32 * e.sw, e.y + 11, { steps: 8 });
  await p.mouse.up();
  s = await S();
  ok(s.pats[pi].len === len0 + 32, 'dragging the end handle makes the pattern two bars longer', {
    len0,
    len: s.pats[pi].len,
  });
  ok(
    s.tracks[2].clips[0].len === (clipLen0 === len0 ? len0 + 32 : clipLen0),
    'the clip that played one pass grows with it',
    s.tracks[2].clips[0],
  );
  // a note can now go in the new bars
  const q = await p.evaluate((pi) => {
    const box = document.querySelector('#rollView'),
      r = box.getBoundingClientRect();
    const P = __me.app.song.pats[pi];
    const st = P.len - 8;
    return {
      x: r.left + 70 + st * __me.rollState.stepW - box.scrollLeft + 4,
      y: r.top + 22 + (120 - 72) * 15 - box.scrollTop + 7,
      st,
    };
  }, pi);
  await p.evaluate(() => (document.querySelector('#rollView').scrollTop = (120 - 72) * 15 - 100));
  await p.waitForTimeout(100);
  const q2 = await p.evaluate((pi) => {
    const box = document.querySelector('#rollView'),
      r = box.getBoundingClientRect();
    const P = __me.app.song.pats[pi];
    const st = P.len - 8;
    return {
      x: r.left + 70 + st * __me.rollState.stepW - box.scrollLeft + 4,
      y: r.top + 22 + (120 - 72) * 15 - box.scrollTop + 7,
      st,
    };
  }, pi);
  const n0 = (await S()).pats[pi].notes.length;
  await p.mouse.click(q2.x, q2.y);
  s = await S();
  ok(
    s.pats[pi].notes.length === n0 + 1 && s.pats[pi].notes.at(-1)[0] === q2.st,
    'notes can be drawn in the new bars',
    s.pats[pi].notes.at(-1),
  );
  // drag it back shorter, by a bar, from the line in the grid (scrolled into view first)
  await p.evaluate((pi) => {
    const box = document.querySelector('#rollView');
    box.scrollLeft = 70 + __me.app.song.pats[pi].len * __me.rollState.stepW - box.clientWidth + 200;
  }, pi);
  await p.waitForTimeout(100);
  e = await endX();
  await p.mouse.move(e.x, e.y + 100);
  await p.mouse.down();
  await p.mouse.move(e.x - 16 * e.sw, e.y + 100, { steps: 6 });
  await p.mouse.up();
  s = await S();
  ok(
    s.pats[pi].len === len0 + 16 && s.pats[pi].notes.every((n) => n[0] < s.pats[pi].len),
    'dragging the end back shortens it (and drops notes past the end)',
    s.pats[pi].len,
  );
  await p.keyboard.press('Control+z');
  s = await S();
  ok(s.pats[pi].len === len0 + 32, 'undo brings the length back');
  // + Bar
  await p.click('#rAddBar');
  s = await S();
  ok(s.pats[pi].len === len0 + 48, '+ Bar adds a bar', s.pats[pi].len);
  // arrangement: extend the pattern to fill a stretched clip
  await p.evaluate(() => {
    __me.app.sel.track = 1;
    __me.emit('change', 'sel');
  });
  s = await S();
  const bc = s.tracks[1].clips[0],
    bp = s.pats[bc.p];
  // stretch it to two passes, then right-click → Extend
  const arr = (step, ti) =>
    p.evaluate(
      ([step, ti]) => {
        const box = document.querySelector('#arrView'),
          r = box.getBoundingClientRect();
        return { x: r.left + (step * 44) / 16 - box.scrollLeft, y: r.top + 26 + ti * 46 + 23 - box.scrollTop };
      },
      [step, ti],
    );
  const ed = await arr(bc.at + bc.len, 1),
    ed2 = await arr(bc.at + bc.len + bp.len, 1);
  console.log(
    '  clip',
    bc,
    'pattern len',
    bp.len,
    'sel',
    await p.evaluate(() => [...__me.app.sel.clips]),
    'edge at',
    ed,
    'to',
    ed2,
  );
  await p.mouse.move(ed.x - 4, ed.y);
  const cursor = await p.evaluate(() => document.querySelector('#arrView').style.cursor);
  ok(cursor === 'ew-resize', 'the clip edge shows a resize cursor', cursor);
  await p.mouse.down();
  await p.mouse.move(ed2.x, ed2.y, { steps: 6 });
  await p.mouse.up();
  s = await S();
  const c1 = s.tracks[1].clips[0];
  ok(c1.len === bc.len + bp.len, 'dragging the clip edge makes the clip longer', c1);
  const mid = await arr(c1.at + 4, 1);
  await p.mouse.click(mid.x, mid.y, { button: 'right' });
  console.log(
    '  menu:',
    await p.evaluate(() =>
      [...document.querySelectorAll('.menu button')]
        .map((b) => b.textContent + (b.disabled ? ' (off)' : ''))
        .join(' | '),
    ),
  );
  await p.click('.menu button:has-text("Extend the pattern to fill the clip")', { timeout: 3000 });
  s = await S();
  const np = s.pats[s.tracks[1].clips[0].p];
  ok(
    np.len === c1.len &&
      np.notes.length === bp.notes.filter((n) => n[0] < bp.len).length * Math.ceil(c1.len / bp.len) - 0,
    'Extend the pattern copies its notes into the new length',
    { len: np.len, notes: np.notes.length, was: bp.notes.length },
  );
  await p.screenshot({ path: SP + 'len-arr.png', clip: { x: 0, y: 40, width: 1400, height: 300 } });
  ok(!errs.length, 'no page errors', errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
})();
