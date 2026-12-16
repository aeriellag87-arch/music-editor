// Songs: the library (kept in this browser), the demo songs, files in and out.
import { app, library, saveToLibrary, deleteFromLibrary, renameInLibrary, openSong, isDirty, emit } from '../state.js';
import { DEMOS } from '../engine/demos.js';
import { blankSong, cleanSong } from '../engine/song.js';
import {
  SONG_EXT,
  TURF_EXT,
  fileBase,
  download,
  songFile,
  turfSong,
  songWav,
  songMidi,
  readSongText,
  readMidi,
} from '../engine/files.js';
import { playerIfAny } from '../audio.js';
import { $, h, dialog, ask, confirm, toast, closeDialog } from './dom.js';

const ago = (t) => {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  return new Date(t).toLocaleDateString();
};

// before replacing the song: keep unsaved work? resolves false to cancel
export async function settle() {
  if (!isDirty() || (!app.song.tracks.length && !app.songId)) return true;
  const v = await dialog(
    'Unsaved changes',
    h('p', {}, `“${app.song.name}” has changes that aren’t saved in your library.`),
    [
      { label: 'Cancel', value: null },
      { label: 'Don’t save', value: 'drop', danger: true },
      { label: 'Save', value: 'save', main: true },
    ],
  );
  if (!v) return false;
  if (v === 'save') return saveSong();
  return true;
}
function stopPlay() {
  const P = playerIfAny();
  if (P && P.playing) {
    P.stop();
    emit('transport');
  }
}
export async function newSong() {
  if (!(await settle())) return;
  stopPlay();
  openSong(blankSong());
  toast('New song');
}
export async function saveSong(asNew = false) {
  if (!app.songId || asNew) {
    const n = await ask(asNew ? 'Save a copy' : 'Save song', 'Name', asNew ? app.song.name + ' copy' : app.song.name);
    if (!n) return false;
    app.song.name = n.slice(0, 48);
  }
  if (!saveToLibrary({ asNew })) return false;
  toast(`Saved “${app.song.name}”`);
  return true;
}
export async function openFromLibrary(id) {
  const lib = library();
  if (!lib[id]) return;
  if (id !== app.songId && !(await settle())) return;
  stopPlay();
  openSong(lib[id].data, id);
  toast(`Opened “${lib[id].name}”`);
}
export async function openDemo(d) {
  if (!(await settle())) return;
  stopPlay();
  openSong(d.make(), null, { saved: false });
  // a demo opens as a fresh, unsaved song: saving makes it yours
  app.savedJson = JSON.stringify(app.song);
  emit('change', 'meta');
  toast(`Opened “${d.name}”`);
}

/* ---------- the browser ---------- */
export function browse() {
  const body = h('div', { class: 'browser' });
  const find = h('input', { type: 'search', placeholder: 'Find a song', 'aria-label': 'Find a song' });
  const sort = h(
    'select',
    { 'aria-label': 'Sort' },
    h('option', { value: 'new' }, 'Newest first'),
    h('option', { value: 'name' }, 'By name'),
  );
  const list = h('div', { class: 'songList' });
  body.append(
    h(
      'div',
      { class: 'toolbar' },
      find,
      sort,
      h('span', { class: 'grow' }),
      h('button', { class: 'btn sm', onclick: () => (closeDialog(), newSong()) }, 'New song'),
      h('button', { class: 'btn sm', onclick: () => (closeDialog(), importFile()) }, 'Import file…'),
    ),
    list,
  );
  const draw = () => {
    const q = find.value.trim().toLowerCase();
    const lib = library();
    let mine = Object.entries(lib).filter(([, s]) => !q || s.name.toLowerCase().includes(q));
    mine.sort(
      sort.value === 'name' ? (a, b) => a[1].name.localeCompare(b[1].name) : (a, b) => b[1].updated - a[1].updated,
    );
    list.innerHTML = '';
    list.append(h('h3', {}, 'My songs'));
    if (!mine.length)
      list.append(
        h(
          'p',
          { class: 'dim' },
          q ? 'No songs match.' : 'Nothing saved yet. Press Ctrl+S to save the song you’re working on.',
        ),
      );
    for (const [id, s] of mine) {
      const S = cleanSong(s.data);
      list.append(
        h(
          'div',
          { class: 'songRow' + (id === app.songId ? ' cur' : '') },
          h(
            'button',
            { class: 'songOpen', onclick: () => (closeDialog(), openFromLibrary(id)) },
            h('b', {}, s.name),
            h(
              'span',
              { class: 'dim' },
              `${S.tracks.length} tracks · ${S.bars} bars · ${Math.round(S.bpm)} bpm · ${ago(s.updated)}`,
            ),
          ),
          h('button', { class: 'btn sm', onclick: async () => { const n = await ask('Rename song', 'Name', s.name); if (n) { renameInLibrary(id, n); draw(); } } }, 'Rename'), // prettier-ignore
          h('button', { class: 'btn sm', onclick: () => download(songFile(S), fileBase(s.name) + SONG_EXT) }, 'Export'),
          h(
            'button',
            {
              class: 'btn sm danger',
              onclick: async () => {
                if (
                  await confirm(
                    'Delete song',
                    `Delete “${s.name}” from your library? This can’t be undone.`,
                    'Delete',
                    true,
                  )
                ) {
                  deleteFromLibrary(id);
                  browse();
                }
              },
            },
            'Delete',
          ),
        ),
      );
    }
    list.append(h('h3', {}, 'Demo songs'));
    const demos = h('div', { class: 'demoGrid' });
    for (const d of DEMOS)
      if (!q || d.name.toLowerCase().includes(q))
        demos.append(
          h(
            'button',
            { class: 'demo', onclick: () => (closeDialog(), openDemo(d)) },
            h('b', {}, d.name),
            h('span', { class: 'dim' }, d.id === 'starter' ? 'loops, 128 bpm' : 'Turf Riot soundtrack'),
          ),
        );
    list.append(demos);
  };
  find.addEventListener('input', draw);
  sort.addEventListener('change', draw);
  draw();
  dialog('Songs', body, [{ label: 'Close', value: null }], { wide: true });
}

/* ---------- files ---------- */
export function importFile() {
  const inp = $('#fileIn');
  inp.value = '';
  inp.onchange = () => inp.files[0] && openFile(inp.files[0]);
  inp.click();
}
export async function openFile(file) {
  if (file.size > 20e6) return toast('That file is too big.', true);
  let song;
  try {
    if (/\.midi?$/i.test(file.name) || /midi/.test(file.type))
      song = readMidi(await file.arrayBuffer(), file.name.replace(/\.midi?$/i, ''));
    else song = readSongText(await file.text());
  } catch (e) {
    return toast(e.message || 'Could not read that file.', true);
  }
  if (!(await settle())) return;
  stopPlay();
  openSong(song, null, { saved: false });
  toast(`Imported “${song.name}”: save it to keep it`);
}
export async function exportAs(kind) {
  const S = app.song;
  const base = fileBase(S.name);
  try {
    if (kind === 'song') download(songFile(S), base + SONG_EXT);
    else if (kind === 'turf') download(turfSong(S), base + TURF_EXT);
    else if (kind === 'midi') download(songMidi(S), base + '.mid');
    else if (kind === 'wav' || kind === 'loop') {
      const loop = kind === 'loop' && S.loop.on;
      toast('Rendering audio…');
      const blob = await songWav(S, loop ? { from: S.loop.start, to: S.loop.end, tail: 0.5 } : {});
      download(blob, base + (loop ? '-loop' : '') + '.wav');
    }
    if (kind !== 'wav' && kind !== 'loop') toast('Exported');
  } catch (e) {
    toast('Export failed: ' + (e.message || e), true);
  }
}
