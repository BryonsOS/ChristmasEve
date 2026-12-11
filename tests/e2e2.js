const { chromium } = require('playwright');
const SS = require('path').join(__dirname, 'shots') + '/';
const memStore = `(() => { const m = {}; const ls = { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; }, clear: () => {} };
  Object.defineProperty(window, 'localStorage', { value: ls, configurable: true }); })();`;
const errs = [];
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.route(/fonts\.(googleapis|gstatic)/, r => r.abort());
  const tv = await ctx.newPage();
  tv.on('pageerror', e => errs.push('TV: ' + e.message));
  await tv.goto('http://localhost:8765/tv.html?local=1#hatch_target=tv');
  await tv.waitForTimeout(400);
  const room = await tv.evaluate(() => PartyHost.room);
  const pctx = await b.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2 });
  // phones must share BroadcastChannel with TV -> same context; emulate phone size via page.setViewportSize
  const A = await ctx.newPage(); await A.setViewportSize({ width: 390, height: 780 });
  await A.addInitScript(memStore);
  A.on('pageerror', e => errs.push('A: ' + e.message));
  await A.goto(`http://localhost:8765/?room=${room}&local=1`);
  await A.fill('#nameInput', 'Ann'); await A.click('.team-btn.santa'); await A.click('#setupGo');
  await tv.waitForTimeout(400);
  await tv.click('#lobbyClose');
  await tv.evaluate(() => { addScore('santa', 1); addScore('grinch', 1); addScore('grinch', 1); });
  await tv.waitForTimeout(300);
  await tv.screenshot({ path: SS + 'tv-home-dark.png' });
  // TV refresh
  await tv.reload(); await tv.waitForTimeout(1500);
  console.log('after reload room same:', await tv.evaluate(() => PartyHost.room) === room, 'scores', JSON.stringify(await tv.evaluate(() => scores)));
  await tv.waitForTimeout(4500);
  console.log('lobby after reload:', await tv.textContent('#lobbySanta'));
  console.log('A view:', (await A.textContent('#view')).replace(/\s+/g, ' ').slice(0, 70));
  console.log('ERRORS:', errs.length ? errs.join('\n') : 'none');
  await b.close();
})();
