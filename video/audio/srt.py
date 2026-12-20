"""SRT subtitles and a timestamped VO script from timeline.json.
Each VO line is split into sentence-sized cues timed by character position,
wrapped to two lines of at most 42 characters.
Usage: python3 srt.py <timeline.json> <out.srt> <out_script.md>"""
import json, re, sys, textwrap

tl = json.load(open(sys.argv[1]))
SECTION = {'hook': 'Hook', 'problem': 'Problem', 'solution': 'Solution', 'demo': 'Live demo', 'tech': 'Technical', 'impact': 'Impact and vision', 'close': 'Closing'}


def ts(t):
    h, r = divmod(t, 3600); m, s = divmod(r, 60)
    return f"{int(h):02}:{int(m):02}:{int(s):02},{int(round((s - int(s)) * 1000)):03}".replace(',1000', ',999')


cues = []
for vid, v in tl['vo'].items():
    text = v['text'].replace('...', '…')
    parts = [p for p in re.split(r'(?<=[.?!…:])\s+', text) if p]
    # merge very short fragments into the previous one
    merged = []
    for p in parts:
        if merged and (len(p) < 18 or len(merged[-1]) < 18) and len(merged[-1]) + len(p) < 80: merged[-1] += ' ' + p
        else: merged.append(p)
    pos = 0
    for p in merged:
        i = text.index(p, pos); j = i + len(p); pos = j
        a = v['s'] + v['d'] * i / len(text); b = v['s'] + v['d'] * j / len(text)
        lines = textwrap.wrap(p, 42)
        if len(lines) > 2:  # split again into two cues
            half = len(lines) // 2
            mid = a + (b - a) * len(' '.join(lines[:half])) / len(p)
            cues.append((a, mid, lines[:half])); cues.append((mid, b, lines[half:]))
        else:
            cues.append((a, b, lines))
with open(sys.argv[2], 'w') as f:
    for n, (a, b, lines) in enumerate(cues, 1):
        f.write(f"{n}\n{ts(a)} --> {ts(max(b, a + 1.0))}\n" + '\n'.join(lines) + '\n\n')

def mmss(t): return f"{int(t // 60):02}:{t % 60:05.2f}"
with open(sys.argv[3], 'w') as f:
    f.write(f"# Blanket Run — timestamped voiceover script\n\nTotal running time {mmss(tl['total'])} · voice: Gemini TTS (voice \"Sulafat\"), tempo factor {tl.get('tempo', 1)}\n\n")
    last = None
    for vid, v in tl['vo'].items():
        if v['sec'] != last:
            f.write(f"\n## {SECTION[v['sec']]}\n\n| In | Out | Line |\n|---|---|---|\n"); last = v['sec']
        f.write(f"| {mmss(v['s'])} | {mmss(v['s'] + v['d'])} | {v['text']} |\n")
print(len(cues), 'cues')
