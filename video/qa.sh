#!/usr/bin/env bash
# Technical QA of the rendered deliverables. Prints measured values only.
set -uo pipefail
OUT="$(cd "$(dirname "$0")" && pwd)/out"
for f in "$OUT"/*.mp4; do
  echo "== $(basename "$f")  ($(du -h "$f" | cut -f1))"
  ffprobe -v error -show_entries format=duration:stream=codec_name,profile,width,height,r_frame_rate,pix_fmt,sample_rate,channels,bit_rate -of default=nw=1 "$f" | paste -sd' ' -
  ffmpeg -hide_banner -nostats -i "$f" -filter_complex "[0:a]ebur128=peak=true[a]" -map "[a]" -f null - 2>&1 | grep -E "^\s+(I|LRA|Peak):" | tr -s ' ' | paste -sd' ' -
  echo "black segments >0.5s (excluding fades at start/end):"; ffmpeg -hide_banner -nostats -i "$f" -vf "blackdetect=d=0.5:pix_th=0.06" -an -f null - 2>&1 | grep -o "black_start:[0-9.]* black_end:[0-9.]*" || echo "  none"
  echo "frozen segments >3s:"; ffmpeg -hide_banner -nostats -i "$f" -vf "scale=480:-1,freezedetect=n=0.002:d=3" -an -f null - 2>&1 | grep -oE "freeze_(start|end): [0-9.]+" | paste -sd' ' - || true
done
