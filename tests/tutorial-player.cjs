// Tests the video tutorial player in the app.  URL=... node me-tut.js
const { chromium } = require('playwright');
const URL = process.env.URL || 'http://localhost:4173/';
let ok = 0,
  bad = 0;
const check = (name, c) => (console.log((c ? '  PASS  ' : '  FAIL  ') + name), c ? ok++ : bad++);
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  const bad404 = [];
  p.on('response', (r) => r.status() >= 400 && bad404.push(r.status() + ' ' + r.url()));
  await p.goto(URL);
  await p.waitForSelector('#mHelp');

  // Help menu → Watch the video tutorial
  await p.click('#mHelp');
  await p.click('.menu button:has-text("Watch the video tutorial")');
  await p.waitForSelector('.tut video');
  check('Help → “Watch the video tutorial” opens the player', await p.isVisible('.tut video'));
  const fits = await p.evaluate(() => { const d = document.querySelector('.dlg'); return [d.scrollHeight, d.clientHeight, d.getBoundingClientRect().top]; }); // prettier-ignore
  check(
    `the whole player fits on a 900 px tall screen, no scrolling (${fits[0]} of ${fits[1]} px)`,
    fits[0] <= fits[1] && fits[2] >= 0,
  );
  check('three parts are listed', (await p.locator('.tutPart').count()) === 3);
  const v = () =>
    p.evaluate(() => {
      const v = document.querySelector('.tut video');
      return {
        src: v.currentSrc || v.src,
        t: v.currentTime,
        paused: v.paused,
        dur: v.duration,
        w: v.videoWidth,
        h: v.videoHeight,
        ready: v.readyState,
        tracks: [...v.textTracks].map((t) => [t.kind, t.label, t.mode, t.cues ? t.cues.length : -1]),
      };
    });
  await p.waitForFunction(() => document.querySelector('.tut video').readyState >= 1);
  let s = await v();
  check(
    `part 1 loads with audio description by default (${s.src.split('/').pop()})`,
    /tutorial\/part1\.mp4$/.test(s.src),
  );
  check(`the video is 1280×816 and ${(s.dur / 60).toFixed(1)} min long`, s.w === 1280 && s.h === 816 && s.dur > 200);

  // play it
  await p.evaluate(() => document.querySelector('.tut video').play());
  await p.waitForTimeout(2500);
  s = await v();
  check(`it plays (at ${s.t.toFixed(1)} s after 2.5 s)`, !s.paused && s.t > 1);
  const audio = await p.evaluate(() => {
    const v = document.querySelector('.tut video');
    return v.webkitAudioDecodedByteCount ?? v.mozHasAudio ?? -1;
  });
  check(`it has sound (${audio} bytes of audio decoded)`, audio > 0);

  // captions: the narration showing, the description text loaded but hidden
  await p.waitForFunction(() =>
    [...document.querySelector('.tut video').textTracks].every((t) => t.cues && t.cues.length),
  );
  s = await v();
  check(
    `captions on, with ${s.tracks[0][3]} cues`,
    s.tracks[0][0] === 'captions' && s.tracks[0][2] === 'showing' && s.tracks[0][3] > 20,
  );
  check(
    `description text loaded (${s.tracks[1][3]} cues), hidden until asked for`,
    s.tracks[1][0] === 'descriptions' && s.tracks[1][2] === 'hidden' && s.tracks[1][3] > 10,
  );
  await p.check('#tutAdText');
  s = await v();
  check('“Description as text” shows it', s.tracks[1][2] === 'showing');
  await p.uncheck('#tutCc');
  s = await v();
  check('captions can be turned off', s.tracks[0][2] === 'hidden');

  // jump in, switch to narration only: same place, still playing
  await p.evaluate(() => (document.querySelector('.tut video').currentTime = 60));
  await p.waitForTimeout(800);
  await p.uncheck('#tutAd');
  await p.waitForFunction(
    () =>
      /narration/.test(document.querySelector('.tut video').currentSrc) &&
      document.querySelector('.tut video').currentTime > 55,
  );
  await p.waitForTimeout(1500);
  s = await v();
  check(
    `audio description off → narration-only version at the same place (${s.t.toFixed(1)} s)`,
    /part1-narration\.mp4$/.test(s.src) && s.t > 59 && s.t < 66 && !s.paused,
  );
  check('the info line says narration only', /narration only/.test(await p.textContent('.tutInfo')));

  // part 3 from its button
  await p.click('.tutPart[data-part="3"]');
  await p.waitForFunction(
    () =>
      /part3/.test(document.querySelector('.tut video').currentSrc) &&
      document.querySelector('.tut video').readyState >= 1,
  );
  await p.waitForTimeout(1500);
  s = await v();
  check(
    'part 3 button plays part 3 from the start (narration only kept)',
    /part3-narration\.mp4$/.test(s.src) && s.t < 5 && !s.paused,
  );
  check('part 3 is marked as current', (await p.getAttribute('.tutPart[data-part="3"]', 'class')).includes('on'));
  const href = await p.getAttribute('.tut a[download]', 'href');
  const dl = await p.evaluate(async (h) => { const r = await fetch(h, { method: 'HEAD' }); return [r.status, r.headers.get('content-type'), +r.headers.get('content-length')]; }, href); // prettier-ignore
  check(
    `“Download this part” links the full file with both soundtracks (${href}, ${(dl[2] / 1e6).toFixed(1)} MB)`,
    /part3\.mp4$/.test(href) && dl[0] === 200 && dl[2] > 5e6,
  );

  // the end of part 1 goes on to part 2
  await p.click('.tutPart[data-part="1"]');
  await p.waitForFunction(
    () =>
      /part1/.test(document.querySelector('.tut video').currentSrc) &&
      document.querySelector('.tut video').readyState >= 1,
  );
  await p.evaluate(() => { const v = document.querySelector('.tut video'); v.currentTime = v.duration - 1; v.play(); }); // prettier-ignore
  await p
    .waitForFunction(() => /part2/.test(document.querySelector('.tut video').currentSrc), null, { timeout: 8000 })
    .catch(() => {});
  check('at the end of part 1 it goes on to part 2', /part2/.test((await v()).src));

  // the song doesn't play over it; keys go to the player, not the piano
  const playingSong = await p.evaluate(() => !!__me.playerIfAny()?.playing);
  check('the song is not playing while the tutorial is open', !playingSong);
  await p.screenshot({ path: __dirname + '/me-tut.png' });

  // close: the video stops
  await p.click('.dlgBtns .btn.main');
  check('Close stops it and closes the player', (await p.locator('.tut video').count()) === 0);
  // settings remembered
  await p.click('#mHelp');
  await p.click('.menu button:has-text("Watch the video tutorial")');
  await p.waitForSelector('.tut video');
  check(
    'it remembers: narration only, captions off, part 2',
    !(await p.isChecked('#tutAd')) &&
      !(await p.isChecked('#tutCc')) &&
      (await p.getAttribute('.tutPart[data-part="2"]', 'class')).includes('on'),
  );
  await p.keyboard.press('Escape');

  // from the Help dialog too
  await p.keyboard.press('?');
  await p.click('.help .tutBtn');
  await p.waitForSelector('.tut video');
  check('the Help dialog has a “Watch the video tutorial” button that opens it', await p.isVisible('.tut video'));
  await p.keyboard.press('Escape');

  // phone
  const ph = await b.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ph.goto(URL);
  await ph.click('#mHelp');
  await ph.click('.menu button:has-text("Watch the video tutorial")');
  await ph.waitForSelector('.tut video');
  const fit = await ph.evaluate(() => [
    document.querySelector('.tut video').getBoundingClientRect().width,
    document.documentElement.scrollWidth,
  ]);
  check(
    `on a phone the player fits the screen (${Math.round(fit[0])} px wide, page ${fit[1]} px)`,
    fit[0] <= 390 && fit[1] <= 390,
  );
  await ph.screenshot({ path: __dirname + '/me-tut-phone.png' });

  check('no errors on the page, no missing files', !errs.length && !bad404.length);
  if (errs.length || bad404.length) console.log(errs, bad404);
  console.log(`${ok}/${ok + bad} passed`);
  await b.close();
  process.exit(bad ? 1 : 0);
})();
