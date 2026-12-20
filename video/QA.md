# Demo video — QA report

Every number below was measured on the rendered files with `qa.sh` (ffprobe, ffmpeg `ebur128`, `blackdetect`, `freezedetect`) or by the checks described. Nothing here comes from a human viewing panel: no user testing or audience validation was done.

## Technical specification

| Check | Target | Measured (v2) | Result |
|---|---|---|---|
| Duration | 2:30–3:00 | 3:00.16 (180.157 s) | ✅ (at the cap) |
| 4K master | 3840×2160, 16:9, 30 fps | 3840×2160, 30/1 fps, about 29 Mb/s (639 MB) | ✅ |
| 1080p version | 1920×1080, 30 fps | 1920×1080, 30/1 fps, about 2.4 Mb/s (60 MB) | ✅ |
| Video codec | H.264 High, yuv420p, BT.709 | H.264 High, yuv420p, BT.709 tags | ✅ |
| Audio | AAC 48 kHz stereo | AAC LC 48 kHz stereo, 320 kb/s | ✅ |
| Integrated loudness | about -14 LUFS | -14.0 LUFS | ✅ |
| True peak | ≤ -1 dBTP | -1.4 dBTP (ebur128 true peak) | ✅ |
| Loudness range | — | 2.2 LU | — |
| Black gaps > 0.5 s | none, except the fades | none | ✅ |
| Teaser | about 30 s | 29.2 s, -14.2 LUFS, -1.2 dBTP | ✅ |
| Thumbnail | 1280×720 JPEG under 2 MB | 1280×720, 138 KB | ✅ |
| Subtitles | SRT matching the voice | 48 cues, timed from the voiceover placement | ✅ |

## Voiceover accuracy

Each of the 20 TTS lines was transcribed back with a Gemini model (`vo/transcribe.py`) and compared word by word with `vo/lines.json`. 18 lines matched 100%. Two scored lower only because the transcript wrote numbers as digits ("40 blankets", "20 claims"); the words themselves were right. The first take of d04 transcribed as "Preclaims thirty blankets" (the name sounded slurred), so it was regenerated; the retake transcribes as "Priya claims 30 blankets".

Global tempo factor 1.064, applied with ffmpeg `atempo`, which keeps pitch, so the cut fits 3:00. This is a judgement call to flag: listen to check the pace still sounds natural.

## Truthfulness review

| Claim (VO or on screen) | Evidence in the repo |
|---|---|
| A claim is a 90-minute lease that expires by itself | `backend/src/domain.js` `LEASE_MS = 90 * 60 * 1000`; the claim condition accepts `leaseUntil < :now` |
| Exactly one of two simultaneous claims wins | Captured live: `compose/assets/shots/boxes.json → race` (attempt 0: Priya won, Rohan lost) |
| The loser sees the next best bundles for that shelter | Captured dialog `a12_race_rohan_lost` |
| Stock is ranked nearest first | Captured "Closest bundles … best fit first" list with distances (`a08`) |
| The driver is warned "within seconds" | The board polls every 4 s (`frontend/src/hooks/useBoard.js` `POLL_MS = 4000`); the callout says so |
| 20 claims: 1 accepted, 19 rejected, 0 double bookings | Captured Race lab result (`a21`, text stored in `boxes.json → raceLabText`) |
| Conditional write committed in one transaction with the claim slot; at most 3 runs; retries never count twice | `backend/src/service.js` `claimBundle` (TransactWriteItems with the bundle update and slot put, replay detection by `claimId`, `MAX_ACTIVE_CLAIMS = 3`) |
| CloudFront, S3, API Gateway (JWT authorizer), one Lambda, Cognito, DynamoDB, SAM, GitHub Actions | `backend/template.yaml`, `.github/workflows/deploy.yml` |
| Live push, offline sync, route planning, alarms are not built | Labelled "Roadmap · not built yet"; said aloud in t03 |
| Not yet used by a shelter | On screen and in i01 |
| No statistics, partnerships or real deployments claimed | Script review: none present |

The capture used seeded demo data on the local server (the same handler as production) and the app's dev sign-in for coordinator desks, so the live deployment's data was not touched. The README says this.

## Visual review (frame samples)

24 frames sampled from the 1080p master and checked by eye on a contact sheet. Found and fixed before the final render:
- the side-by-side race windows were too small to read, so they were changed to a stacked split followed by a full-size dialog;
- lower thirds sat on busy screenshots, so they got a solid pill background;
- the code card ran off the right edge, so it was moved and resized;
- the brand reveal was too short, so its window was lengthened;
- a callout said "Cognito" over a dev-sign-in capture, so the caption was corrected.

`freezedetect` (n = 0.002, 3 s) on v1 flagged 3–11 s near-static holds in the problem, solution and technical sections. v2 adds a slow push-in on those scenes and a longer drift on app stills. v2 measurement: flagged holds fell from about 45 s in total (v1) to about 16 s (v2, in the technical section at 2:01–2:12 and 2:32–2:37). The motion there is real but slow (diagram building, push-in), below the detector threshold; judge it by eye.

## Known limitations

- **Photography**: none of the "authentic humanitarian imagery" was used. No licensed photos were available here: image generation returned free-tier quota errors, and the sites hosting public-domain media are blocked from this environment. The hook uses an animated map built from the app's own data instead. This is the honest substitute, but it is not photography.
- **Voice**: synthetic (Gemini TTS), credited on screen. It went through EQ, de-essing and compression; a human narrator would be warmer.
- **Music**: rendered from a CC0 score with a General MIDI piano SoundFont (FluidR3, MIT). It is clean and fully licensed, but less expressive than a recorded performance.
- **Subjective checks**: the sound mix was checked by measurement only (loudness, peaks, ducking by envelope). No one has listened to it on speakers here, so watch it once on headphones before submitting.
- **GitHub link**: the repository `MdIbuA/blanket-run` is private. The URL on the closing card works only if you make the repo public or give judges access.
- **Editable project**: the editable project is this folder (HTML/JS composition, Python audio, build script), not an NLE (DaVinci/Premiere) project file.
