<div align="center">

# ❄ Blanket Run

### Every blanket has a destination.

**A live board that routes donated winter wear to the Delhi night shelters that asked for it, and makes sure only one volunteer ever drives to each bag.**

[![Watch the demo](https://img.shields.io/badge/▶%20watch%20the%20demo-3%20min-FF0000?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/CfESy-4wl60)
&nbsp;
[![Live demo](https://img.shields.io/badge/live%20demo-d38c56bmgvpt52.cloudfront.net-2563eb?style=for-the-badge)](https://d38c56bmgvpt52.cloudfront.net)
&nbsp;
[![Built for](https://img.shields.io/badge/WeMakeDevs%20×%20AWS-Winter%20Hacks%202026-f6c160?style=for-the-badge)](#)

![AWS Lambda](https://img.shields.io/badge/AWS-Lambda-FF9900?logo=awslambda&logoColor=white)
![DynamoDB](https://img.shields.io/badge/Amazon-DynamoDB-4053D6?logo=amazondynamodb&logoColor=white)
![Cognito](https://img.shields.io/badge/Amazon-Cognito-DD344C?logo=amazonaws&logoColor=white)
![CloudFront](https://img.shields.io/badge/Amazon-CloudFront-8C4FFF?logo=amazonaws&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
![Tests](https://img.shields.io/badge/tests-104%20passing-2bb57a)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

[Demo video](https://youtu.be/CfESy-4wl60) · [Try it](#-try-it-in-60-seconds) · [The hard part](#-the-hard-part-and-how-its-solved) · [Architecture](#-architecture) · [Security](#-security) · [Run locally](#-run-it-locally) · [Deploy](#-deploy-to-aws)

<a href="https://youtu.be/CfESy-4wl60"><img src="https://img.youtube.com/vi/CfESy-4wl60/maxresdefault.jpg" alt="Watch the Blanket Run demo video (3 min)" width="900"></a>

<sub>▶ Click to watch the 3-minute demo · all app footage is real screen capture</sub>

</div>

---

## 💡 The problem

Every Delhi winter, people donate blankets and jackets at drop-off points, and night shelters post what they're short of. The runs between them are coordinated in WhatsApp groups, and that breaks in predictable ways:

- 🚗 **Two volunteers drive to the same bag.** One of them has wasted an hour in the fog.
- 👻 **"I'll take it," and nobody shows.** The bag sits there all night.
- 🏠 **A shelter fills up, but the driver on the road doesn't know** until they get there.
- 📭 **Another request goes unanswered.** The blankets existed; the coordination didn't.

**Blanket Run** is one shared, live board for an evening's runs:

| Who | Does what |
|---|---|
| 🧺 **Donation desks** | Log bundles as they arrive (*24 blankets, washed, double-bed size*) |
| 🏠 **Shelter desks** | Post tonight's needs and change them as beds fill up |
| 🚗 **Volunteers** | See the most urgent need, claim the nearest matching bundle, pick it up, deliver it |

> Built for **WeMakeDevs × AWS Winter Hacks 2026**. It's a working prototype, deployed on AWS, and hasn't been used by a shelter yet.

---

## 🚀 Try it in 60 seconds

1. Open **[d38c56bmgvpt52.cloudfront.net](https://d38c56bmgvpt52.cloudfront.net)** and enter any name (volunteers don't sign up).
2. **Needs board** → *Find stock* on a critical request → **Claim**. A 90-minute lease starts in **My runs**.
3. **See the race:** open the site in a second browser (or a private window) with another name, and both tap *Claim* on the same bundle. One wins; the other is offered the next best bundles.
4. **Insights → Race lab:** fire up to 50 simultaneous claims at one bundle against the real API and DynamoDB. Expect **1 accepted, the rest rejected, 0 double bookings.**

The shelter and donation desks are for coordinators only (Amazon Cognito, admin-created accounts).

---

## 🧠 The hard part, and how it's solved

<table>
<tr><td width="50%">

**Someone claimed this first**<br>
<img src="docs/screenshots/conflict.png" alt="Conflict dialog with next best bundles">

</td><td width="50%">

**A shelter changed its request mid-delivery**<br>
<img src="docs/screenshots/reroute.png" alt="Reroute offer after a shelter lowers its request">

</td></tr>
</table>

### 1. Two volunteers claim the same bundle at the same moment
A claim is a **DynamoDB conditional write** on the bundle:

```
SET status = CLAIMED, claimedBy = :me, leaseUntil = :now + 90min, slotIdx = :slot, ...
IF  status = AVAILABLE
 OR (status = CLAIMED AND leaseUntil < :now)                                  -- the claimer never showed up
 OR (status = CLAIMED AND claimedBy = :me AND claimId = :cid AND slotIdx = :slot) -- my own retry
```

DynamoDB evaluates the condition and applies the write atomically, so there's no gap between reading and writing for a race to slip through, and no locks. The loser gets `409 ALREADY_CLAIMED` plus the **next best bundles** (ranked by item, distance and size fit), so nobody hits a dead end.

### 2. Nobody hoards: at most three active runs per volunteer
"Count my claims, then claim if < 3" is itself a race. Instead, each volunteer has three **slot items**, and the bundle write and the slot write commit together in **one `TransactWriteItems`**. Fire 25 claims at once from one volunteer and exactly three succeed. Contended slots are retried with jittered backoff (then `503 BUSY`), and drifted slots self-repair.

### 3. "I'll take it" and then nothing
Every claim is a **90-minute lease**. If it runs out before pickup, the bundle is claimable again. No cron job is needed, because lease expiry is part of the claim condition itself.

### 4. Flaky mobile network on a winter night
Each tap generates a `claimId`. If the response is lost and the phone retries, the server recognises the same claim and replies `200 (replay)` instead of a false "someone else took it". Every other step is guarded by state: only the claimer can pick up, and only a picked-up bundle can be delivered.

### 5. A shelter's needs change mid-route
A need stores only what was **requested**. "Delivered" and "on the way" are **calculated from the bundles every time**, so no counter can drift. When a shelter lowers its number, the earliest claimers keep their slot; only the latest are warned, each with the **nearest shelters that still need that item**. One tap delivers there instead. Two coordinators editing the same need are handled with **optimistic locking** (`version`).

> **Proof, not promises:** the test suite fires **25 simultaneous claims** at one bundle and asserts exactly one winner. Every production deploy runs a **live smoke test** that fires 10 concurrent claims at the real DynamoDB table and requires exactly one winner, or the pipeline fails.

---

## 🏗 Architecture

```mermaid
flowchart LR
  subgraph Client["Browser: volunteer · shelter desk · donation desk"]
    UI["React 19 SPA<br/>polls /state every 4 s"]
  end
  UI -- HTTPS --> CF["CloudFront<br/>HTTPS · caching · OAC"] --> S3[("S3<br/>private bucket")]
  UI -- "Cognito hosted UI<br/>(PKCE, coordinators only)" --> COG["Amazon Cognito<br/>user pool + groups"]
  UI -- "REST / JSON" --> APIGW["API Gateway HTTP API<br/>JWT authorizer · throttling"]
  COG -. "ID token (JWT)" .-> APIGW
  APIGW --> L["Lambda · Node.js 22 · arm64<br/>router → service → domain"]
  L -- "conditional writes<br/>transactions · consistent reads" --> DDB[("DynamoDB<br/>single table · on-demand<br/>TTL · PITR")]
  L -. logs / traces .-> CW["CloudWatch + X-Ray"]
  GH["GitHub Actions<br/>OIDC, no stored keys"] -- "sam deploy" --> CFN["CloudFormation (SAM)"]
```

| AWS service | Role in Blanket Run |
|---|---|
| **DynamoDB** | Single table (`pk` = entity type, `sk` = id). Conditional writes for atomic claims, transactions for the claim limit, optimistic locking for needs, TTL for the activity feed and rate-limit counters, point-in-time recovery. On-demand. |
| **Lambda** | One function with a small router: one cold-start path, one deploy unit. Business rules are pure functions in `domain.js`. |
| **API Gateway (HTTP API)** | JWT authorizer on coordinator routes, CORS, throttling (50 rps, burst 100). |
| **Cognito** | Coordinator accounts (admin-created only), groups `admins` / `shelter-coordinators` / `donation-coordinators`, and immutable `custom:shelter_ids` / `custom:point_ids`. |
| **CloudFront + S3** | Serves the app over HTTPS from a private bucket (Origin Access Control). Hashed assets are cached for a year; `index.html` is never cached. |
| **IAM** | GitHub OIDC deploy role with a scoped policy, a separate CloudFormation execution role, and a permissions boundary on the function role. |
| **CloudWatch / X-Ray** | Logs (7-day retention) and active tracing. |
| **SAM / CloudFormation** | The whole stack is one `template.yaml`. |

Everything fits in the AWS Free Tier at hackathon scale.

<details>
<summary><b>Data model and API</b></summary>

| pk | sk | Holds |
|---|---|---|
| `BUNDLE` | `b_…` | itemType, qty, pointId, **status**, claimedBy, claimId, leaseUntil, slotIdx, needId, shelterId, version |
| `NEED` | `n_…` | shelterId, itemType, **requested**, urgency, version (delivered and pledged are calculated) |
| `VSLOT` | `<volunteerId>#0..2` | the volunteer's active claim slots |
| `POINT` / `SHELTER` | `p_…` / `s_…` | name, location, hours / capacity |
| `EVENT` | `<ts>#<rand>` | activity feed, `expiresAt` TTL |
| `RATE` | `<scope>#<key>#<minute>` | per-minute write counters, TTL |

Bundle lifecycle: `AVAILABLE → CLAIMED (90-min lease) → PICKED_UP → DELIVERED`. Release goes back to `AVAILABLE`; an expired lease counts as available.

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/state` | — | Everything one screen needs: needs, bundles, your runs, reroute warnings, feed, stats |
| GET | `/needs/{id}/matches` | — | Bundles ranked for a need |
| POST | `/bundles/{id}/claim` | volunteer | `{ claimId, needId? }` → `409 ALREADY_CLAIMED` (with `alternatives`) or `409 CLAIM_LIMIT` |
| POST | `/bundles/{id}/pickup` · `release` · `deliver` | volunteer (claimer) | `deliver` takes an optional `shelterId` for reroutes |
| GET | `/me` | Cognito JWT | The signed-in coordinator |
| POST | `/needs` · PATCH `/needs/{id}` | Cognito JWT, own shelter | PATCH needs `expectedVersion` (`409 STALE_NEED`) |
| POST | `/bundles` | Cognito JWT, own point | Log a donation |

All writes are rate-limited (30/min per volunteer, 120/min per IP) and return `429` with `Retry-After`.

</details>

---

## 🔐 Security

- **Coordinators authenticate with Cognito** (hosted UI, authorization code + PKCE, no client secret). API Gateway verifies the JWT, the Lambda checks the claims again, and **ownership is checked against the stored record** (a shelter desk can only edit its own shelter, pinned in the write condition).
- **Users can't grant themselves access**: custom attributes aren't writable by the app client, and self sign-up is off.
- **Volunteers stay anonymous** (a device id), protected by the claim limit and per-minute rate limits.
- **Least-privilege CI/CD**: short-lived OIDC credentials, a scoped deploy policy, a separate CloudFormation execution role, and a permissions boundary. No AWS keys in GitHub.

Full design, costs and rollback: [`docs/SECURITY.md`](docs/SECURITY.md).

---

## 🎨 Frontend

| | |
|---|---|
| ![Race lab](docs/screenshots/race-lab.png) | ![Light theme overview](docs/screenshots/overview.png) |

<p align="center"><img src="docs/screenshots/mobile-needs.png" width="240" alt="Needs board on a phone"> &nbsp; <img src="docs/screenshots/mobile-overview.png" width="240" alt="Overview on a phone"></p>

React 19 + Vite, no UI framework, two runtime dependencies beyond React (`lucide-react` and the self-hosted Geist font).

- **Server-authoritative:** nothing is shown as done until the server confirms it. There are no optimistic updates that could lie about a race.
- **Ordered refreshes:** stale `/state` responses are dropped, so a slow poll can't overwrite a fresher one.
- **One request per tap:** double taps are ignored, and retries reuse the same `claimId`.
- **Offline-honest:** the last snapshot stays on screen with its timestamp, and writes are refused until the browser is back online.
- **Clock-safe countdowns:** lease timers use the server's clock.
- **Accessible:** native `<dialog>`, skip link, focus management, live regions, 44 px touch targets, WCAG AA contrast in light and dark.

| Measured (production build) | Result |
|---|---|
| Lighthouse, mobile | Performance 99 · Accessibility 100 · Best practices 100 |
| Lighthouse, desktop | 100 · 100 · 100 |
| axe-core (WCAG 2.2 A/AA) | 0 violations on 9 routes × light/dark × desktop/mobile |
| Initial JS (gzip) | 93 KB |

---

## 🧪 Tests

| Suite | Count | What it covers |
|---|---|---|
| Backend (`node --test`, DynamoDB Local) | 41 | Races (25 concurrent claims), the 3-claim limit under concurrency, replays, leases, reroutes, Cognito authorization and ownership, rate limiting |
| Frontend (Vitest) | 47 | Components, selectors, the API client, coordinator gating |
| End-to-end (Playwright + axe) | 16 | Real-browser flows: a lost race with alternatives, double-tap protection, reroute, concurrent shelter edits, offline/reconnect, themes, keyboard, overflow from 320 to 2560 px |
| Live smoke test (every deploy) | 1 | 10 concurrent claims on production DynamoDB → exactly 1 winner; anonymous write → 401 |

---

## 💻 Run it locally

The local server runs the **exact same Lambda handler** against AWS's official **DynamoDB Local** (in memory). It needs **Node 22** and **Java 17+**; the DynamoDB Local jar is downloaded on first run and checked against AWS's published SHA-256.

```bash
cd backend && npm install && npm run dev      # API on :3001 with demo data
```

```bash
cd frontend && npm install && npm run dev     # UI on :5173, /api proxied to :3001
```

Locally, the coordinator desks offer a **dev sign-in** (deployed builds use Cognito). Then run the tests:

```bash
cd backend && npm test
```

```bash
cd frontend && npm test && npm run build && npm run test:e2e
```

---

## ☁️ Deploy to AWS

Every push to `main` runs [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml): tests → `sam deploy` → seed → build → S3 → CloudFront invalidation → **live race smoke test** → [`DEPLOYMENT.md`](DEPLOYMENT.md). The Playwright e2e suite runs alongside it on every push.

One-time setup: run `bash deploy/bootstrap-aws.sh` in AWS CloudShell (it creates the OIDC role, the execution role and the boundary), put your account id in `deploy/aws-account-id`, and push. Details, costs and rollback are in [`docs/SECURITY.md`](docs/SECURITY.md).

---

## ⚖️ Trade-offs I made on purpose

- **Polling every 4 s instead of WebSockets.** It's simpler and more robust on flaky mobile networks, and correctness never depends on freshness, because every write is conditional.
- **Calculated counters instead of stored ones.** It costs a read per request, but there's one source of truth and nothing can drift.
- **Entity-type partition keys.** That's plenty for one city's evening. Multi-city would use `pk = CITY#del#BUNDLE`.
- **Anonymous volunteers.** Opening the link is enough to help. The cost is that identity is a device id, mitigated by the claim limit and rate limits.

## 🗺 Roadmap (not built yet)

- **Live push:** API Gateway WebSockets + DynamoDB Streams, with missed-update recovery.
- **Offline action sync:** an IndexedDB outbox with idempotent replay.
- **Reminders:** 15 minutes before a lease expires, and when your shelter changes its request.
- **Amazon Location Service:** routes and "claim the bundle nearest me".
- **City-scoped partitions** and CloudWatch alarms and dashboards.

## 📁 Project layout

```
backend/   template.yaml (SAM) · src/handler.js (router) · src/service.js (DynamoDB) · src/domain.js (pure rules) · src/auth.js · test/
frontend/  React + Vite · src/features/* (one folder per screen) · src/lib (API, auth) · hooks · ui · styles · e2e/
deploy/    bootstrap-aws.sh · IAM policies (deploy, execution role, boundary)
docs/      SECURITY.md · demo-script.md · screenshots
scripts/   smoke.mjs: live post-deploy race test
```

## 📄 License

[MIT](LICENSE.md) © 2026 Ibrahim ([@MdIbuA](https://github.com/MdIbuA))
