// The video tutorial (Help → Watch the video tutorial): making a song from start to finish, in three parts.
// Each part comes in two versions with the same picture: with audio description (the default) and narration only.
// Switching keeps the place. Captions for the narration, and the description as text, are both available.
import { h, dialog } from './dom.js';

const BASE = 'tutorial/';
export const PARTS = [
  { n: 1, title: 'Drums and bass', sub: 'A tour, a new song, a beat, and a bass line' },
  { n: 2, title: 'Chords and melody', sub: 'Chords, recording a melody, shaping the sound' },
  { n: 3, title: 'Arrange, mix and export', sub: 'Building the song, the mixer, saving and exporting' },
];
const PREF = 'me.tutorial';
const load = () => {
  try {
    return { ad: true, captions: true, part: 1, ...JSON.parse(localStorage.getItem(PREF) || '{}') };
  } catch {
    return { ad: true, captions: true, part: 1 };
  }
};
const save = (s) => {
  try {
    localStorage.setItem(PREF, JSON.stringify(s));
  } catch {}
};

export function tutorial() {
  const st = load();
  const video = h('video', {
    class: 'tutVideo',
    controls: true,
    preload: 'metadata',
    playsinline: true,
    'aria-label': 'Video tutorial',
  });
  const partBtns = PARTS.map((p) =>
    h(
      'button',
      { class: 'tutPart', 'data-part': p.n, onclick: () => show(p.n, 0, true) },
      h('b', {}, `${p.n}. ${p.title}`),
      h('span', {}, p.sub),
    ),
  );
  const ad = h('input', { type: 'checkbox', id: 'tutAd' });
  const cc = h('input', { type: 'checkbox', id: 'tutCc' });
  const adText = h('input', { type: 'checkbox', id: 'tutAdText' });
  const dl = h('a', { class: 'btn sm', download: '' }, 'Download this part');
  const info = h('p', { class: 'tutInfo' });

  function src(n) {
    return BASE + `part${n}${st.ad ? '' : '-narration'}.mp4`;
  }
  function tracks(n) {
    video.querySelectorAll('track').forEach((t) => t.remove());
    video.append(
      h('track', { kind: 'captions', srclang: 'en', label: 'English (narration)', src: BASE + `part${n}.en.vtt` }),
      h('track', {
        kind: 'descriptions',
        srclang: 'en',
        label: 'Audio description (text)',
        src: BASE + `part${n}.ad.vtt`,
      }),
    );
    syncTracks();
  }
  function syncTracks() {
    const [c, d] = video.textTracks;
    if (c) c.mode = st.captions ? 'showing' : 'hidden';
    // the description text shows as captions only when asked for (it is always spoken on the AD version)
    if (d) d.mode = st.adText ? 'showing' : 'hidden';
  }
  // show part n from time t; keep playing if it was playing (or `play`)
  function show(n, t = 0, play = false) {
    const was = play || !video.paused;
    st.part = n;
    save(st);
    video.poster = BASE + `part${n}.jpg`;
    video.src = src(n);
    tracks(n);
    if (t) video.addEventListener('loadedmetadata', () => (video.currentTime = t), { once: true });
    if (was) video.play().catch(() => {});
    partBtns.forEach((b) => b.classList.toggle('on', +b.dataset.part === n));
    dl.href = BASE + `part${n}.mp4`;
    dl.setAttribute('download', `music-editor-tutorial-part${n}-of-3.mp4`);
    info.textContent = `Part ${n} of 3 · ${st.ad ? 'with audio description' : 'narration only'}`;
  }
  ad.checked = st.ad;
  cc.checked = st.captions;
  adText.checked = !!st.adText;
  ad.addEventListener('change', () => {
    st.ad = ad.checked;
    show(st.part, video.currentTime);
  });
  cc.addEventListener('change', () => {
    st.captions = cc.checked;
    save(st);
    syncTracks();
  });
  adText.addEventListener('change', () => {
    st.adText = adText.checked;
    save(st);
    syncTracks();
  });
  // on to the next part at the end
  video.addEventListener('ended', () => st.part < PARTS.length && show(st.part + 1, 0, true));

  const body = h(
    'div',
    { class: 'tut' },
    video,
    h('div', { class: 'tutParts' }, ...partBtns),
    h(
      'div',
      { class: 'tutOpts' },
      h('label', { class: 'chk' }, ad, ' Audio description (spoken)'),
      h('label', { class: 'chk' }, cc, ' Captions'),
      h('label', { class: 'chk' }, adText, ' Description as text'),
      info,
      dl,
    ),
    h(
      'p',
      { class: 'tutNote' },
      'The strip under the picture shows every key pressed as it happens, with the words being said. ' +
        'The downloaded files have both soundtracks: pick “Narration only” in your player’s audio menu.',
    ),
  );
  show(st.part);
  const done = dialog('Video tutorial: making a song', body, [{ label: 'Close', value: null, main: true }], {
    wide: true,
  });
  done.then(() => {
    video.pause();
    video.removeAttribute('src');
    video.load();
  });
  return done;
}
