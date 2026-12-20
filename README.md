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
  UI -- HTTPS --> CF["CloudFront<br/>CDN, HTTPS"] --> S3[("S3<br/>private bucket, OAC")]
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
| **CloudFront + S3** | Serves the React app over HTTPS from a private bucket (Origin Access Control). Hashed assets are cached for a year; `index.html` is never cached, so deploys show up immediately. |
| **IAM + GitHub OIDC** | CI deploys with short-lived credentials pinned to this repo's `main` branch. No stored keys. |
| **CloudWatch / X-Ray** | Logs (7-day retention) and tracing on the function. |
| **SAM / CloudFormation** | The whole stack (API, data, web hosting) is `template.yaml`: one `sam deploy`. Demo data is loaded by invoking the Lambda directly, so IAM is the auth and there is no admin endpoint on the public API. |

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

Volunteers are identified by a name and a random id kept on the device (headers `x-volunteer-id` / `x-volunteer-name`). See *What's next* for Cognito.

---

## Frontend

![Overview](docs/screenshots/overview.png)

| | |
|---|---|
| ![Someone claimed it first](docs/screenshots/conflict.png) | ![Reroute after a shelter changes its request](docs/screenshots/reroute.png) |
| ![Race lab](docs/screenshots/race-lab.png) | ![Dark theme](docs/screenshots/overview-dark.png) |

<p><img src="docs/screenshots/mobile-needs.png" width="260" alt="Needs board on a phone"> <img src="docs/screenshots/mobile-overview.png" width="260" alt="Overview on a phone"></p>

React 19 + Vite, no UI framework. Two runtime dependencies beyond React: `lucide-react` (icons, tree-shaken) and the self-hosted Geist variable font.

**How it stays correct**
- **Server-authoritative.** Every screen renders the last `GET /state` response. Nothing is shown as done until the server confirms it; there are no optimistic updates.
- **Ordered refreshes.** Each `/state` request is numbered, and a response older than one already applied is dropped, so a slow poll can't overwrite the fresher refresh that follows a claim.
- **One request per tap.** Mutations are keyed (`bundle:<id>`, `need:<id>`). A second tap on a pending key does nothing.
- **Idempotent retries.** A claim gets one `claimId` per tap. Network failures are retried with the same body, so a lost response is recognised by the server as the same claim. Server answers (409, 400) are never retried.
- **Offline-honest.** When offline, the last snapshot stays on screen with its timestamp, writes are refused before they're sent, and the board refreshes the moment the browser is back online.
- **Clock-safe countdowns.** Lease timers use the server's clock (offset from `serverTime`), not the phone's.

**Screens:** Overview (KPIs, next best action, priority list, coverage by item, live activity), Needs board (search, urgency/item filters, sort, ranked matching stock), My runs (lease countdown, pickup → deliver steps, reroute offers, delivery history), Stock, Shelter desk (edit with conflict recovery, post new requests), Donation desk, Impact, Activity log, Race lab (real concurrent claims with client-measured timings).

**Design system** (`src/styles/tokens.css`): semantic colour tokens for light and dark (plus *System*), a 4px spacing scale, type scale with tabular numerals, radii, elevation and motion tokens (120–240ms; `prefers-reduced-motion` respected). Status colour is reserved: emerald = done, amber = in progress or warning, red = critical only.

**Accessibility:** native `<dialog>` for modals (inert background, Esc, focus return), skip link, visible focus rings, live regions for toasts and claim confirmations, 44px touch targets on coarse pointers, all text at WCAG AA contrast in both themes.

**Measured** (production build, local server with gzip):

| | Result |
|---|---|
| Lighthouse, first visit, mobile preset | Performance 99 · Accessibility 100 · Best practices 100 (LCP 1.6 s, CLS 0.02, TBT 20 ms) |
| Lighthouse, desktop preset | 100 · 100 · 100 |
| Signed-in overview, 4× CPU + Fast 3G | LCP ≈ 1.5 s, CLS 0, slowest interaction 80 ms |
| axe-core (WCAG 2.2 A/AA rules) | 0 violations on all 9 routes × light/dark × 1440/375px |
| JS, initial (gzip) | 93 KB (+4 lazy chunks, 1–3 KB each, for coordinator and insight screens) |

## Run it locally (2 minutes, no AWS account)

The local server runs the **exact same Lambda handler** against AWS's official **DynamoDB Local** in memory (it implements the transactions the claim limit relies on). It needs **Java 17+**; the first run downloads the jar into `backend/.dynamodb-local/` and checks its SHA-256 against the checksum AWS publishes.

Shelter and Donation desks need a coordinator. Locally, their sign-in panel offers a **dev sign-in** (pick a name and your shelter or point); deployed builds use Amazon Cognito instead. Volunteers never sign in.

```bash
cd backend && npm install && npm run dev      # API on :3001 with demo data
```

```bash
cd frontend && npm install && npm run dev     # UI on :5173, /api proxied to :3001
```

Open two browser windows with different names, and both tap *Claim* on the same bundle.

```bash
cd backend && npm test                        # 40 API tests: races, 3-claim limit, auth, throttling
cd frontend && npm test                       # 47 unit + component tests (Vitest)
cd frontend && npm run build && npm run test:e2e   # 16 real-browser flows + axe (Playwright)
```

The e2e suite starts the local server itself and covers onboarding, claiming, a lost race with alternatives, double-tap protection, shelter edits that trigger a reroute, concurrent shelter edits, donations, offline/reconnect, themes, responsive navigation, keyboard focus, the race lab, and overflow checks at 320–2560px. `SHOTS=1` also saves screenshots.

## Deploy to AWS (automatic, from GitHub)

Every push to `main` runs `.github/workflows/deploy.yml`: tests → `sam deploy` → load demo data → build the web app → upload to S3 → invalidate CloudFront → **live smoke test** (10 simultaneous claims on the real DynamoDB, expecting exactly one winner) → write the URLs to [`DEPLOYMENT.md`](DEPLOYMENT.md).

AWS access uses **GitHub OIDC**: the workflow gets short-lived credentials for one IAM role, which only this repo's `main` branch can assume. No AWS keys are stored in GitHub.

**One-time setup (2 minutes):**
1. In the AWS console, open **CloudShell** (the `>_` icon in the top bar), clone this repo and run `bash deploy/bootstrap-aws.sh`. It creates the OIDC deploy role with a scoped policy, a CloudFormation execution role and a permissions boundary (see [`docs/SECURITY.md`](docs/SECURITY.md)), and prints your account ID.
2. Put that 12-digit ID in `deploy/aws-account-id` and push. That push deploys everything.

To wipe and reload the demo data: Actions → *Test and deploy to AWS* → *Run workflow* → tick **reset_data**.

To tear it all down: empty the site bucket, then `aws cloudformation delete-stack --stack-name blanket-run --region ap-south-1`.

Manual deploy instead: `cd backend && npm ci && npm run sam:build && npm run sam:deploy`, then build `frontend` with `VITE_API_URL` and upload `dist/` to the `SiteBucketName` output.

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
backend/   template.yaml (SAM: API, DynamoDB, S3, CloudFront) · src/handler.js (router) · src/service.js (DynamoDB) · src/domain.js (pure rules) · test/
frontend/  React + Vite · src/lib (API client, selectors) · hooks (useBoard polling) · features/* (one folder per screen) · shell · ui · styles (tokens, components) · e2e/
docs/      demo-script.md: the 3-minute video, shot by shot
deploy/    bootstrap-aws.sh (one-time OIDC role) · aws-account-id
scripts/   smoke.mjs: live post-deploy race test
.github/   workflows/deploy.yml: CI/CD
```
