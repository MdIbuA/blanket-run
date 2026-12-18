// Web Vitals for signed-in screens: LCP + CLS via PerformanceObserver and
// interaction latency via the Event Timing API, under 4x CPU throttling and a
// Fast-3G-like network (CDP). Served gzipped from the local static server.
import { chromium } from 'playwright';
const URL = 'http://localhost:4173';
const b = await chromium.launch();
const out = [];
for (const [label, vp] of [['mobile 390', { width: 390, height: 844 }], ['desktop 1440', { width: 1440, height: 900 }]]) {
  const ctx = await b.newContext({ viewport: vp });
  await ctx.addInitScript(() => {
    localStorage.setItem('blanketrun.volunteer', JSON.stringify({ id: 'v-vitals', name: 'Vitals' }));
    window.__v = { lcp: 0, cls: 0, inp: [] };
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__v.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__v.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.interactionId) window.__v.inp.push(e.duration); }).observe({ type: 'event', buffered: true, durationThreshold: 16 });
  });
  const p = await ctx.newPage();
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
  for (const route of ['/', '/needs']) {
    await p.goto(`${URL}/#${route}`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(1500);
    if (route === '/needs') {
      await p.locator('.need-item').first().getByRole('button', { name: 'Find stock' }).click();
      await p.locator('.match').first().waitFor();
      await p.getByRole('searchbox').fill('shelter');
      await p.getByRole('radio', { name: 'Critical' }).click();
      await p.waitForTimeout(500);
    }
    const v = await p.evaluate(() => window.__v);
    out.push({ screen: `${route} @ ${label}`, LCP_ms: Math.round(v.lcp), CLS: +v.cls.toFixed(3), worst_interaction_ms: v.inp.length ? Math.max(...v.inp) : null });
    await p.evaluate(() => { window.__v = { lcp: 0, cls: 0, inp: [] }; });
  }
  await ctx.close();
}
console.table(out);
await b.close();
