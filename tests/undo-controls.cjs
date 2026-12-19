const { chromium } = require('playwright');
let pass = 0,
  fail = 0;
const ok = (c, m, x) => {
  c ? pass++ : fail++;
  console.log((c ? 'PASS ' : 'FAIL ') + m + (c || x === undefined ? '' : '  → ' + JSON.stringify(x)));
};
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
  await p.goto(process.env.URL || 'http://localhost:4173/');
  await p.evaluate(() => localStorage.clear());
  await p.goto(process.env.URL || 'http://localhost:4173/');
  await p.waitForTimeout(600);
  await p.evaluate(() => {
    __me.app.sel.track = 2;
    __me.emit('change', 'sel');
  });
  // make an edit and undo it: the song is replaced with a copy
  await p.evaluate(() => {
    __me.app.song.bpm = 140;
    __me.commit('Tempo', 'meta');
  });
  await p.keyboard.press('Control+z');
  const drag = async (sel) => {
    const l = p.locator(sel).first();
    await l.scrollIntoViewIfNeeded();
    const bx = await l.boundingBox();
    const v = +(await l.inputValue());
    const mn = +(await l.getAttribute('min')),
      mx = +(await l.getAttribute('max'));
    const f = (v - mn) / (mx - mn),
      x0 = bx.x + 8 + f * (bx.width - 16),
      y = bx.y + bx.height / 2;
    await p.mouse.move(x0, y);
    await p.mouse.down();
    for (let i = 1; i <= 10; i++) await p.mouse.move(x0 + i * 4, y);
    await p.mouse.up();
  };
  await p.click('.tab[data-tab="inst"]');
  await p.waitForTimeout(300);
  const s0 = await p.evaluate(() => __me.app.song.tracks[2].inst.s);
  await drag('.sl:has-text("Sustain") input');
  const s1 = await p.evaluate(() => __me.app.song.tracks[2].inst.s);
  ok(s1 > s0 + 0.1, 'after an undo, the instrument sliders still change the sound', { s0, s1 });
  await p.keyboard.press('Control+y');
  await p.keyboard.press('Control+z');
  await p.click('.tab[data-tab="mixer"]');
  await p.waitForTimeout(300);
  const pan0 = await p.evaluate(() => __me.app.song.tracks[2].pan);
  await drag('.strip >> nth=2 >> .mk:has-text("Pan") input');
  const pan1 = await p.evaluate(() => __me.app.song.tracks[2].pan);
  ok(pan1 > pan0 + 0.1, 'after an undo, the mixer still changes the mix', { pan0, pan1 });
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
})();
