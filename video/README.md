# Demo video — source project

Everything needed to rebuild the Blanket Run demo video from source. The rendered files go to `video/out/`, which git ignores because of their size.

| Deliverable | File |
|---|---|
| 4K master (3840×2160, 30 fps, H.264 CRF 14, AAC 320k) | `out/blanket-run-demo-4k.mp4` |
| 1080p version | `out/blanket-run-demo-1080p.mp4` |
| 30-second teaser (1080p) | `out/blanket-run-teaser-30s.mp4` |
| English subtitles | `out/blanket-run-demo.en.srt` |
| YouTube thumbnail 1280×720 | `out/thumbnail-1280x720.jpg` |
| Timestamped voiceover script | `vo/script-timestamped.md` |
| Storyboard | `storyboard.md` |
| QA report | `QA.md` |

## How it is made

1. **Real app footage**: `capture/capture.mjs` starts the local server, which runs the same Lambda handler as production against DynamoDB Local, seeded with the demo data. It drives the production build in Chromium and saves 3840×2160 stills, plus the boxes of the elements the edit zooms into. The race between Priya and Rohan is a real simultaneous claim: both clicks fire together and the server picks the winner. The capture retries until the outcome matches the script; `boxes.json → race` records every attempt. Coordinator desks use the app's local dev sign-in, which carries the same group and shelter claims that Cognito issues in production.
2. **Voiceover**: `vo/lines.json` holds the script and `vo/tts.py` generates it with Gemini TTS (`gemini-2.5-flash-preview-tts`, voice "Sulafat"). `vo/transcribe.py` transcribes every line back so it can be checked against the script. `audio/layout.py` trims silences, places the lines and applies one tempo factor (1.064) to fit 3:00.
3. **Motion graphics**: `compose/index.html` is a frame-accurate composition: `window.renderAt(t)`, with every animation derived from the voiceover timing. `compose/render.mjs` renders it frame by frame at 2× device scale and pipes the frames to ffmpeg (x264). The page also exports the sound-effect cue list, so the audio is locked to the picture.
4. **Music**: Debussy, *Clair de lune* (*Suite bergamasque*, L 75). The score is the Mutopia Project engraving of the E. Fromont 1905 edition, released under CC0 (`audio/clair_de_lune.ly`, header `license = "CC0-1.0"`). LilyPond renders it to MIDI, `audio/humanize.py` shapes the velocities, pedal and timing, and FluidSynth plays it with the FluidR3 GM piano (MIT-licensed SoundFont). No commercial recording is used.
5. **Sound effects**: synthesized in `audio/mix.py` with numpy/scipy (whooshes, clicks, chimes, wind). No samples are used.
6. **Mix**: the voice chain is high-pass, denoise, EQ, de-esser, compressor and limiter. The music ducks about 9 dB under the voice. A two-pass `loudnorm` brings the mix to -14 LUFS integrated with a -1.5 dBTP ceiling.

```bash
(cd frontend && npm ci && npm run build)
node video/capture/capture.mjs video/compose/assets/shots
python3 video/vo/tts.py video/vo/lines.json video/vo/wav   # free tier: 10 requests/day per TTS model
WORK=/tmp/video-work ./video/build.sh                      # about 25 min on 4 cores
./video/qa.sh
```

Tools: ffmpeg, LilyPond 2.24, FluidSynth with `fluid-soundfont-gm`, Python 3 with numpy/scipy/mido, and Node with the repo's Playwright.

## Honesty notes (shown or said in the video)

- All app screens are real captures of this repository's build, and the on-screen numbers are what the app showed. The capture ran locally on seeded demo data, not on the live deployment, so the judges' live board was left untouched.
- The hook map is drawn from the seed coordinates and labelled "Locations: the app's demo data". It uses no photographs, stock footage or people.
- The voice is synthetic, which the closing credits say.
- Features that are not built (live push, offline sync, route planning, alarms) are labelled "Roadmap · not built yet". The impact section says the project has not yet been used by a shelter.
