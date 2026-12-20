# Music Editor

A chiptune and soft-synth sequencer that runs in the browser. It has an arrangement view, a piano roll and drum grid, an instrument editor, a mixer with echo and reverb, a loop library, and exports to WAV, MIDI and song files.

**Open it:** https://aeriellag87-arch.github.io/music-editor/

**Ask for music:** press **✦ Assistant** (or Ctrl+K) and describe what you want, typed or spoken. A language model makes it in the editor and tells you, in words, what it made. See [The assistant](#the-assistant).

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

## The assistant

**✦ Assistant** (Ctrl+K) is a chat panel. You describe music, for example "a calm 8-bar song in D minor with soft drums" or "make the melody climb at the end", and a language model builds it in the editor. It uses the same tools as the MCP server: tracks, drum grids, chords, melodies, arranging, mixing and playing.

It's designed to be used without seeing the screen or using a mouse:

- **Screen readers:** every reply is announced.
- **Read aloud:** replies can be spoken (🔊).
- **Voice input:** you can speak your request (🎤, in browsers with speech recognition).
- **Music in words:** `describe_song` and `describe_pattern` turn music into plain words, with melodies as notes and drums as a grid.
- **Undo:** every change is one undo step (Ctrl+Z).
- **Keyboard:** Esc closes the panel and focus goes back where it was.

### Models, through LangChain

Choose a provider in **Assistant → Settings**:

| Provider           | What to enter                                                                                                                                                                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **OpenRouter**     | An API key from openrouter.ai/keys. This gives you any model that supports tools, including free ones. **Test & list models** shows which ones support tools.                                                                                                 |
| **Ollama Cloud**   | An API key from ollama.com. Requests go through the key proxy (below) by default. Or sign in to Ollama on your computer (`ollama signin`) and use the local option with a cloud model such as `gpt-oss:120b-cloud`; then your key never leaves your computer. |
| **Ollama (local)** | The address, `http://localhost:11434` by default. Ollama must allow this site: start it with `OLLAMA_ORIGINS=https://aeriellag87-arch.github.io` (or `*`). Use a model that can use tools, such as `llama3.1`, `qwen3`, `mistral-nemo` or `gpt-oss`.          |

**It finishes the job.** Models often stop early: they say "Done." after adding two empty tracks, or claim melodies that aren't there. So whenever the model stops on a request to make, add or fix something, the assistant checks the song:

- tracks that are silent, and patterns with no notes;
- parts that stop long before the end, such as drums that play 8 of 32 bars;
- fewer melodies or parts than you asked for ("at least 4 melodies");
- for a full or detailed song, at least four parts and some variation.

It sends the model back with exactly what's missing and the tool calls to make next. It keeps doing that as long as the model makes progress, and stops after two reminders that change nothing. If the provider returns a garbled answer, such as Ollama's "tool call could not be parsed", it asks again. A follow-up like "try again" or "carry on" is checked against what you asked for earlier. Anything still missing at the end is stated plainly in the reply, so a claim the song doesn't back up never stands alone. A tweak like "a bit slower" isn't checked. The same check is available as a tool, `check_song`, which any model can call, including AI apps connected through MCP.

**Choosing a model:** once your key is in, Settings lists every model the provider offers. Each entry says whether it can edit music (only models that can use tools can), what it costs per million tokens, how much it can take in at once, and whether it's free. Type to search, tick **Only free models** (OpenRouter), and pick one with the mouse or the arrow keys and Enter. For a local Ollama, it asks each installed model what it can do. The models you can use also appear in a menu in the assistant panel, so you can switch without opening Settings. ElevenLabs voices, voice models and speech-to-text models are picked the same way.

API keys are stored in this browser's **localStorage**, one per provider, so they're there next time. Untick **Remember** to keep them only until the tab closes, or press **Forget this key**. Keys are sent only to the provider they belong to: straight from your browser, or through the key proxy when it's ticked.

### Voice: talk to it, and hear it answer

- **Talk:** press 🎤 or **Ctrl+Shift+K** and say what you want. It sends when you stop talking, or you can press 🎤 again.
- **Hands-free:** after each spoken reply it listens again. Say "stop listening" to end.
- **Hear replies:** with 🔊 on, replies are read aloud.

Both work with this browser's own speech. For more natural voices, and for hearing you in any browser (Firefox has no speech recognition of its own), add an **ElevenLabs** API key in **Assistant → Settings → Voice**:

- **Load my voices** lists the voices in your ElevenLabs account, including ones you cloned or added from their library.
- **Hear this voice** plays a sample.
- The voice model defaults to `eleven_flash_v2_5`, which starts talking fastest.
- Speech to text uses ElevenLabs Scribe (`scribe_v2`).
- The key is stored with your other keys and sent only to ElevenLabs, either directly or through the key proxy. If ElevenLabs can't speak (wrong key, no credit), the assistant says so and uses the browser's voice instead.

### The key proxy, and the copy on Cloudflare

The editor is also hosted at **https://music-editor-ed1.pages.dev**, together with a small key proxy at `/api`. The proxy passes on only your key, the content type and the request. It drops your cookies, IP address and browser details, and it keeps no logs. Ollama Cloud uses it by default, because browsers can't usually call Ollama Cloud directly. You can tick it for OpenRouter and ElevenLabs too.

The code is short. You can check it with `node worker/audit.mjs` (offline) and `node worker/verify.mjs` (against the live copy), or run your own copy: as a free Worker, or with `npm run proxy` on your own computer. [`worker/README.md`](worker/README.md) explains what these checks prove and what they can't.

### Other AI apps (MCP)

[`mcp/`](mcp/README.md) is an MCP server with the same tools, for Claude Desktop, Claude Code and other MCP clients:

- **On its own,** it works on song files: save, open, export MIDI.
- **With `--bridge`,** it drives the editor open in your browser. You connect from **Assistant → Settings → MCP bridge** with a pairing code.

Browsers that support **WebMCP** (`navigator.modelContext`) also get the tools directly from the page.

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

Add `URL=https://aeriellag87-arch.github.io/music-editor/` to run them against the live site instead. They cover the editor, the piano keyboards (including tapping on a phone), pattern length, undo, the top bar at every width from 320 to 1920 px, the video tutorial player, the assistant (against stand-in OpenRouter and Ollama servers), a lazy model being sent back to finish, choosing models, voice control with ElevenLabs (with a fake microphone), the key proxy and the MCP server (stdio, HTTP with tokens, and the bridge to the editor). The tests for the video itself are in [`tutorial/`](tutorial/README.md).
