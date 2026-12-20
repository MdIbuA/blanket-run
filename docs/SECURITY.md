# Phase 1: security hardening

What changed, why, how to deploy it, what it costs, and how to roll it back.
Status: **deployed** to ap-south-1 on 2026-12-20 and verified live (anonymous
coordinator writes get 401, a forged token gets 401, and six parallel claims by one
volunteer give exactly three successes).

## 1. Who can do what

| Actor | How they're identified | Can |
|---|---|---|
| Volunteer | Anonymous, self-chosen id in `x-volunteer-id` (unchanged) | Read the board, claim (max 3 active), pick up, release, deliver their own bundles |
| Shelter coordinator | Cognito, group `shelter-coordinators`, `custom:shelter_ids` | Create and edit needs **for their own shelters only** |
| Donation coordinator | Cognito, group `donation-coordinators`, `custom:point_ids` | Log bundles **at their own collection points only** |
| Admin | Cognito, group `admins` | All coordinator actions on any shelter or point |

### How authentication is enforced (defense in depth)

1. **API Gateway JWT authorizer** on `GET /me`, `POST /needs`, `PATCH /needs/{id}`, `POST /bundles`. It verifies the Cognito ID token's signature, issuer, audience (the app client) and expiry before the Lambda runs. These routes are more specific than `ANY /{proxy+}`, so they take precedence.
2. **The Lambda checks again.** `src/auth.js` reads identity only from `requestContext.authorizer.jwt.claims` (set by API Gateway, which clients cannot forge), never from a request header. Requests that reach the Lambda through the anonymous proxy route without claims (e.g. `/api/needs`, `/needs/`) get a 401. Tested.
3. **Ownership comes from the stored record, not the request.** `updateNeed` loads the need, checks the coordinator owns its `shelterId`, and pins `shelterId = :sid` in the write condition, so ownership can't change between the check and the write. A `shelterId` in the body is ignored.
4. **Users can't grant themselves access.** `custom:shelter_ids` / `custom:point_ids` are readable but **not writable** by the app client (`WriteAttributes: [name]`). Only an admin with IAM access can set them. Self sign-up is disabled.

The ID token is used rather than the access token because only the ID token carries the custom attributes, and its `aud` is the client id. Access tokens are rejected (`token_use` check).

**Frontend:** Cognito hosted sign-in with authorization code + PKCE, no client secret and no new dependency (`src/lib/auth.js`). Tokens are kept in `sessionStorage`. The bearer token is sent **only** on coordinator calls, so the 4-second `/state` poll doesn't pay for a CORS preflight. A 401 signs the coordinator out.

**Local development:** with no `VITE_COGNITO_*` set, the desks offer a dev sign-in that builds an unsigned `Dev` token. Only `backend/src/local.js` understands it; it is not part of the Lambda bundle. A deployed API rejects it at the JWT authorizer.

### Creating coordinators (admin, CloudShell)

```bash
POOL=$(aws cloudformation describe-stacks --stack-name blanket-run --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue" --output text)
aws cognito-idp admin-create-user --user-pool-id "$POOL" --username desk@example.org \
  --user-attributes Name=email,Value=desk@example.org Name=email_verified,Value=true Name=name,Value="Sarai Kale Khan desk" \
                    Name=custom:shelter_ids,Value=s_saraikalekhan
aws cognito-idp admin-add-user-to-group --user-pool-id "$POOL" --username desk@example.org --group-name shelter-coordinators
```

Cognito emails a temporary password. Use `custom:point_ids` with `donation-coordinators` for donation desks. Use comma-separated ids for several shelters.

## 2. Maximum three active claims per volunteer

**Problem:** "count my active claims, then claim if < 3" is a read-then-write race. 25 parallel claims would all read 0.

**Design:** each volunteer has 3 **slot items** (`pk=VSLOT, sk=<volunteerId>#<0..2>`). A claim is one `TransactWriteItems` with two parts:

| Item | Condition |
|---|---|
| Bundle | Unchanged rules: available, **or** lease expired, **or** replay of the same `claimId` by the same volunteer (now also pinned to the same `slotIdx`) |
| Slot | Free: doesn't exist, **or** already holds this bundle, **or** holds a claim that was never picked up and whose lease expired |

DynamoDB evaluates both conditions at commit, so the limit holds under any concurrency, across devices and Lambda instances.

- **Bundle condition fails:** final. Returns the existing 409 `ALREADY_CLAIMED` with alternatives, unless it was our own parallel retry, which returns success with `replay: true`.
- **Slot condition fails, or `TransactionConflict`:** another claim by the same volunteer took that slot. Re-read the slots and retry with jittered backoff, at most 8 times. If still contended: 503 `BUSY`, which is safe to retry.
- **No free slot:** 409 `CLAIM_LIMIT` with `limit` and `activeBundleIds`. The UI shows "You already have 3 active runs".

**Lifecycle**

| Action | Slot effect (same transaction as the bundle write) |
|---|---|
| Claim | Slot written with the lease |
| Pickup | Slot marked `pickedUp`, never expires. If the lease lapsed and the slot was reused, pickup needs a free slot |
| Release / deliver | Slot deleted (conditional on it still holding this bundle) |
| Lease expiry | Nothing to do. The slot condition treats it as free (lazy expiry, no sweeper) |

**Bug found by the tests and fixed:** 10 identical retries fired at once could each take a different free slot for the same bundle. The replay clause now requires `slotIdx = :slot`, and a losing duplicate is recognised as a replay.

**Drift repair:** if slots ever disagree with bundles (e.g. after a rollback to the pre-slot release delivered some bundles), `repairSlots` runs before a `CLAIM_LIMIT` is returned. It conditionally deletes slots whose bundle the volunteer no longer holds.

**Backward compatibility:** bundles claimed before this release have no slot. They don't count towards the limit, and pickup, release and deliver still work for them (pickup brings them under the limit). The seed data now writes slots for its in-progress runs.

**Cost of correctness:** a claim now writes 2 items transactionally (2× write units each), plus a consistent read of the bundle and the slots.

## 3. Abuse throttling

- **Per volunteer id: 30 writes/min. Per source IP: 120 writes/min.** Enforced in DynamoDB (`src/ratelimit.js`): one atomic counter per scope, key and minute, with the ceiling in the write condition and a TTL. Configurable with `RATE_VOLUNTEER_PER_MIN` and `RATE_IP_PER_MIN`. Returns 429 `RATE_LIMITED` with `Retry-After`. Reads are never throttled.
- The IP limit is what bounds an attacker who rotates self-asserted volunteer ids.
- API Gateway's existing default route throttle (50 rps, burst 100) remains as a global safety valve.
- **Not added:** AWS WAF (bot control, IP reputation). It is the right next layer for a public launch but costs about $5/month per web ACL plus per-rule and per-request charges. HTTP APIs can't attach WAF directly; it would go on CloudFront in front of the API.

## 4. Least-privilege deployment IAM

Before: the GitHub OIDC role had **AdministratorAccess**. Its trust was pinned to `main`, but the permissions were unlimited.

After (`deploy/iam/`, applied by `deploy/bootstrap-aws.sh`):

| Role / policy | Can |
|---|---|
| `blanket-run-github-deploy` (OIDC) | Drive change sets on the `blanket-run` and SAM-managed stacks only; pass **one** role to CloudFormation; upload SAM artifacts; sync the site bucket; invalidate CloudFront; invoke the function (seeding). Cannot create any resource itself |
| `blanket-run-cfn-exec` (CloudFormation execution role) | Create, update and delete the app's resources, scoped to `blanket-run-*` names where the service allows. May create IAM roles **only if they carry the boundary below**, may pass roles only to Lambda, and is denied touching the pipeline roles and the boundary |
| `blanket-run-function-boundary` | Ceiling for the Lambda's role: this app's table, its own log group, X-Ray |

The boundary closes the classic escalation path: "can update the stack, so can create an admin role and pass it to a function".

**Not validated against AWS.** The JSON is syntactically valid, and the template passes `cfn-lint`, but IAM policies can only be proven by running a deploy. Before relying on them:

```bash
for f in deploy/iam/*-policy.json; do
  aws accessanalyzer validate-policy --policy-type IDENTITY_POLICY --policy-document "file://$f"
done
```

Expect to adjust once or twice from CloudTrail `AccessDenied` events on the first deploy. That is why the script has `--keep-admin`.

Known broad spots: CloudFront distribution ARNs and API Gateway `/apis/*` can't be scoped by name, and Cognito `CreateUserPool` has no resource ARN (scoped by region instead).

## 5. Deploying Phase 1 (in this order)

1. In CloudShell, from a checkout of this branch: `bash deploy/bootstrap-aws.sh --keep-admin`. This creates the boundary, the exec role and the scoped policy, and keeps admin for now.
2. Merge the branch to `main`. The workflow detects `blanket-run-cfn-exec` and deploys through it, with the boundary on the function role. The smoke test now also checks that an anonymous `POST /needs` gets 401.
3. Check the run is green, then run `bash deploy/bootstrap-aws.sh` again without the flag. That detaches AdministratorAccess.
4. Push a no-op change, or re-run the workflow, to prove the deploy works with the scoped permissions only.
5. Create at least one admin coordinator (§1). Until you do, nobody can use the Shelter and Donation desks on the live site.

**Behaviour change to communicate:** the Shelter and Donation desks now require sign-in. Volunteers are unaffected.

## 6. Estimated AWS cost of Phase 1

These are estimates from public list prices, which vary by region. Check the pricing pages for ap-south-1 before relying on them.

| Item | Change | Estimate at hackathon scale (hundreds of users, thousands of writes/day) |
|---|---|---|
| Cognito user pool (Lite tier) | New | $0. Coordinators are far below the 10,000 MAU free tier |
| JWT authorizer | New | $0, no separate charge on HTTP APIs |
| DynamoDB on-demand | Each claim: about 6–7 write units vs about 2 before (2-item transaction ×2, plus 1–2 rate-limit counters); about 2 extra read units | Pennies per month. At 100k claims/month it is under 1M extra write units, about $1 at list prices |
| Rate-limit counters | +1–2 small writes per mutation, TTL-deleted | Included above |
| IAM roles and policies | New | $0 |
| WAF | **Not added** | Would be about $5–10/month if added later |

Net: **≈ $0–2/month** extra at the expected load. The largest variable is DynamoDB write units, which scale with claims.

## 7. Rollback

| What | How | Notes |
|---|---|---|
| App + API | Revert the merge commit on `main` and push. The pipeline redeploys the previous template | The user pool is retained (`DeletionPolicy: Retain`) so coordinator accounts aren't lost. It costs $0 idle; delete it manually if you're sure |
| Failed deploy | CloudFormation rolls the stack back automatically | No data migration runs during deploy |
| Data | Nothing to migrate back. `VSLOT` and `RATE` items are additive and old code ignores them. `RATE` items expire via TTL | Rolling forward again is safe: drift repair frees any stale slots |
| IAM | Re-run the old bootstrap (attaches AdministratorAccess), or `aws iam attach-role-policy --role-name blanket-run-github-deploy --policy-arn arn:aws:iam::aws:policy/AdministratorAccess` | If the exec role must go: the stack remembers its service role, so delete it only after `aws cloudformation update-stack ... --role-arn` points elsewhere, or deploy with admin creds |
| Emergency: claims misbehave | Set `MAX_ACTIVE_CLAIMS` in `src/service.js` higher and deploy, or revert | The bundle conditions are unchanged, so same-bundle exclusivity holds either way |
| Emergency: throttling too strict | Raise `RATE_*` env vars on the function (console or template) | No redeploy of code needed for an env change in the console |

## 8. Tests that cover this

Run locally with Java 17+ (DynamoDB Local) and Chromium:

- `backend/test/claims.test.js`:
  - 25 simultaneous claims by one volunteer on 25 bundles: exactly 3 succeed, 22 get `CLAIM_LIMIT`, and the database matches.
  - The same race repeated over 5 rounds.
  - Same-bundle race by 25 volunteers while each also claims another bundle: exactly one winner.
  - 10 concurrent identical retries use one slot.
  - Expiry frees a slot; pickup keeps it; release and deliver free it.
  - A lapsed claim whose slot was reused; legacy bundles; mixed concurrent release + claims; drift repair.
- `backend/test/auth.test.js`:
  - 401 for anonymous callers and volunteers, including via `/api/needs` and `/needs/`.
  - 403 across shelters, points and roles; admin override.
  - Access tokens rejected; both claim encodings parse.
  - Volunteer routes stay anonymous.
  - `template.yaml` protects exactly `PROTECTED_ROUTES`.
- `backend/test/ratelimit.test.js`: per-volunteer 429 with `Retry-After`; exact budget under 20 parallel writes; per-IP budget across rotated ids.
- `backend/test/api.test.js`: the original 12 tests, including the 25-way same-bundle race, all unchanged in intent.
- Frontend Vitest: sign-in gate, own-shelter filtering, wrong-role message, 401 sign-out, `CLAIM_LIMIT` message, bearer header on coordinator calls.
- Playwright e2e: the 14 original flows (desks now signed in as the right role), plus a coordinator-gate flow (axe-checked) and a claim-limit flow.

## 9. Known limitations (honest list)

- **Volunteer identity is still self-asserted.** The 3-claim limit is per volunteer id. Someone can mint ids to hold more bundles, bounded only by the per-IP write rate (120/min). Real fixes: phone OTP or Cognito for volunteers, which costs signup friction, or device attestation.
- **Per-IP limits hit shared NATs** (a shelter's Wi-Fi, mobile CGNAT). 120/min is generous for humans, but it is a blunt tool.
- **IAM policies and the Cognito resources have not been deployed.** Validity is unproven until the first run (§4–5).
- **Hosted UI uses the classic Cognito pages.** Branded managed login needs the Essentials tier.
- **No MFA enforcement.** MFA is optional (TOTP available). Make it required for admins via a policy or a group-based check if needed.
- **Tokens in `sessionStorage` are readable by XSS**, like any SPA token storage. React escaping and no `dangerouslySetInnerHTML` limit that surface. A BFF with httpOnly cookies would remove it, at the cost of a server component.
- **`/state` is still public**, including volunteer first names on active runs. That was already the case, and is by design for a public board.
