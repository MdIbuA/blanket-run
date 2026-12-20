#!/usr/bin/env bash
# Builds every video deliverable from source. See video/README.md.
#   WORK=/some/scratch/dir ./video/build.sh
# Needs: node + Playwright Chromium (repo frontend deps), ffmpeg, python3 (numpy, scipy, mido),
#        lilypond, fluidsynth + FluidR3_GM.sf2, and vo/wav/*.wav (vo/tts.py) + capture shots.
set -euo pipefail
V="$(cd "$(dirname "$0")" && pwd)"
WORK="${WORK:-$V/.work}"; OUT="$V/out"; mkdir -p "$WORK" "$OUT"
WORKERS="${WORKERS:-4}"

# 1. Music: CC0 Mutopia engraving of Clair de lune (Fromont 1905) -> MIDI -> soft piano.
if [ ! -f "$WORK/clair_raw.wav" ]; then
  lilypond -dno-print-pages -o "$WORK/clair" "$V/audio/clair_de_lune.ly"
  python3 "$V/audio/humanize.py" "$WORK/clair.midi" "$WORK/clair_h.mid"
  fluidsynth -ni -g 0.6 -r 48000 -R 1 -C 1 -F "$WORK/clair_raw.wav" /usr/share/sounds/sf2/FluidR3_GM.sf2 "$WORK/clair_h.mid"
fi

# 2. Voice placement -> timeline.json + vo_track.wav
python3 "$V/audio/layout.py" "$V/vo/wav" "$V/vo/lines.json" "$WORK" 180
cp "$WORK/timeline.json" "$V/compose/timeline.json"
TOTAL=$(python3 -c "import json;print(json.load(open('$WORK/timeline.json'))['total'])")

# 3. Sound cues from the composition, then the mix
node "$V/compose/render.mjs" --scale 1 --cues "$WORK/cues.json"
BSTART=$(python3 -c "print(round(328.0 - ($TOTAL - 146.0), 2))")
python3 "$V/audio/mix.py" "$WORK/vo_track.wav" "$WORK/cues.json" "$WORK/clair_raw.wav" "0:150|$BSTART:328.3" "$WORK/mix" "$TOTAL"
# two-pass loudness normalisation to -14 LUFS integrated, -1 dBTP ceiling
M=$(ffmpeg -hide_banner -i "$WORK/mix/mix_pre.wav" -af loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json -f null - 2>&1 | sed -n '/^{/,/^}/p')
g() { echo "$M" | python3 -c "import json,sys;print(json.load(sys.stdin)['$1'])"; }
ffmpeg -v error -y -i "$WORK/mix/mix_pre.wav" -af "loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=$(g input_i):measured_TP=$(g input_tp):measured_LRA=$(g input_lra):measured_thresh=$(g input_thresh):offset=$(g target_offset):linear=true,alimiter=limit=0.89:level=false" -ar 48000 "$WORK/mix_final.wav"

# 4. Picture: render 4K in parallel chunks, then concatenate
STEP=$(python3 -c "import math;print(math.ceil($TOTAL/$WORKERS*30)/30)")
pids=(); : > "$WORK/parts.txt"
for i in $(seq 0 $((WORKERS-1))); do
  FROM=$(python3 -c "print(round($i*$STEP,4))"); TO=$(python3 -c "print(round(min($TOTAL,($i+1)*$STEP),4))")
  node "$V/compose/render.mjs" --from "$FROM" --to "$TO" --out "$WORK/part$i.mp4" --crf 14 --preset medium > "$WORK/render$i.log" 2>&1 & pids+=($!)
  echo "file '$WORK/part$i.mp4'" >> "$WORK/parts.txt"
done
for p in "${pids[@]}"; do wait "$p"; done
ffmpeg -v error -y -f concat -safe 0 -i "$WORK/parts.txt" -c copy "$WORK/picture.mp4"

# 5. Masters
ffmpeg -v error -y -i "$WORK/picture.mp4" -i "$WORK/mix_final.wav" -map 0:v -map 1:a -c:v copy -c:a aac -b:a 320k -ar 48000 -shortest -movflags +faststart \
  -metadata title="Blanket Run — product demo" "$OUT/blanket-run-demo-4k.mp4"
ffmpeg -v error -y -i "$OUT/blanket-run-demo-4k.mp4" -vf scale=1920:1080:flags=lanczos -c:v libx264 -preset slow -crf 17 -pix_fmt yuv420p \
  -colorspace bt709 -color_primaries bt709 -color_trc bt709 -c:a copy -movflags +faststart "$OUT/blanket-run-demo-1080p.mp4"

# 6. Subtitles + timestamped script
python3 "$V/audio/srt.py" "$WORK/timeline.json" "$OUT/blanket-run-demo.en.srt" "$V/vo/script-timestamped.md"

# 7. Thumbnail
node "$V/compose/thumb.mjs" "$WORK/thumb2x.png"
ffmpeg -v error -y -i "$WORK/thumb2x.png" -vf scale=1280:720:flags=lanczos -q:v 2 "$OUT/thumbnail-1280x720.jpg"

# 8. 30-second teaser cut from the 1080p master (segments chosen from the timeline)
python3 "$V/audio/teaser.py" "$WORK/timeline.json" "$OUT/blanket-run-demo-1080p.mp4" "$OUT/blanket-run-teaser-30s.mp4"
echo "done -> $OUT"
