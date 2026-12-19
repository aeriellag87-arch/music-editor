// Music Editor end-to-end: tracks, clips, piano roll, drum grid, undo, playback, instrument, mixer, save/reload,
// exports (song, MIDI, WAV, Turf Riot), MIDI import, demos, recording, step input, loop region.
const { chromium } = require('playwright');
const fs = require('fs');
const URL = process.env.URL || 'http://localhost:4173/';
const OUT = __dirname;
let pass = 0,
  fail = 0;
const ok = (c, m, x) => {
  c ? pass++ : fail++;
  console.log((c ? 'PASS ' : 'FAIL ') + m + (c || x === undefined ? '' : '  → ' + JSON.stringify(x).slice(0, 400)));
};
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.stack.slice(0, 500)));
  p.on('console', (m) => m.type() === 'error' && errs.push('console: ' + m.text()));
  await p.goto(URL);
  await p.evaluate(() => localStorage.clear());
  await p.goto(URL);
  await p.waitForTimeout(800);
  const S = () =>
    p.evaluate(() =>
      JSON.parse(JSON.stringify({ song: __me.app.song, sel: { ...__me.app.sel, clips: [...__me.app.sel.clips] } })),
    );
  // screen position of a step / row in the piano roll and the arrangement
  const roll = (step, midi) =>
    p.evaluate(
      ([step, midi]) => {
        const box = document.querySelector('#rollView'),
          r = box.getBoundingClientRect();
        return {
          x: r.left + 70 + step * 22 - box.scrollLeft + 6,
          y: r.top + 22 + (120 - midi) * 15 - box.scrollTop + 7,
        };
      },
      [step, midi],
    );
  const arr = (step, ti) =>
    p.evaluate(
      ([step, ti]) => {
        const box = document.querySelector('#arrView'),
          r = box.getBoundingClientRect();
        const sw = JSON.parse(localStorage.getItem('musicEditor.prefs.v1') || '{}').zoomArr / 16 || 44 / 16;
        return { x: r.left + step * sw - box.scrollLeft, y: r.top + 26 + ti * 46 + 23 - box.scrollTop };
      },
      [step, ti],
    );
  try {
    let s = await S();
    ok(s.song.tracks.length === 3 && s.song.name === 'Starter', 'opens on the starter song', s.song.name);

    // ---- a new track and a clip on it ----
    await p.click('#addTrack');
    await p.click('.menu button:has-text("Electric piano")');
    s = await S();
    ok(
      s.song.tracks.length === 4 && s.song.tracks[3].inst.preset === 'keys' && s.sel.track === 3,
      'adds an Electric piano track',
      s.song.tracks.map((t) => t.name),
    );
    let q = await arr(8 * 16 + 4, 3);
    await p.mouse.click(q.x, q.y);
    s = await S();
    const t3 = s.song.tracks[3];
    ok(
      t3.clips.length === 1 &&
        t3.clips[0].at === 128 &&
        s.song.pats[t3.clips[0].p].notes.length === 0 &&
        s.sel.pat === t3.clips[0].p,
      'clicking an empty bar makes a clip with a new pattern',
      t3.clips,
    );
    ok(s.song.bars === 9, 'the song grows to fit it', s.song.bars);

    // ---- piano roll ----
    await p.click('.tab[data-tab="roll"]');
    await p.evaluate(() => (document.querySelector('#rollView').scrollTop = 22 + (120 - 76) * 15));
    await p.waitForTimeout(100);
    q = await roll(0, 72);
    await p.mouse.click(q.x, q.y);
    q = await roll(4, 69);
    const q2 = await roll(9, 69);
    await p.mouse.move(q.x, q.y);
    await p.mouse.down();
    await p.mouse.move(q2.x, q2.y, { steps: 4 });
    await p.mouse.up();
    s = await S();
    let P = s.song.pats[s.sel.pat];
    ok(
      P.notes.length === 2 && P.notes[0][0] === 0 && P.notes[0][1] === 72 && P.notes[0][2] === 4,
      'click draws a note (C5, a quarter)',
      P.notes,
    );
    ok(P.notes[1][0] === 4 && P.notes[1][1] === 69 && P.notes[1][2] === 6, 'drag draws a longer note', P.notes[1]);
    // move the first up two semitones
    q = await roll(1, 72);
    const up2 = await roll(1, 74);
    await p.mouse.move(q.x, q.y);
    await p.mouse.down();
    await p.mouse.move(up2.x, up2.y, { steps: 3 });
    await p.mouse.up();
    s = await S();
    ok(s.song.pats[s.sel.pat].notes[0][1] === 74, 'dragging a note moves it', s.song.pats[s.sel.pat].notes[0]);
    await p.keyboard.press('Control+z');
    s = await S();
    ok(s.song.pats[s.sel.pat].notes[0][1] === 72, 'Ctrl+Z undoes the move');
    await p.keyboard.press('Control+y');
    s = await S();
    ok(s.song.pats[s.sel.pat].notes[0][1] === 74, 'Ctrl+Y redoes it');
    // arrows move the selected note
    await p.keyboard.press('ArrowUp');
    await p.keyboard.press('ArrowRight');
    s = await S();
    ok(
      s.song.pats[s.sel.pat].notes[0][1] === 75 && s.song.pats[s.sel.pat].notes[0][0] === 1,
      'arrow keys nudge the selected note',
      s.song.pats[s.sel.pat].notes[0],
    );
    // select all, copy, paste
    await p.keyboard.press('Control+a');
    await p.keyboard.press('Control+c');
    await p.keyboard.press('Control+v');
    s = await S();
    P = s.song.pats[s.sel.pat];
    ok(
      P.notes.length === 4 && P.notes.slice(2).every((n) => n[0] >= 10),
      'copy and paste puts the notes after the selection',
      P.notes,
    );
    // right-click deletes
    q = await roll(4, 69);
    await p.mouse.click(q.x, q.y, { button: 'right' });
    s = await S();
    ok(
      s.song.pats[s.sel.pat].notes.length === 3,
      'right-click deletes the note under the pointer',
      s.song.pats[s.sel.pat].notes,
    );
    await p.screenshot({ path: OUT + '/me-roll.png' });

    // ---- drum grid: paint a row of hits ----
    await p.evaluate(() => {
      __me.app.sel.track = 0;
      __me.app.sel.pat = 0;
      __me.emit('change', 'sel');
    });
    await p.waitForTimeout(200);
    const before = (await S()).song.pats[0].notes.length;
    const drumXY = (step, row) =>
      p.evaluate(
        ([step, row]) => {
          const box = document.querySelector('#rollView'),
            r = box.getBoundingClientRect();
          return { x: r.left + 70 + step * 22 - box.scrollLeft + 6, y: r.top + 22 + row * 19 - box.scrollTop + 8 };
        },
        [step, row],
      );
    // row 9 = Clap (kit rows top to bottom: crash ride ohat hat shaker cowbell tomH tomL clap snare rim kick)
    const a = await drumXY(0, 8),
      z = await drumXY(3, 8);
    await p.mouse.move(a.x, a.y);
    await p.mouse.down();
    await p.mouse.move(z.x, z.y, { steps: 6 });
    await p.mouse.up();
    s = await S();
    const claps = s.song.pats[0].notes.filter((n) => n[1] === 39 && n[0] < 4).length;
    ok(s.song.pats[0].notes.length === before + 4 && claps === 4, 'dragging across the drum grid paints four claps', {
      before,
      after: s.song.pats[0].notes.length,
      claps,
    });

    // ---- arrangement: resize and copy a clip ----
    await p.click('.tab[data-tab="roll"]');
    q = await arr(128 + 15.6, 3);
    const q3 = await arr(128 + 32, 3);
    await p.mouse.move(q.x - 2, q.y);
    await p.mouse.down();
    await p.mouse.move(q3.x, q3.y, { steps: 5 });
    await p.mouse.up();
    s = await S();
    ok(
      s.song.tracks[3].clips[0].len === 32 && s.song.bars === 10,
      'dragging a clip’s edge makes it repeat for two bars',
      s.song.tracks[3].clips[0],
    );
    q = await arr(128 + 6, 3);
    const q4 = await arr(128 + 6 + 48, 3);
    await p.keyboard.down('Alt');
    await p.mouse.move(q.x, q.y);
    await p.mouse.down();
    await p.mouse.move(q4.x, q4.y, { steps: 6 });
    await p.mouse.up();
    await p.keyboard.up('Alt');
    s = await S();
    ok(
      s.song.tracks[3].clips.length === 2 &&
        s.song.tracks[3].clips
          .map((c) => c.at)
          .sort((x, y) => x - y)
          .join() === '128,176',
      'Alt-drag copies a clip',
      s.song.tracks[3].clips,
    );
    await p.keyboard.press('Control+d');
    s = await S();
    ok(s.song.tracks[3].clips.length === 3, 'Ctrl+D duplicates the selected clip', s.song.tracks[3].clips.length);
    await p.keyboard.press('Delete');
    s = await S();
    ok(s.song.tracks[3].clips.length === 2, 'Delete removes it again');

    // ---- loop region on the ruler ----
    const r1 = await arr(16 + 4, 0),
      r2 = await arr(3 * 16 + 4, 0);
    await p.mouse.move(r1.x, r1.y - 23 - 26 + 12);
    await p.mouse.down();
    await p.mouse.move(r2.x, r2.y - 23 - 26 + 12, { steps: 5 });
    await p.mouse.up();
    s = await S();
    ok(
      s.song.loop.on && s.song.loop.start === 1 && s.song.loop.end === 4,
      'dragging on the ruler sets a loop (bars 2–4)',
      s.song.loop,
    );

    // ---- playback ----
    await p.keyboard.press('Space');
    await p.waitForTimeout(900);
    let pl = await p.evaluate(() => ({
      playing: __me.playerIfAny().playing,
      pos: __me.playerIfAny().position(),
      btn: document.querySelector('#tPlay').textContent,
    }));
    ok(pl.playing && pl.pos >= 16 && pl.pos < 64 && pl.btn === '■', 'Space plays, inside the loop', pl);
    await p.waitForTimeout(3600); // 3 bars at 128 bpm ≈ 5.6 s; check it wrapped
    pl = await p.evaluate(() => ({ pos: __me.playerIfAny().position() }));
    ok(pl.pos >= 16 && pl.pos < 64, 'it stays inside the loop', pl);
    await p.keyboard.press('Shift+L');
    await p.keyboard.press('Space');
    s = await S();
    ok(!s.song.loop.on, 'Shift+L turns the loop off');

    // ---- instrument ----
    await p.evaluate(() => {
      __me.app.sel.track = 3;
      __me.emit('change', 'sel');
    });
    await p.click('.tab[data-tab="inst"]');
    await p.selectOption('#iPreset', 'acid');
    s = await S();
    ok(
      s.song.tracks[3].inst.preset === 'acid' &&
        s.song.tracks[3].inst.fType === 'lowpass' &&
        s.song.tracks[3].inst.fQ === 9,
      'a preset replaces the track’s sound',
      s.song.tracks[3].inst,
    );
    await p.click('.waves .segB:has-text("Square")');
    s = await S();
    ok(s.song.tracks[3].inst.wave === 'p50', 'the wave buttons change it', s.song.tracks[3].inst.wave);
    const att = p.locator('.sl:has-text("Attack") input');
    await att.focus();
    for (let i = 0; i < 40; i++) await att.press('ArrowRight');
    await att.dispatchEvent('change');
    s = await S();
    ok(s.song.tracks[3].inst.a > 0.006, 'the attack slider changes the envelope', s.song.tracks[3].inst.a);
    await p.screenshot({ path: OUT + '/me-inst.png' });

    // ---- mixer ----
    await p.click('.tab[data-tab="mixer"]');
    const pan = p.locator('.strip').nth(3).locator('.mk:has-text("Pan") input');
    await pan.focus();
    for (let i = 0; i < 30; i++) await pan.press('ArrowLeft');
    await pan.dispatchEvent('change');
    s = await S();
    ok(s.song.tracks[3].pan < -0.2, 'the pan control pans the track', s.song.tracks[3].pan);
    await p.screenshot({ path: OUT + '/me-mixer.png' });

    // ---- save, reload ----
    await p.keyboard.press('Control+s');
    await p.fill('.dlg input', 'Test song');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(500);
    s = await S();
    const lib = await p.evaluate(() => JSON.parse(localStorage.getItem('musicEditor.library.v1')));
    ok(
      Object.keys(lib).length === 1 &&
        Object.values(lib)[0].name === 'Test song' &&
        (await p.textContent('#saveState')) === 'Saved',
      'Ctrl+S saves it to the library',
      await p.textContent('#saveState'),
    );
    await p.reload();
    await p.waitForTimeout(800);
    s = await S();
    ok(
      s.song.name === 'Test song' && s.song.tracks.length === 4 && (await p.textContent('#saveState')) === 'Saved',
      'after a reload the song is back, saved',
      { n: s.song.name, st: await p.textContent('#saveState') },
    );

    // ---- exports ----
    const grab = async (label) => {
      const dl = p.waitForEvent('download', { timeout: 30000 });
      await p.click('#mFile');
      await p.click(`.menu button:has-text("${label}")`);
      const d = await dl;
      const f = OUT + '/' + d.suggestedFilename();
      await d.saveAs(f);
      return { name: d.suggestedFilename(), buf: fs.readFileSync(f) };
    };
    let f = await grab('Song file');
    const j = JSON.parse(f.buf.toString());
    ok(
      f.name === 'test-song.song.json' && j.format === 'music-editor-song' && j.song.tracks.length === 4,
      'exports a song file',
      f.name,
    );
    f = await grab('MIDI (.mid)');
    ok(
      f.name === 'test-song.mid' && f.buf.slice(0, 4).toString() === 'MThd' && f.buf.length > 200,
      'exports MIDI',
      f.buf.length,
    );
    const midiFile = OUT + '/' + f.name;
    f = await grab('Audio (WAV)');
    ok(
      f.name === 'test-song.wav' && f.buf.slice(0, 4).toString() === 'RIFF' && f.buf.length > 44100 * 4 * 10,
      'renders WAV',
      f.buf.length,
    );
    // the WAV isn't silent
    let pk = 0;
    for (let i = 44; i < f.buf.length; i += 2) pk = Math.max(pk, Math.abs(f.buf.readInt16LE(i)));
    ok(pk > 20000, 'the WAV has sound in it', pk);
    f = await grab('Turf Riot song (.turf');
    const tj = JSON.parse(f.buf.toString());
    ok(
      tj.format === 'turf-riot-song' && tj.song.v === 1 && tj.song.tracks.every((t) => typeof t.inst === 'string'),
      'exports a Turf Riot song',
      tj.song.tracks.map((t) => t.inst),
    );

    // ---- import MIDI ----
    await p.setInputFiles('#fileIn', midiFile).catch(() => {});
    await p.evaluate(() => document.querySelector('#fileIn').onchange || null);
    await p.click('#mFile');
    const fc = p.waitForEvent('filechooser');
    await p.click('.menu button:has-text("Import file")');
    await (await fc).setFiles(midiFile);
    await p.waitForTimeout(600);
    s = await S();
    const notes = s.song.tracks.reduce((n, t) => n + t.clips.length, 0);
    ok(
      s.song.tracks.length === 4 && notes > 0 && Math.round(s.song.bpm) === 128 && s.song.tracks[0].inst.kit,
      'imports a MIDI file back into tracks',
      { tracks: s.song.tracks.map((t) => t.name), bpm: s.song.bpm },
    );

    // ---- demos ----
    await p.keyboard.press('Control+o');
    await p.click('.dlg .demo:has-text("Night Bus")');
    await p.waitForTimeout(500);
    const dd = await p.locator('.dlg').count();
    if (dd) await p.click('.dlg .btn:has-text("Don’t save")');
    await p.waitForTimeout(300);
    s = await S();
    ok(s.song.name === 'Night Bus' && s.song.tracks.length === 9 && s.song.bars === 16, 'opens a demo song', {
      n: s.song.name,
      t: s.song.tracks.length,
    });
    await p.screenshot({ path: OUT + '/me-demo.png' });

    // ---- recording from the computer keyboard ----
    await p.evaluate(() => {
      __me.app.sel.track = 6;
      __me.emit('change', 'sel');
    });
    const leadNotes = (await S()).song.pats[6].notes.length;
    await p.click('#tPlay');
    await p.keyboard.press('Shift+R');
    await p.waitForTimeout(300);
    await p.keyboard.down('z');
    await p.waitForTimeout(400);
    await p.keyboard.up('z');
    await p.waitForTimeout(150);
    await p.keyboard.press('Space');
    await p.keyboard.press('Shift+R');
    s = await S();
    const after = s.song.pats[6].notes.length;
    const rec = s.song.pats[6].notes.find((n) => n[1] === 60);
    ok(
      after === leadNotes + 1 && rec && rec[2] >= 2,
      'recording puts a played note in the pattern under the playhead',
      { leadNotes, after, rec },
    );
    await p.keyboard.press('Control+z');
    s = await S();
    ok(s.song.pats[6].notes.length === leadNotes, 'the take undoes in one step');

    // ---- step input ----
    await p.evaluate(() => {
      __me.app.sel.track = 3;
      __me.app.sel.pat = 3;
      __me.emit('change', 'sel');
    });
    await p.click('.tab[data-tab="roll"]');
    const n0 = (await S()).song.pats[3].notes.length;
    await p.keyboard.press('Shift+R');
    for (const k of ['z', 'x', 'c']) await p.keyboard.press(k);
    await p.keyboard.press('Shift+R');
    s = await S();
    ok(
      s.song.pats[3].notes.length === n0 + 3,
      'with the transport stopped, recording steps notes in at the cursor',
      s.song.pats[3].notes.length - n0,
    );

    ok(!errs.length, 'no page errors', errs);
  } catch (e) {
    console.log('ERROR', e);
    await p.screenshot({ path: OUT + '/me-fail.png' }).catch(() => {});
    console.log('toasts', await p.evaluate(() => document.querySelector('#toasts').textContent).catch(() => ''), errs);
    fail++;
  }
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
