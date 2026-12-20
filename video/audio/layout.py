"""Place the voiceover lines on the timeline.

Trims leading/trailing silence from each TTS line, applies one global tempo
factor if needed to fit the target length, places lines with per-line gaps,
and writes:
  timeline.json   {"fps", "total", "vo": {id: {"s": start, "d": dur, "text"}}}
  vo_track.wav    48 kHz mono voice track aligned to the timeline
Usage: python3 layout.py <vo_dir> <lines.json> <outdir> [target_seconds]
"""
import json, os, subprocess, sys, wave
import numpy as np

vo_dir, lines_path, outdir = sys.argv[1:4]
target = float(sys.argv[4]) if len(sys.argv) > 4 else 178.0
SR = 48000
os.makedirs(outdir, exist_ok=True)
lines = json.load(open(lines_path))

# Gap BEFORE each line (seconds). Section changes get room for visuals.
GAP = {"s01": 1.0, "s02": 0.4, "s03": 0.6, "s04": 3.3, "s05": 0.4, "s06": 1.3,
       "d01": 0.7, "d02": 0.4, "d03": 0.4, "d04": 0.4, "d05": 0.5, "d06": 0.6,
       "d07": 0.4, "d08": 0.45, "t01": 0.8, "t02": 0.45, "t03": 0.45,
       "i01": 0.9, "i02": 0.45, "c01": 1.1}
TAIL = 3.2  # after the last line


def load(path, tempo):
    af = ("silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05,"
          "areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.12,areverse")
    if abs(tempo - 1) > 1e-3:
        af += f",atempo={tempo:.4f}"
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-af", af, "-ac", "1", "-ar", str(SR),
                          "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32)


def build(tempo):
    clips, t, vo = [], 0.0, {}
    for l in lines:
        a = load(os.path.join(vo_dir, l["id"] + ".wav"), tempo)
        t += GAP[l["id"]]
        vo[l["id"]] = {"s": round(t, 3), "d": round(len(a) / SR, 3), "text": l["text"], "sec": l["sec"]}
        clips.append((t, a))
        t += len(a) / SR
    return clips, vo, t + TAIL


tempo = 1.0
clips, vo, total = build(tempo)
if total > target:
    speech = sum(len(a) for _, a in clips) / SR
    tempo = min(1.10, speech / (speech - (total - target)))  # cap: beyond ~10% it stops sounding natural
    clips, vo, total = build(tempo)
total = round(total + 0.0, 3)
track = np.zeros(int(total * SR) + SR, dtype=np.float32)
for s, a in clips:
    i = int(s * SR)
    track[i:i + len(a)] += a
track = track[: int(total * SR)]
with wave.open(os.path.join(outdir, "vo_track.wav"), "wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((np.clip(track, -1, 1) * 32767).astype(np.int16).tobytes())
json.dump({"fps": 30, "total": total, "tempo": round(tempo, 4), "vo": vo}, open(os.path.join(outdir, "timeline.json"), "w"), indent=1)
print(f"total {total:.2f}s tempo {tempo:.3f}")
