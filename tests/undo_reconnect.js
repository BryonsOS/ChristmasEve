// Undo + reconnect over the REAL Supabase link (no ?local=1).
// BASE defaults to the local server; pass a URL to run against the live site.
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8765';
const SS = require('path').join(__dirname, 'shots') + '/';
const errs = [];
const ok = (name, cond, extra) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) process.exitCode = 1; };
const until = async (page, fn, arg, ms = 15000) => { try { await page.waitForFunction(fn, arg, { timeout: ms, polling: 200 }); return true; } catch (e) { return false; } };
(async () => {
  const b = await chromium.launch();
  const tvCtx = await b.newContext({ viewport: { width: 1280, height: 720 } });
  const tv = await tvCtx.newPage();
  tv.on('pageerror', e => errs.push('TV: ' + e.message));
  await tv.goto(BASE + '/tv.html');
  await until(tv, () => window.PartyHost && PartyHost.room && /Live/.test(document.body.innerText));
  const room = await tv.evaluate(() => PartyHost.room);
  const pin = await tv.evaluate(() => PartyHost.pin);

  // Host phone (own context, real network)
  const rCtx = await b.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 1 });
  const R = await rCtx.newPage();
  R.on('pageerror', e => errs.push('R: ' + e.message));
  await R.goto(`${BASE}/?room=${room}`);
  await R.fill('#nameInput', 'Host'); await R.click('#remoteToggle'); await R.fill('#pinInput', pin); await R.click('#remoteGo');
  ok('host logged in', await until(R, () => document.querySelector('#view') && /TV is showing/.test(document.querySelector('#view').textContent), null, 20000));

  // Player phone (own context)
  const pCtx = await b.newContext({ viewport: { width: 390, height: 800 } });
  const P = await pCtx.newPage();
  P.on('pageerror', e => errs.push('P: ' + e.message));
  await P.goto(`${BASE}/?room=${room}`);
  await P.fill('#nameInput', 'Pat'); await P.click('.team-btn.grinch'); await P.click('#setupGo');
  ok('player shows in lobby', await until(tv, () => /Pat/.test(document.querySelector('#lobbyGrinch').textContent)));
  await tv.click('#lobbyClose');

  // ---- Undo: Wrong Answers Only, host mis-taps Santa ----
  await tv.evaluate(() => { openGame('wrong'); }); await tv.click('#matchStartBtn');
  await until(R, () => [...document.querySelectorAll('#view button')].some(x => /Santa wins round/.test(x.textContent)));
  await R.evaluate(() => [...document.querySelectorAll('#view button')].find(x => /Santa wins round/.test(x.textContent)).click());
  ok('mis-tap scored on TV', await until(tv, () => match.wins.santa === 1));
  ok('TV shows undo button', await tv.evaluate(() => !document.querySelector('#undoBtn').hidden), await tv.textContent('#undoBtn'));
  ok('host phone shows undo', await until(R, () => !!document.querySelector('.host-undo')), await R.evaluate(() => (document.querySelector('.host-undo') || {}).textContent));
  await R.screenshot({ path: SS + 'host-undo.png' });
  await R.click('.host-undo');
  ok('undo reverted round', await until(tv, () => match.wins.santa === 0 && document.querySelector('#undoBtn').hidden));
  ok('undo button gone on phone', await until(R, () => !document.querySelector('.host-undo')));

  // ---- Undo a duel-clinching point: should come back from winner screen ----
  await tv.evaluate(() => { awardRound('grinch'); });
  await tv.evaluate(() => { awardRound('grinch'); });
  ok('duel won, game point', await until(tv, () => scores.grinch === 1 && match.over));
  await tv.waitForTimeout(2000); // 1.6s later the winner screen shows
  ok('on winner screen', await tv.evaluate(() => currentScreen === 'screen-winner'));
  ok('undo visible on winner screen', await tv.isVisible('#screen-winner [data-undo]'));
  await tv.click('#screen-winner [data-undo]');
  const st = await tv.evaluate(() => ({ s: currentScreen, g: scores.grinch, w: match.wins.grinch, over: match.over }));
  ok('undo clinch -> back to game, point removed', st.s === 'screen-wrong' && st.g === 0 && st.w === 1 && !st.over, JSON.stringify(st));

  // ---- Undo manual +1 on wheel and a night win ----
  await tv.evaluate(() => goHome());
  await tv.evaluate(() => { scores.santa = 4; renderScores(); });
  await tv.evaluate(() => document.querySelector('[data-adj="santa,1"]').click());
  ok('5th point ends night', await tv.evaluate(() => currentScreen === 'screen-night' && nightWinner === 'santa'));
  await tv.click('#screen-night [data-undo]');
  const n = await tv.evaluate(() => ({ s: currentScreen, sc: scores.santa, nw: nightWinner }));
  ok('undo night win', n.s === 'screen-home' && n.sc === 4 && n.nw === null, JSON.stringify(n));

  // ---- Undo expires ----
  await tv.evaluate(() => addScore('grinch', 1));
  await tv.evaluate(() => { /* fast-forward */ });
  // ---- Reconnect: player phone loses network, comes back ----
  await P.waitForTimeout(500);
  const before = await P.evaluate(() => state && state.scores.grinch);
  await pCtx.setOffline(true);
  await tv.evaluate(() => addScore('grinch', 1));
  await P.waitForTimeout(3000);
  const t0 = Date.now();
  await pCtx.setOffline(false);
  const back = await until(P, (want) => state && state.scores.grinch === want, before + 1, 30000);
  ok('phone catches up after network drop', back, `${Date.now() - t0}ms`);
  // phone actions still reach TV after reconnect
  await tv.evaluate(() => goHome());
  await until(P, () => state && state.screen === 'home');
  await P.evaluate(() => act('spin'));
  ok('phone spin works after reconnect', await until(tv, () => spinning === true, null, 8000));

  // ---- Reconnect after "sleep": hidden for a while then visible ----
  await P.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => window.__vis || 'visible' });
    window.__vis = 'hidden'; document.dispatchEvent(new Event('visibilitychange'));
  });
  await P.waitForTimeout(6000);
  await P.evaluate(() => { window.__vis = 'visible'; document.dispatchEvent(new Event('visibilitychange')); });
  ok('rejoined after wake', await until(P, () => netState === 'live', null, 15000));
  await tv.waitForTimeout(6000); // let spin finish
  await tv.evaluate(() => addScore('santa', 1));
  ok('state flows after wake', await until(P, () => state && state.scores.santa === 5, null, 15000), await P.evaluate(() => state && state.scores.santa));
  ok('TV still sees Pat', await tv.evaluate(() => [...PartyHost.players.values()].some(p => p.name === 'Pat')));
  console.log('keepAwake video fallback present:', await P.evaluate(() => !!document.querySelector('video')), '| wakeLock API:', await P.evaluate(() => 'wakeLock' in navigator));
  console.log('ERRORS:', errs.length ? errs.join('\n') : 'none');
  await b.close();
})();
