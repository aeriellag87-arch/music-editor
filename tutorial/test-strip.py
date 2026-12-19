# Unit tests for the strip under the video, on a made-up timeline (no recording needed).
import json, os, sys, wave, importlib.util, tempfile, math
D = os.path.dirname(os.path.abspath(__file__)) + '/'
tmp = tempfile.mkdtemp()
K = lambda t, key, **o: dict(type='down', t=t, key=key, ctrl=o.get('ctrl', False), shift=False, alt=False, repeat=False, inp=o.get('inp', False))
keys = [K(1.0, 'ArrowDown'), K(1.3, 'ArrowDown'), K(1.6, 'ArrowDown'), K(1.9, 'ArrowDown'),
        K(4.0, 'ArrowLeft'), K(6.0, 'ArrowRight'), K(8.0, 'ArrowUp'),
        K(10.0, 'd', ctrl=True), K(12.0, 'n'), K(13.0, '='), K(14.0, 'z')]
keys += [K(16 + i * 0.07, ch, inp=True) for i, ch in enumerate('First Light')]
tl = {'T0': 0, 'T1': 30, 'frames': [], 'keys': keys,
      'lines': [{'i': 1, 'at': 24, 'dur': 2, 'text': 'A long line that is much too wide for the two seconds it gets, so it must be squeezed.'}, {'i': 2, 'at': 26.5, 'dur': 2, 'text': 'Next.'}, {'i': 0, 'at': 0.5, 'dur': 3, 'text': 'Narration line.', 'ad': {'at': 20, 'dur': 3, 'text': 'A description.'}}]}
json.dump(tl, open(tmp + '/tl.json', 'w'))
with wave.open(tmp + '/sp.wav', 'wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(22050)
    import array
    a = array.array('h', [0] * (22050 * 30))
    for i in range(22050 * 20, 22050 * 23):
        a[i] = int(8000 * math.sin(i / 10))
    w.writeframes(a.tobytes())
os.environ['TIMELINE'] = tmp + '/tl.json'
os.environ['SPEECH'] = tmp + '/sp.wav'
spec = importlib.util.spec_from_file_location('strip', D + 'strip.py')
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)

ok = 0
fails = 0
def check(name, cond):
    global ok, fails
    print(('  PASS  ' if cond else '  FAIL  ') + name)
    ok += bool(cond)
    fails += not cond

caps = S.caps
c = caps[0]
check('four ↓ presses merge into one cap “×4” with a down arrow', c['arrow'] == 'D' and c['n'] == 4 and '×4' in c['lab'])
check('← → ↑ each get their own arrow cap', [x.get('arrow') for x in caps[1:4]] == ['L', 'R', 'U'])
check('Ctrl+D is labelled “Ctrl+D”', caps[4]['label'] == 'Ctrl+D')
check('piano key N at octave 4 is shown as note A4', caps[5]['sub'] == 'note A4')
check('= is shown as octave up', caps[6]['sub'] == 'octave up')
check('Z after octave up is note C5 (the keyboard starts an octave higher)', caps[7]['sub'] == 'note C5')
check('typing in a box becomes one cap “First Light”', caps[8]['label'] == '“First Light”' and caps[8]['sub'] == 'typed')
check('caps never overlap on the tape', all(b['x'] >= a['x'] + a['w'] for a, b in zip(caps, caps[1:])))

# arrow heads point the way of the key: the head (the wide end) pulls the ink's centre that way
from PIL import Image, ImageDraw
def ink_centre(img):
    px = img.load(); xs = ys = n = 0
    for y in range(img.height):
        for x in range(img.width):
            if px[x, y]:
                xs += x; ys += y; n += 1
    return xs / n, ys / n
def width_across(img, d, along):
    # how thick the ink is, across the arrow, at a point along its direction (along is -1..1 of its size)
    px = img.load(); n = 0
    for k in range(-29, 30):
        if d in 'RL':
            x, y = 30 + int(along * 18 * (1 if d == 'R' else -1)), 30 + k
        else:
            x, y = 30 + k, 30 + int(along * 18 * (1 if d == 'D' else -1))
        n += px[x, y] > 0
    return n
for d in 'RLUD':
    im = Image.new('L', (60, 60), 0)
    S.arrow_shape(ImageDraw.Draw(im), 30, 30, 20, d, 255)
    head, tail = width_across(im, d, 0.3), width_across(im, d, -0.6)
    check(f'arrow {d}: the wide head is on the {"right left top bottom".split()["RLUD".index(d)]} ({head}px wide vs tail {tail}px)', head > tail * 1.8)

# the head faces the way of the arrow key just pressed; otherwise right, towards the tape coming in.
# Its nose is the furthest point of the face; the back of the head is flat.
def nose(t):
    im = S.frame(t).convert('L')
    hx, hy = S.NOW - 100, S.H // 2 - 4
    pts = [(x - hx, y - hy) for x in range(hx - 40, hx + 40) for y in range(hy - 34, hy + 34) if im.getpixel((x, y)) > 100]
    right = max(pts, key=lambda p: p[0])
    left = min(pts, key=lambda p: p[0])
    # the nose side is the one with the sharp point: few pixels at its furthest column
    r = sum(1 for p in pts if p[0] >= right[0] - 1)
    l = sum(1 for p in pts if p[0] <= left[0] + 1)
    side = 'R' if r < l else 'L'
    tip = right if side == 'R' else left
    return side, tip[1]
check('head faces right by default (towards the keys coming in)', nose(2.5)[0] == 'R')
check('head turns to face left on ←', nose(4.1)[0] == 'L')
check('head faces right on →', nose(6.1)[0] == 'R')
up, level, down = nose(8.1)[1], nose(2.5)[1], nose(1.1)[1]
check(f'head tilts up on ↑ and down on ↓ (nose at {up}, {level}, {down} px)', up < level < down)

# the cap lights up yellow as it reaches the now line, at the moment of the press
def yellow_at_now(t):
    im = S.frame(t)
    return any(im.getpixel((S.NOW + dx, 80)) == (255, 214, 92) for dx in range(2, 30))
check('the ↓ cap is lit at the now line when pressed', yellow_at_now(1.05))
check('…and the Ctrl+D cap at its press', yellow_at_now(10.05))
def cap_left(t):  # where the ↓ ×4 cap is on screen: the left edge of its yellow
    im = S.frame(t)
    xs = [x for x in range(0, S.W) if im.getpixel((x, 80)) == (255, 214, 92)]
    return xs[0] if xs else None
held = [cap_left(t) for t in (1.05, 1.35, 1.65, 1.95)]
check(f'the ↓ ×4 cap stays at the now line through all four presses (x = {held})', all(h is not None and abs(h - S.NOW) < 12 for h in held))
check('caps never overlap, counting how long a repeated one is held', all(b['x'] >= max(a['x'], a['last'] * S.V) + a['w'] for a, b in zip(caps, caps[1:])))
check('no cap is lit between presses', not yellow_at_now(11.0))

# the speaking head shows who is talking: narration (white) or description (amber)
im = S.frame(21.0)
amber = sum(1 for x in range(S.NOW - 140, S.NOW - 60) for y in range(S.H) if im.getpixel((x, y)) == (226, 180, 96))
check('during the description the head and label are amber', amber > 50)
# the description text sits on the tape in amber italic
im = S.frame(20.5)
amber_text = sum(1 for x in range(S.NOW, S.NOW + 300) for y in range(20, 60) if (lambda p: p[0] > 150 and p[2] < 110 and p[0] - p[2] > 60)(im.getpixel((x, y))))
check('the description words are on the tape in amber', amber_text > 30)
# the words stay in step with the voice: every line starts on the tape where it is spoken and ends before the next
ws = S.words
check('each line of words starts on the tape exactly when it is spoken', all(abs(w['x'] - a[0] * S.V) < 0.5 for w, a in zip(ws, S.items)))
check('…and ends before the next line starts (squeezed if it has to be)', all(a['x'] + a['w'] < b['x'] for a, b in zip(ws, ws[1:])))
S.frame(1.05).save(D + 'strip-test-down.png')
S.frame(4.1).save(D + 'strip-test-left.png')
S.frame(21.0).save(D + 'strip-test-desc.png')
print(f'{ok}/{ok + fails} passed')
sys.exit(1 if fails else 0)
