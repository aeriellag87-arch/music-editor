const { chromium } = require('playwright');
const SP = __dirname + '/';
let pass = 0,
  fail = 0;
const ok = (c, m, x) => {
  c ? pass++ : fail++;
  console.log((c ? 'PASS ' : 'FAIL ') + m + (c || x === undefined ? '' : '  → ' + JSON.stringify(x).slice(0, 600)));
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
  // spy on live notes
  await p.evaluate(() => {
    const P = __me.audio();
    const o = P.live.bind(P);
    window.__played = [];
    P.live = (ti, m, v, d) => (window.__played.push(m), o(ti, m, v, d));
  });
  const played = () => p.evaluate(() => window.__played.splice(0));

  // ---- instrument keyboard: every key, clicked where it looks to be ----
  await p.evaluate(() => {
    __me.app.sel.track = 2;
    __me.emit('change', 'sel');
  });
  await p.click('.tab[data-tab="inst"]');
  await p.locator('.kbKeys').scrollIntoViewIfNeeded();
  const keys = await p.evaluate(() =>
    [...document.querySelectorAll('.kbKeys .key')].map((k) => {
      const r = k.getBoundingClientRect();
      const black = k.classList.contains('black');
      // whites: click low down (below the black keys); blacks: the middle
      return {
        m: +k.dataset.m,
        black,
        x: r.left + r.width / 2,
        y: black ? r.top + r.height / 2 : r.bottom - 10,
        w: r.width,
        l: r.left,
        r: r.right,
      };
    }),
  );
  const got = [];
  for (const k of keys) {
    await p.mouse.click(k.x, k.y);
    got.push((await played())[0]);
  }
  const want = keys.map((k) => k.m);
  ok(want.length === 25 && got.join() === want.join(), 'instrument keyboard: all 25 keys play their own note', {
    want,
    got,
  });
  // whites don't overlap each other; black keys sit between two whites
  const W = keys.filter((k) => !k.black),
    B = keys.filter((k) => k.black);
  ok(
    W.every((k, i) => i === 0 || Math.abs(k.l - W[i - 1].r) < 1.5) && B.every((k) => k.w > 15 && k.w < W[0].w),
    'white keys are separate and black keys are narrower',
    { wW: W[0].w, bW: B[0].w },
  );
  // a white key's top half beside a black key plays the white key, not the black one
  const d = keys.find((k) => k.m % 12 === 2),
    cs = keys.find((k) => k.m % 12 === 1);
  await p.mouse.click(cs.r + 3, cs.y);
  ok((await played())[0] === d.m, 'the top of D beside C♯ plays D');
  // sliding across the keys
  await p.mouse.move(W[0].x, W[0].y);
  await p.mouse.down();
  await p.mouse.move(W[4].x, W[4].y, { steps: 12 });
  await p.mouse.up();
  const glide = await played();
  ok(
    glide.length >= 5 && glide[0] === W[0].m && glide.at(-1) === W[4].m,
    'sliding across plays each key in turn',
    glide,
  );
  await p.screenshot({ path: SP + 'kb-inst2.png', clip: await p.locator('.kb').boundingBox() });
  // the computer keyboard lights the key
  if (!(await p.evaluate(() => document.querySelector('#pianoB').classList.contains('on')))) await p.click('#pianoB');
  await p.keyboard.down('z');
  await p.waitForTimeout(100);
  const lit = await p.evaluate(() => [...document.querySelectorAll('.kbKeys .key.on')].map((k) => +k.dataset.m));
  await p.keyboard.up('z');
  await p.waitForTimeout(100);
  const unlit = await p.evaluate(() => document.querySelectorAll('.kbKeys .key.on').length);
  ok(lit.length === 1 && unlit === 0, 'playing from the computer keyboard lights the key, then lets it go', {
    lit,
    unlit,
  });
  await played();

  // ---- piano roll keyboard ----
  await p.evaluate(() => {
    __me.app.sel.track = 2;
    __me.app.sel.pat = 2;
    __me.emit('change', 'sel');
  });
  await p.click('.tab[data-tab="roll"]');
  await p.evaluate(() => (document.querySelector('#rollView').scrollTop = 22 + (120 - 74) * 15 - 22));
  await p.waitForTimeout(200);
  const rowY = (m) =>
    p.evaluate((m) => {
      const box = document.querySelector('#rollView'),
        r = box.getBoundingClientRect();
      return { x: r.left, y: r.top + 22 + (120 - m) * 15 - box.scrollTop };
    }, m);
  // every note C4..B5 (60..83): click the narrow part (black) or the wide part (white) of its own row
  const g2 = [],
    w2 = [];
  for (let m = 60; m < 84; m++) {
    await p.evaluate((m) => (document.querySelector('#rollView').scrollTop = (120 - m) * 15 - 60), m);
    await p.waitForTimeout(30);
    const q = await rowY(m);
    const black = [1, 3, 6, 8, 10].includes(m % 12);
    await p.mouse.click(q.x + (black ? 20 : 60), q.y + 7.5);
    g2.push((await played())[0]);
    w2.push(m);
  }
  ok(g2.join() === w2.join(), 'piano-roll keys: every note C4–B5 plays from its own key', { w2, g2 });
  // the white part beside a black key: upper half plays the white key above, lower half the one below
  await p.evaluate(() => (document.querySelector('#rollView').scrollTop = (120 - 61) * 15 - 120));
  await p.waitForTimeout(50);
  let q = await rowY(61); // C#4 row
  await p.mouse.click(q.x + 60, q.y + 3);
  const upper = (await played())[0];
  await p.mouse.click(q.x + 60, q.y + 12);
  const lower = (await played())[0];
  ok(upper === 62 && lower === 60, 'beside C♯ the white area plays D above and C below', { upper, lower });
  // the black key itself still plays the black note
  await p.mouse.click(q.x + 15, q.y + 7);
  ok((await played())[0] === 61, 'the black key plays C♯');
  const r = await p.locator('#rollView').boundingBox();
  await p.mouse.move(q.x + 60, q.y + 30);
  await p.mouse.down();
  await p.waitForTimeout(50);
  await p.screenshot({ path: SP + 'kb-roll2.png', clip: { x: r.x, y: r.y, width: 260, height: r.height } });
  await p.mouse.up();
  ok(!errs.length, 'no page errors', errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
})();
