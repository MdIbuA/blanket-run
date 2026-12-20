// Renders compose/index.html frame by frame and pipes JPEG frames into ffmpeg.
//
//   node render.mjs --out part.mp4 [--from 0] [--to <sec>] [--fps 30] [--scale 2] [--stills t1,t2,...]
// --stills writes PNGs for the given times instead of a video (for review).
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.resolve(here, '../../frontend/package.json'));
const { chromium } = require('playwright');
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith('--') ? a.concat([[v.slice(2), arr[i + 1]]]) : a), []));
const fps = Number(args.fps || 30), scale = Number(args.scale || 2);

// tiny static server (file:// blocks fetch of timeline.json)
const types = { '.html': 'text/html', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.js': 'text/javascript' };
const srv = http.createServer((req, res) => {
  const p = path.join(here, decodeURIComponent(req.url.split('?')[0]) === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
  if (!p.startsWith(here) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
}).listen(0);
const port = srv.address().port;

const browser = await chromium.launch({ args: ['--disable-gpu-vsync', '--force-color-profile=srgb'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: scale });
page.on('pageerror', (e) => { console.error('pageerror', e.message); process.exitCode = 2; });
page.on('console', (m) => m.type() === 'error' && console.error('console', m.text()));
await page.goto(`http://127.0.0.1:${port}/`);
await page.evaluate(() => window.ready);
const total = await page.evaluate(() => window.TL ? 0 : 0) || JSON.parse(fs.readFileSync(path.join(here, 'timeline.json'))).total;

if (args.cues) {
  for (let t = 0; t < total; t += 0.25) await page.evaluate((t) => window.renderAt(t), t);
  fs.writeFileSync(args.cues, JSON.stringify(await page.evaluate(() => window.cues()), null, 1));
} else if (args.stills) {
  const outDir = args.out || path.join(here, 'stills'); fs.mkdirSync(outDir, { recursive: true });
  for (const ts of args.stills.split(',').map(Number)) {
    await page.evaluate((t) => window.renderAt(t), ts);
    await page.screenshot({ path: path.join(outDir, `t${ts.toFixed(2).padStart(7, '0')}.png`) });
  }
} else {
  const from = Number(args.from || 0), to = Math.min(Number(args.to || total), total);
  const f0 = Math.round(from * fps), f1 = Math.round(to * fps);
  const ff = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
    '-c:v', 'libx264', '-preset', args.preset || 'medium', '-crf', args.crf || '14', '-pix_fmt', 'yuv420p', '-tune', 'film',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', args.out], { stdio: ['pipe', 'inherit', 'inherit'] });
  const t0 = Date.now();
  for (let f = f0; f < f1; f++) {
    await page.evaluate((t) => window.renderAt(t), f / fps);
    const buf = await page.screenshot({ type: 'jpeg', quality: 95 });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    if ((f - f0) % 150 === 0) console.log(`[render ${path.basename(args.out)}] ${f - f0}/${f1 - f0} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  }
  ff.stdin.end(); await new Promise((r) => ff.on('close', r));
}
await browser.close(); srv.close();
