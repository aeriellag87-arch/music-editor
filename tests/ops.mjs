// Tool edge cases that trip up language models, checked without a browser: node tests/ops.mjs
import { songContext, runTool, songGaps } from '../src/assistant/ops.js';

let ok = 0,
  bad = 0;
const check = (what, pass) => (pass ? ok++ : bad++, console.log(`${pass ? 'PASS' : 'FAIL'}  ${what}`));
const ctx = songContext();
const run = async (n, a) => (await runTool(ctx, n, a)).text;
const S = () => ctx.song;

await run('add_track', { instrument: 'drums808' });
await run('create_pattern', { track: 1, name: 'Drums', bars: 4 });
await run('add_drum_pattern', { pattern: 1, grid: { kick: 'x---x---x---x---' } });
await run('create_pattern', { track: 1, name: 'Drum variation', bars: 4, at_bar: 5 });
// the model gives the song bar (5) where the pattern bar (1) is meant
const t = await run('add_drum_pattern', { pattern: 2, bar: 5, grid: { kick: 'x-x-x---x---x-x-', snare: '----x-------x---' } }); // prettier-ignore
const p2 = S().pats[1];
check(`a song bar given for a placed pattern is read as the pattern's own bar (“${t.slice(t.indexOf('(Bar'), t.indexOf('(Bar') + 60)}…”)`, p2.len === 64 && p2.notes[0][0] === 0 && /Bar 5 is a bar of the song/.test(t)); // prettier-ignore
check('…so the variation is heard where its clip is (bars 5–8)', S().tracks[0].clips.find((c) => c.p === 1).len === 64 && p2.notes.every((n) => n[0] < 64)); // prettier-ignore

const m = await run('add_melody', { pattern: 2, melody: 'snare:0.25', bar: 6, beat: 4 });
check('a bar inside the clip but past the pattern maps into the pattern', /inside the pattern that is bar 2 beat 4/.test(m)); // prettier-ignore

// a clip placed so it overlaps the one before: that one is cut short, nothing plays twice
const o = await run('create_pattern', { track: 1, name: 'Fill', bars: 4, at_bar: 4 });
const cl = S().tracks[0].clips;
check(`a clip placed over the end of another cuts that one short (“${o.slice(o.indexOf('The clip'))}”)`, cl[0].len === 48 && cl[1].at === 48 && cl.every((c, i) => !cl[i + 1] || c.at + c.len <= cl[i + 1].at)); // prettier-ignore

// writing past the end of a pattern grows the pattern and the clip that played all of it
await run('add_track', { instrument: 'lead' });
await run('create_pattern', { track: 2, bars: 1 });
await run('create_pattern', { track: 2, bars: 1, at_bar: 4 });
const g = await run('add_melody', { pattern: 4, melody: 'A4:4 C5:4 E5:4' });
const lead = S().tracks[1].clips;
check(`a pattern that grows takes its clip with it, up to the next clip (“${g.slice(g.indexOf('The pattern'))}”)`, S().pats[3].len === 48 && lead[0].len === 48 && lead[1].at === 48); // prettier-ignore

// the old broken state: notes after the end of the clip count as silent, and the check says why
await run('place_pattern', { track: 1, pattern: 2, at_bar: 9 });
S().pats[1].notes = [[70, 36, 1, 0.9]];
S().pats[1].len = 80;
const gaps = songGaps(S(), {});
check('the song check finds notes its clip never reaches, and says how to fix them', gaps.some((x) => /silent where it is placed/.test(x) && /remove_notes/.test(x))); // prettier-ignore

console.log(`${ok}/${ok + bad} passed`);
process.exit(bad ? 1 : 0);
