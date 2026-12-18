# Demo video script (under 3:00)

Judges only see the video, so it carries the whole submission. Record at 1080p, browser zoom 110%, dark mode. Use OBS or Loom.
Before recording: run `npm run seed:remote` so the board is fresh. Open three windows side by side: **Priya** (volunteer), **Rohan** (volunteer), **Shelter desk**.

| Time | On screen | Say (roughly) |
|---|---|---|
| 0:00–0:20 | Title card, then a photo/clip of a winter night in Delhi (your own, or plain text on black) | "Every winter people donate blankets to drop-off points, and night shelters post what they're short of. The runs between them are coordinated in WhatsApp groups. Two people drive to the same bag. Someone says 'I'll take it' and never shows. A shelter fills up while a driver's still on the road." |
| 0:20–0:40 | Priya's Overview: live figures on top, priority requests, and the most useful run right now | "Blanket Run is one live board for the evening. Shelters on the left, sorted by urgency. Donated bundles on the right. Every number on top updates as volunteers move." |
| 0:40–1:05 | **Priya and Rohan both click Claim on the same 30 blankets.** Rohan gets the "Someone claimed this first" dialog | "Here's the hard part. Priya and Rohan tap the same bundle at the same moment. Exactly one wins. Rohan isn't left at a dead end: he gets the next best bundles for the same shelter, ranked by distance." Rohan clicks *Claim this*. |
| 1:05–1:20 | Priya's *My runs* card: steps, 90-min lease countdown, then "I've picked it up" | "A claim is a 90-minute lease. If Priya never shows, the bundle goes back to the pool on its own. No one has to chase her." |
| 1:20–1:45 | Shelter desk: Kashmere Gate lowers blankets to 5, Save. Cut to Priya: the amber warning appears with reroute options. Click *Delivered here* next to Yamuna Pushta | "Kashmere Gate just filled up. Priya's already on the road, so within seconds she's told, and shown the nearest shelters that still need blankets. One tap and the delivery counts there instead." |
| 1:45–2:10 | **Race lab** (Insights → Race lab), set 20 volunteers, *Fire 20 claims at once* → 1 accepted, 19 rejected, double bookings 0 | "To show it's not luck: 20 volunteers, one bundle, same instant. One winner, 19 clean 'already claimed' replies, zero double bookings." |
| 2:10–2:45 | README architecture diagram, then the conditional-write snippet | "Built on AWS. CloudFront serves the app from S3. API Gateway and Lambda run the API. The core is one DynamoDB conditional write: claim only if the bundle is available, or its lease expired. DynamoDB checks and applies that atomically on one item, so there are no locks or transactions. Retries are safe because every claim carries an id, and the delivered and on-the-way counts are calculated, so they can't drift. All on the free tier, deployed with one SAM template." |
| 2:45–2:58 | Back to the board, the Delivered number going up | "Blanket Run: get the right blankets to the right shelter, with nobody making a wasted trip in the cold." |

Tips
- Keep cursor movement slow; zoom in (Ctrl +) on the modal and the warning.
- Do the risky bits (simultaneous clicks) as separate takes and cut them together.
- Say "DynamoDB conditional write" and "lease" clearly: they are your interview talking points.
