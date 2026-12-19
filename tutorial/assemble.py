# Builds the final video from the recording: frames → H.264, the voiceover placed on its timeline, the app's audio
# ducked under the voice, loudness normalised, and the voiceover as a subtitle track.
import json, os, re, subprocess, wave, array, sys, math

D = os.path.dirname(os.path.abspath(__file__)) + '/'
OUT = sys.argv[1] if len(sys.argv) > 1 else D + 'music-editor-tutorial.mp4'
tl = json.load(open(D + 'timeline.json'))
length = tl['T1'] - tl['T0']
# the frame showing at time 0 (the last one before it), then the rest
before = [f for f in tl['frames'] if f['t'] <= 0][-1:]
frames = [dict(f, t=0.0) for f in before] + [f for f in tl['frames'] if 0 < f['t'] < length]

# ---- video: each frame shown until the next one ----
with open(D + 'frames.ffconcat', 'w') as f:
    f.write('ffconcat version 1.0\n')
    first = frames[0]
    # hold the first frame from 0 until it arrived
    f.write(f"file 'frames/{first['file']}'\nduration {max(0.001, first['t']):.4f}\n")
    for a, b in zip(frames, frames[1:] + [{'t': length}]):
        f.write(f"file 'frames/{a['file']}'\nduration {max(0.001, b['t'] - a['t']):.4f}\n")
    f.write(f"file 'frames/{frames[-1]['file']}'\n")

# ---- voiceover on its timeline: narration, and the audio description (second voice) ----
import numpy as np
RATE = 22050
N = int(length * RATE) + RATE * 2
def wav(path):
    with wave.open(path) as w:
        r = w.getframerate()
        s = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32)
    if r != RATE:
        s = np.interp(np.arange(0, len(s), r / RATE), np.arange(len(s)), s).astype(np.float32)
    return s
def put(buf, s, at):
    a = int(at * RATE)
    s = s[:max(0, N - a)]
    buf[a:a + len(s)] += s
narr = np.zeros(N, np.float32)
desc = np.zeros(N, np.float32)
for ln in tl['lines']:
    put(narr, wav(D + f"voice/line-{ln['i']:02d}.wav"), ln['at'] + 0.12)
    if ln.get('ad'):
        put(desc, wav(D + f"voice/ad-{ln['i']:02d}.wav") * 0.95, ln['ad']['at'] + 0.12)
def save(path, x):
    with wave.open(path, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(np.clip(x, -32767, 32767).astype(np.int16).tobytes())
save(D + 'voiceover.wav', narr)
save(D + 'speech.wav', narr + desc)

# ---- a soft click for each key press, placed where the key points: left arrow on the left, right arrow on the
# right, up a higher tick, down a lower one; piano keys make their own notes so they get none ----
KR = 48000
keys = np.zeros((int(length * KR) + KR, 2), np.float32)
PIANO = set('zsxdcvgbhnjm,l.;/q2w3er5t6y7ui9o0p')
rng = np.random.default_rng(1)
for k in tl.get('keys', []):
    if k['type'] != 'down' or k['repeat'] or k['key'] in ('Control', 'Shift', 'Alt', 'Meta') or k['t'] < 0:
        continue
    key = k['key']
    if not k['inp'] and not (k['ctrl'] or k['alt'] or k['shift']) and key.lower() in PIANO:
        continue
    pitch = {'ArrowUp': 2600, 'ArrowDown': 900}.get(key, 1700)
    pan = {'ArrowLeft': -0.85, 'ArrowRight': 0.85}.get(key, 0.0)
    n = int(0.035 * KR)
    tt = np.arange(n) / KR
    click = (np.sin(2 * np.pi * pitch * tt) * 0.6 + rng.standard_normal(n) * 0.25) * np.exp(-tt * 140)
    click *= 0.10 if k['inp'] else 0.16
    a = int(k['t'] * KR)
    gl, gr = math.cos((pan + 1) * math.pi / 4), math.sin((pan + 1) * math.pi / 4)
    keys[a:a + n, 0] += click[:len(keys) - a] * gl * 1.41
    keys[a:a + n, 1] += click[:len(keys) - a] * gr * 1.41
with wave.open(D + 'keys.wav', 'wb') as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(KR)
    w.writeframes((np.clip(keys, -1, 1) * 32767).astype(np.int16).tobytes())

# ---- the strip under the picture ----
subprocess.run([sys.executable, D + 'strip.py'], check=True)

# ---- subtitles: each line split into short captions, timed by length ----
def ts(t):
    ms = int(round(t * 1000))
    return f'{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}'
subs = []
for ln in tl['lines']:
    parts, cur = [], ''
    for sent in re.split(r'(?<=[.!?:])\s+', ln['text']):
        for chunk in re.split(r'(?<=,)\s+', sent) if len(sent) > 90 else [sent]:
            if cur and len(cur) + len(chunk) > 84:
                parts.append(cur)
                cur = chunk
            else:
                cur = (cur + ' ' + chunk).strip()
    if cur:
        parts.append(cur)
    total = sum(len(x) for x in parts)
    t = ln['at'] + 0.12
    for x in parts:
        d = ln['dur'] * len(x) / total
        subs.append((t, t + d, x))
        t += d
with open(D + 'voiceover.srt', 'w') as f:
    for i, (a, b, x) in enumerate(subs, 1):
        # two lines of about half each
        if len(x) > 44:
            mid = x.rfind(' ', 0, len(x) // 2 + 6)
            x = x[:mid] + '\n' + x[mid + 1:]
        f.write(f'{i}\n{ts(a)} --> {ts(b)}\n{x}\n\n')

# ---- mux ----
a0 = max(0.0, tl['audioStart'])
cmd = [
    'ffmpeg', '-v', 'error', '-stats', '-y',
    '-f', 'concat', '-safe', '0', '-i', D + 'frames.ffconcat',
    '-i', D + 'voiceover.wav',
    '-i', D + 'app-audio.webm',
    '-i', D + 'voiceover.srt',
    '-i', D + 'speech.wav',
    '-i', D + 'keys.wav',
    '-i', D + 'strip.mp4',
    '-filter_complex',
    '[0:v]fps=30,format=yuv420p[pic];[6:v]fps=30,format=yuv420p[strip];[pic][strip]vstack=inputs=2[v];'
    '[4:a]aresample=48000,pan=stereo|c0=c0|c1=c0,asplit=2[sp][spkey];'
    '[1:a]aresample=48000,pan=stereo|c0=c0|c1=c0,asplit=2[vo][vokey];'
    f'[2:a]aresample=48000,aformat=channel_layouts=stereo,adelay={int(a0 * 1000)}:all=1,volume=0.85,apad,asplit=2[mus1][mus2];'
    '[5:a]aresample=48000,asplit=2[k1][k2];'
    '[mus1][spkey]sidechaincompress=threshold=0.02:ratio=5:attack=30:release=450:makeup=1[duck1];'
    '[mus2][vokey]sidechaincompress=threshold=0.02:ratio=5:attack=30:release=450:makeup=1[duck2];'
    '[sp][duck1][k1]amix=inputs=3:normalize=0:duration=first,loudnorm=I=-16:TP=-1.5:LRA=11[a1];'
    '[vo][duck2][k2]amix=inputs=3:normalize=0:duration=first,loudnorm=I=-16:TP=-1.5:LRA=11[a2]',
    '-map', '[v]', '-map', '[a1]', '-map', '[a2]', '-map', '3:s',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '21', '-tune', 'animation', '-g', '120',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000',
    '-metadata:s:a:0', 'title=Narration with audio description', '-metadata:s:a:0', 'handler_name=Narration with audio description', '-metadata:s:a:0', 'language=eng',
    '-metadata:s:a:1', 'title=Narration only', '-metadata:s:a:1', 'handler_name=Narration only', '-metadata:s:a:1', 'language=eng',
    '-disposition:a:0', 'default', '-disposition:a:1', '0',
    '-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng',
    '-t', f'{length:.3f}', '-movflags', '+faststart', OUT,
]
subprocess.run(cmd, check=True)
print('wrote', OUT, f'{length / 60:.2f} min', f'{os.path.getsize(OUT) / 1e6:.1f} MB')
