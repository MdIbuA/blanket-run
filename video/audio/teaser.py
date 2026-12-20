"""Cut the ~30 s teaser from the master, on voiceover sentence boundaries,
joined with 0.5 s cross-dissolves (picture and sound).
Usage: python3 teaser.py <timeline.json> <master.mp4> <out.mp4>"""
import json, subprocess, sys

tl, src, out = json.load(open(sys.argv[1])), sys.argv[2], sys.argv[3]
V = tl['vo']
S = lambda i: V[i]['s']; E = lambda i: V[i]['s'] + V[i]['d']
def at(i, phrase):
    v = V[i]; return v['s'] + v['d'] * v['text'].index(phrase) / len(v['text'])

segs = [
    (S('s03') - .3, E('s03') + 2.3),                          # the question + brand reveal
    (S('d05') - .2, at('d05', "Rohan isn't") - .1),          # the race: exactly one wins
    (at('d06', 'Within seconds') - .2, E('d06') + .35),      # reroute
    (at('d08', 'Twenty claims') - .2, E('d08') + .4),        # 20 claims, 1 winner
    (S('c01') - .5, E('c01') + 1.8),                         # tagline
]
X = .5
inputs, fc = [], []
for n, (a, b) in enumerate(segs):
    inputs += ['-ss', f'{a:.3f}', '-t', f'{b - a:.3f}', '-i', src]
    fc.append(f'[{n}:v]settb=AVTB,setpts=PTS-STARTPTS,fps=30[v{n}];[{n}:a]asetpts=PTS-STARTPTS[a{n}]')
off, vl, al = 0, 'v0', 'a0'
for n in range(1, len(segs)):
    off += (segs[n - 1][1] - segs[n - 1][0]) - X if n == 1 else (segs[n - 1][1] - segs[n - 1][0]) - X
    fc.append(f'[{vl}][v{n}]xfade=transition=fade:duration={X}:offset={off:.3f}[vx{n}];[{al}][a{n}]acrossfade=d={X}[ax{n}]')
    vl, al = f'vx{n}', f'ax{n}'
total = sum(b - a for a, b in segs) - X * (len(segs) - 1)
fc.append(f'[{vl}]fade=t=in:d=.4,fade=t=out:st={total - .8:.3f}:d=.8[vo];[{al}]afade=t=in:d=.3,afade=t=out:st={total - .8:.3f}:d=.8[ao]')
subprocess.run(['ffmpeg', '-v', 'error', '-y', *inputs, '-filter_complex', ';'.join(fc), '-map', '[vo]', '-map', '[ao]',
                '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k',
                '-movflags', '+faststart', out], check=True)
print(f'teaser {total:.1f}s')
