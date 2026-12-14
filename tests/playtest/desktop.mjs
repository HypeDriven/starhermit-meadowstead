// Desktop playtest (competitive player): keys for play, activate() for buttons. Output: out/playtest/desktop/
import { startGame } from './lib.mjs';

const g = await startGame({ name: 'desktop', viewport: { width: 1440, height: 900 } });
const { page, log } = g;
const T0 = Date.now();

async function enterMode(mode) {
  if (await g.has('Continue')) await g.activate('Continue', 3000);
  await g.activate('▶ Play', 3000);
  await g.snap('modes');
  await g.activate(mode, 3000);
  await g.snap('setup ' + mode);
  await g.activate('Start', 3000);
  await page.getByText(/Time \d+\/\d+/).first().waitFor({ timeout: 90000 }).catch(() => log('no HUD in 90s'));
  await g.snap('started ' + mode);
  await page.evaluate(() => document.activeElement && document.activeElement.blur()).catch(() => {});
  await page.mouse.click(720, 450); await page.waitForTimeout(500);
}

async function enabledBtn(re) {
  const l = page.getByRole('button', { name: re });
  const c = await l.count().catch(() => 0);
  for (let i = 0; i < c; i++) if (await l.nth(i).isEnabled().catch(() => false)) return l.nth(i);
  return null;
}
async function activateLoc(loc) {
  await loc.focus(); await page.waitForTimeout(450);
  await page.keyboard.down('Enter'); await page.waitForTimeout(250); await page.keyboard.up('Enter');
  await page.waitForTimeout(900);
}

async function play(label, budgetMs, barn) {
  const end = Date.now() + budgetMs;
  let lastLog = '', seenNoTime = 0, everTime = false, step = 0, planted = 0, lastTool = '';
  let stuck = 0;
  while (Date.now() < end) {
    step++;
    if (/^plant/.test(lastLog)) { if (++stuck > 60) { log(label + ': STUCK planting, abort'); return false; } } else stuck = 0;
    const t = await g.tree(250);
    if (/heading "Results"/.test(t)) { log(label + ': time is up'); return true; }
    const time = (t.match(/Time (\d+)\/(\d+)/) || []).slice(1).join('/');
    if (time) everTime = true;
    if (!time) {
      seenNoTime++;
      if (seenNoTime > 6 && everTime) { log(`${label}: no Time in HUD -> likely ended`); await g.snap(label + ' END'); return true; }
    }
    if (step % 2 === 1) log(`${label} step ${step} t=${time}\n${await g.hud()}`);
    let b;
    { const l = page.getByRole('button', { name: /Collect .* from/ }); const c = await l.count().catch(() => 0); let did = 0;
      for (let i = 0; i < c; i++) { const x = l.nth(i); if (await x.isEnabled().catch(() => false)) { log(`collect @${time}: ${await x.getAttribute('aria-label').catch(() => '')}`); await activateLoc(x); did++; } }
      if (did) continue; }
    if ((b = await enabledBtn(/^Fulfill order/))) { log(`fulfill @${time}`); await activateLoc(b); await g.snap(label + ' after fulfill'); continue; }
    if (step % 3 === 0 && (b = await enabledBtn(/^Craft /))) { log(`craft @${time}`); await activateLoc(b); continue; }
    const lines = t.split('\n');
    const plots = lines.map((x) => x.match(/button "(?:Plot (\d+): ([^"]*)|Empty plot (\d+))(, selected)?"/)).filter(Boolean)
      .map((m) => ({ n: +(m[1] || m[3]), what: m[2] || 'empty', sel: !!m[4] }));
    const sel = (plots.find((p) => p.sel) || { n: 1 }).n;
    const use = async (k, n, what) => {
      lastLog = what;
      if (lastTool !== k) { await g.key(k, 250); lastTool = k; }
      const pb = page.getByRole('button', { name: new RegExp('^(Plot|Empty plot) ' + n + '\\b') }).first();
      await activateLoc(pb); log(`${what} plot ${n} @${time}`);
    };
    if (barn) { let did = 0; for (const re of [/Feed Cow/, /Feed Sheep/, /Feed Hen/]) { const x = await enabledBtn(re); if (x) { log(`feed @${time}: ${await x.getAttribute('aria-label').catch(() => '')}`); await activateLoc(x); did++; } } if (did) continue; }
    const ready = plots.find((p) => /ready to harvest/.test(p.what));
    if (ready) { await use('KeyH', ready.n, 'harvest'); continue; }
        const thirsty = plots.find((p) => /needs water/.test(p.what));
    if (thirsty) { await use('KeyW', thirsty.n, 'water'); continue; }
    const empty = plots.find((p) => p.what === 'empty');
    if (empty && true) { planted++; const tk = +(time.split('/')[0] || 0); const season = Math.floor(tk / 15) % 3; // 0 spring 1 summer 2 autumn
      const pool = season === 0 ? ['Digit1','Digit2','Digit1','Digit2'] : season === 1 ? ['Digit2','Digit3','Digit2','Digit3'] : ['Digit1','Digit3','Digit1','Digit3'];
      await use(pool[planted % pool.length], empty.n, 'plant s' + season); continue; }
    await g.key('Space', 400); log(`wait @${time}`);
  }
  log(`${label}: budget ended`);
  return false;
}

async function results(label) {
  for (let i = 0; i < 20 && !/heading "Results"/.test(await g.tree(250)); i++) await page.waitForTimeout(500);
  await page.waitForTimeout(2500);
  log(label + ' RESULTS full tree:\n' + await g.tree(200));
  await g.snap(label + ' results');
}
async function home() {
  await g.press('Home', { until: async () => g.has('▶ Play'), tries: 3 }); await page.waitForTimeout(2000); await g.snap('after Home');
}
async function modeByRe(re, label) {
  if (await g.has('Continue')) await g.activate('Continue', 3000);
  await g.activate('▶ Play', 3000);
  await g.activate(re, 0); await page.waitForTimeout(2500);
  await g.snap('setup ' + label);
  await g.activate('Start', 3000);
  await page.getByText(/Time \d+\/\d+/).first().waitFor({ timeout: 90000 }).catch(() => log('no HUD in 90s'));
  await g.snap('started ' + label);
  await page.evaluate(() => document.activeElement && document.activeElement.blur()).catch(() => {});
  await page.mouse.click(720, 450); await page.waitForTimeout(500);
}
try {
  await enterMode('Practice');
  await play('practice', 16 * 60000, true);
  await results('practice');
} catch (e) { log('SCRIPT ERROR ' + e.message); await g.snap('error'); }
await g.close();
process.exit(0);
