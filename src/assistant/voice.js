// Voice for the assistant: hearing what you say and speaking its replies.
// - This browser's own speech (speechSynthesis / SpeechRecognition): free, nothing to set up, quality varies.
// - ElevenLabs, with your own API key: natural voices you choose from your ElevenLabs account, and speech to text
//   (Scribe) that works in every browser. The key is kept with your other keys (localStorage unless you untick
//   Remember) and sent only to ElevenLabs: straight from this browser, or through the key proxy if you tick it.
import { proxyOf } from './llm.js';

export const EL = {
  url: 'https://api.elevenlabs.io',
  model: 'eleven_flash_v2_5', // the fastest to start talking
  models: ['eleven_flash_v2_5', 'eleven_v4_turbo', 'eleven_multilingual_v2', 'eleven_v3', 'eleven_v4'],
  stt: 'scribe_v2',
  stts: ['scribe_v2', 'scribe_v3', 'scribe_v2_turbo'],
};

export const voiceOf = (s) => ({
  engine: 'browser', // browser | elevenlabs (speaking)
  listen: 'browser', // browser | elevenlabs (hearing)
  voiceId: '',
  voiceName: '',
  model: EL.model,
  stt: EL.stt,
  via: 'direct', // direct | proxy
  handsFree: false,
  ...(s.voice || {}),
});
export const elKey = (s) => (s.keys && s.keys.elevenlabs) || '';
const base = (s) => (voiceOf(s).via === 'proxy' ? proxyOf(s) + '/elevenlabs' : EL.url);

async function call(s, path, init = {}) {
  const r = await fetch(base(s) + path, { ...init, headers: { 'xi-api-key': elKey(s), ...(init.headers || {}) } });
  if (!r.ok) {
    let m = '';
    try {
      const j = await r.json();
      const d = j.detail;
      m = (d && (d.message || d.status)) || (typeof d === 'string' ? d : '') || j.error || '';
    } catch {}
    const e = new Error(`ElevenLabs said ${r.status}${m ? ': ' + m : ''}`);
    e.status = r.status;
    throw e;
  }
  return r;
}

// your voices: [{ id, name, about, preview }]
export async function listVoices(s) {
  const j = await (await call(s, '/v1/voices')).json();
  return (j.voices || []).map((v) => {
    const l = v.labels || {};
    return {
      id: v.voice_id,
      name: v.name,
      about: [l.gender, l.age, l.accent, l.description || l.descriptive, l.use_case].filter(Boolean).join(', '),
      preview: v.preview_url || '',
    };
  });
}

// the voice models your account can use: [{ id, name, about }] (text to speech only)
export async function listVoiceModels(s) {
  const j = await (await call(s, '/v1/models')).json();
  return (Array.isArray(j) ? j : j.models || [])
    .filter((m) => m.can_do_text_to_speech !== false)
    .map((m) => ({
      id: m.model_id,
      name: m.name || m.model_id,
      about: [
        m.model_id === EL.model ? 'starts talking fastest' : '',
        (m.languages || []).length > 1 ? `${m.languages.length} languages` : '',
        m.description ? String(m.description).split('. ')[0].slice(0, 90) : '',
      ]
        .filter(Boolean)
        .join(' · '),
    }));
}
export const STT_ABOUT = {
  scribe_v2: 'accurate, the default',
  scribe_v3: 'most accurate',
  scribe_v2_turbo: 'fastest',
};

// speech for some text → an audio Blob (mp3)
export async function synth(s, text, signal) {
  const v = voiceOf(s);
  if (!v.voiceId) {
    const vs = await listVoices(s);
    if (!vs.length) throw new Error('Your ElevenLabs account has no voices yet. Add one at elevenlabs.io.');
    v.voiceId = vs[0].id;
    s.voice = { ...v, voiceName: vs[0].name };
  }
  const r = await call(s, '/v1/text-to-speech/' + encodeURIComponent(v.voiceId), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: v.model || EL.model }),
    signal,
  });
  return r.blob();
}

// a recording → text
export async function transcribe(s, blob) {
  const fd = new FormData();
  fd.append('model_id', voiceOf(s).stt || EL.stt);
  const lang = (s.voiceLang || '').split('-')[0];
  if (lang) fd.append('language_code', lang);
  fd.append('file', blob, 'speech.' + (/ogg/.test(blob.type) ? 'ogg' : /mp4/.test(blob.type) ? 'm4a' : 'webm'));
  const j = await (await call(s, '/v1/speech-to-text', { method: 'POST', body: fd })).json();
  return String(j.text || '').trim();
}

// Record from the microphone until you stop talking (about 1.3 s of quiet), or stop() is called.
// Returns { done: Promise<Blob|null>, stop() } – null when nothing was said.
export async function record({ onLevel } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); // prettier-ignore
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const an = ctx.createAnalyser();
  an.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(an);
  const rec = new MediaRecorder(stream);
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  let stop;
  const done = new Promise((resolve) => {
    let spoke = false;
    let quiet = performance.now();
    const t0 = quiet;
    const buf = new Float32Array(an.fftSize);
    let timer;
    stop = (keep = true) => {
      if (rec.state !== 'recording') return;
      clearTimeout(timer);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        ctx.close();
        resolve(keep && chunks.length ? new Blob(chunks, { type: rec.mimeType || 'audio/webm' }) : null);
      };
      rec.stop();
    };
    const tick = () => {
      an.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const x of buf) sum += x * x;
      const level = Math.sqrt(sum / buf.length);
      onLevel?.(level);
      const now = performance.now();
      if (level > 0.03) ((spoke = true), (quiet = now));
      if ((spoke && now - quiet > 1300) || now - t0 > 30000) return stop(true);
      if (!spoke && now - t0 > 8000) return stop(false);
      timer = setTimeout(tick, 60);
    };
    rec.start(250);
    tick();
  });
  return { done, stop: () => stop(true) };
}
