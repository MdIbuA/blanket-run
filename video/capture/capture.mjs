// Captures real Blanket Run screens for the demo video.
//
// Runs the local server (the same Lambda handler as production, on DynamoDB
// Local, seeded), drives the production build in Chromium exactly as a user
// would, and saves 3840x2160 stills (1920x1080 CSS px at 2x) plus the CSS-px
// boxes of the elements the edit zooms into or points at.
//
//   (cd frontend && npm run build) && node video/capture/capture.mjs <outdir>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const require = createRequire(path.join(root, 'frontend/package.json'));
const { chromium } = require('playwright');
const OUT = path.resolve(process.argv[2] || path.join(here, 'shots'));
const PORT = 3711;
const BASE = `http://127.0.0.1:${PORT}`;
fs.mkdirSync(OUT, { recursive: true });
const meta = {};
const log = (...a) => console.log('[capture]', ...a);

function devSession({ name, role, ids = [] }) {
  const group = { admin: 'admins', shelter: 'shelter-coordinators', donation: 'donation-coordinators' }[role];
  const claims = {
    sub: `dev-${name.toLowerCase().replace(/\W/g, '')}`, name, token_use: 'id', 'cognito:groups': `[${group}]`,
    ...(role === 'shelter' ? { 'custom:shelter_ids': ids.join(',') } : {}),
    ...(role === 'donation' ? { 'custom:point_ids': ids.join(',') } : {}),
  };
  return { mode: 'dev', token: Buffer.from(JSON.stringify(claims)).toString('base64url'), claims, exp: Date.now() + 3600e3 };
}
const api = (method, p, body, who) => fetch(`${BASE}/api${p}`, {
  method,
  headers: { 'content-type': 'application/json', ...(who ? { 'x-volunteer-id': who.id, 'x-volunteer-name': who.name } : {}) },
  body: body ? JSON.stringify(body) : undefined,
}).then(async (r) => ({ status: r.status, data: await r.json() }));

const server = spawn(process.execPath, ['src/local.js'], {
  cwd: path.join(root, 'backend'),
  env: { ...process.env, PORT: String(PORT), DDB_PORT: String(PORT + 1000), STATIC_DIR: path.join(root, 'frontend/dist'), RATE_IP_PER_MIN: '5000' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('server did not start')), 90000);
  server.stdout.on('data', (d) => d.toString().includes('http://') && (clearTimeout(t), res()));
});
const browser = await chromium.launch();

async function open({ name, id, coordinator, shelter, point }) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2, colorScheme: 'dark' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => log('pageerror', name, e.message));
  await page.goto(BASE);
  const who = { id, name };
  await page.evaluate(({ who, sess, shelter, point }) => {
    localStorage.setItem('blanketrun.volunteer', JSON.stringify(who));
    if (sess) sessionStorage.setItem('blanketrun.coordinator', JSON.stringify(sess));
    if (shelter) localStorage.setItem('blanketrun.shelter', shelter);
    if (point) localStorage.setItem('blanketrun.point', point);
  }, { who, sess: coordinator ? devSession(coordinator) : null, shelter, point });
  await page.reload();
  await page.locator('.kpis').first().waitFor();
  return { ctx, page, who };
}
const go = async (page, route) => {
  await page.evaluate((r) => (location.hash = r), route);
  await page.locator('.page-title').first().waitFor();
  await page.waitForTimeout(600);
};
async function boxes(page, named) {
  const out = {};
  for (const [k, loc] of Object.entries(named)) {
    const b = await loc.boundingBox().catch(() => null);
    if (b) out[k] = { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
  }
  return out;
}
async function shot(page, name, named = {}, settle = 450) {
  await page.waitForTimeout(settle);
  await page.mouse.move(1919, 1079); // no hover states in the still; the edit draws its own cursor
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  meta[name] = await boxes(page, named);
  log('shot', name, Object.keys(meta[name]).join(','));
}
const toast = (page, re) => page.locator('.toast').filter({ hasText: re }).first();
const needItem = (page, shelterName, itemRe) => page.locator('.need-item').filter({ hasText: shelterName }).filter({ hasText: itemRe }).first();

try {
  const priya = await open({ name: 'Priya', id: 'v-priya-demo' });
  const rohan = await open({ name: 'Rohan', id: 'v-rohan-demo' });
  const ringDesk = await open({ name: 'Anita', id: 'v-anita-desk', coordinator: { name: 'Anita', role: 'shelter', ids: ['s_ringroad'] }, shelter: 's_ringroad' });
  const donDesk = await open({ name: 'Farhan', id: 'v-farhan-desk', coordinator: { name: 'Farhan', role: 'donation', ids: ['p_mayurvihar'] }, point: 'p_mayurvihar' });
  const kgDesk = await open({ name: 'Suresh', id: 'v-suresh-desk', coordinator: { name: 'Suresh', role: 'shelter', ids: ['s_kashmere'] }, shelter: 's_kashmere' });

  // 1. Overview
  await shot(priya.page, 'a01_overview', { kpis: priya.page.locator('.kpis').first(), title: priya.page.locator('.page-title').first() }, 900);

  // 2. Shelter desk posts a request: 40 blankets, critical
  const sd = ringDesk.page;
  await go(sd, '/shelter');
  const form = sd.locator('form.new-need');
  await form.scrollIntoViewIfNeeded();
  await shot(sd, 'a02_shelter_desk', { form, kpis: sd.locator('.kpis').first(), badge: sd.locator('.coord-badge').first() });
  await form.getByRole('combobox', { name: 'Item' }).selectOption('blanket');
  await form.getByRole('textbox', { name: 'How many' }).fill('40');
  await form.getByRole('combobox', { name: 'Urgency' }).selectOption('critical');
  await shot(sd, 'a03_shelter_filled', { form, post: form.getByRole('button', { name: 'Post request' }), qty: form.getByRole('textbox', { name: 'How many' }), urgency: form.getByRole('combobox', { name: 'Urgency' }) });
  await form.getByRole('button', { name: 'Post request' }).click();
  await toast(sd, /.+/).waitFor();
  const newEditor = sd.locator('.editor').filter({ hasText: 'Blankets' }).first();
  await shot(sd, 'a04_shelter_posted', { toast: sd.locator('.toast').first(), editor: newEditor, editors: sd.locator('ul.editors') }, 300);

  // 3. Donation desk logs a bundle
  const dd = donDesk.page;
  await go(dd, '/donations');
  await dd.locator('label.choice').filter({ hasText: 'Blankets' }).click();
  await dd.getByRole('textbox', { name: 'Quantity' }).fill('24');
  await dd.getByRole('textbox', { name: /Note for volunteers/ }).fill('Washed, double-bed size');
  const logBtn = dd.getByRole('button', { name: 'Log bundle' });
  await shot(dd, 'a05_donation_filled', { form: dd.locator('form').first(), log: logBtn, qty: dd.getByRole('textbox', { name: 'Quantity' }) });
  await logBtn.click();
  await dd.getByRole('status').filter({ hasText: /Logged 24/ }).first().waitFor();
  await shot(dd, 'a06_donation_logged', { toast: dd.getByRole('status').filter({ hasText: /Logged 24/ }).first(), form: dd.locator('form').first() }, 300);

  // 4. Needs board: urgent first, matching stock nearest first (Priya)
  const pp = priya.page;
  await go(pp, '/needs');
  await pp.waitForTimeout(4500); // next poll shows the new request and bundle
  await shot(pp, 'a07_needs', { list: pp.locator('.need-item').first().locator('xpath=..'), first: pp.locator('.need-item').first(), title: pp.locator('.page-title').first() });
  const kg = needItem(pp, 'Kashmere Gate', /Blanket/);
  await kg.scrollIntoViewIfNeeded();
  await kg.getByRole('button', { name: 'Find stock' }).click();
  await kg.locator('.match').first().waitFor();
  await kg.scrollIntoViewIfNeeded();
  const claim30 = kg.locator('.match').filter({ has: pp.getByRole('button', { name: /^Claim 30 / }) }).first();
  await shot(pp, 'a08_matches', { need: kg, matches: kg.locator('.match').first().locator('xpath=..'), claim: claim30.getByRole('button') });
  await claim30.getByRole('button').click();
  await toast(pp, /^Claimed/).waitFor();
  await shot(pp, 'a09_claimed', { toast: toast(pp, /^Claimed/), need: kg }, 250);
  await go(pp, '/runs');
  await pp.getByRole('timer').first().waitFor();
  await shot(pp, 'a10_run_lease', { run: pp.locator('.run').first(), timer: pp.getByRole('timer').first(), pickup: pp.getByRole('button', { name: /picked it up/ }).first() });

  // 5. The race: Priya and Rohan click the same bundle at the same moment.
  const rp = rohan.page;
  let won = null;
  for (let attempt = 0; attempt < 8 && won !== 'priya'; attempt++) {
    for (const p of [pp, rp]) { await go(p, '/needs'); }
    await Promise.all([pp, rp].map((p) => p.waitForTimeout(4200)));
    const target = (p) => needItem(p, 'Sarai Kale Khan', /Blanket/);
    for (const p of [pp, rp]) {
      await target(p).scrollIntoViewIfNeeded();
      await target(p).getByRole('button', { name: 'Find stock' }).click();
      await target(p).locator('.match').first().waitFor();
      await target(p).scrollIntoViewIfNeeded();
    }
    const btnP = target(pp).locator('.match').first().getByRole('button');
    const btnR = target(rp).locator('.match').first().getByRole('button');
    const [lp, lr] = [await btnP.getAttribute('aria-label'), await btnR.getAttribute('aria-label')];
    if (lp !== lr) { log('race targets differ, retrying', lp, lr); continue; }
    await shot(pp, 'a11_race_priya_before', { need: target(pp), claim: btnP }, 200);
    await shot(rp, 'a11_race_rohan_before', { need: target(rp), claim: btnR }, 0);
    await Promise.all([btnP.click(), btnR.click()]);
    const outcome = async (p) => Promise.race([
      toast(p, /^Claimed/).waitFor({ timeout: 8000 }).then(() => 'won'),
      p.getByRole('dialog').waitFor({ timeout: 8000 }).then(() => 'lost'),
    ]);
    const [op, or] = await Promise.all([outcome(pp), outcome(rp)]);
    log('race attempt', attempt, 'priya', op, 'rohan', or, lp);
    meta.race = meta.race || [];
    meta.race.push({ attempt, label: lp, priya: op, rohan: or });
    if (op === 'won' && or === 'lost') {
      won = 'priya';
      await shot(pp, 'a12_race_priya_won', { toast: toast(pp, /^Claimed/), need: target(pp) }, 150);
      const dlg = rp.getByRole('dialog');
      await shot(rp, 'a12_race_rohan_lost', { dialog: dlg, alt: dlg.getByRole('button', { name: /Claim this/ }).first() }, 300);
      await dlg.getByRole('button', { name: /Claim this/ }).first().click();
      await toast(rp, /^Claimed/).waitFor();
      await shot(rp, 'a13_rohan_alt_claimed', { toast: toast(rp, /^Claimed/) }, 200);
    } else {
      // Undo whatever happened and race again on fresh state.
      for (const who of [priya.who, rohan.who]) {
        const s = (await api('GET', '/state', null, who)).data;
        for (const b of s.myRuns) if (b.status === 'CLAIMED' && b.qty !== 30) await api('POST', `/bundles/${b.id}/release`, null, who);
      }
      for (const p of [pp, rp]) { if (await p.getByRole('dialog').isVisible().catch(() => false)) await p.keyboard.press('Escape'); }
    }
  }
  if (won !== 'priya') throw new Error('could not get the race outcome for the script');
  // Keep the run list to the 30-blanket run for the reroute beat.
  for (const who of [priya.who, rohan.who]) {
    const s = (await api('GET', '/state', null, who)).data;
    for (const b of s.myRuns) if (!(who === priya.who && b.qty === 30 && b.pointId === 'p_karolbagh')) await api('POST', `/bundles/${b.id}/release`, null, who);
  }

  // 6. Reroute: Priya picks up, Kashmere Gate lowers its blanket request.
  await go(pp, '/runs');
  await pp.getByRole('button', { name: /picked it up/ }).first().click();
  await toast(pp, /.+/).waitFor();
  await pp.waitForTimeout(800);
  await shot(pp, 'a14_picked_up', { run: pp.locator('.run').first() });
  const kd = kgDesk.page;
  await go(kd, '/shelter');
  await kd.waitForTimeout(4200);
  const ed = kd.locator('.editor').filter({ hasText: 'Blankets' }).first();
  await ed.scrollIntoViewIfNeeded();
  const s0 = (await api('GET', '/state', null, priya.who)).data;
  const need = s0.needs.find((n) => n.id === 'n_k_blanket');
  await ed.getByRole('textbox', { name: 'Total needed' }).fill(String(need.fulfilled));
  await ed.getByText(/offered another shelter/).waitFor();
  await shot(kd, 'a15_kg_lowered', { editor: ed, qty: ed.getByRole('textbox', { name: 'Total needed' }), save: ed.getByRole('button', { name: 'Save' }), warn: ed.getByText(/offered another shelter/) });
  await ed.getByRole('button', { name: 'Save' }).click();
  await toast(kd, 'Request updated').waitFor();
  await shot(kd, 'a16_kg_saved', { toast: toast(kd, 'Request updated'), editor: ed }, 200);
  const callout = pp.locator('.run .callout-warning');
  await callout.waitFor({ timeout: 15000 });
  await shot(pp, 'a17_reroute', { callout, run: pp.locator('.run').first(), deliver: callout.getByRole('button', { name: 'Delivered here' }).first() });
  await callout.getByRole('button', { name: 'Delivered here' }).first().click();
  await toast(pp, 'Delivery recorded').waitFor();
  await shot(pp, 'a18_delivered', { toast: toast(pp, 'Delivery recorded'), history: pp.getByRole('heading', { name: 'Delivered by you' }) }, 400);
  await go(pp, '/impact');
  await pp.waitForTimeout(800);
  await shot(pp, 'a19_impact', { kpis: pp.locator('.kpis').first(), you: pp.getByText(/You’ve delivered/).first() });

  // 7. Race lab: 20 simultaneous claims
  await go(pp, '/race');
  await pp.getByRole('textbox', { name: 'Simultaneous volunteers' }).fill('20');
  const fire = pp.getByRole('button', { name: /Fire 20 claims at once/ });
  await fire.waitFor();
  await shot(pp, 'a20_racelab', { fire, form: fire.locator('xpath=ancestor::*[contains(@class,"card")][1]') });
  await fire.click();
  await pp.getByRole('button', { name: /Release and run again/ }).waitFor({ timeout: 20000 });
  await pp.waitForTimeout(1500);
  const resultText = await pp.locator('main').innerText();
  meta.raceLabText = resultText.slice(0, 1500);
  await shot(pp, 'a21_racelab_result', { waterfall: pp.locator('.waterfall'), kpis: pp.locator('.kpis').first() }, 300);

  // 8. Back to the overview for the close
  await go(pp, '/');
  await shot(pp, 'a22_overview_after', { kpis: pp.locator('.kpis').first() }, 900);
  const finalState = (await api('GET', '/state', null, priya.who)).data;
  meta.finalStats = finalState.stats ?? null;
} finally {
  fs.writeFileSync(path.join(OUT, 'boxes.json'), JSON.stringify(meta, null, 1));
  await browser.close();
  server.kill();
}
log('done', OUT);
