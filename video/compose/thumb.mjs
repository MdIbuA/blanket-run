// Renders thumb.html to a 1280x720 JPEG (rendered at 2x, then downscaled by ffmpeg in build.sh).
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(path.resolve(here, '../../frontend/package.json'))('playwright');
const srv = http.createServer((q, r) => { const p = path.join(here, decodeURIComponent(q.url)); if (!fs.existsSync(p)) { r.writeHead(404); return r.end(); } r.end(fs.readFileSync(p)); }).listen(0);
const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
await pg.goto(`http://127.0.0.1:${srv.address().port}/thumb.html`); await pg.waitForFunction(() => window.done); await pg.evaluate(() => document.fonts.ready);
await pg.waitForTimeout(300); await pg.screenshot({ path: process.argv[2] }); await b.close(); srv.close();
