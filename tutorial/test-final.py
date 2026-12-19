# End-to-end tests on the recorded timeline and the finished video.  python3 test-final.py VIDEO.mp4
import json, os, sys, subprocess, wave
import numpy as np
D = os.path.dirname(os.path.abspath(__file__)) + '/'
OUT = sys.argv[1]
tl = json.load(open(D + 'timeline.json'))
ad = json.load(open(D + 'ad.json'))
length = tl['T1'] - tl['T0']
ok = fails = 0
def check(name, cond):
    global ok, fails
    print(('  PASS  ' if cond else '  FAIL  ') + name)
    ok += bool(cond); fails += not cond

# ---- the recording ----
described = [l for l in tl['lines'] if l.get('ad')]
check(f'every scene with a description had it spoken ({len(described)}/{sum(1 for a in ad if a)})', len(described) == sum(1 for a in ad if a))
check('each description starts after its narration ends and before the next line',
      all(l['ad']['at'] >= l['at'] + l['dur'] - 0.05 and (n is None or l['ad']['at'] + l['ad']['dur'] <= n['at'] + 0.05)
          for l, n in zip(tl['lines'], tl['lines'][1:] + [None]) if l.get('ad')))
downs = [k for k in tl['keys'] if k['type'] == 'down' and not k['repeat']]
names = {k['key'] for k in downs}
check(f'{len(downs)} key presses were logged during the recording', len(downs) > 50)
check('the arrow keys used are in the log (↓ in the piano roll)', 'ArrowDown' in names)
check('Ctrl+D, Ctrl+A and Ctrl+Z are in the log', all(any(k['ctrl'] and k['key'].lower() == c for k in downs) for c in 'daz'))
check('the melody take (piano keys) is in the log', sum(1 for k in downs if not k['inp'] and k['key'] in 'zxcvbnm' and not k['ctrl']) >= 10)
check('typing “First Light” into the save box is logged as typing', ''.join(k['key'] for k in downs if k['inp'] and len(k['key']) == 1).count('First Light') >= 1)

# the melody take recorded the notes as played: the right pitch on the right step
song = json.load(open(D + 'final-song.json'))
tr = [t for t in song['tracks'] if t['name'] == 'Soft synth'][0]
pid = tr['clips'][0]['p']
take = next((x for x in song['pats'] if x.get('id') == pid), None) or song['pats'][pid]
MEL = [('n', 0), ('q', 4), ('e', 6), ('w', 12), ('q', 16), ('n', 20), ('q', 22), ('n', 24), ('e', 32), ('w', 36), ('q', 38), ('b', 44), ('w', 48), ('q', 54), ('m', 56)]
SEMI = dict(n=9, q=12, e=16, w=14, b=7, m=11)
want = sorted((st, 60 + SEMI[k]) for k, st in MEL)
got = sorted((n[0], n[1]) for n in take['notes'])
check(f'the melody take has all 15 notes on the right steps and pitches ({len(got)} notes recorded)', got == want)

# ---- the key clicks: arrows heard from their side ----
with wave.open(D + 'keys.wav') as w:
    kr = w.getframerate()
    kx = np.frombuffer(w.readframes(w.getnframes()), np.int16).reshape(-1, 2).astype(float)
def lr(t):
    a = int(t * kr)
    s = kx[a:a + int(0.04 * kr)]
    return np.abs(s[:, 0]).sum(), np.abs(s[:, 1]).sum()
lefts = [k for k in downs if k['key'] == 'ArrowLeft']
rights = [k for k in downs if k['key'] == 'ArrowRight']
others = [k for k in downs if k['key'] == 'ArrowDown']
if lefts:
    l, r = lr(lefts[0]['t']); check(f'← clicks are heard on the left ({l / (r + 1):.0f}× louder left)', l > r * 3)
if rights:
    l, r = lr(rights[0]['t']); check(f'→ clicks are heard on the right ({r / (l + 1):.0f}× louder right)', r > l * 3)
l, r = lr(others[0]['t']); check('↓ clicks are centred', l > 0 and 0.8 < l / r < 1.25)

# ---- the file ----
pr = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-show_streams', '-show_format', '-of', 'json', OUT], capture_output=True, text=True).stdout)
v = [s for s in pr['streams'] if s['codec_type'] == 'video']
a = [s for s in pr['streams'] if s['codec_type'] == 'audio']
sub = [s for s in pr['streams'] if s['codec_type'] == 'subtitle']
check(f"picture + strip is {v[0]['width']}×{v[0]['height']} (1600×900 app, 120 strip)", v[0]['width'] == 1600 and v[0]['height'] == 1020)
check('two audio tracks: “Narration with audio description” (default) and “Narration only”',
      [s.get('tags', {}).get('handler_name') for s in a] == ['Narration with audio description', 'Narration only'] and a[0]['disposition']['default'] == 1)
check('a subtitle track', len(sub) == 1)
dur = float(pr['format']['duration'])
check(f'length {dur / 60:.1f} min matches the recording', abs(dur - length) < 1)

def loud(track, t0, t1):
    r = subprocess.run(['ffmpeg', '-v', 'error', '-ss', str(t0), '-t', str(t1 - t0), '-i', OUT, '-map', f'0:a:{track}', '-f', 's16le', '-ac', '1', '-ar', '16000', '-'], capture_output=True)
    x = np.frombuffer(r.stdout, np.int16).astype(float)
    return np.sqrt((x ** 2).mean()) if len(x) else 0
# a description before the music starts, so only voices are heard
dl = [l['ad'] for l in described if l['ad']['at'] + l['ad']['dur'] < tl['audioStart']][-1]
mid = (dl['at'] + 0.6, dl['at'] + dl['dur'] - 0.3)
withad, narr = loud(0, *mid), loud(1, *mid)
check(f'during a description, track 1 has the describing voice and track 2 is much quieter ({withad:.0f} vs {narr:.0f} rms)', withad > narr * 2)
n0 = tl['lines'][5]
both = loud(0, n0['at'] + 0.5, n0['at'] + n0['dur'] - 0.3), loud(1, n0['at'] + 0.5, n0['at'] + n0['dur'] - 0.3)
check('the narration is on both tracks', min(both) > 500)

# the strip in the finished video: the key lit at the now line when it's pressed
def frame(t):
    r = subprocess.run(['ffmpeg', '-v', 'error', '-ss', f'{t:.3f}', '-i', OUT, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True)
    return np.frombuffer(r.stdout, np.uint8).reshape(1020, 1600, 3)
k = others[2]  # the third ↓ of a run: the held cap must still be on the line
f = frame(k['t'] + 0.12)
strip = f[900 + 70:900 + 100, 252:280].reshape(-1, 3).astype(int)
yel = ((strip[:, 0] > 220) & (strip[:, 1] > 180) & (strip[:, 2] < 140)).sum()
check(f"at {k['t']:.1f} s (third ↓ in a row pressed) its key is lit yellow on the strip's now line", yel > 40)
f2 = frame(k['t'] + 3)
strip2 = f2[900 + 70:900 + 100, 252:280].reshape(-1, 3).astype(int)
check('…and not lit a few seconds later', ((strip2[:, 0] > 220) & (strip2[:, 1] > 180) & (strip2[:, 2] < 140)).sum() < 40 or any(
    0 <= k['t'] + 3 - j['t'] < 0.4 for j in downs))
# the strip stays in step with the voice and the keys across the whole video
import importlib.util
spec = importlib.util.spec_from_file_location('strip', D + 'strip.py'); S = importlib.util.module_from_spec(spec); spec.loader.exec_module(S)
check('every line of words starts on the strip exactly when it is spoken', all(abs(w['x'] - a[0] * S.V) < 0.5 for w, a in zip(S.words, S.items)))
check('no line of words runs into the next', all(a['x'] + a['w'] < b['x'] for a, b in zip(S.words, S.words[1:])))
sq = min(w['squeeze'] for w in S.words)
check(f'no line is squeezed below 70% width (tightest {sq:.0%})', sq >= 0.7)
lag = max(c['x'] / S.V - c['t'] for c in S.caps)
check(f'every key cap is within 1.5 s of its press on the tape (worst {lag:.2f} s)', lag < 1.5)
# during a description, amber words are on the now line in the video
dl2 = described[len(described) // 2]['ad']
f3 = frame(dl2['at'] + dl2['dur'] / 2)
band = f3[900 + 22:900 + 60, 252:700].reshape(-1, 3).astype(int)
check('mid-description, the amber description words are at the now line', ((band[:, 0] > 120) & (band[:, 0] - band[:, 2] > 40)).sum() > 30)
from PIL import Image
Image.fromarray(f).save(D + 'final-key-frame.png')
print(f'{ok}/{ok + fails} passed')
sys.exit(1 if fails else 0)
