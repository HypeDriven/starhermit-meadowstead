// Shared helper for playtest scripts: serves the game, launches the cluster Chrome, and drives the UI
// the way a headless browser can reliably do it (see "Known input quirk" below).
//
// Known input quirk (measured on the cluster's software Chrome, ~58 fps, no console errors): a pointer
// press aimed at a button's accessibility-mirror box is sometimes ignored (Start took 4 presses), while
// keyboard activation (focus the button, press Enter) and play keys (Digit1.., arrows, Enter, KeyW, KeyH,
// Space) always work. So: press() retries until the screen changes, and gameplay should use keys.
// WebGL canvas screenshots may be blank white; snap() logs the accessibility tree as the evidence.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const dir = resolve('.');
function findPlaywright() {
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) for (const n of ['playwright-core', 'playwright']) {
    const p = join(r, 'node_modules', n);
    if (existsSync(p)) return createRequire(join(p, 'x.js'))(p).chromium;
  }
  throw new Error('playwright-core not found');
}
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.ogg': 'audio/ogg', '.wav': 'audio/wav' };

/** opts: { name, viewport:{width,height}, hasTouch?, isMobile? }  ->  helpers */
export async function startGame(opts) {
  const outDir = resolve('out/playtest', opts.name);
  mkdirSync(outDir, { recursive: true });
  const logFile = join(outDir, 'log.txt');
  writeFileSync(logFile, '');
  const t0 = Date.now();
  const log = (s) => { const line = `[${Math.round((Date.now() - t0) / 1000)}s] ${s}`; console.log(line); appendFileSync(logFile, line + '\n'); };
  const server = createServer((req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
    if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
    const parts = path.split('/'), file = join(dir, path);
    if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules', 'out'].includes(parts[0]) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const { launchChrome } = await import(process.env.STARHERMIT_CHROME_HELPER || '/home/albert/games/tools/gpu-chrome.mjs');
  const { browser, gpu, close: closeBrowser } = await launchChrome(findPlaywright());
  log(`chrome on ${gpu}`);
  const ctx = await browser.newContext({ viewport: opts.viewport, hasTouch: !!opts.hasTouch, isMobile: !!opts.isMobile });
  const page = await ctx.newPage();
  await page.route('https://api.starhermit.com/**', (route) => route.fulfill({ status: 503, body: '{}' }));
  page.on('console', (m) => { if (m.type() === 'error') log(`console.error: ${m.text().slice(0, 200)}`); });
  page.on('pageerror', (e) => log(`pageerror: ${e.message.slice(0, 200)}`));
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 }).catch(() => log('runtime never reported running'));
  await page.waitForTimeout(4000);

  let shots = 0;
  const h = {
    page, log, outDir,
    /** The accessibility tree as text (first `n` lines): what a player would see on screen. */
    async tree(n = 60) { return String(await page.locator('body').ariaSnapshot({ timeout: 10000 }).catch((e) => 'no snapshot: ' + e.message.split('\n')[0])).split('\n').slice(0, n).join('\n'); },
    /** Log the tree and save a screenshot (the PNG may be blank for the WebGL canvas). */
    async snap(label) { const n = String(++shots).padStart(2, '0'); await page.screenshot({ path: join(outDir, `${n}.png`) }).catch(() => {}); log(`SNAP ${n} ${label}:\n${await h.tree()}`); },
    async has(name) { return (await page.getByRole('button', { name, exact: true }).count().catch(() => 0)) > 0; },
    async headings() { return (await page.getByRole('heading').allTextContents().catch(() => [])).join(' / '); },
    /** Press a button until `until()` is true (default: the button is gone), up to `tries` times. Returns success. */
    async press(name, { until, tries = 6, regex } = {}) {
      const btn = (regex ? page.getByRole('button', { name: regex }) : page.getByRole('button', { name, exact: true })).first();
      for (let i = 1; i <= tries; i++) {
        await btn.waitFor({ timeout: 60000 }).catch(() => {});
        const b = await btn.boundingBox().catch(() => null);
        if (!b) { if (until && await until()) return true; await page.waitForTimeout(1000); continue; }
        const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
        await page.mouse.move(cx - 30, cy - 10); await page.waitForTimeout(150);
        await page.mouse.move(cx, cy, { steps: 6 }); await page.waitForTimeout(250);
        await page.mouse.down(); await page.waitForTimeout(120); await page.mouse.up();
        await page.waitForTimeout(1500);
        const done = until ? await until() : (await btn.count().catch(() => 0)) === 0;
        if (done) { if (i > 1) log(`press "${name ?? regex}" took ${i} tries`); return true; }
      }
      log(`press "${name ?? regex}" had no effect after ${tries} tries`);
      return false;
    },
    /** Keyboard activation: focus the button, press Enter. Reliable. */
    async activate(name, wait = 2000) {
      const btn = page.getByRole('button', { name, exact: true }).first();
      await btn.waitFor({ timeout: 60000 });
      await btn.focus(); await page.waitForTimeout(250);
      await page.keyboard.down('Enter'); await page.waitForTimeout(150); await page.keyboard.up('Enter');
      await page.waitForTimeout(wait);
    },
    /** A play key (hold 150 ms, then let a few frames pass). */
    async key(code, wait = 600) { await page.keyboard.down(code); await page.waitForTimeout(150); await page.keyboard.up(code); await page.waitForTimeout(wait); },
    /** The HUD/live text lines that matter while playing. */
    async hud() { return (await h.tree(200)).split('\n').filter((l) => /Time \d|Score|Objective|Orders|Inventory|Plot \d|Empty plot|Tool selected|Barn|Hen|Cow|Sheep|Coats|→|×/.test(l)).slice(0, 30).join('\n'); },
    async close() { await closeBrowser(); server.close(); },
  };
  return h;
}
