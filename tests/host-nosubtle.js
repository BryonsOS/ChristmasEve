const { chromium } = require('playwright');
const SS = require('path').join(__dirname, 'shots') + '/';
const memStore = `(() => { const m = {}; const ls = { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; }, clear: () => {} };
  Object.defineProperty(window, 'localStorage', { value: ls, configurable: true }); })();`;
const errs = [];
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.route(/fonts\.(googleapis|gstatic)/, r => r.abort());
  const tv = await ctx.newPage(); await tv.addInitScript(() => { Object.defineProperty(Crypto.prototype, 'subtle', { get: () => undefined }); }); tv.on('pageerror', e => errs.push('TV ' + e.message));
  await tv.goto('http://localhost:8765/tv.html?local=1&room=HOST#hatch_target=tv'); await tv.waitForTimeout(500);
  const pin = await tv.evaluate(() => PartyHost.pin);
  console.log('TV lobby PIN text before reveal:', await tv.textContent('#lobbyPin'));
  await tv.click('#lobbyShowPin'); console.log('after reveal:', (await tv.textContent('#lobbyPin')) === pin);
  async function ph() { const p = await ctx.newPage(); await p.setViewportSize({ width: 390, height: 780 }); await p.addInitScript(memStore);
    p.on('pageerror', e => errs.push('P ' + e.message)); await p.goto('http://localhost:8765/?room=HOST&local=1'); return p; }
  const A = await ph(); await A.fill('#nameInput', 'Ann'); await A.click('.team-btn.santa'); await A.click('#setupGo');
  await A.evaluate(() => { const bc = new BroadcastChannel('xmaswheel-HOST'); window.__raw = []; bc.onmessage = e => window.__raw.push(JSON.stringify(e.data)); });
  const R = await ph();
  await R.click('#remoteToggle'); await R.fill('#pinInput', pin === '1111' ? '2222' : '1111'); await R.click('#remoteGo');
  await R.waitForTimeout(600);
  console.log('wrong PIN ->', await R.textContent('#setupErr'));
  await R.fill('#pinInput', pin); await R.click('#remoteGo');
  await R.waitForSelector('text=TV is showing', { timeout: 5000 });
  console.log('right PIN -> logged in; raw channel ever had plaintext PIN?', (await A.evaluate(() => window.__raw)).some(m => m.includes('"pin"')));
  await tv.click('#lobbyClose');
  // wheel secret
  await tv.evaluate(() => spinWheel()); await R.waitForTimeout(500);
  const land = await tv.evaluate(() => landedGame.name);
  console.log('host sees wheel landing early:', (await R.textContent('#view')).includes(land), '| player sees it early:', (await A.textContent('#view')).includes(land));
  await R.screenshot({ path: SS + 'host-wheel.png' });
  await tv.waitForTimeout(5600);
  // fast money
  await tv.evaluate(() => goHome()); await tv.evaluate(() => openGame('fastmoney')); await tv.click('#fmStartBtn'); await R.waitForTimeout(500);
  const q = await tv.evaluate(() => fmDeck[fmIdx].q), top = await tv.evaluate(() => fmDeck[fmIdx].answers[0].t);
  await A.fill('#fmInput', 'milk'); await A.click('[data-act=fmAnswer]'); await R.waitForTimeout(500);
  const rv = await R.textContent('#view');
  console.log('host sees prompt:', rv.includes(q), '| board:', rv.includes(top), '| typed answer:', rv.includes('milk'));
  console.log('player phone sees prompt:', (await A.textContent('body')).includes(q));
  console.log('prompt in plaintext on channel:', (await A.evaluate(() => window.__raw)).some(m => m.includes(q)));
  await R.screenshot({ path: SS + 'host-fm.png' });
  // spoof: guest sends a plain tap using the host pid
  const hostPid = await R.evaluate(() => me.pid);
  const backId = await R.$eval('[data-click]', e => e.dataset.click);
  await A.evaluate(([pid, id]) => net.send({ t: 'act', pid, a: 'click', id: '__lobby' }), [hostPid, backId]);
  await tv.waitForTimeout(400);
  console.log('spoofed host tap ignored (lobby still closed):', await tv.evaluate(() => document.getElementById('lobby').hidden));
  // real host tap works
  await R.click('[data-click="__lobby"]'); await tv.waitForTimeout(400);
  console.log('real host tap works (lobby opened):', !(await tv.evaluate(() => document.getElementById('lobby').hidden)));
  await R.click('[data-click="__lobby"]'); await tv.waitForTimeout(300);
  // lyric + bomb
  await tv.evaluate(() => goHome()); await tv.evaluate(() => openGame('lyric')); await tv.click('#matchStartBtn'); await R.waitForTimeout(500);
  const ans = await tv.evaluate(() => LYRICS[lyricIdx].answer);
  console.log('host sees lyric answer:', (await R.textContent('#view')).includes(ans));
  await tv.evaluate(() => goHome()); await tv.evaluate(() => openGame('bomb')); await tv.click('#matchStartBtn'); await tv.click('#bombStart'); await R.waitForTimeout(1500);
  console.log('host bomb card:', (await R.textContent('#view')).match(/Bomb fuse\s*\d+s/));
  await R.screenshot({ path: SS + 'host-bomb.png' });
  // rate limit
  const X = await ph(); await X.click('#remoteToggle');
  for (let i = 0; i < 6; i++) { await X.fill('#pinInput', String(1000 + i)); await X.click('#remoteGo'); await X.waitForTimeout(350); }
  console.log('after 6 wrong:', await X.textContent('#setupErr'));
  console.log('ERRORS:', errs.length ? errs.join('\n') : 'none');
  await b.close();
})();
