import { startGame } from './lib.mjs';
const g = await startGame({ name: 'phone', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
const { page, log } = g;
const labels = async () => page.getByRole('button', { name: /^(Empty plot|Plot) \d/ }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent));
const hudWait = () => page.getByText(/Time \d+\/\d+/).first().waitFor({ timeout: 90000 }).then(() => true).catch(() => { log('HUD never appeared'); return false; });
const ended = async () => /Results|Stage cleared|Time.?s up|Stage complete|Tutorial complete|Play again|Defeat|Victory/i.test(await g.tree(250));
const act = async (re) => { const b = page.getByRole('button', { name: re }).first(); if (!(await b.count())) return false; await b.focus(); await page.waitForTimeout(150); await g.key('Enter', 500); return true; };
const fulfill = async () => {
  const bs = page.getByRole('button', { name: /Fulfill order/ }); const c = await bs.count();
  for (let i = 0; i < c; i++) if (await bs.nth(i).isEnabled().catch(() => false)) { await bs.nth(i).focus(); await g.key('Enter', 900); log('FULFILLED ' + i); return true; }
  return false;
};
let seed = 'Digit1';
async function play(label, n, { idle = false, barn = false } = {}) {
  for (let i = 0; i < n; i++) {
    if (await ended()) { log(label + ' ENDED at ' + i); return true; }
    if (await g.has('Continue') && label !== 'learn') { await g.snap('CONTINUE SCREEN ' + label); log('CONT TREE\n' + await g.tree(250)); return true; }
    if (i % 8 === 0) { await g.snap(`${label} ${i}`); log('HUD\n' + await g.hud()); }
    if (idle) { await g.key('Space', 1500); continue; }
    if (i % 5 === 4) {
      await g.activate('Open objective and orders panel', 800).catch(() => {});
      if (i % 10 === 4) await g.snap('orders drawer ' + i);
      if (await fulfill() && label === 'journey' && await (async () => { const t = await g.tree(250); return /Orders 2\/2|\(2\/2\)/.test(t) || !/Time \d/.test(t); })()) { let last = ''; for (let w = 0; w < 100; w++) { const t = await g.tree(250); const k = t.replace(/Time \d+\/\d+/, '').replace(/\d+/g, '#'); if (k !== last && !/Open inventory/.test(t)) { log('WATCH ' + w + '\n' + t); } else if (k !== last) log('WATCH ' + w + ' HUD ' + (t.match(/Time \d+\/\d+[^\n]*/) || [''])[0]); last = k; if (/Learn/.test(t)) break; await page.waitForTimeout(500); } return true; }
      await g.activate('Close panel', 600).catch(() => page.keyboard.press('Escape'));
    }
    if (/does not grow in this season/.test(await g.tree(250))) seed = {Digit1:'Digit2',Digit2:'Digit3',Digit3:'Digit1'}[seed];
    const L = await labels(); let did = false;
    for (let p = 0; p < L.length && !did; p++) {
      const t = L[p]; const re = new RegExp(`^(Empty plot|Plot) ${p + 1}\\b`);
      if (/^Empty/.test(t) && p < 4) { await g.key(seed, 250); await act(re); did = true; }
      else if (/needs water/.test(t)) { await g.key('KeyW', 250); await act(re); did = true; }
      else if (/ready|harvest/i.test(t) && !/not ready/.test(t)) { await g.key('KeyH', 250); await act(re); did = true; }
    }
    if (!did) await g.key('Space');
    if (barn && i % 6 === 5) {
      for (const re of [/Feed/, /Collect/]) { const bs = page.getByRole('button', { name: re }); const c = await bs.count(); log(`barn ${re} x${c}`); for (let k = 0; k < Math.min(c, 3); k++) { await bs.nth(k).focus().catch(() => {}); await g.key('Enter', 900); } }
      await g.snap('barn ' + i);
    }
  }
  return false;
}
async function start(mode) {
  if (await g.has('Continue')) await g.activate('Continue');
  await g.activate('▶ Play'); await g.snap('modes');
  await g.activate(mode); await g.snap(mode + ' setup');
  await g.activate('Start', 3000);
  await hudWait(); await g.snap(mode + ' started');
}
async function home() {
  if (!(await g.has('Home')) && !(await g.has('▶ Play'))) { await page.keyboard.press('Escape'); await page.waitForTimeout(1500); await g.snap('after escape'); }
  const bn = await page.getByRole('button').allTextContents(); log('buttons: ' + bn.join(' | '));
  for (const n of ['🚪 Leave', 'Leave', 'Quit', 'Quit session', 'Abandon', 'Home', 'Main menu']) if (await g.has(n)) { await g.activate(n, 2500); await page.waitForTimeout(800); await g.snap('after leave'); for (const c of ['Leave', 'Confirm', 'Yes', 'Leave session']) if (await g.has(c)) { await g.activate(c, 2500); break; } break; }
  for (let k = 0; k < 4; k++) { for (const n of ['Home', 'Continue', 'Back', 'Menu', 'Done']) if (await g.has(n)) { await g.activate(n, 2500); break; } if (await g.has('▶ Play')) return; await page.waitForTimeout(500); }
}
try {
  await g.snap('title');
  await start('Journey'); const won = await play('journey', 150); log('journey won/ended: ' + won);
  await page.waitForTimeout(3000); log('RESULTS\n' + await g.tree(200)); await g.snap('results');
  if (await g.has('Next →')) { await g.activate('Next →', 6000); await g.snap('after next');
    if (await g.has('Start')) { await g.activate('Start', 3000); if (await hudWait()) { await g.snap('stage2 started'); log('STAGE2 HUD\n' + await g.hud()); await play('stage2', 100); await g.snap('stage2 end'); } } }
  await page.reload({ waitUntil: 'load' }); await page.waitForTimeout(15000); await g.snap('reloaded');
  await start('Practice'); await play('practice', 65, { barn: true });
  await g.activate('Open inventory and actions panel', 1500).catch(() => log('no inv button')); await g.snap('drawer');
  log('drawer buttons: ' + (await page.getByRole('button').allTextContents()).join(' | '));
  const pens = async () => (await page.getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent))).filter((t) => /Hen|Cow|Sheep|Pig|Goat|Duck|fed|ready|Feed|Collect/.test(t));
  for (let r = 0; r < 25; r++) {
    log('PENS ' + r + ': ' + (await pens()).join(' || '));
    const c = page.getByRole('button', { name: /Collect/ }); if (await c.count()) { await c.first().focus(); await g.key('Enter', 1200); log('COLLECTED'); await g.snap('collected ' + r); }
    const f = page.getByRole('button', { name: /Feed/ }); if (await f.count()) { await f.first().focus(); await g.key('Enter', 1200); }
    await g.activate('Close panel', 800).catch(() => {}); await g.key('Space', 1200); await g.key('Space', 1200);
    await g.activate('Open inventory and actions panel', 1200).catch(() => {});
  }
  await g.snap('practice end'); log('final hud\n' + await g.hud());
} catch (e) { log('script error: ' + e.message); await g.snap('error').catch(() => {}); }
await g.close(); process.exit(0);
