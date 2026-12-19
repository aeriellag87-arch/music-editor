const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage();
  await p.goto(process.env.URL || 'http://localhost:4173/');
  await p.waitForTimeout(600);
  await p.evaluate(() => {
    const P = __me.audio();
    const o = P.live.bind(P);
    window.__played = [];
    P.live = (ti, m, v, d) => (window.__played.push(m), o(ti, m, v, d));
    __me.app.sel.track = 2;
    __me.emit('change', 'sel');
  });
  await p.tap('.tab[data-tab="inst"]');
  await p.locator('.kbKeys').scrollIntoViewIfNeeded();
  const keys = await p.evaluate(() =>
    [...document.querySelectorAll('.kbKeys .key')].map((k) => {
      const r = k.getBoundingClientRect();
      const bl = k.classList.contains('black');
      return { m: +k.dataset.m, x: r.left + r.width / 2, y: bl ? r.top + r.height / 2 : r.bottom - 8 };
    }),
  );
  const got = [];
  for (let i = 0; i < keys.length; i++) {
    const k = await p.evaluate((i) => {
      const e = document.querySelectorAll('.kbKeys .key')[i];
      e.scrollIntoView({ block: 'nearest' });
      const r = e.getBoundingClientRect();
      const bl = e.classList.contains('black');
      return { x: r.left + r.width / 2, y: bl ? r.top + r.height / 2 : r.bottom - 8 };
    }, i);
    if (i < 3)
      console.log(
        i,
        await p.evaluate(
          ([x, y]) => {
            const e = document.elementFromPoint(x, y);
            return e.className + ' ' + (e.dataset.m || '') + ' ' + innerWidth;
          },
          [k.x, k.y],
        ),
      );
    await p.touchscreen.tap(k.x, k.y);
    await p.waitForTimeout(30);
    got.push(await p.evaluate(() => window.__played.splice(0)[0]));
  }
  console.log(
    await p.evaluate(() => scrollY),
    got.join() === keys.map((k) => k.m).join() ? 'PASS phone: all 25 keys tap to their own note' : 'FAIL ' + got.join(),
  );
  await p.screenshot({ path: __dirname + '/kb-phone.png', clip: await p.locator('.kb').boundingBox() });
  await b.close();
})();
