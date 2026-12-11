const { chromium } = require('playwright');
const SS = require('path').join(__dirname, 'shots') + '/';
const memStore = `(() => { const m = {}; const ls = { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; }, clear: () => {} };
  Object.defineProperty(window, 'localStorage', { value: ls, configurable: true }); })();`;
const errs = [];
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.route(/fonts\.(googleapis|gstatic)/, r => r.abort());
  const tv = await ctx.newPage(); tv.on('pageerror', e => errs.push('TV ' + e.message));
  await tv.goto('http://localhost:8765/tv.html?local=1&room=LAYT#hatch_target=tv'); await tv.waitForTimeout(400);
  const pin = await tv.evaluate(() => PartyHost.pin);
  const R = await ctx.newPage(); await R.setViewportSize({ width: 390, height: 844 }); await R.addInitScript(memStore);
  R.on('pageerror', e => errs.push('R ' + e.message));
  await R.goto('http://localhost:8765/?room=LAYT&local=1');
  await R.click('#remoteToggle'); await R.fill('#pinInput', pin); await R.click('#remoteGo');
  await R.waitForSelector('text=TV is showing');
  await tv.click('#lobbyClose'); await R.waitForTimeout(500);
  const shot = async (n) => { await R.waitForTimeout(500); await R.screenshot({ path: SS + 'L-' + n + '.png', fullPage: true }); };
  await shot('home');
  for (const g of ['lyric', 'wrong', 'timer', 'bomb']) {
    await tv.evaluate(() => goHome()); await tv.evaluate((g) => openGame(g), g); await R.waitForTimeout(300);
    if (g === 'lyric') await shot('matchup');
    await tv.click('#matchStartBtn'); await shot(g);
  }
  await tv.evaluate(() => goHome()); await tv.evaluate(() => openGame('fastmoney')); await tv.click('#fmStartBtn'); await tv.click('#fmRevealBtn'); await shot('fm-scoring');
  // test clicking Santa wins via host
  await tv.evaluate(() => goHome()); await tv.evaluate(() => openGame('lyric')); await tv.click('#matchStartBtn'); await R.waitForTimeout(500);
  await R.click('.host-team-btn.btn-red'); await tv.waitForTimeout(400);
  console.log('host Santa-wins tap -> match wins', JSON.stringify(await tv.evaluate(() => match.wins)));
  console.log('ERRORS:', errs.length ? errs.join('\n') : 'none');
  await b.close();
})();
