# Blanket Run demo — storyboard

Running time 3:00.2 · 16:9 · 3840×2160 at 30 fps (plus a 1080p version). Times match `vo/script-timestamped.md`.
"Shot" names refer to real-app captures in `compose/assets/shots/` (see `capture/capture.mjs`).

| Time | Section | Picture | Sound |
|---|---|---|---|
| 0:00–0:13 | Hook | Night map of Delhi drawn from the app's demo coordinates: city lights fade up through drifting fog, the Yamuna, then amber donation points and blue night shelters pop in. Mayur Vihar community centre and Kashmere Gate shelter are lit while the rest dims. | Wind ambience, piano enters (Clair de lune, bar 1). VO s01–s02. |
| 0:13–0:19 | Hook | The map blurs back; the question builds word by word, the second line in accent blue. | VO s03. |
| 0:19–0:21 | Brand | Logo mark scales in, its blanket stripes slide on, wordmark tracks in. | Whoosh + low boom. |
| 0:21–0:40 | Problem | "How it works today": four labelled lines (duplicate trip, silent drop-out, stale information, unmet need) slide in on the spoken phrase; the closing line "Not a lack of blankets. A lack of coordination." No statistics. | Tick on each line. VO s04–s05. |
| 0:40–0:51 | Solution | Logo + one-sentence value proposition, words revealed with the voice; three role chips. | Whoosh, shimmer. VO s06. |
| 0:51–0:58 | Demo · shelter desk | `a02` full → push in on "Ask for something new" → `a03` (40 blankets, Critical), cursor clicks Post request → `a04` new request highlighted. Callout: signed in as that shelter’s coordinator; the desk can edit only its own shelter (local capture uses the app’s dev sign-in, which carries the same group and shelter claims Cognito issues in production). | Click, chime. VO d01. |
| 0:58–1:03 | Demo · donation desk | `a05` form, cursor to Log bundle → `a06` confirmation highlighted. | Click, chime. VO d02. |
| 1:03–1:20 | Demo · needs board, claim, lease | `a07` board → focus on the top (critical) request → `a08` Kashmere Gate's matching stock, nearest first → cursor claims 30 blankets → `a09` toast → `a10` run card, focus on the 1:29:58 lease timer. Callouts for ranking and lease. | Click, chime. VO d03–d04. |
| 1:20–1:34 | Demo · race | Stacked split screen: Priya (top) and Rohan (bottom) on the same Sarai Kale Khan bundle, both cursors click together, white flash → Priya "Claimed", Rohan 409 → Rohan's conflict dialog full size, he takes the next best bundle → `a13`. This was a real simultaneous race in the capture (`boxes.json` → `race`). | Impact on the click, success chime + deny tone. VO d05. |
| 1:34–1:47 | Demo · reroute | `a14` picked up → `a15` Kashmere Gate desk lowers the request (warning about drivers in transit) and saves → `a17` amber reroute callout on Priya's run → cursor taps "Delivered here" → `a18` delivery recorded. | Alert, click, chime. VO d06. |
| 1:47–1:51 | Demo · impact | `a19` Impact, focus on "You've delivered 30 items in 1 run to 1 shelter". | VO d07. |
| 1:51–2:01 | Demo · race lab | `a20` 20 volunteers, cursor fires → `a21` waterfall, chips pop on the voice: 1 accepted · 19 rejected (409) · 0 double bookings (the numbers on the captured screen). | Pops. VO d08. |
| 2:01–2:38 | Technical | Architecture builds on the voice: Browser → CloudFront → S3; Browser → API Gateway (JWT authorizer) → Lambda → DynamoDB; Cognito; GitHub Actions → SAM/CloudFormation. Request packets animate along the edges. The code card shows the real claim condition from `backend/src/service.js`. "Roadmap · not built yet" chips: live push, offline sync, route planning, alarms. | VO t01–t03. |
| 2:38–2:53 | Impact and vision | "Working prototype · not yet used by a shelter" badge; three goal lines; green routes draw between points on the map. No partnerships or deployments claimed. | Ambience returns. VO i01–i02. |
| 2:53–3:00 | Close | Logo, "Every blanket has a destination.", app URL and GitHub URL, credits line (music source, synthetic voice). Fade to black. | Boom, piano ending (final bars). VO c01. |
