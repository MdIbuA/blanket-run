// End-to-end tests in a real browser against the real backend handler.
//
// Starts the local server (in-memory DynamoDB-compatible store + the same
// Lambda handler that runs in AWS) serving the production build in ./dist,
// then drives it with Playwright and checks every route with axe-core.
//
//   npm run build && npm run test:e2e
//   SHOTS=1 npm run test:e2e      also writes screenshots to e2e/screenshots
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const PORT = 3100 + Math.floor(Math.random() * 400);
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.SHOTS ? path.join(here, 'screenshots') : null;
const ROUTES = ['/', '/needs', '/stock', '/runs', '/shelter', '/donations', '/impact', '/activity', '/race'];

let server;
let browser;

before(async () => {
  assert.ok(fs.existsSync(path.join(here, '../dist/index.html')), 'run `npm run build` first');
  server = spawn(process.execPath, ['src/local.js'], {
    cwd: path.join(here, '../../backend'),
    // The whole suite comes from one IP; keep the per-IP write budget out of the way of UI tests.
    env: { ...process.env, PORT: String(PORT), DDB_PORT: String(PORT + 1000), STATIC_DIR: path.join(here, '../dist'), RATE_IP_PER_MIN: '5000' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server did not start')), 60000);
    server.stdout.on('data', (d) => d.toString().includes('http://') && (clearTimeout(t), resolve()));
  });
  browser = await chromium.launch();
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
});

after(async () => {
  await browser?.close();
  server?.kill();
});

// ------------------------------------------------------------------ helpers
// Coordinator session as the app's local dev sign-in stores it (see src/lib/auth.js).
function devSession({ name, role, ids = [] }) {
  const group = { admin: 'admins', shelter: 'shelter-coordinators', donation: 'donation-coordinators' }[role];
  const claims = {
    sub: `dev-${name.toLowerCase()}`, name, token_use: 'id', 'cognito:groups': `[${group}]`,
    ...(role === 'shelter' ? { 'custom:shelter_ids': ids.join(',') } : {}),
    ...(role === 'donation' ? { 'custom:point_ids': ids.join(',') } : {}),
  };
  return { mode: 'dev', token: Buffer.from(JSON.stringify(claims)).toString('base64url'), claims, exp: Date.now() + 3600e3 };
}

async function open({ width = 1440, height = 900, name, colorScheme = 'light', coordinator } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await page.goto(BASE);
  if (name) {
    await page.evaluate((n) => localStorage.setItem('blanketrun.volunteer', JSON.stringify({ id: `v-e2e-${n.toLowerCase()}-${Math.random().toString(36).slice(2, 8)}`, name: n })), name);
    if (coordinator) await page.evaluate((sess) => sessionStorage.setItem('blanketrun.coordinator', JSON.stringify(sess)), devSession(coordinator));
    await page.reload();
    await page.locator('.kpis').first().waitFor();
  }
  return { ctx, page, errors };
}
const go = async (page, route) => {
  await page.evaluate((r) => (location.hash = r), route);
  await page.locator('.page-title').first().waitFor();
};
const api = (method, p, body, who) => fetch(`${BASE}/api${p}`, {
  method,
  headers: { 'content-type': 'application/json', ...(who ? { 'x-volunteer-id': who.id, 'x-volunteer-name': who.name } : {}) },
  body: body ? JSON.stringify(body) : undefined,
}).then(async (r) => ({ status: r.status, data: await r.json() }));
const state = (who) => api('GET', '/state', null, who).then((r) => r.data);

async function axe(page, label) {
  await page.addScriptTag({ content: AXE });
  const res = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
    return r.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  });
  assert.deepEqual(res, [], `axe violations on ${label}:\n${res.join('\n')}`);
}
async function shot(page, file) {
  if (!SHOTS) return;
  const vp = page.viewportSize();
  const h = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: vp.width, height: Math.min(Math.max(vp.height, h), 6000) });
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SHOTS, file) });
  await page.setViewportSize(vp);
}

// -------------------------------------------------------------------- tests
test('onboarding validates the name, saves identity and opens the overview', async () => {
  const { page, ctx, errors } = await open();
  await page.getByRole('heading', { name: /Get donated winter wear/ }).waitFor();
  await assert.doesNotReject(page.getByText('Items still needed').waitFor());
  await shot(page, 'onboarding-1440.png');
  await axe(page, 'onboarding');

  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('alert').filter({ hasText: 'at least 2' }).waitFor();
  const input = page.getByLabel('Your first name');
  assert.equal(await input.getAttribute('aria-invalid'), 'true');

  await input.fill('Asha');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('heading', { level: 1, name: 'Tonight’s operations' }).waitFor();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('blanketrun.volunteer')));
  assert.equal(saved.name, 'Asha');
  assert.match(saved.id, /^v-/);

  await page.reload();
  await page.getByRole('heading', { level: 1, name: 'Tonight’s operations' }).waitFor();
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('every route renders without errors and passes axe (light, dark; desktop, mobile)', async () => {
  for (const [width, colorScheme] of [[1440, 'light'], [1440, 'dark'], [375, 'light'], [375, 'dark']]) {
    const { page, ctx, errors } = await open({ width, height: 812, name: 'Axe', colorScheme, coordinator: { name: 'AxeAdmin', role: 'admin' } });
    for (const r of ROUTES) {
      await go(page, r);
      await page.waitForTimeout(150);
      await axe(page, `${r} @${width} ${colorScheme}`);
    }
    assert.deepEqual(errors, [], `console errors @${width} ${colorScheme}`);
    await ctx.close();
  }
});

test('claim from the needs board → run card with live lease countdown → release', async () => {
  const { page, ctx } = await open({ name: 'Ravi' });
  await go(page, '/needs');
  const first = page.locator('.need-item').first();
  await first.getByRole('button', { name: 'Find stock' }).click();
  const claimBtn = first.locator('.match').first().getByRole('button', { name: /^Claim / });
  await claimBtn.waitFor();
  await claimBtn.click();
  await page.locator('.toast').filter({ hasText: /^Claimed/ }).first().waitFor();

  // Nav badge reflects the server's myRuns.
  await page.locator('.nav-count').filter({ hasText: '1' }).waitFor();

  await go(page, '/runs');
  const timer = page.getByRole('timer');
  await timer.waitFor();
  const t1 = await timer.textContent();
  assert.match(t1, /^1:2\d:\d\d$|^1:29:\d\d$|^\d{1,2}:\d\d$/);
  await page.waitForTimeout(2100);
  assert.notEqual(await timer.textContent(), t1, 'countdown ticks');
  await shot(page, 'runs-claimed-1440.png');

  await page.getByRole('button', { name: /release/i }).click();
  await page.getByText('No active runs').waitFor();
  await ctx.close();
});

test('double-tap on Claim sends one request', async () => {
  const { page, ctx } = await open({ name: 'Tapper' });
  let claims = 0;
  page.on('request', (r) => r.method() === 'POST' && r.url().endsWith('/claim') && claims++);
  await go(page, '/needs');
  const first = page.locator('.need-item').first();
  await first.getByRole('button', { name: 'Find stock' }).click();
  const btn = first.locator('.match').first().getByRole('button', { name: /^Claim / });
  await btn.waitFor();
  await btn.evaluate((b) => { b.click(); b.click(); b.click(); });
  await page.locator('.toast').filter({ hasText: /^Claimed/ }).first().waitFor();
  assert.equal(claims, 1);
  await go(page, '/runs');
  await page.getByRole('button', { name: /release/i }).click();
  await page.getByText('No active runs').waitFor();
  await ctx.close();
});

test('losing a race opens the conflict dialog with alternatives; Esc returns focus; alternative claim works', async () => {
  const { page, ctx } = await open({ name: 'Bela' });
  const rival = { id: `v-e2e-rival-${Date.now()}`, name: 'Rival' };
  await go(page, '/needs');
  const first = page.locator('.need-item').first();
  await first.getByRole('button', { name: 'Find stock' }).click();
  const match = first.locator('.match').first();
  await match.waitFor();

  // Hold back /state for a moment so the list on screen is the stale one.
  await page.route('**/api/state', async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue().catch(() => {}); });
  const label = await match.getByRole('button').getAttribute('aria-label');
  const s = await state();
  const pointName = label.split(' at ')[1].split(' for ')[0];
  const qty = Number(label.match(/^Claim (\d+)/)[1]);
  const bundle = s.bundles.find((b) => b.status === 'AVAILABLE' && b.qty === qty && s.points.find((p) => p.id === b.pointId)?.name === pointName);
  assert.ok(bundle, 'found the bundle on screen');
  const r = await api('POST', `/bundles/${bundle.id}/claim`, { claimId: 'rival-1' }, rival);
  assert.equal(r.status, 200);

  const claimBtn = match.getByRole('button');
  await claimBtn.click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  await dialog.getByText(/Rival/).first().waitFor();
  await page.unroute('**/api/state');
  await shot(page, 'conflict-1440.png');
  await axe(page, 'conflict dialog');

  // Focus is inside the dialog; Esc closes and returns focus to the opener.
  assert.ok(await page.evaluate(() => document.activeElement.closest('dialog') !== null));
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  // <dialog> fires 'close' as a task after it hides; focus is restored there.
  // The opener gets focus back; if live data has since removed it from the list
  // (the rival's bundle drops out of the matches), focus lands on <main>.
  await page.waitForFunction((l) => {
    const a = document.activeElement;
    const opener = [...document.querySelectorAll('button[aria-label]')].find((b) => b.getAttribute('aria-label') === l);
    return opener ? a === opener : a?.id === 'main';
  }, label, { timeout: 2000 });

  // Lose again and take an alternative.
  // The list has refreshed by now, so this button may be a different bundle
  // (the claim succeeds) or still the taken one (the dialog opens again).
  // Wait for whichever outcome the server gives rather than sampling.
  await claimBtn.click().catch(() => {});
  const claimed = page.locator('.toast').filter({ hasText: /^Claimed/ }).first();
  const outcome = await Promise.race([
    dialog.waitFor().then(() => 'dialog'),
    claimed.waitFor().then(() => 'claimed'),
  ]);
  if (outcome === 'dialog') {
    const alt = dialog.getByRole('button', { name: /Claim this/ }).first();
    await alt.click();
    await claimed.waitFor();
    await dialog.waitFor({ state: 'hidden' });
  }
  const mine = (await page.evaluate(() => JSON.parse(localStorage.getItem('blanketrun.volunteer'))));
  const after = await state(mine);
  assert.equal(after.myRuns.length, 1, 'holds exactly one bundle');
  assert.notEqual(after.myRuns[0].id, bundle.id);
  await api('POST', `/bundles/${after.myRuns[0].id}/release`, null, mine);
  await api('POST', `/bundles/${bundle.id}/release`, null, rival);
  await ctx.close();
});

test('shelter lowers a request → driver in transit is offered a reroute → delivers there → history', async () => {
  const { page, ctx } = await open({ name: 'Dev' });
  const me = await page.evaluate(() => JSON.parse(localStorage.getItem('blanketrun.volunteer')));
  const s = await state(me);
  // A need with stock, plus another shelter needing the same item.
  const need = s.needs.find((n) => n.open > 0 && s.needs.some((m) => m.id !== n.id && m.itemType === n.itemType && m.open > 0)
    && s.bundles.some((b) => b.status === 'AVAILABLE' && b.itemType === n.itemType));
  const bundle = s.bundles.find((b) => b.status === 'AVAILABLE' && b.itemType === need.itemType);
  assert.equal((await api('POST', `/bundles/${bundle.id}/claim`, { claimId: `e2e-${Date.now()}`, needId: need.id }, me)).status, 200);
  assert.equal((await api('POST', `/bundles/${bundle.id}/pickup`, null, me)).status, 200);

  await page.evaluate((id) => localStorage.setItem('blanketrun.shelter', id), need.shelterId);
  await page.evaluate((sess) => sessionStorage.setItem('blanketrun.coordinator', JSON.stringify(sess)), devSession({ name: 'Desk', role: 'shelter', ids: [need.shelterId] }));
  await page.reload();
  await page.locator('.kpis').first().waitFor();
  await go(page, '/shelter');
  const shelterName = s.shelters.find((x) => x.id === need.shelterId).name;
  const editor = page.locator('.editor').filter({ hasText: s.itemTypes[need.itemType] }).first();
  const qty = editor.getByRole('textbox', { name: 'Total needed' });
  await qty.fill(String(need.fulfilled));
  await editor.getByText(/offered another shelter/).waitFor();
  await editor.getByRole('button', { name: 'Save' }).click();
  await page.locator('.toast').filter({ hasText: 'Request updated' }).first().waitFor();

  await go(page, '/runs');
  const callout = page.locator('.run .callout-warning');
  await callout.getByText(`${shelterName} changed its request`).waitFor();
  await shot(page, 'runs-reroute-1440.png');
  await callout.getByRole('button', { name: 'Delivered here' }).first().click();
  await page.locator('.toast').filter({ hasText: 'Delivery recorded' }).first().waitFor();
  await page.getByText('No active runs').waitFor();
  await page.getByRole('heading', { name: 'Delivered by you' }).waitFor();
  assert.ok(await page.locator('.rows .row').count() >= 1);

  // Impact shows this volunteer's contribution.
  await go(page, '/impact');
  await page.getByText(/You’ve delivered/).waitFor();
  await ctx.close();
});

test('concurrent shelter edits: the second save gets a conflict and can adopt the latest value', async () => {
  const a = await open({ name: 'CoordA', coordinator: { name: 'CoordA', role: 'admin' } });
  const b = await open({ name: 'CoordB', coordinator: { name: 'CoordB', role: 'admin' } });
  for (const p of [a.page, b.page]) await go(p, '/shelter');
  const edA = a.page.locator('.editor').first();
  const edB = b.page.locator('.editor').first();
  const current = Number(await edA.getByRole('textbox', { name: 'Total needed' }).inputValue());

  await edB.getByRole('textbox', { name: 'Total needed' }).fill(String(current + 7));
  await edA.getByRole('textbox', { name: 'Total needed' }).fill(String(current + 3));
  await edB.getByRole('button', { name: 'Save' }).click();
  await b.page.locator('.toast').filter({ hasText: 'Request updated' }).first().waitFor();

  await edA.getByRole('button', { name: 'Save' }).click();
  const callout = edA.locator('.callout-warning');
  await callout.getByText('Someone else saved this request first').waitFor();
  await callout.getByText(String(current + 7)).first().waitFor();
  await shot(a.page, 'shelter-conflict-1440.png');
  await a.ctx.close();
  await b.ctx.close();
});

test('donation desk validates and logs a bundle that then appears in stock', async () => {
  const { page, ctx } = await open({ name: 'Donor', coordinator: { name: 'Drop', role: 'donation', ids: ['p_rohini'] } });
  await go(page, '/donations');
  // A donation coordinator only sees their own collection point.
  const pointOptions = await page.getByRole('combobox', { name: 'Collection point' }).locator('option').allTextContents();
  assert.deepEqual(pointOptions, ['Rohini Sec-9 School Gate']);
  const before = (await state()).bundles.length;
  await page.getByRole('textbox', { name: 'Quantity' }).fill('0');
  await page.getByRole('button', { name: 'Log bundle' }).click();
  await page.getByRole('alert').filter({ hasText: /At least|Enter/ }).first().waitFor();
  await page.getByRole('textbox', { name: 'Quantity' }).fill('12');
  await page.locator('.choice').filter({ hasText: 'Thermals' }).click();
  await page.getByLabel('Note for volunteers (optional)').fill('Size L');
  await page.getByRole('button', { name: 'Log bundle' }).click();
  await page.getByRole('status').filter({ hasText: /Logged 12/ }).waitFor();
  assert.equal((await state()).bundles.length, before + 1);
  await shot(page, 'donations-1440.png');
  await ctx.close();
});

test('offline keeps the last snapshot, pauses writes, and recovers on reconnect', async () => {
  const { page, ctx } = await open({ name: 'Offline' });
  await go(page, '/needs');
  const rows = await page.locator('.need-item').count();
  await ctx.setOffline(true);
  await page.getByText('You’re offline.').waitFor();
  assert.equal(await page.locator('.need-item').count(), rows, 'last snapshot stays on screen');
  await page.locator('.need-item').first().getByRole('button', { name: 'Find stock' }).click();
  await shot(page, 'offline-1440.png');
  await ctx.setOffline(false);
  await page.getByText('You’re offline.').waitFor({ state: 'hidden' });
  await page.locator('.sync-success').first().waitFor();
  await ctx.close();
});

test('theme switch applies and persists; system follows the OS', async () => {
  const { page, ctx } = await open({ name: 'Theme', colorScheme: 'dark' });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark', 'system → dark');
  await page.getByRole('radio', { name: 'Light' }).first().click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  await page.reload();
  await page.locator('.kpis').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light', 'persisted');
  await page.getByRole('radio', { name: 'Dark' }).first().click();
  await shot(page, 'overview-dark-1440.png');
  await ctx.close();
});

test('responsive navigation: sidebar ≥1024px (collapsible), bottom nav + sheet below', async () => {
  const d = await open({ name: 'Nav' });
  assert.ok(await d.page.locator('.sidebar').isVisible());
  assert.ok(!(await d.page.locator('.bottom-nav').isVisible()));
  await d.page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await d.page.waitForFunction(() => document.querySelector('.sidebar').getBoundingClientRect().width === 60);
  await d.page.getByRole('link', { name: 'Needs' }).first().click();
  await d.page.getByRole('heading', { level: 1, name: 'Needs board' }).waitFor();
  await d.page.getByRole('button', { name: 'Expand sidebar' }).click();
  await d.ctx.close();

  const m = await open({ width: 375, height: 812, name: 'Nav' });
  assert.ok(!(await m.page.locator('.sidebar').isVisible()));
  assert.ok(await m.page.locator('.bottom-nav').isVisible());
  await m.page.getByRole('button', { name: 'More' }).click();
  const sheet = m.page.getByRole('dialog', { name: 'All workspaces' });
  await sheet.waitFor();
  await sheet.getByRole('link', { name: 'Race lab' }).click();
  await m.page.getByRole('heading', { level: 1, name: 'Race lab' }).waitFor();
  await sheet.waitFor({ state: 'hidden' });
  await m.ctx.close();
});

test('keyboard: skip link, tab order reaches nav, identity dialog traps and restores focus', async () => {
  const { page, ctx } = await open({ name: 'Keys' });
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Skip to content');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'main');

  const identity = page.getByRole('button', { name: /Keys/ }).first();
  await identity.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Volunteer on this device' });
  await dialog.waitFor();
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    // The page behind a modal <dialog> is inert: focus is either in the dialog or
    // has left the document for the browser UI, never on content behind it.
    assert.ok(await page.evaluate(() => { const a = document.activeElement; return !a || a === document.body || !!a.closest('dialog'); }), 'focus never reaches content behind the dialog');
  }
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(await identity.evaluate((e) => e === document.activeElement));
  await ctx.close();
});

test('race lab: N simultaneous claims → exactly one accepted, zero double bookings', async () => {
  const { page, ctx } = await open({ name: 'Racer' });
  await go(page, '/race');
  await page.getByRole('button', { name: /Fire 10 claims at once/ }).click();
  await page.getByText('Double bookings').waitFor();
  const stat = (t) => page.locator('.race-stats div').filter({ hasText: t }).locator('dd').textContent();
  assert.equal(await stat('Accepted'), '1');
  assert.equal(await stat('Double bookings'), '0');
  assert.equal(await stat('Rejected (409)'), '9');
  assert.equal(await page.locator('.wf-row').count(), 10);
  await shot(page, 'race-1440.png');
  await page.getByRole('button', { name: /Release and run again/ }).click();
  await page.getByRole('button', { name: /Fire 10 claims/ }).waitFor();
  await ctx.close();
});

test('screens fit every required width without horizontal overflow', async () => {
  for (const width of [320, 375, 390, 768, 1024, 1440, 1920, 2560]) {
    const { page, ctx } = await open({ width, height: 900, name: 'Width', coordinator: { name: 'WidthAdmin', role: 'admin' } });
    for (const r of ROUTES) {
      await go(page, r);
      await page.waitForTimeout(100);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 0, `${r} overflows by ${overflow}px at ${width}px`);
      if (SHOTS && (r === '/' || r === '/needs' || r === '/runs')) await shot(page, `w${width}-${r === '/' ? 'overview' : r.slice(1)}.png`);
    }
    await ctx.close();
  }
});

test('coordinator desks: anonymous visitors get a sign-in panel; dev sign-in unlocks only their shelter; API refuses anonymous writes', async () => {
  const { page, ctx, errors } = await open({ name: 'Visitor' });
  await go(page, '/shelter');
  await page.getByRole('heading', { name: 'Coordinator sign-in' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Total needed' }).count(), 0);
  await axe(page, 'shelter sign-in gate');
  await shot(page, 'shelter-signin-1440.png');

  await page.getByRole('textbox', { name: 'Your name' }).fill('Priya');
  await page.getByRole('combobox', { name: 'Your shelter' }).selectOption('s_pushta');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const pick = page.getByRole('combobox', { name: 'Shelter' });
  await pick.waitFor();
  assert.deepEqual(await pick.locator('option').allTextContents(), ['Yamuna Pushta Family Shelter']);

  // The donation desk is a different role.
  await go(page, '/donations');
  await page.getByRole('heading', { name: 'This desk is for donation coordinators' }).waitFor();

  // Straight to the API: no token → 401; another shelter's need → 403.
  assert.equal((await api('POST', '/needs', { shelterId: 's_pushta', itemType: 'blanket', requested: 3 })).status, 401);
  const tok = devSession({ name: 'Priya', role: 'shelter', ids: ['s_pushta'] }).token;
  const r = await fetch(`${BASE}/api/needs`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Dev ${tok}` }, body: JSON.stringify({ shelterId: 's_kashmere', itemType: 'blanket', requested: 3 }) });
  assert.equal(r.status, 403);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('claim limit: a fourth claim is refused with an explanation, and nothing is booked', async () => {
  const { page, ctx } = await open({ name: 'Hoarder' });
  const me = await page.evaluate(() => JSON.parse(localStorage.getItem('blanketrun.volunteer')));
  const s = await state(me);
  const free = s.bundles.filter((b) => b.status === 'AVAILABLE');
  for (const [i, b] of free.slice(0, 3).entries()) assert.equal((await api('POST', `/bundles/${b.id}/claim`, { claimId: `h-${i}` }, me)).status, 200);

  await go(page, '/needs');
  const first = page.locator('.need-item').first();
  await first.getByRole('button', { name: 'Find stock' }).click();
  const claimBtn = first.locator('.match').first().getByRole('button', { name: /^Claim / });
  await claimBtn.waitFor();
  await claimBtn.click();
  await page.locator('.toast').filter({ hasText: 'You already have 3 active runs' }).first().waitFor();
  await shot(page, 'claim-limit-1440.png');
  assert.equal((await state(me)).myRuns.length, 3);
  for (const b of free.slice(0, 3)) await api('POST', `/bundles/${b.id}/release`, null, me);
  await ctx.close();
});
