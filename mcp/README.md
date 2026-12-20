# Music Editor MCP server

This lets any [MCP](https://modelcontextprotocol.io) client make and edit music with Music Editor: Claude Desktop, Claude Code, IDEs, ChatGPT apps, or agents running local Ollama models. It has the same 30 tools as the in-app assistant (`src/assistant/ops.js`), plus four file tools.

## Setting it up

```bash
git clone https://github.com/aeriellag87-arch/music-editor
```

```bash
cd music-editor && npm install
```

Check it starts (Ctrl+C to stop):

```bash
node mcp/server.js --dir ~/Music
```

### Claude Desktop

Add this to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "music-editor": {
      "command": "node",
      "args": ["/path/to/music-editor/mcp/server.js", "--dir", "/path/to/songs", "--bridge"]
    }
  }
}
```

### Claude Code

```bash
claude mcp add music-editor -- node /path/to/music-editor/mcp/server.js --dir ~/Music --bridge
```

### Other clients over HTTP

```bash
node mcp/server.js --http 3333
```

Connect to `http://127.0.0.1:3333/mcp` (Streamable HTTP). To require bearer tokens, add `--tokens key1,key2`. Each token gets its own song, which is the starting point for a hosted, multi-user or paid version. Put it behind HTTPS before exposing it (`--host 0.0.0.0`).

## Working with the editor on screen (the bridge)

With `--bridge` the server also listens on `ws://127.0.0.1:7531` and prints a pairing code to its log (stderr).

1. Open the editor.
2. Go to **✦ Assistant → Settings → MCP bridge**.
3. Enter the code and press **Connect**.

From then on, every tool edits the song you can see and hear. `play` and `stop` work, screen readers announce each change, and Ctrl+Z undoes anything the AI app did.

Without the bridge, the song lives in the server. Use `save_song_file` to keep it; it opens in the editor with File → Open.

## Options

| Option            | Effect                                                                     |
| ----------------- | -------------------------------------------------------------------------- |
| `--dir PATH`      | The folder the file tools may read and write (default: the current folder) |
| `--song FILE`     | Open this song at the start and save it after every change                 |
| `--bridge [PORT]` | Drive the editor in a browser (default port 7531)                          |
| `--code CODE`     | Use a fixed pairing code instead of a random one                           |
| `--http [PORT]`   | Serve over Streamable HTTP instead of stdio (default port 3333)            |
| `--tokens a,b`    | With `--http`, require one of these bearer tokens; each gets its own song  |
| `--host HOST`     | With `--http`, the address to listen on (default 127.0.0.1)                |

## Tools

- **Reading:**
  - `check_song`: what is still missing (silent tracks, empty patterns, parts that play too little).
  - `describe_song`: the whole song in plain words.
  - `describe_pattern`: notes in words, or a drum grid.
  - `get_song_json`, `list_instruments`, `list_loops`, `list_drums`.
- **Song:** `new_song`, `set_song` (name, tempo, swing, length, key), `set_loop`, `tidy_song`, `undo`.
- **Tracks:**
  - `add_track`, `remove_track`;
  - `set_track`: instrument, volume, pan, reverb, echo, mute, solo;
  - `set_sound`: attack, release, vibrato, cutoff and other synth settings.
- **Notes:**
  - `create_pattern`;
  - `add_melody` (`"A4:1 C5:0.5 E5:2 r:1"`);
  - `add_chords` (`["Am","F","C","G"]`, as block, stabs, arpeggio or broken chords);
  - `add_drum_pattern` (a grid such as `{"kick":"x---x---x---x---"}`);
  - `add_notes`, `remove_notes`, `transform_pattern` (transpose, length, velocity, copy).
- **Arranging:** `place_pattern` (with repeats), `remove_clips`, `copy_bars`, `add_loop`.
- **The editor (needs the bridge):** `play`, `stop`, `save_song` (to the browser library), `export_song` (wav, mid, song).
- **Files:** `save_song_file`, `open_song_file`, `export_midi_file`, `open_demo`.

The server also offers:

- **Resources:**
  - `song://current/description`: the song in words.
  - `song://current`: its JSON.
- **Prompts:**
  - `make_a_song`
  - `describe_for_listening`: a spoken-word tour for someone who can't see the screen.
  - `hum_to_notes`: a tune described in words becomes notes.

People and models count from 1: track 1, bar 1, beat 1. Notes are names (`A4`, `C#5`, `Bb3`) or MIDI numbers. On drum tracks they can be drum names (`kick`, `snare`, `hat`…). Every result is short, plain text that works read aloud.
