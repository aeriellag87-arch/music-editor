# Draws the strip under the picture, one frame at a time, piped to ffmpeg → strip.mp4.
# A tape scrolls left past a fixed "now" line: the voice's waveform, the words being said (narration plain,
# audio description in italic amber) and a keycap for every key pressed, each reaching the line as it happens.
# At the line sits a speaking head that faces the direction of an arrow key when one is pressed.
import json, os, sys, wave, array, math, subprocess
from PIL import Image, ImageDraw, ImageFont

D = os.path.dirname(os.path.abspath(__file__)) + '/'
tl = json.load(open(os.environ.get('TIMELINE', D + 'timeline.json')))
length = tl['T1'] - tl['T0']
W, H, FPS = 1600, 120, 30
V = 200.0  # px per second
NOW = 250  # x of the "now" line
FONT = os.environ.get('STRIP_FONT', '/usr/share/fonts/opentype/inter/Inter-ExtraLight.otf')
FONT_I = os.environ.get('STRIP_FONT_ITALIC', '/usr/share/fonts/opentype/inter/Inter-ExtraLightItalic.otf')
f_text = ImageFont.truetype(FONT, 25)
f_ad = ImageFont.truetype(FONT_I, 25)
f_key = ImageFont.truetype('/usr/share/fonts/opentype/inter/Inter-SemiBold.otf', 17)
f_sub = ImageFont.truetype('/usr/share/fonts/opentype/inter/Inter-Medium.otf', 12)
BG = (14, 16, 22)

# ---- the voice track's loudness, per px of tape ----
RATE = 22050
with wave.open(os.environ.get('SPEECH', D + 'speech.wav')) as w:
    sm = array.array('h', w.readframes(w.getnframes()))
per = RATE / V
env = []
for i in range(int(len(sm) / per) + 1):
    seg = sm[int(i * per):int((i + 1) * per)]
    env.append(max((abs(x) for x in seg), default=0) / 32768)
def level(t):
    i = int(t * V)
    return env[i] if 0 <= i < len(env) else 0

# who is speaking when (for the head)
spans = [(l['at'], l['at'] + l['dur'], 'n') for l in tl['lines']]
spans += [(l['ad']['at'], l['ad']['at'] + l['ad']['dur'], 'ad') for l in tl['lines'] if l.get('ad')]

# ---- key presses → caps ----
MAP = dict(z=0, s=1, x=2, d=3, c=4, v=5, g=6, b=7, h=8, n=9, j=10, m=11, l=13, q=12, w=14, e=16, r=17, t=19, y=21,
           u=23, i=24, o=26, p=28, **{',': 12, '.': 14, ';': 15, '/': 16, '2': 13, '3': 15, '5': 18, '6': 20,
                                      '7': 22, '9': 25, '0': 27})
NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
ARROWS = {'ArrowLeft': 'L', 'ArrowRight': 'R', 'ArrowUp': 'U', 'ArrowDown': 'D'}
NICE = {' ': 'Space', 'Escape': 'Esc', 'Enter': 'Enter', 'Backspace': '⌫', 'Delete': 'Del', 'Tab': 'Tab'}
octave = 4
caps = []  # {t, label, sub, arrow, n, typed}
for k in tl.get('keys', []):
    if k['type'] != 'down' or k['repeat'] or k['key'] in ('Control', 'Shift', 'Alt', 'Meta'):
        continue
    key = k['key']
    if k['inp']:  # typing into a box: one cap with the text
        if len(key) == 1 and caps and caps[-1].get('typed') is not None and k['t'] - caps[-1]['last'] < 1.0:
            caps[-1]['typed'] += key
            caps[-1]['label'] = '“' + caps[-1]['typed'] + '”'
            caps[-1]['last'] = k['t']
            continue
        if len(key) == 1:
            caps.append(dict(t=k['t'], label='“' + key + '”', sub='typed', typed=key, last=k['t']))
            continue
    mods = ('Ctrl+' if k['ctrl'] else '') + ('Alt+' if k['alt'] else '') + ('Shift+' if k['shift'] else '')
    arrow = ARROWS.get(key)
    low = key.lower()
    sub = None
    if not k['inp'] and not mods and low in ('-', '='):
        octave = max(1, min(7, octave + (1 if low == '=' else -1)))
        sub = 'octave ' + ('up' if low == '=' else 'down')
    elif not k['inp'] and not mods and low in MAP:
        m = octave * 12 + 12 + MAP[low]
        sub = 'note ' + NAMES[m % 12] + str(m // 12 - 1)
    label = mods + (NICE.get(key) or ('' if arrow else key.upper() if len(key) == 1 else key))
    c = caps[-1] if caps else None
    same = c and c['label'] == label and c.get('arrow') == arrow and c.get('typed') is None
    if same and k['t'] - c['last'] < 1.2:
        c['n'] += 1
        c['last'] = k['t']
        c['hits'].append(k['t'])
        continue
    caps.append(dict(t=k['t'], label=label, sub=sub, arrow=arrow, n=1, last=k['t'], hits=[k['t']]))

def cap_size(c):
    lab = c['label'] + (f"  ×{c['n']}" if c.get('n', 1) > 1 else '')
    tw = f_key.getlength(lab)
    if c.get('arrow'):
        tw += 26
    sw = f_sub.getlength(c['sub']) if c.get('sub') else 0
    return int(max(tw, sw) + 22), lab
# lay caps along the tape; push one along if it would overlap the one before
x_end = -1e9
for c in caps:
    w, c['lab'] = cap_size(c)
    x = max(c['t'] * V, x_end + 8)
    c['x'], c['w'] = x, w
    # a run of repeats is held at the now line until its last press, so the cap after it starts beyond that
    x_end = max(x, c['last'] * V) + w
    c.setdefault('hits', [c['t']])

# words on the tape: each line starts exactly where it's spoken, and is squeezed if needed to end before the next
words = []
items = []
for l in tl['lines']:
    items.append((l['at'] + 0.12, l['text'], False))
    if l.get('ad'):
        items.append((l['ad']['at'] + 0.12, l['ad']['text'], True))
items.sort()
for j, (at, text, ad) in enumerate(items):
    font = f_ad if ad else f_text
    x = at * V
    nxt = items[j + 1][0] * V if j + 1 < len(items) else 1e12
    w = font.getlength(text)
    room = nxt - x - 30
    words.append(dict(x=x, text=text, ad=ad, font=font, w=min(w, room), squeeze=min(1.0, room / w)))
_glyphs = {}
def word_img(wd):
    k = id(wd)
    if k not in _glyphs:
        full = Image.new('L', (int(wd['font'].getlength(wd['text'])) + 4, 36), 0)
        ImageDraw.Draw(full).text((0, 0), wd['text'], font=wd['font'], fill=230)
        if wd['squeeze'] < 1:
            full = full.resize((max(1, int(full.width * wd['squeeze'])), 36), Image.LANCZOS)
        _glyphs[k] = full
        if len(_glyphs) > 40:
            _glyphs.pop(next(iter(_glyphs)))
    return _glyphs[k]

def arrow_shape(d, cx, cy, s, dirn, fill):
    # an arrow whose head points the way of the key
    pts = [(-s, -s * 0.28), (s * 0.15, -s * 0.28), (s * 0.15, -s * 0.7), (s, 0), (s * 0.15, s * 0.7), (s * 0.15, s * 0.28), (-s, s * 0.28)]
    ang = {'R': 0, 'D': math.pi / 2, 'L': math.pi, 'U': -math.pi / 2}[dirn]
    ca, sa = math.cos(ang), math.sin(ang)
    d.polygon([(cx + x * ca - y * sa, cy + x * sa + y * ca) for x, y in pts], fill=fill)

def head(d, cx, cy, facing, lvl, col):
    # a speaking head in profile; facing 'R', 'L', 'U' or 'D' (tilted), with sound arcs from the mouth
    sx = -1 if facing == 'L' else 1
    tilt = {'U': -0.35, 'D': 0.35}.get(facing, 0)
    prof = [(-14, -22), (2, -25), (12, -18), (15, -8), (21, 0), (15, 3), (16, 8), (13, 10), (14, 14), (8, 18), (2, 18),
            (0, 26), (-16, 26), (-18, 8), (-20, -8)]
    ca, sa = math.cos(tilt), math.sin(tilt)
    pts = [(cx + sx * (x * ca - y * sa), cy + (x * sa + y * ca)) for x, y in prof]
    d.polygon(pts, fill=col)
    mx, my = cx + sx * (24 * ca - 6 * sa), cy + (24 * sa + 6 * ca)
    for r in range(3):
        a = max(0.0, min(1.0, lvl * 4 - r * 0.6))
        if a <= 0:
            continue
        rad = 9 + r * 8
        base = 0 if sx > 0 else 180
        base += math.degrees(tilt) * sx
        cc = tuple(int(BG[j] + (col[j] - BG[j]) * a) for j in range(3))
        d.arc([mx - rad, my - rad, mx + rad, my + rad], base - 40, base + 40, fill=cc, width=2)

TAPE_Y0, TAPE_Y1 = 10, H - 10
MID = 40  # waveform centre line
def frame(t):
    im = Image.new('RGB', (W, H), BG)
    d = ImageDraw.Draw(im)
    off = t * V - NOW  # tape x → screen x: x - off
    # waveform
    for sx in range(0, W, 2):
        tt = (sx + off) / V
        a = level(tt)
        if a <= 0.002:
            continue
        hgt = min(26, a * 70)
        past = sx < NOW
        col = (52, 58, 74) if past else (78, 88, 112)
        d.line([(sx, MID - hgt), (sx, MID + hgt)], fill=col)
    # words — the "voice watermark": faint, brighter as they're said
    for wd in words:
        sx = wd['x'] - off
        if sx > W or sx + wd['w'] < 0:
            continue
        col = (226, 180, 96) if wd['ad'] else (236, 238, 245)
        alpha = word_img(wd).copy()
        if sx < NOW:  # what has been said is dimmer
            cut = int(min(alpha.width, NOW - sx))
            alpha.paste(alpha.crop((0, 0, cut, 36)).point(lambda v: int(v * 0.4)), (0, 0))
        im.paste(Image.new('RGB', alpha.size, col), (int(sx), MID - 16), alpha)
    # key caps along the bottom of the tape
    ky = 70
    for c in caps:
        sx = c['x'] - off
        if c['t'] <= t <= c['last']:  # still being pressed: hold it at the now line
            sx = max(sx, NOW - 6)
        elif t > c['last']:  # then it moves on from there
            sx = min(sx, NOW - 6 - (t - c['last']) * V) if c['last'] > c['t'] else sx
        if sx > W or sx + c['w'] < 0:
            continue
        hit = any(0 <= t - h < 0.35 for h in c['hits'])
        live = c['t'] <= t <= c['last'] + 0.6
        fill = (255, 214, 92) if hit else (58, 64, 82) if not live else (88, 96, 124)
        txt = (20, 20, 24) if hit else (240, 242, 248)
        hh = 38 if c.get('sub') else 30
        d.rounded_rectangle([sx, ky, sx + c['w'], ky + hh], radius=6, fill=fill, outline=(130, 140, 170) if not hit else (255, 240, 180), width=1)
        tx = sx + 11
        if c.get('arrow'):
            arrow_shape(d, tx + 9, ky + 15, 9, c['arrow'], txt)
            tx += 26
        d.text((tx, ky + 5), c['lab'], font=f_key, fill=txt)
        if c.get('sub'):
            d.text((sx + 11, ky + 24), c['sub'], font=f_sub, fill=txt if hit else (200, 205, 220))
    # now line, head
    d.rectangle([0, 0, NOW - 52, H], fill=BG)
    d.line([(NOW, 4), (NOW, H - 4)], fill=(255, 214, 92), width=2)
    who = next((s[2] for s in spans if s[0] <= t <= s[1]), None)
    col = (226, 180, 96) if who == 'ad' else (236, 238, 245) if who else (120, 126, 140)
    facing = 'R'
    for c in caps:
        if c.get('arrow') and any(0 <= t - h < 0.6 for h in c['hits']):
            facing = c['arrow']
    head(d, NOW - 100, H // 2 - 4, facing, level(t) if who else 0, col)
    lbl = 'description' if who == 'ad' else 'voice' if who else ''
    if lbl:
        d.text((NOW - 100 - f_sub.getlength(lbl) / 2, H - 22), lbl, font=f_sub, fill=col)
    d.text((12, 10), 'keys + voice', font=f_sub, fill=(90, 96, 112))
    d.line([(0, 0), (W, 0)], fill=(40, 44, 56))
    return im

if __name__ == '__main__':
    if len(sys.argv) > 2:  # preview one frame: strip.py --at SECONDS
        frame(float(sys.argv[2])).save(D + 'strip-preview.png')
        sys.exit()
    n = int(length * FPS)
    ff = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS),
                           '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p', D + 'strip.mp4'],
                          stdin=subprocess.PIPE)
    for i in range(n):
        ff.stdin.write(frame(i / FPS).tobytes())
        if i % 1800 == 0:
            print(f'strip {i / FPS / 60:.1f} min', flush=True)
    ff.stdin.close()
    ff.wait()
    print('wrote strip.mp4')
