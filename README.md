# ❄ Blanket Run

**Donated winter wear, to the night shelters that asked for it, without two volunteers ever driving to the same bag.**

Every Delhi winter, people donate blankets and jackets to drop-off points, and night shelters post what they're short of. Volunteers coordinate the run in WhatsApp groups. That breaks in predictable ways:

- Two volunteers turn up for the same bag, and one of them has wasted an hour in the fog.
- Someone says "I'll take it" and never shows, so the bag sits there all night.
- A shelter fills up, but the driver already on the road doesn't find out until they get there.

Blanket Run is a shared live board for one evening's runs. Donation desks log bundles, shelters post and edit what they need, and volunteers claim a bundle, pick it up and drop it off, all on one screen that stays in sync.

> Built for **WeMakeDevs × AWS Winter Hacks 2026** · Theme: make winter easier for someone.

---

## The hard part, and how it's solved

### 1. Two volunteers claim the same bundle at the same moment
A claim is **one DynamoDB conditional write** on the bundle item:

```
SET status = CLAIMED, claimedBy = :me, leaseUntil = :now + 90min, ...
IF  status = AVAILABLE
 OR (status = CLAIMED AND leaseUntil < :now)                      -- the claimer never showed up
 OR (status = CLAIMED AND claimedBy = :me AND claimId = :claimId) -- my own retry
```

DynamoDB checks the condition and applies the update atomically on that one item. There's no gap between reading and writing for a race to slip through, so there are no locks, no transactions and no queue. The losing volunteer gets a `409`, plus the **next best bundles** ranked by item type, distance and size fit, so they never hit a dead end.

The test suite fires **25 simultaneous claims** at one bundle and asserts exactly one winner. The in-app **Race test** tab does the same live for the demo.

### 2. "I'll take it" and then nothing
Every claim is a **90-minute lease**. If it runs out before pickup, the bundle quietly goes back to available. No cron job is needed, because the lease check is part of the claim condition itself. Once a bundle is picked up, the lease is dropped: it's in someone's hands.

### 3. Flaky mobile network on a winter night
Each tap of *Claim* generates a `claimId`. If the response is lost and the client retries, the server sees the same `claimId` and replies `200 (replay)` instead of a false "someone else claimed this". Every other transition is guarded by the current state (`PICKED_UP` only from `CLAIMED`, and only by the claimer), so retries are safe there too.

### 4. A shelter's needs change mid-route
A need stores only what was **requested**. "Delivered" and "on the way" are **calculated from the bundles every time**, so no counter can drift when a claim expires or is released, or when a write fails halfway.

When a shelter lowers its number, drivers who claimed first keep their spot (those already on the road come first, then by claim time). Only the **latest** claims get a warning, each with the nearest shelters that still need that item. If every driver were told to turn around, the shelter would end up short. Delivering somewhere else counts against that shelter's need automatically.

Two shelter coordinators editing the same need is handled with **optimistic locking** (`version`): the stale save gets a `409` and the latest numbers back.

---

## Architecture

```mermaid
flowchart LR
  subgraph Phone["Volunteer / shelter / donation desk (browser)"]
    UI["React SPA<br/>polls /state every 4s"]
  end
  UI -- HTTPS --> AMP["AWS Amplify Hosting<br/>static site + CDN"]
  UI -- "REST (JSON)" --> APIGW["API Gateway<br/>HTTP API, CORS, throttling"]
  APIGW --> L["Lambda (Node.js 22, arm64)<br/>router → service → domain"]
  L -- "conditional writes<br/>consistent reads" --> DDB[("DynamoDB<br/>single table, on-demand<br/>TTL on activity feed")]
  L -. logs/traces .-> CW["CloudWatch + X-Ray"]
```

| AWS service | What it does here |
|---|---|
| **DynamoDB** | Single table (`pk` = entity type, `sk` = id). Conditional writes give us atomic claims and optimistic locking. TTL clears the activity feed after 24h. On-demand billing, point-in-time recovery on. |
| **Lambda** | One function with a small router (one cold-start path, one deploy unit). Business rules live in `domain.js` as pure functions. |
| **API Gateway (HTTP API)** | CORS, route throttling (50 rps, burst 100), $1/million requests. |
| **Amplify Hosting** | Builds and serves the React app from this repo (`amplify.yml`). |
| **CloudWatch / X-Ray** | Logs (7-day retention) and tracing on the function. |
| **SAM** | The whole backend is `template.yaml`: one `sam deploy`. |

Everything fits in the AWS Free Tier.

### Data model

| pk | sk | Holds |
|---|---|---|
| `BUNDLE` | `b_…` | itemType, qty, pointId, **status**, claimedBy, claimId, leaseUntil, needId, shelterId, version |
| `NEED` | `n_…` | shelterId, itemType, **requested**, urgency, version (delivered/pledged are calculated from bundles) |
| `POINT` | `p_…` | collection point name, location, hours |
| `SHELTER` | `s_…` | shelter name, location, capacity |
| `EVENT` | `<ts>#<rand>` | activity feed line, `expiresAt` TTL |

Bundle lifecycle: `AVAILABLE → CLAIMED (90-min lease) → PICKED_UP → DELIVERED`. Release goes back to `AVAILABLE`; an expired lease counts as `AVAILABLE`.

### API

| Method | Path | Notes |
|---|---|---|
| GET | `/state` | Everything one screen needs: needs (calculated), bundles, your runs, reroute warnings, feed, stats |
| GET | `/needs/{id}/matches` | Bundles ranked for a need |
| POST | `/bundles` | Log a donation |
| POST | `/bundles/{id}/claim` | `{ claimId, needId? }`. `409 ALREADY_CLAIMED` includes `alternatives` |
| POST | `/bundles/{id}/pickup` · `/release` · `/deliver` | Only the claimer; `deliver` takes an optional `shelterId` for reroutes |
| POST | `/needs` · PATCH `/needs/{id}` | PATCH needs `expectedVersion` (`409 STALE_NEED` if it's out of date) |
| POST | `/admin/reset` | Reseed demo data (`x-admin-token`) |

Volunteers are identified by a name and a random id kept on the device (headers `x-volunteer-id` / `x-volunteer-name`). See *What's next* for Cognito.

---

## Run it locally (2 minutes, no AWS account)

The local server runs the **exact same Lambda handler** against `dynalite`, an in-memory engine that speaks the DynamoDB API.

```bash
cd backend && npm install && npm run dev      # API on :3001 with demo data
```

```bash
cd frontend && npm install && npm run dev     # UI on :5173, /api proxied to :3001
```

Open two browser windows with different names, and both tap *Claim* on the same bundle.

```bash
cd backend && npm test                        # 10 tests, incl. the 25-way race
```

## Deploy to AWS (~15 minutes)

Prereqs: an AWS account, [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) configured (`aws configure`, region `ap-south-1`), [SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html).

**1. Backend: API Gateway + Lambda + DynamoDB**
```bash
cd backend
npm install
npm run sam:build
ADMIN_TOKEN=pick-a-long-random-string npm run sam:deploy
```
Copy the `ApiUrl` output, then load the demo data:
```bash
API_URL=https://xxxx.execute-api.ap-south-1.amazonaws.com ADMIN_TOKEN=pick-a-long-random-string npm run seed:remote
```

**2. Frontend: Amplify Hosting**
1. Push this repo to GitHub.
2. AWS Console → Amplify → *Create new app* → GitHub → pick the repo and branch. Amplify detects `amplify.yml` (monorepo, app root `frontend`).
3. Under *Environment variables* add `VITE_API_URL` = your `ApiUrl`, then deploy.
4. Optional hardening: redeploy the backend with `ALLOWED_ORIGIN=https://main.xxxx.amplifyapp.com` to lock down CORS.

Tear it all down afterwards: `sam delete` and delete the Amplify app.

---

## Trade-offs I made on purpose

- **Polling every 4s instead of WebSockets.** For a board a few dozen volunteers use in an evening, polling is simpler and survives flaky mobile networks better. Correctness never depends on freshness, because every write is conditional. API Gateway WebSockets + DynamoDB Streams is the upgrade path.
- **Calculated counters instead of stored ones.** Costs a read of the bundles per request, but one source of truth means nothing can drift. At city scale this becomes a DynamoDB Streams → materialised view.
- **Entity-type partition keys.** `pk = BUNDLE` is a single partition: fine for one city's evening (well under per-partition limits). For multiple cities: `pk = CITY#del#BUNDLE`.
- **No login.** A volunteer opens the link and starts. The trade-off is that identity is a device id, not a verified person.

## What's next
- **Cognito** sign-in for coordinators, so only a shelter's own desk can edit its needs.
- **SNS/WhatsApp** nudge when your lease has 15 minutes left, and when your shelter changes its request.
- **Location Service** map with live routes, and "claim the nearest bundle to me".
- **EventBridge** schedule that texts shelters at 6pm to confirm tonight's numbers.

## Project layout
```
backend/   template.yaml (SAM) · src/handler.js (router) · src/service.js (DynamoDB) · src/domain.js (pure rules) · test/
frontend/  React + Vite · src/App.jsx · volunteer.jsx · desks.jsx (shelter, donation, race test)
docs/      demo-script.md: the 3-minute video, shot by shot
```
