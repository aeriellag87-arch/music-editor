# Music Editor

A chiptune and soft-synth sequencer that runs in the browser. It has an arrangement view, a piano roll and drum grid, an instrument editor, a mixer with echo and reverb, a loop library, and exports to WAV, MIDI and song files.

**Open it:** https://aeriellag87-arch.github.io/music-editor/

**Watch the tutorial:** in the app, open **Help → Watch the video tutorial**. It's a 12.5 minute walkthrough of making a song from an empty project, in three parts, with captions and audio description. You can also [watch or download the files](tutorial/README.md).

It began as the music studio inside [Turf Riot](https://github.com/aeriellag87-arch/turf-riot) and is now its own project. It still reads Turf Riot songs and can export songs back for the game.

## Features

- **Arrangement**: tracks with clips that play patterns. A clip longer than its pattern repeats it.
  - Click an empty bar to place a clip. Drag a clip to move it (Alt or Ctrl drags a copy). Drag its right edge to repeat it.
  - Right-click a stretched clip and choose “Extend the pattern to fill the clip” to turn its repeats into bars you can edit.
  - Drag across empty lanes to select several clips. Copy, cut, paste and duplicate them.
  - Drag on the ruler to set a loop region. Click the ruler to move the playhead.
- **Piano roll**: draw, move, resize, box-select, nudge with the arrow keys, copy and paste, and edit velocity in its own lane.
  - Drag the yellow handle at the end of a pattern to make it longer or shorter, or press + Bar.
  - Scale highlighting for the song's key, with an optional lock to the scale.
  - Transforms: transpose, snap to the key, reverse, double or half speed, legato, and humanise velocity.
  - Snap from 1/16 to a bar.
- **Drum grid**: 12 named drum rows with a chip kit or an 808 kit. Drag to paint hits; right-click to erase.
- **Instruments**: 30 presets in Chip, Soft, Bass and Drums groups. You can also build your own sound:
  - wave, ADSR envelope, octave, detune, unison, pitch drop, vibrato, and a filter with a sweep;
  - save it to "My sounds" to reuse it.
- **Mixer**: volume, pan, mute, solo, and echo and reverb sends on every track, each with a level meter. The master bus has echo time, repeats and tone, reverb size and tone, a compressor and volume.
- **Playing and recording**: play notes from the computer keyboard (Z–M and Q–P rows) or a Web MIDI keyboard.
  - Record into the pattern under the playhead while the song plays; each take undoes in one step.
  - With the transport stopped, step input enters notes one at a time.
  - A metronome and swing are built in.
- **Loops library**: ready-made drum, bass, chord and lead loops. Preview one, then add it or drag it onto the arrangement.
- **Songs**:
  - songs autosave as a draft; Ctrl+S saves to a library in your browser;
  - eight demo soundtracks to open and pull apart;
  - 300 steps of undo.
- **Import and export**:
  - export a WAV of the whole song or the loop region, a standard MIDI file, a `.song.json` song file, or a Turf Riot `.turfsong.json`;
  - import MIDI files (one track per channel; channel 10 becomes drums), song files and Turf Riot songs;
  - drop a file onto the page to open it.

## Keyboard shortcuts

| Keys                         | What they do                                            |
| ---------------------------- | ------------------------------------------------------- |
| Space                        | Play / stop                                             |
| Home                         | Back to the start                                       |
| Shift+R · Shift+L · Shift+M  | Record · loop · metronome                               |
| Ctrl+Z · Ctrl+Y              | Undo · redo                                             |
| Ctrl+S · Ctrl+O              | Save · open songs and demos                             |
| 1 2 3 4 (or Alt+1–4)         | Pattern · Instrument · Mixer · Loops tab                |
| Z–M, Q–P rows                | Play notes when ⌨ Keys is on; `-` and `=` change octave |
| Delete · Ctrl+D · Ctrl+C/X/V | Delete · duplicate · copy/cut/paste clips or notes      |
| Arrows                       | Move selected notes (Shift: by a bar or an octave)      |
| Ctrl+wheel                   | Zoom                                                    |
| Right-click                  | Delete notes · clip options                             |

## Song format

Songs are plain JSON (`format: "music-editor-song"`, `song.v: 2`):

```js
{
  name, bpm, swing, bars,
  key: { root, scale },
  loop: { on, start, end },              // in bars
  master: { vol, delay: { time, fb, tone }, reverb: { size, tone } },
  tracks: [{ name, color, inst: { preset, wave, a, d, s, r, ... }, vol, pan, mute, solo,
             send: { delay, reverb }, clips: [{ at, p, len }] }],   // at/len in 16th steps
  pats:   [{ name, color, drums, len, notes: [[step, midi, len, vel]] }]
}
```

## Development

```bash
npm install
```

```bash
npm run dev
```

```bash
npm run build
```

`npm run build` writes a static site to `dist/`. It uses relative paths, so it works from any folder or host. Each push to `main` builds the site and publishes it to the `gh-pages` branch, which GitHub Pages serves.

The code is plain JavaScript with no framework. The audio is all Web Audio, synthesised live, with no samples.

- `src/engine/`: synth, instruments, the song model, the player and mixer, file formats (WAV, MIDI, JSON), loops and demos.
- `src/ui/`: the arrangement, piano roll, instrument editor, mixer, loops, library and keyboard/MIDI input.
- `src/state.js`: app state, undo history, library and drafts.

## Tests

The browser tests drive the app in Chromium (Playwright). To run them, build it, serve it, then run the tests:

```bash
npm run build
```

```bash
npx vite preview --port 4173
```

```bash
npm test
```

Add `URL=https://aeriellag87-arch.github.io/music-editor/` to run them against the live site instead. They cover the editor, the piano keyboards (including tapping on a phone), pattern length, undo, the top bar at every width from 320 to 1920 px, and the video tutorial player. The tests for the video itself are in [`tutorial/`](tutorial/README.md).
