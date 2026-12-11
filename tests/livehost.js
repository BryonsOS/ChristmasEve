const { chromium } = require('playwright');
const SITE = 'https://christmas-eve-party-wheel.netlify.app';
const errs = [];
(async () => {
  const b = await chromium.launch();
  const mk = async () => (await b.newContext({ viewport: { width: 390, height: 780 } })).newPage();
  const tv = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage(); await tv.addInitScript(() => { Object.defineProperty(Crypto.prototype, 'subtle', { get: () => undefined }); });
  tv.on('pageerror', e => errs.push('TV ' + e.message));
  await tv.goto(SITE + '/tv');
  await tv.waitForFunction(() => /Live/.test(document.getElementById('netText').textContent), null, { timeout: 20000 });
  const room = await tv.evaluate(() => PartyHost.room), pin = await tv.evaluate(() => PartyHost.pin);
  const R = await mk(); R.on('pageerror', e => errs.push('R ' + e.message));
  await R.goto(SITE + '/?room=' + room);
  await R.click('#remoteToggle'); await R.fill('#pinInput', pin); await R.click('#remoteGo');
  try { await R.waitForSelector('text=TV is showing', { timeout: 15000 }); } catch (e) { console.log('phone err:', await R.textContent('#setupErr'), '| view:', (await R.textContent('body')).replace(/\s+/g,' ').slice(0,200)); throw e; }
  await tv.click('#lobbyClose');
  await tv.evaluate(() => openGame('fastmoney')); await tv.click('#fmStartBtn');
  const q = await tv.evaluate(() => fmDeck[fmIdx].q);
  await R.waitForFunction((q) => document.getElementById('view').textContent.includes(q), q, { timeout: 10000 });
  console.log('LIVE: host logged in and received secret prompt:', q);
  console.log('ERRORS:', errs.length ? errs.join('\n') : 'none');
  await b.close();
})().catch(e => { console.log('FAIL', e.message, errs.join('\n')); process.exit(1); });
