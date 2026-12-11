const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext();
  let blocked = 0;
  await ctx.route(/fonts\./, r => r.abort());
  await ctx.route(/nacl\.min\.js$/, r => { blocked++; r.abort(); });  // first-load URL fails; ?retry= URL passes
  const tv = await ctx.newPage(); await tv.goto('http://localhost:8765/tv.html?local=1&room=RTRY'); await tv.waitForTimeout(500);
  const pin = await tv.evaluate(() => PartyHost.pin);
  const R = await ctx.newPage(); await R.goto('http://localhost:8765/?room=RTRY&local=1');
  await R.evaluate(() => localStorage.clear());
  await R.click('#remoteToggle'); await R.fill('#pinInput', pin); await R.click('#remoteGo');
  await R.waitForSelector('text=TV is showing', { timeout: 8000 });
  console.log('blocked first loads:', blocked, '| host login worked after retry; nacl on TV:', await tv.evaluate(() => typeof nacl));
  await b.close();
})().catch(e => { console.log('FAIL', e.message); process.exit(1); });
