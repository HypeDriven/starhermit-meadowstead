import { startGame } from './lib.mjs';
const g = await startGame({ name: 'casual', viewport: { width: 1280, height: 720 } });
const { page, log } = g;
let lastT = '', stuck = 0, actions = 0, firstOrder = null;
const labels = async () => page.getByRole('button', { name: /^(Empty plot|Plot) \d/ }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent));
const hudLine = async () => (await g.tree(250)).split('\n').find((l) => /Time \d/.test(l));
const act = async (re) => { if ((await g.has('Next →')) || (await g.has('Home'))) return false; const b = page.getByRole('button', { name: re }).first(); if (!(await b.count())) return false; await b.focus(); await page.waitForTimeout(200); await g.key('Enter', 700); return true; };
const fulfill = async () => {
  const bs = page.getByRole('button', { name: /Fulfill/ }); const c = await bs.count();
  for (let i = 0; i < c; i++) if (await bs.nth(i).isEnabled().catch(() => false)) { await bs.nth(i).focus(); await g.key('Enter', 1200); actions++; if (!firstOrder) { firstOrder = actions; log('FIRST ORDER at action ' + actions); } return true; }
  return false;
};
const ended = async () => (await g.has('Next →')) || (await g.has('Home')) || /Results/.test(await g.headings());
async function playStage(tag, max) {
  for (let i = 0; i < max; i++) {
    if (await ended()) { log('END ' + tag); return; }
    if (await fulfill()) { continue; }
    const L = await labels(); let did = false;
    for (let p = 0; p < L.length && !did; p++) {
      const t = L[p], re = new RegExp(`^(Empty plot|Plot) ${p + 1}\\b`);
      if (/^Empty/.test(t) && p < 3) { await act(/^(🌱 Turnip|🥕 Carrot)/); await act(re); did = true; }
      else if (/water/i.test(t) && !/watered/i.test(t)) { await act(/Water/); await act(re); did = true; }
      else if (/ready|harvest/i.test(t) && !/not ready/i.test(t)) { await act(/Harvest/); await act(re); did = true; }
    }
    const tm = (await hudLine()) || ''; if (tm === lastT) stuck++; else { stuck = 0; lastT = tm; }
    if (stuck >= 4) { log('STUCK fallback keys'); await g.key('KeyW', 300); await g.key('Enter', 600); await g.key('KeyH', 300); await g.key('Enter', 600); await g.key('Space', 800); await g.key('ArrowRight', 300); await g.key('Digit1', 300); await g.key('Enter', 600); stuck = 0; }
    else if (!did) await g.key('Space'); actions++;
    if (i % 4 === 0) { log(`${tag} i=${i} ${await hudLine()} plots=${JSON.stringify(L)}`); log('HUD:\n' + await g.hud()); }
  }
}
const hudWait = (t) => page.getByText(/Time \d+\/\d+/).first().waitFor({ timeout: 90000 }).catch(() => log('HUD never appeared ' + t));
try {
  await g.snap('title');
  if (await g.has('Continue')) await g.activate('Continue');
  await g.activate('▶ Play', 6000); await g.snap('modes');
  await g.activate('Journey', 6000); await g.snap('journey setup');
  await g.activate('Start', 3000); await hudWait('s1');
  await g.snap('stage1 start'); log('S1 HUD:\n' + await g.hud());
  await playStage('s1', 160);
  await page.waitForTimeout(3000);
  log('S1 RESULTS:\n' + await g.tree(250)); await g.snap('s1 results');
  await g.activate('Next →', 8000); await page.waitForTimeout(8000);
  await g.snap('s2 setup'); log('S2 SETUP:\n' + await g.tree(250));
  if (!(await g.has('Start'))) log('no Start screen after Next; already in session'); else await g.activate('Start', 3000); await hudWait('s2');
  await g.snap('stage2 start'); log('S2 HUD:\n' + await g.hud());
  await playStage('s2', 160);
  await page.waitForTimeout(3000);
  log('S2 RESULTS:\n' + await g.tree(250)); await g.snap('s2 results');
  await g.activate('Home', 8000);
  await page.getByRole('button',{name:'▶ Play',exact:true}).waitFor({timeout:60000}).catch(()=>log('no Play after Home'));
  await g.snap('home'); await g.activate('▶ Play', 6000);
  for (const n of ['Daily Challenge','Daily','📅 Daily Challenge']) if (await g.has(n)) { await g.activate(n, 6000); break; }
  await g.snap('daily setup'); log('DAILY SETUP:\n' + await g.tree(250));
  log('DONE');
} catch (e) { log('ERR ' + e.message); }
await g.close();
