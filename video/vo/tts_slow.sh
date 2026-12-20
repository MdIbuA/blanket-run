#!/bin/bash
# Re-run TTS for missing lines, pausing between requests to stay under the free-tier rate limit.
cd "$(dirname "$0")"
for id in $(python3 -c "import json;print(' '.join(l['id'] for l in json.load(open('lines.json'))))"); do
  [ -f wav/$id.wav ] && continue
  for try in 1 2 3 4 5 6; do
    TTS_VOICE=Sulafat python3 tts.py lines.json wav $id 2>/dev/null && [ -f wav/$id.wav ] && break
    sleep 30
  done
  sleep 8
done
echo ALLDONE
