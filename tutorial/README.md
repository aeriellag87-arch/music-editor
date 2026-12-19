# The video tutorial

The finished video is in [`public/tutorial/`](../public/tutorial/) and plays in the app from **Help → Watch the video tutorial**. It is about 12.5 minutes, in three parts:

| Part | What it covers | With audio description | Narration only | Captions |
| --- | --- | --- | --- | --- |
| 1 | Drums and bass | [part1.mp4](../public/tutorial/part1.mp4) | [part1-narration.mp4](../public/tutorial/part1-narration.mp4) | [narration](../public/tutorial/part1.en.vtt) · [description](../public/tutorial/part1.ad.vtt) |
| 2 | Chords and melody | [part2.mp4](../public/tutorial/part2.mp4) | [part2-narration.mp4](../public/tutorial/part2-narration.mp4) | [narration](../public/tutorial/part2.en.vtt) · [description](../public/tutorial/part2.ad.vtt) |
| 3 | Arrange, mix and export | [part3.mp4](../public/tutorial/part3.mp4) | [part3-narration.mp4](../public/tutorial/part3-narration.mp4) | [narration](../public/tutorial/part3.en.vtt) · [description](../public/tutorial/part3.ad.vtt) |

`partN.mp4` has both soundtracks: *Narration with audio description* (the default) and *Narration only*, plus a subtitle track.

## What's in the video

- **The app, driven for real.** A script plays the whole walkthrough in Chromium and records the screen and the app's own audio.
- **A strip under the picture.** A tape scrolls past a yellow "now" line. It shows the voice's waveform and the words being said: narration in white, the audio description in amber italic. Every key pressed appears as a key label that lights up as it's pressed:
  - repeats merge (`↓ ×4`);
  - piano keys show their note (`N · note A4`);
  - typing shows as one label (`"First Light"`);
  - arrow keys get arrowheads pointing their way.
- **A speaking head on the strip.** It faces the incoming keys and turns to face an arrow key's direction (left on ←, tilted up or down on ↑/↓).
- **Key clicks.** You can hear each press, placed by direction: ← on the left, → on the right, ↑ higher, ↓ lower.
- **Audio description.** After each narration line, a second voice says what's on screen.

## Making it again

The scripts need Node with Playwright and Chromium, Python 3 with `piper-tts`, `numpy` and `Pillow`, and ffmpeg built with libx264.

1. Download two Piper voices into `tutorial/voice/`:
   - `en-us-ryan-high` (narration)
   - `en-us-lessac-medium` (description)

   Each voice is an `.onnx` file plus its `.onnx.json`, from the rhasspy/piper voices.
2. Build the app and serve it on port 4173:
   ```bash
   npm run build
   ```
   ```bash
   npx vite preview --port 4173
   ```
3. Write `narration.json` from the scenes:
   ```bash
   node tutorial/make-video.cjs --lines
   ```
4. Speak the narration (`narration.json`) and the description (`ad.json`):
   ```bash
   python3 tutorial/voice.py
   ```
5. Record (about 13 minutes). This writes `frames/`, `app-audio.webm` and `timeline.json`, including every key press:
   ```bash
   node tutorial/make-video.cjs
   ```
6. Assemble the strip, the voice, the key clicks and the two soundtracks:
   ```bash
   python3 tutorial/assemble.py out.mp4
   ```

The strip's font can be changed with the `STRIP_FONT` and `STRIP_FONT_ITALIC` environment variables (for example, Featherlight). It currently uses Inter ExtraLight.

## Tests

| Script | What it checks |
| --- | --- |
| `test-strip.py` | The strip on a made-up timeline: key labels, merging, note names, arrowheads, the head turning, keys lit on time, a repeated key held on the line, words in step with the voice |
| `test-final.py out.mp4` | The recording and the finished file: every description spoken in place, the key log, the melody take, click panning, size, both soundtracks, captions, keys lit in the encoded video, the strip in sync |
| [`tests/tutorial-player.cjs`](../tests/tutorial-player.cjs) | The player in the app: opening, playing with sound, captions, switching audio description at the same place, parts, downloads, carrying on to the next part, remembering settings, phones |
