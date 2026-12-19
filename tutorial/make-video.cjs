// Records the Music Editor walkthrough: drives the app in Chromium, captures the screen (CDP screencast) and the
// app's audio, and logs when each narration line starts.
//   node make-video.cjs --lines            → narration.json (the lines, for the voice)
//   node make-video.cjs                    → frames/, app-audio.webm, timeline.json (needs voice/durations.json)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const D = __dirname + '/';
const URL = process.env.URL || 'http://localhost:4173/';
const W = 1600,
  H = 900;

let p, cdp;
let cur = { x: W / 2, y: H / 2 };
const wait = (ms) => p.waitForTimeout(ms);
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
async function glide(x, y, ms) {
  const dist = Math.hypot(x - cur.x, y - cur.y);
  ms = ms ?? Math.min(900, Math.max(260, 220 + dist * 0.55));
  const n = Math.max(6, Math.round(ms / 16));
  const x0 = cur.x,
    y0 = cur.y;
  for (let i = 1; i <= n; i++) {
    const t = ease(i / n);
    await p.mouse.move(x0 + (x - x0) * t, y0 + (y - y0) * t);
    await wait(16);
  }
  cur = { x, y };
}
async function click(x, y, opt = {}) {
  await glide(x, y, opt.ms);
  await wait(opt.pause ?? 140);
  await p.mouse.down({ button: opt.button || 'left' });
  await wait(90);
  await p.mouse.up({ button: opt.button || 'left' });
  await wait(opt.after ?? 220);
}
async function dragTo(x0, y0, x1, y1, ms = 700) {
  await glide(x0, y0);
  await wait(150);
  await p.mouse.down();
  await wait(120);
  await glide(x1, y1, ms);
  await wait(120);
  await p.mouse.up();
  await wait(250);
}
async function box(sel) {
  const l = typeof sel === 'string' ? p.locator(sel).first() : sel;
  await l.scrollIntoViewIfNeeded();
  return l.boundingBox();
}
async function clickSel(sel, opt) {
  const b = await box(sel);
  await click(b.x + b.width / 2, b.y + b.height / 2, opt);
}
async function hover(sel, ms) {
  const b = await box(sel);
  await glide(b.x + b.width / 2, b.y + b.height / 2, ms);
}
async function key(k, after = 260) {
  await p.keyboard.press(k);
  await wait(after);
}
async function typeSlow(t) {
  for (const ch of t) {
    await p.keyboard.type(ch);
    await wait(70);
  }
}
async function menuItem(text) {
  await clickSel(p.locator('.menu button', { hasText: text }).first());
}
const S = () => p.evaluate(() => JSON.parse(JSON.stringify(__me.app.song)));
const tab = (t) => clickSel(`.tab[data-tab="${t}"]`);

// ---- arrangement geometry ----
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
const ruler = async (step) => {
  const q = await arr(step, 0);
  return { x: q.x, y: q.y - 23 - 13 };
};
// ---- piano roll geometry ----
const DRUM_ROWS = [49, 51, 46, 42, 70, 56, 48, 45, 39, 38, 37, 36];
const roll = (step, midi) =>
  p.evaluate(
    ([step, midi, DR]) => {
      const box = document.querySelector('#rollView'),
        r = box.getBoundingClientRect();
      const R = __me.rollState;
      const P = __me.app.song.pats[__me.app.sel.pat];
      const rh = P.drums ? 19 : R.rowH;
      const row = P.drums ? DR.indexOf(midi) : 120 - midi;
      return {
        x: r.left + 70 + step * R.stepW - box.scrollLeft + Math.min(R.stepW / 2, 8),
        y: r.top + 22 + row * rh - box.scrollTop + rh / 2,
        sw: R.stepW,
      };
    },
    [step, midi, DRUM_ROWS],
  );
const velY = (v) =>
  p.evaluate((v) => {
    const r = document.querySelector('#rollView').getBoundingClientRect();
    return r.bottom - 6 - v * 46;
  }, v);
async function rollCenter(midi) {
  await p.evaluate((midi) => {
    const box = document.querySelector('#rollView');
    const R = __me.rollState;
    box.scrollTo({ top: 22 + (120 - midi) * R.rowH - (box.clientHeight - 80) / 2, behavior: 'smooth' });
  }, midi);
  await wait(600);
}
async function note(step, midi, len = 0) {
  const a = await roll(step, midi);
  if (!len) return click(a.x, a.y, { after: 160 });
  const b = await roll(step + len - 1, midi);
  await dragTo(a.x, a.y, b.x + a.sw * 0.6, b.y, 350);
}
// a range input: move to its thumb, drag to the new value (fraction 0..1 of the track)
async function slide(sel, frac) {
  const l = typeof sel === 'string' ? p.locator(sel).first() : sel;
  await l.scrollIntoViewIfNeeded();
  const b = await l.boundingBox();
  const info = await l.evaluate((e) => ({ v: +e.value, min: +e.min, max: +e.max, vert: e.classList.contains('vert') }));
  const f0 = (info.v - info.min) / (info.max - info.min);
  const pos = (f) =>
    info.vert
      ? { x: b.x + b.width / 2, y: b.y + b.height - 8 - f * (b.height - 16) }
      : { x: b.x + 8 + f * (b.width - 16), y: b.y + b.height / 2 };
  const a = pos(f0),
    z = pos(frac);
  await dragTo(a.x, a.y, z.x, z.y, 600);
}
const playing = () => p.evaluate(() => !!__me.playerIfAny()?.playing);
const pos = () => p.evaluate(() => __me.playerIfAny()?.position() ?? -1);
// wait for the playhead to reach a step; gives up if it wraps round the loop, stops, or takes too long
async function waitPos(step, limit = 20000) {
  let prev = -1;
  const t0 = Date.now();
  for (;;) {
    const q = await pos();
    // -1 before the player has started is not a stop: only once it has been playing
    if (q >= step || (prev >= 0 && (q < prev - 8 || q < 0)) || Date.now() - t0 > limit) return q;
    prev = q;
    await p.waitForTimeout(4);
  }
}
const chapter = (n, t) => p.evaluate(([n, t]) => __chapter(n, t), [n, t]);

// ---- the walkthrough ----
// say: the voiceover line; run: what happens on screen while it's spoken (the next line waits for both)
// lead: ms of narration before the actions start; hold: ms after both finish
const MELODY = [
  ['n', 0, 4], ['q', 4, 2], ['e', 6, 6], ['w', 12, 4],
  ['q', 16, 4], ['n', 20, 2], ['q', 22, 2], ['n', 24, 8],
  ['e', 32, 4], ['w', 36, 2], ['q', 38, 6], ['b', 44, 4],
  ['w', 48, 6], ['q', 54, 2], ['m', 56, 8],
]; // prettier-ignore

const scenes = [
  {
    say: 'Welcome to Music Editor, a music sequencer that runs right in your web browser. In this video, we will make a complete song from an empty project: drums, a bass line, chords and a melody. Then we will arrange it, mix it, and export it.',
    run: async () => {
      await p.evaluate(() => __card('Music Editor', 'Making a song, from start to finish'));
      await wait(9000);
      await p.evaluate(() => __card(null));
    },
    hold: 400,
  },
  {
    say: 'First, a quick look around. Along the top are the menus, the transport buttons for play, record, loop and metronome, and the song settings: tempo, swing, key and length.',
    run: async () => {
      await hover('#mFile');
      await wait(300);
      await hover('#mHelp');
      await wait(1400);
      await hover('#tPlay');
      await wait(300);
      await hover('#tRec');
      await wait(300);
      await hover('#tLoop');
      await wait(300);
      await hover('#tMetro');
      await wait(900);
      await hover('#bpm');
      await wait(400);
      await hover('#swing');
      await wait(300);
      await hover('#keyRoot');
      await wait(300);
      await hover('#bars');
    },
  },
  {
    say: 'The big area in the middle is the arrangement. Each row is a track, and each coloured block is a clip. A clip plays a pattern of notes, and repeats it if you stretch the clip out.',
    lead: 600,
    run: async () => {
      await hover('#heads');
      await wait(1500);
      const a = await arr(4 * 16, 0);
      await glide(a.x, a.y);
      await wait(1200);
      const b = await arr(2 * 16, 1);
      await glide(b.x, b.y);
    },
  },
  {
    say: 'Underneath is the editor, with tabs for the pattern, the instrument, the mixer, and a library of ready-made loops.',
    run: async () => {
      await hover('.tab[data-tab="roll"]');
      await wait(700);
      await hover('.tab[data-tab="inst"]');
      await wait(600);
      await hover('.tab[data-tab="mixer"]');
      await wait(600);
      await hover('.tab[data-tab="loops"]');
    },
    hold: 300,
  },
  // ---- set up ----
  {
    say: "Let's start a new song. Open the File menu, and choose New song.",
    run: async () => {
      await chapter('Step 1', 'Set up the song');
      await wait(800);
      await clickSel('#mFile');
      await wait(500);
      await menuItem('New song');
    },
  },
  {
    say: 'Click the title to name it. I will call this one First Light.',
    run: async () => {
      await clickSel('#songName');
      await key('Control+a', 150);
      await typeSlow('First Light');
      await key('Enter', 300);
    },
  },
  {
    say: "Set the tempo to one hundred beats per minute, and the key to A minor. The key doesn't change the sound. It highlights the notes that fit in the piano roll, which makes writing parts much easier.",
    run: async () => {
      await clickSel('#bpm');
      await key('Control+a', 120);
      await typeSlow('100');
      await key('Enter', 500);
      await wait(1500);
      await clickSel('#keyRoot', { after: 200 });
      await p.selectOption('#keyRoot', '9');
      await wait(500);
      await clickSel('#keyScale', { after: 200 });
      await p.selectOption('#keyScale', 'minor');
      await p.evaluate(() => document.activeElement.blur());
    },
  },
  // ---- drums ----
  {
    say: "Every song needs a beat, so let's add a drum track. Click plus Track, and choose a drum kit from the bottom of the list. I'll use the eight oh eight kit.",
    run: async () => {
      await chapter('Step 2', 'Program a beat');
      await wait(1200);
      await clickSel('#addTrack');
      await wait(700);
      const it = p.locator('.menu button', { hasText: '808 drums' }).first();
      await it.scrollIntoViewIfNeeded();
      await wait(400);
      await clickSel(it);
    },
  },
  {
    say: 'Now click in the first bar of the track. That makes a clip with a new pattern, and opens it in the editor below. For drums, the editor is a grid: one row for each drum, and one column for each sixteenth note.',
    run: async () => {
      const a = await arr(8, 0);
      await click(a.x, a.y);
      await tab('roll');
      await wait(1500);
      const k = await roll(0, 36),
        k2 = await roll(15, 36);
      await glide(k.x, k.y);
      await glide(k2.x, k2.y, 900);
      const s = await roll(4, 49);
      await glide(s.x, s.y, 700);
    },
  },
  {
    say: 'Click to place a kick drum on the first beat, and a couple more for some bounce.',
    run: async () => {
      for (const st of [0, 6, 10]) await note(st, 36);
    },
  },
  {
    say: 'Then a snare on beats two and four.',
    run: async () => {
      for (const st of [4, 12]) await note(st, 38);
    },
  },
  {
    say: 'For the hi hats, drag along the row to paint a hit on every step.',
    run: async () => {
      const a = await roll(0, 42),
        b = await roll(15, 42);
      await dragTo(a.x, a.y, b.x, b.y, 1300);
    },
  },
  {
    say: 'That sounds a bit busy, so in the velocity lane at the bottom, click the off-beat hats lower to make them quieter. Velocity is how hard each note is played.',
    lead: 500,
    run: async () => {
      const y = await velY(0.35);
      for (let st = 1; st < 16; st += 2) {
        const a = await roll(st, 42);
        await click(a.x, y, { after: 90, pause: 60, ms: 220 });
      }
    },
  },
  {
    say: "Let's hear it. Drag across the first bar in the ruler to loop it, and press space to play.",
    run: async () => {
      const a = await ruler(4),
        b = await ruler(14);
      await dragTo(a.x, a.y, b.x, b.y, 500);
      await wait(400);
      await key(' ', 100);
    },
    hold: 5200,
  },
  {
    say: "That's our beat. Press space again to stop.",
    run: async () => {
      await wait(1200);
      await key(' ');
    },
  },
  // ---- bass ----
  {
    say: 'Next, the bass. Add another track, and choose Deep bass from the bass section.',
    run: async () => {
      await chapter('Step 3', 'Write a bass line');
      await wait(900);
      await clickSel('#addTrack');
      await wait(600);
      const it = p.locator('.menu button', { hasText: 'Deep bass' }).first();
      await it.scrollIntoViewIfNeeded();
      await wait(300);
      await clickSel(it);
    },
  },
  {
    say: 'Click in bar one to make a clip. Our chords will be A minor, F, C, and G, one bar each, so this pattern needs to be four bars long. Zoom out a little, then drag the yellow handle at the end of the pattern out to bar five.',
    run: async () => {
      const a = await arr(8, 1);
      await click(a.x, a.y);
      await wait(1200);
      await clickSel('#rZoomOut');
      await clickSel('#rZoomOut');
      await rollCenter(50);
      await wait(2600);
      const e = await p.evaluate(() => {
        const box = document.querySelector('#rollView'),
          r = box.getBoundingClientRect();
        const P = __me.app.song.pats[__me.app.sel.pat];
        return {
          x: r.left + 70 + P.len * __me.rollState.stepW - box.scrollLeft,
          y: r.top + 11,
          sw: __me.rollState.stepW,
        };
      });
      await glide(e.x, e.y);
      await wait(700);
      await dragTo(e.x, e.y, e.x + 48 * e.sw, e.y, 1500);
    },
  },
  {
    say: 'In the piano roll, time runs left to right, and pitch goes up and down, with a keyboard on the left. The lighter rows are the notes in A minor.',
    run: async () => {
      const k = await roll(0, 57);
      await glide(k.x - 60, k.y);
      await wait(600);
      const k2 = await roll(0, 43);
      await glide(k2.x - 60, k2.y, 900);
      await wait(800);
      const g = await roll(20, 53);
      await glide(g.x, g.y, 700);
    },
  },
  {
    say: 'Set the note length to an eighth, and click in a rhythm on A. I will finish the bar with a jump up an octave.',
    run: async () => {
      await clickSel('#rNote', { after: 200 });
      await p.selectOption('#rNote', '2');
      await wait(500);
      for (const st of [0, 3, 6, 8, 11]) await note(st, 45);
      await note(14, 57);
    },
  },
  {
    say: 'To copy the bar, press control A to select all the notes, and control D to duplicate them. The copy stays selected, so press the down arrow four times to move it down to F.',
    run: async () => {
      await wait(1800);
      await key('Control+a', 600);
      await wait(1000);
      await key('Control+d', 700);
      await wait(1000);
      for (let i = 0; i < 4; i++) await key('ArrowDown', 260);
    },
  },
  {
    say: 'Duplicate again, and press up seven times for C. Then once more, and down five times for G.',
    run: async () => {
      await key('Control+d', 500);
      for (let i = 0; i < 7; i++) await key('ArrowUp', 200);
      await wait(500);
      await key('Control+d', 500);
      for (let i = 0; i < 5; i++) await key('ArrowDown', 200);
    },
  },
  {
    say: 'The drum clip is only one bar long. Drag its right edge out to bar five, and the beat repeats to fill the space.',
    run: async () => {
      const e = await arr(16, 0),
        z = await arr(64, 0);
      await dragTo(e.x - 2, e.y, z.x, z.y, 900);
    },
  },
  {
    say: 'Now loop bars one to four in the ruler, and play.',
    run: async () => {
      const a = await ruler(4),
        b = await ruler(60);
      await dragTo(a.x, a.y, b.x, b.y, 700);
      await key('Home', 200);
      await key(' ', 100);
    },
    hold: 9000,
  },
  {
    say: 'A solid groove.',
    run: async () => {
      await wait(800);
      await key(' ');
    },
  },
  // ---- chords ----
  {
    say: 'Now the chords. Add an Electric piano track, and click in bar one. This pattern needs four bars too. This time, pick four bars from the Length menu.',
    run: async () => {
      await chapter('Step 4', 'Add chords');
      await wait(900);
      await clickSel('#addTrack');
      await wait(500);
      const it = p.locator('.menu button', { hasText: 'Electric piano' }).first();
      await clickSel(it);
      const a = await arr(8, 2);
      await click(a.x, a.y);
      await wait(800);
      await clickSel('#rLen', { after: 200 });
      await p.selectOption('#rLen', '64');
      await rollCenter(60);
    },
  },
  {
    say: 'Set the note length to one bar. Then click in the three notes of each chord. A, C and E for A minor. F, A and C. G, C and E. And G, B and D.',
    run: async () => {
      await clickSel('#rNote', { after: 200 });
      await p.selectOption('#rNote', '16');
      await wait(600);
      const chords = [
        [57, 60, 64],
        [53, 57, 60],
        [55, 60, 64],
        [55, 59, 62],
      ];
      for (let b = 0; b < 4; b++) {
        for (const m of chords[b]) {
          const a = await roll(b * 16 + 2, m);
          await click(a.x, a.y, { ms: 300, pause: 80, after: 120 });
        }
        await wait(b === 0 ? 1200 : 700);
      }
    },
  },
  {
    say: "Let's hear the three tracks together.",
    run: async () => {
      await key('Home', 200);
      await key(' ', 100);
    },
    hold: 9200,
  },
  {
    say: 'Lovely.',
    run: async () => {
      await key(' ');
    },
  },
  // ---- melody ----
  {
    say: "For the melody, let's play it in live. Add a Soft synth track for it.",
    run: async () => {
      await chapter('Step 5', 'Record a melody');
      await wait(900);
      await clickSel('#addTrack');
      await wait(500);
      await clickSel(p.locator('.menu button', { hasText: 'Soft synth' }).first());
    },
  },
  {
    say: 'With the Keys button on, your computer keyboard plays notes. The bottom row of letters, from Z, are the white keys, and the row above has the black keys. The Q row carries on an octave higher. You can also plug in a MIDI keyboard.',
    run: async () => {
      await hover('#pianoB');
      await wait(3800);
      for (const k of ['z', 'x', 'c', 'v', 'b', 'n', 'm']) {
        await p.keyboard.down(k);
        await wait(230);
        await p.keyboard.up(k);
        await wait(30);
      }
      await wait(300);
      for (const k of ['q', 'w', 'e']) {
        await p.keyboard.down(k);
        await wait(260);
        await p.keyboard.up(k);
      }
      await wait(600);
      await hover('#midiB');
    },
  },
  {
    say: 'Press record, then play. The beat starts, and every note you play is recorded into the selected track, on the beat.',
    run: async () => {
      await clickSel('#tRec');
      await wait(1500);
      await key('Home', 100);
      await key(' ', 0);
      while (!(await playing())) await wait(10);
      for (const [k, st, len] of MELODY) {
        await waitPos(st - 0.15);
        await p.keyboard.down(k);
        await waitPos(st + len - 0.6);
        await p.keyboard.up(k);
      }
      await waitPos(62.5);
      await key(' ', 200);
      await clickSel('#tRec');
    },
  },
  {
    say: 'And stop. The notes landed on the grid, each as long as the key was held. If one is not quite right, just drag it, or double-click to delete it.',
    run: async () => {
      await tab('roll');
      await rollCenter(70);
      await wait(2600);
      // move the last note up to C, and back to B
      const n = await roll(57, 71),
        up = await roll(57, 72);
      await dragTo(n.x, n.y, up.x, up.y, 400);
      await wait(500);
      await key('Control+z', 300);
    },
  },
  {
    say: "Here's everything so far.",
    run: async () => {
      await key('Home', 200);
      await key(' ', 100);
    },
    hold: 9400,
  },
  {
    say: 'Now it sounds like a song.',
    run: async () => {
      await key(' ');
    },
  },
  // ---- sound ----
  {
    say: "Let's shape the melody's sound in the Instrument tab. Every track has a preset to start from, and everything about it can be changed.",
    run: async () => {
      await chapter('Step 6', 'Shape the sound');
      await wait(700);
      await tab('inst');
      await wait(800);
      await hover('#iPreset');
    },
  },
  {
    say: 'Turn the sustain up, so long notes hold. Add a little attack to soften the start of each note, and some vibrato for a singing quality.',
    run: async () => {
      await slide('.sl:has-text("Sustain") input', 0.65);
      await wait(500);
      await slide('.sl:has-text("Attack") input', 0.26);
      await wait(500);
      await slide('.sl:has-text("Vibrato") input', 0.28);
    },
  },
  {
    say: 'Try the sound out on the keyboard here at any time.',
    run: async () => {
      for (const m of [69, 72, 76, 74, 72]) {
        const b = await box(`.kbKeys .key[data-m="${m}"]`);
        await click(b.x + b.width / 2, b.y + b.height - 18, { after: 260, ms: 260 });
      }
    },
  },
  // ---- arrange ----
  {
    say: "We have four bars of music. Let's build them into a full song. First, turn the loop off with shift L.",
    run: async () => {
      await chapter('Step 7', 'Arrange the song');
      await wait(900);
      await key('Shift+L', 300);
    },
  },
  {
    say: 'Click the bass clip, then shift click the chords to select both, and press control D three times. That repeats them to fill sixteen bars.',
    run: async () => {
      const a = await arr(24, 1);
      await click(a.x, a.y);
      const b = await arr(24, 2);
      await p.keyboard.down('Shift');
      await click(b.x, b.y);
      await p.keyboard.up('Shift');
      await wait(400);
      for (let i = 0; i < 3; i++) await key('Control+d', 450);
    },
  },
  {
    say: 'The drums and melody should wait for an intro. Drag the drums to start at bar five, and stretch them all the way to the end.',
    run: async () => {
      const a = await arr(24, 0),
        b = await arr(24 + 64, 0);
      await dragTo(a.x, a.y, b.x, b.y, 800);
      const e = await arr(128, 0),
        z = await arr(256, 0);
      await dragTo(e.x - 2, e.y, z.x, z.y, 900);
    },
  },
  {
    say: 'Drag the melody to bar five as well. Then hold Alt while you drag it, to copy it to bar thirteen for the last section.',
    run: async () => {
      const a = await arr(24, 3),
        b = await arr(24 + 64, 3);
      await dragTo(a.x, a.y, b.x, b.y, 700);
      await wait(400);
      const c = await arr(24 + 64, 3),
        d = await arr(24 + 192, 3);
      await p.keyboard.down('Alt');
      await dragTo(c.x, c.y, d.x, d.y, 900);
      await p.keyboard.up('Alt');
    },
  },
  {
    say: "The middle section needs something new. Open the Loops tab. These loops are all in A minor, to match. Here's an arpeggio. Press play on it to hear it.",
    run: async () => {
      await tab('loops');
      await wait(900);
      const L = p.locator('.loop[data-id="a-climb"]');
      await L.scrollIntoViewIfNeeded();
      await hover(L);
      await wait(1400);
      await clickSel(L.locator('button').first());
    },
    hold: 2600,
  },
  {
    say: 'Drag it onto the arrangement, below the tracks, at bar nine. It comes in on a new track, with its own sound.',
    run: async () => {
      const L = await box('.loop[data-id="a-climb"]');
      const t = await arr(128 + 6, 4);
      await glide(L.x + 40, L.y + 18);
      await wait(200);
      await p.mouse.down();
      await wait(150);
      await glide(L.x + 70, L.y + 5, 200);
      await glide(t.x, t.y, 1100);
      await wait(200);
      await p.mouse.up();
      await wait(400);
      const s = await S();
      if (s.tracks.length < 5) {
        // drag and drop didn't take: use Add with the playhead at bar nine
        const r = await ruler(128 + 2);
        await click(r.x, r.y);
        await clickSel(p.locator('.loop[data-id="a-climb"] .btn.main'));
      }
    },
  },
  // ---- mix ----
  {
    say: 'Time to mix. The Mixer tab has a strip for every track, with a level meter. Press home, and play from the start, so we can balance it as we listen.',
    run: async () => {
      await chapter('Step 8', 'Mix it');
      await wait(700);
      await tab('mixer');
      await wait(1000);
      await key('Home', 200);
      await key(' ', 100);
    },
  },
  {
    say: 'Pan the chords a little to the left, and the arpeggio to the right, so each has its own space.',
    run: async () => {
      await slide(p.locator('.strip').nth(2).locator('.mk:has-text("Pan") input'), 0.32);
      await wait(300);
      await slide(p.locator('.strip').nth(4).locator('.mk:has-text("Pan") input'), 0.72);
    },
  },
  {
    say: 'Send some reverb from the chords and the melody, to put them in a room. A touch of echo on the melody adds depth.',
    run: async () => {
      await slide(p.locator('.strip').nth(2).locator('.mk:has-text("Reverb") input'), 0.35);
      await slide(p.locator('.strip').nth(3).locator('.mk:has-text("Reverb") input'), 0.3);
      await slide(p.locator('.strip').nth(3).locator('.mk:has-text("Echo") input'), 0.25);
    },
  },
  {
    say: 'The bass is a little loud, so pull its fader down a touch.',
    run: async () => {
      await slide(p.locator('.strip').nth(1).locator('input.vert'), 0.62);
      await wait(600);
      await key(' ');
    },
  },
  // ---- listen ----
  {
    say: "Let's hear the whole song, from the top.",
    run: async () => {
      await chapter('Step 9', 'Listen back');
      await key('Home', 200);
      await glide(W / 2, 340);
      await key(' ', 100);
      // the player loops the song, so stop it at the end
      const end = await p.evaluate(() => __me.app.song.bars * 16);
      await waitPos(end - 0.3, 90000);
      await key(' ', 100);
    },
    hold: 600,
  },
  // ---- save and export ----
  {
    say: 'Happy with it? Press control S to save. Songs are kept in a library in your browser, and your work is autosaved as a draft as you go.',
    run: async () => {
      await chapter('Step 10', 'Save and export');
      await wait(900);
      await key('Control+s', 900);
      await wait(800);
      await key('Enter', 400);
    },
  },
  {
    say: 'To take the song anywhere, open the File menu and export it: as a WAV audio file to share, a MIDI file for other music software, or a song file to back it up or move it to another computer.',
    run: async () => {
      await clickSel('#mFile');
      await wait(400);
      for (const t of ['Audio (WAV)', 'MIDI (.mid)', 'Song file (.song.json)']) {
        await hover(p.locator('.menu button', { hasText: t }).first(), 500);
        await wait(1500);
      }
      await menuItem('Audio (WAV)');
    },
  },
  {
    say: 'And in Songs and demos, you will find your saved songs, along with demo songs you can open and pull apart, to see how they are made.',
    run: async () => {
      await key('Control+o', 600);
      await wait(1500);
      await hover('.dlg .demo');
      await wait(2500);
      await key('Escape', 400);
    },
  },
  {
    say: "That's it: from an empty project to a finished song. Press the question mark at any time to see all the keyboard shortcuts. Have fun making music!",
    run: async () => {
      await wait(1800);
      await key('?', 600);
      await wait(4200);
      await key('Escape', 500);
      await p.evaluate(() => __card('Music Editor', 'aeriellag87-arch.github.io/music-editor'));
    },
    hold: 3500,
  },
];

if (process.argv.includes('--lines')) {
  fs.writeFileSync(
    D + 'narration.json',
    JSON.stringify(
      scenes.map((s) => s.say),
      null,
      1,
    ),
  );
  if (JSON.parse(fs.readFileSync(D + 'ad.json', 'utf8')).length !== scenes.length)
    throw new Error('ad.json does not match the scenes');
  console.log(
    scenes.length,
    'lines',
    scenes
      .map((s) => s.say)
      .join(' ')
      .split(/\s+/).length,
    'words',
  );
  process.exit(0);
}

(async () => {
  const durs = JSON.parse(fs.readFileSync(D + 'voice/durations.json', 'utf8'));
  const ad = JSON.parse(fs.readFileSync(D + 'ad.json', 'utf8'));
  const adDurs = JSON.parse(fs.readFileSync(D + 'voice/ad-durations.json', 'utf8'));
  if (durs.length !== scenes.length) throw new Error('durations do not match the lines');
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ viewport: { width: W, height: H }, acceptDownloads: true });
  await ctx.addInitScript({ path: D + 'capture.js' });
  await ctx.addInitScript({ path: D + 'overlay.js' });
  // keys go in the strip under the picture (from this log), not on the page
  await ctx.addInitScript(() => {
    window.__noKeys = true;
    window.__keylog = [];
    const log = (type) => (e) =>
      __keylog.push({
        type,
        t: Date.now() / 1000,
        key: e.key,
        ctrl: e.ctrlKey,
        shift: e.shiftKey,
        alt: e.altKey,
        repeat: e.repeat,
        inp: !!(e.target && e.target.closest && e.target.closest('input,textarea,select,[contenteditable],dialog')),
      });
    addEventListener('keydown', log('down'), { capture: true });
    addEventListener('keyup', log('up'), { capture: true });
  });
  p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.stack.slice(0, 400)));
  p.on('dialog', (d) => d.accept());
  await p.goto(URL);
  await p.evaluate(() => {
    localStorage.clear();
    localStorage.setItem(
      'musicEditor.prefs.v1',
      JSON.stringify({ zoomArr: 64, panelH: 0.5, piano: true, octave: 4, tab: 'roll' }),
    );
  });
  await p.goto(URL);
  await wait(1200);
  await p.mouse.move(cur.x, cur.y);

  // screencast
  const FR = D + 'frames/';
  fs.rmSync(FR, { recursive: true, force: true });
  fs.mkdirSync(FR);
  const frames = [];
  cdp = await ctx.newCDPSession(p);
  cdp.on('Page.screencastFrame', (f) => {
    const n = frames.length;
    const file = 'f' + String(n).padStart(6, '0') + '.jpg';
    fs.writeFileSync(FR + file, Buffer.from(f.data, 'base64'));
    frames.push({ file, t: f.metadata.timestamp });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
  await wait(500);
  const T0 = Date.now() / 1000;
  const lines = [];
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    const t = Date.now();
    lines.push({ i, at: t / 1000 - T0, dur: durs[i], text: s.say });
    console.log(`[${((t / 1000 - T0) / 60).toFixed(2)}m] ${i}: ${s.say.slice(0, 60)}`);
    if (s.lead) await wait(s.lead);
    try {
      await s.run();
    } catch (e) {
      console.log('  !! scene', i, e.message.split('\n')[0]);
    }
    const rem = t + durs[i] * 1000 - Date.now();
    if (rem > 0) await wait(rem);
    else console.log(`  (actions ran ${(-rem / 1000).toFixed(1)} s past the line)`);
    // the audio description of what's on screen, once the narration and actions are done
    if (ad[i]) {
      await wait(250);
      lines[lines.length - 1].ad = { at: Date.now() / 1000 - T0, dur: adDurs[i], text: ad[i] };
      await wait(adDurs[i] * 1000 + 200);
    }
    await wait(s.hold ?? 550);
  }
  await wait(800);
  const T1 = Date.now() / 1000;
  await cdp.send('Page.stopScreencast');
  const keylog = await p.evaluate(() => __keylog);
  fs.writeFileSync(D + 'final-song.json', JSON.stringify(await S()));
  const cap = await p.evaluate(() => __capStop());
  fs.writeFileSync(D + 'app-audio.webm', Buffer.from(cap.b64, 'base64'));
  const song = await S();
  fs.writeFileSync(
    D + 'timeline.json',
    JSON.stringify(
      {
        T0,
        T1,
        audioStart: cap.start / 1000 - T0,
        frames: frames.map((f) => ({ ...f, t: f.t - T0 })),
        lines,
        keys: keylog.map((k) => ({ ...k, t: k.t - T0 })),
      },
      null,
      1,
    ),
  );
  console.log(
    'frames',
    frames.length,
    'length',
    (T1 - T0).toFixed(1),
    's; audio starts at',
    (cap.start / 1000 - T0).toFixed(2),
  );
  console.log(
    'song:',
    song.name,
    song.bpm,
    song.bars,
    'bars;',
    song.tracks.map((t) => `${t.name}(${t.clips.map((c) => c.at / 16 + 1).join(',')})`).join(' '),
  );
  console.log('errors', errs);
  await b.close();
})();
