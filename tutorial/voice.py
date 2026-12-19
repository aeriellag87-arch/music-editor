# Speaks each narration line with Piper; writes voice/line-NN.wav and voice/durations.json
import json, wave, sys, hashlib, os
from piper import PiperVoice
from piper.config import SynthesisConfig
D = os.path.dirname(os.path.abspath(__file__)) + '/'
lines = json.load(open(D + 'narration.json'))
v = PiperVoice.load(D + 'voice/en-us-ryan-high.onnx')
cfg = SynthesisConfig(length_scale=1.06, noise_scale=0.6, noise_w_scale=0.8)
durs = []
for i, t in enumerate(lines):
    f = D + f'voice/line-{i:02d}.wav'
    tag = D + f'voice/line-{i:02d}.txt'
    if not (os.path.exists(f) and os.path.exists(tag) and open(tag).read() == t):
        with wave.open(f, 'wb') as w:
            v.synthesize_wav(t, w, syn_config=cfg)
        open(tag, 'w').write(t)
    with wave.open(f) as w:
        durs.append(w.getnframes() / w.getframerate())
json.dump(durs, open(D + 'voice/durations.json', 'w'))
# audio description in a second voice
ad = json.load(open(D + 'ad.json'))
v2 = PiperVoice.load(D + 'voice/en-us-lessac-medium.onnx')
cfg2 = SynthesisConfig(length_scale=1.0, noise_scale=0.6, noise_w_scale=0.8)
adurs = []
for i, t in enumerate(ad):
    if not t:
        adurs.append(0)
        continue
    f = D + f'voice/ad-{i:02d}.wav'
    tag = D + f'voice/ad-{i:02d}.txt'
    if not (os.path.exists(f) and os.path.exists(tag) and open(tag).read() == t):
        with wave.open(f, 'wb') as w:
            v2.synthesize_wav(t, w, syn_config=cfg2)
        open(tag, 'w').write(t)
    with wave.open(f) as w:
        adurs.append(w.getnframes() / w.getframerate())
json.dump(adurs, open(D + 'voice/ad-durations.json', 'w'))
print('description', round(sum(adurs)), 's')
print(len(durs), 'lines', round(sum(durs)), 's of speech')
