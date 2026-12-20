"""Synthesize sound effects and mix the soundtrack.

Inputs : vo_track.wav (from layout.py), cues.json (from render.mjs --cues), music wav
Output : mix_pre.wav (48 kHz stereo, pre-loudness), stems/*.wav
All SFX are synthesized here with numpy (no third-party samples).
Usage  : python3 mix.py <vo_track.wav> <cues.json> <music.wav> <music_plan> <outdir> <total_seconds>
music_plan: "a:b|c:d" = take music seconds a..b, then crossfade into c..d for the ending.
"""
import json, subprocess, sys, os, wave
import numpy as np
from scipy import signal

SR = 48000
rng = np.random.default_rng(7)
vo_path, cues_path, music_path, plan, outdir, total = sys.argv[1:7]
total = float(total)
os.makedirs(os.path.join(outdir, 'stems'), exist_ok=True)
N = int(total * SR)


def read(path, ch=2):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', str(ch), '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, ch).copy()


def write(path, x):
    x = np.clip(x, -1, 1)
    with wave.open(path, 'wb') as w:
        w.setnchannels(x.shape[1]); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((x * 32767).astype('<i2').tobytes())


def env(n, a, d):
    t = np.arange(n) / SR
    return np.minimum(1, t / max(a, 1e-4)) * np.exp(-t / d)


def bp(x, lo, hi, order=2):
    sos = signal.butter(order, [lo, hi], 'bandpass', fs=SR, output='sos'); return signal.sosfilt(sos, x)


def lp(x, f, order=2):
    return signal.sosfilt(signal.butter(order, f, 'lowpass', fs=SR, output='sos'), x)


def hp(x, f, order=2):
    return signal.sosfilt(signal.butter(order, f, 'highpass', fs=SR, output='sos'), x)


def pan(x, p=0.0):
    return np.stack([x * np.sqrt((1 - p) / 2), x * np.sqrt((1 + p) / 2)], 1)


# ---------------------------------------------------------------- sfx
def whoosh(dur=0.9):
    n = int(dur * SR); t = np.arange(n) / SR; x = rng.standard_normal(n)
    out = np.zeros(n); chunk = 512
    for i in range(0, n, chunk):  # moving band-pass: rises then falls
        f = 300 + 2600 * np.sin(np.pi * min(1, i / n)) ** 2
        seg = x[max(0, i - 2048): i + chunk]
        out[i:i + chunk] = bp(seg, f * .6, min(f * 1.6, 20000))[-len(out[i:i + chunk]):]
    e = np.sin(np.pi * np.clip(t / dur, 0, 1)) ** 2.5
    y = out * e
    p = np.linspace(-.6, .6, n)
    return np.stack([y * np.sqrt((1 - p) / 2), y * np.sqrt((1 + p) / 2)], 1) * .5


def click():
    n = int(.05 * SR); x = rng.standard_normal(n) * env(n, .0003, .004)
    y = hp(x, 1800) * .5 + np.sin(2 * np.pi * 2400 * np.arange(n) / SR) * env(n, .0002, .006) * .25
    return pan(y, .15) * .55


def tone(freqs, dur, decay, amp=.3, attack=.004):
    n = int(dur * SR); t = np.arange(n) / SR
    y = sum(a * np.sin(2 * np.pi * f * t) for f, a in freqs) * env(n, attack, decay)
    return y * amp


def chime():
    a = tone([(1318.5, 1), (2637, .25)], .9, .28, .22)
    b = tone([(1760, 1), (3520, .2)], .9, .32, .22)
    y = np.zeros(int(1.1 * SR)); y[:len(a)] += a; o = int(.09 * SR); y[o:o + len(b)] += b
    return pan(y, .1)


def deny():
    a = tone([(392, 1), (784, .2)], .5, .14, .2); b = tone([(311, 1), (622, .2)], .6, .18, .2)
    y = np.zeros(int(.8 * SR)); y[:len(a)] += a; o = int(.12 * SR); y[o:o + len(b)] += b
    return pan(y, -.1)


def alert():
    y = np.zeros(int(1.0 * SR))
    for i, f in enumerate([880, 880]):
        a = tone([(f, 1), (f * 1.5, .3)], .35, .1, .2); o = int(i * .18 * SR); y[o:o + len(a)] += a
    return pan(y, 0)


def pop():
    n = int(.25 * SR); t = np.arange(n) / SR; f = 500 * np.exp(-t * 18) + 220
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * env(n, .002, .05) * .35
    return pan(y, 0)


def tick():
    n = int(.12 * SR); y = tone([(2093, 1), (4186, .3)], .12, .03, .12); return pan(y, 0)


def boom():
    n = int(2.4 * SR); t = np.arange(n) / SR
    f = 70 * np.exp(-t * 2.5) + 38
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * env(n, .01, .7) * .55
    y += lp(rng.standard_normal(n), 400) * env(n, .005, .25) * .25
    return pan(y, 0)


def impact():
    n = int(1.2 * SR); y = boom()[:n, 0] * .7 + hp(rng.standard_normal(n), 3000) * env(n, .001, .04) * .2
    return pan(y, 0)


def shimmer():
    n = int(2.2 * SR); y = np.zeros(n)
    for i, f in enumerate([1046.5, 1318.5, 1568, 2093]):
        a = tone([(f, 1)], 2.2 - i * .12, .9, .06, attack=.08); o = int(i * .12 * SR); y[o:o + len(a)] += a[:n - o]
    return pan(y, .2)


def wind(dur, gain=1.0):
    n = int(dur * SR); t = np.arange(n) / SR
    b = np.cumsum(rng.standard_normal((n, 2)), 0); b -= signal.sosfilt(signal.butter(1, 0.3, 'highpass', fs=SR, output='sos'), b, axis=0) * 0
    b = signal.sosfilt(signal.butter(2, [120, 900], 'bandpass', fs=SR, output='sos'), b, axis=0)
    b /= np.abs(b).max() + 1e-9
    gust = (0.55 + 0.45 * np.sin(2 * np.pi * t / 7.3) * np.sin(2 * np.pi * t / 3.1 + 1))[:, None]
    fade = np.minimum(1, np.minimum(t / 2.0, (dur - t) / 2.0))[:, None]
    return b * gust * fade * .16 * gain


GEN = {'whoosh': whoosh, 'click': click, 'chime': chime, 'deny': deny, 'alert': alert, 'pop': pop, 'tick': tick,
       'boom': boom, 'impact': impact, 'shimmer': shimmer}
GAIN = {'whoosh': .45, 'click': .7, 'chime': .55, 'deny': .5, 'alert': .5, 'pop': .6, 'tick': .5, 'boom': .6, 'impact': .55, 'shimmer': .6}

sfx = np.zeros((N + 3 * SR, 2))
amb = np.zeros((N + 3 * SR, 2))
for c in json.load(open(cues_path)):
    i = max(0, int(c['t'] * SR))
    if c['type'] == 'wind':
        w = wind(c['dur'], c.get('gain', 1)); amb[i:i + len(w)] += w; continue
    s = GEN[c['type']]() * GAIN[c['type']] * c.get('gain', 1)
    sfx[i:i + len(s)] += s
sfx, amb = sfx[:N], amb[:N]

# ---------------------------------------------------------------- music bed
mus = read(music_path)
(a, b), (c, d) = [tuple(map(float, p.split(':'))) for p in plan.split('|')]
A = mus[int(a * SR):int(b * SR)]; Bm = mus[int(c * SR):int(d * SR)]
xf = int(4.0 * SR)
ramp = np.linspace(0, 1, xf)[:, None]
music = np.concatenate([A[:-xf], A[-xf:] * (1 - ramp) + Bm[:xf] * ramp, Bm[xf:]])
if len(music) < N: music = np.concatenate([music, np.zeros((N - len(music), 2))])
music = music[:N]
music /= np.sqrt(np.mean(music ** 2)) + 1e-9
music *= 10 ** (-24 / 20)  # bed level before ducking (RMS)
fi, fo = int(1.5 * SR), int(3.5 * SR)
music[:fi] *= np.linspace(0, 1, fi)[:, None]; music[-fo:] *= np.linspace(1, 0, fo)[:, None] ** 2

# ---------------------------------------------------------------- voice chain
vo = read(vo_path, 1)[:N, 0]
vo = np.concatenate([vo, np.zeros(max(0, N - len(vo)))])
write(os.path.join(outdir, 'stems', 'vo_raw.wav'), pan(vo, 0) * np.sqrt(2))
vo_proc = os.path.join(outdir, 'stems', 'vo_proc.wav')
# noise gate-ish expander, EQ (HPF, mud cut, presence, air), de-esser, compression
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', os.path.join(outdir, 'stems', 'vo_raw.wav'), '-af',
    'highpass=f=80,afftdn=nr=10:nf=-50,equalizer=f=250:t=q:w=1.2:g=-2.5,equalizer=f=3200:t=q:w=1.0:g=2.5,'
    'equalizer=f=11000:t=h:w=0.7:g=1.5,deesser=i=0.45:m=0.5:f=0.5,'
    'acompressor=threshold=-20dB:ratio=3:attack=8:release=120:makeup=3dB,alimiter=limit=0.9',
    '-ar', str(SR), vo_proc], check=True)
vo2 = read(vo_proc)[:N]
vo2 = np.concatenate([vo2, np.zeros((max(0, N - len(vo2)), 2))])

# ducking: music follows the inverse of a smoothed voice envelope (-9 dB under speech)
e = np.abs(vo)
win = int(.25 * SR); k = np.ones(win) / win
e = np.convolve(e, k, 'same'); e = e / (np.percentile(e[e > 1e-4], 95) + 1e-9)
duck_db = -9 * np.clip(e * 3, 0, 1)
# smooth attack/release
g = 10 ** (duck_db / 20)
g = signal.sosfiltfilt(signal.butter(1, 2.5, 'lowpass', fs=SR, output='sos'), g)
music *= g[:, None]
amb *= (0.6 + 0.4 * g)[:, None]

write(os.path.join(outdir, 'stems', 'music.wav'), music)
write(os.path.join(outdir, 'stems', 'sfx.wav'), sfx)
write(os.path.join(outdir, 'stems', 'ambience.wav'), amb)
write(os.path.join(outdir, 'stems', 'vo.wav'), vo2)
mix = vo2 * 1.0 + music * 1.0 + sfx * .5 + amb * 1.0
write(os.path.join(outdir, 'mix_pre.wav'), mix / max(1.0, np.abs(mix).max() / .95))
print('mixed', N / SR)
