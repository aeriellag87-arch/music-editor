// the top bar fits on one row (two on phones) at every width, and its controls stay usable
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  let bad = 0;
  for (let w = 320; w <= 1920; w += 10) {
    const p = await b.newPage({ viewport: { width: w, height: 800 } });
    await p.goto(process.env.URL || 'http://localhost:4173/');
    await p.waitForSelector('#top');
    const r = await p.evaluate(() => {
      const t = document.querySelector('#top');
      const vis = (id) => { const e = document.getElementById(id); const r = e.getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth + 0.5; }; // prettier-ignore
      return { over: t.scrollWidth - t.clientWidth, page: document.documentElement.scrollWidth - innerWidth, need: ['tPlay', 'tRec', 'tStart', 'tLoop', 'bpm', 'mFile', 'mHelp', 'songName'].filter((id) => !vis(id)), name: document.getElementById('songName').getBoundingClientRect().width }; // prettier-ignore
    });
    if (r.over > 0 || r.page > 0 || r.need.length || r.name < 60)
      (bad++, console.log('  FAIL at', w, JSON.stringify(r)));
    await p.close();
  }
  console.log(
    bad
      ? `  FAIL  ${bad} widths`
      : '  PASS  top bar fits at every width from 320 to 1920 px (every 10 px): menus, transport, tempo and song name all on screen',
  );
  await b.close();
  process.exit(bad ? 1 : 0);
})();
