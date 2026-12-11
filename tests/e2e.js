const { chromium } = require('playwright');
const SS = require('path').join(__dirname, 'shots') + '/';
require('fs').mkdirSync(SS, { recursive: true });
const memStore = `(() => { const m = {}; const ls = { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; }, clear: () => {} };
  Object.defineProperty(window, 'localStorage', { value: ls, configurable: true }); })();`;
const errs = [];
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext();
  await ctx.route(/fonts\.(googleapis|gstatic)/, r => r.abort());
  const tv = await ctx.newPage({ viewport: { width: 1280, height: 720 } });
  tv.on('pageerror', e => errs.push('TV: ' + e.message));
  tv.on('console', m => { if (m.type() === 'error') errs.push('TVc: ' + m.text()); });
  await tv.goto('http://localhost:8765/tv.html?local=1');
  await tv.waitForTimeout(500);
  const room = await tv.evaluate(() => PartyHost.room), pin = await tv.evaluate(() => PartyHost.pin);
  console.log('room', room, 'pin', pin);
  async function phone(name, team) {
    const p = await ctx.newPage({ viewport: { width: 390, height: 844 } });
    await p.addInitScript(memStore);
    p.on('pageerror', e => errs.push(name + ': ' + e.message));
    await p.goto(`http://localhost:8765/?room=${room}&local=1`);
    await p.fill('#nameInput', name);
    await p.click(`.team-btn.${team}`);
    await p.click('#setupGo');
    return p;
  }
  const A = await phone('Ann', 'santa');
  const B = await phone('Bob', 'grinch');
  await tv.waitForTimeout(800);
  console.log('lobby santa:', await tv.textContent('#lobbySanta'), '| grinch:', await tv.textContent('#lobbyGrinch'));
  await tv.screenshot({ path: SS + 'tv-lobby.png' });
  await A.screenshot({ path: SS + 'phone-home.png' });
  // phone spins
  await A.click('[data-act=spin]');
  await tv.waitForTimeout(400);
  console.log('lobby hidden after phone spin:', await tv.evaluate(() => document.getElementById('lobby').hidden), 'spinning:', await tv.evaluate(() => spinning));
  await B.waitForTimeout(300);
  console.log('B view while spinning:', (await B.textContent('#view')).replace(/\s+/g,' ').slice(0,60));
  await tv.waitForTimeout(5600);
  console.log('B view landed:', (await B.textContent('#view')).replace(/\s+/g,' ').slice(0,80));
  // Stop the Timer
  await tv.evaluate(() => openGame('timer'));
  await tv.click('#matchStartBtn');
  await A.waitForTimeout(400);
  await A.click('[data-act=timerStart]');
  await A.waitForTimeout(1500);
  await A.screenshot({ path: SS + 'phone-timer-running.png' });
  await A.dispatchEvent('[data-act=timerStop]', 'pointerdown');
  await B.waitForTimeout(400);
  console.log('TV after Santa stop:', await tv.textContent('#timerStatus'));
  await B.click('[data-act=timerNext]');
  await B.waitForTimeout(2200);
  await B.dispatchEvent('[data-act=timerStop]', 'pointerdown');
  await tv.waitForTimeout(400);
  console.log('TV judged:', await tv.textContent('#timerStatus'));
  console.log('match wins', JSON.stringify(await tv.evaluate(() => match.wins)));
  await tv.screenshot({ path: SS + 'tv-timer.png' });
  await A.screenshot({ path: SS + 'phone-timer-judged.png' });
  // Fast money
  await tv.evaluate(() => goHome());
  await tv.evaluate(() => openGame('fastmoney'));
  await tv.click('#fmStartBtn');
  await A.waitForTimeout(400);
  await A.fill('#fmInput', 'cookies <b>x</b>');
  await A.click('[data-act=fmAnswer]');
  await tv.waitForTimeout(400);
  console.log('TV locks:', await tv.textContent('#fmLocks'));
  await B.screenshot({ path: SS + 'phone-fm.png' });
  await tv.click('#fmRevealBtn');
  console.log('TV scoring title:', await tv.textContent('#fmScoringTitle'));
  await tv.screenshot({ path: SS + 'tv-fm.png' });
  // Lyric buzz
  await tv.evaluate(() => goHome()); await tv.evaluate(() => openGame('lyric')); await tv.click('#matchStartBtn');
  await B.waitForTimeout(400);
  await B.dispatchEvent('[data-act=lyricBuzz]', 'pointerdown');
  await A.waitForTimeout(400);
  console.log('TV buzz:', await tv.textContent('#lyricBuzz'), '| A sees buzz btn:', await A.$('[data-act=lyricBuzz]') !== null);
  // Bomb
  await tv.evaluate(() => goHome()); await tv.evaluate(() => openGame('bomb')); await tv.click('#matchStartBtn');
  await tv.click('#bombStart');
  await A.waitForTimeout(400);
  await A.dispatchEvent('[data-act=bombPass]', 'pointerdown');
  await tv.waitForTimeout(300);
  console.log('TV bomb passes:', await tv.textContent('#bombPasses'));
  await A.screenshot({ path: SS + 'phone-bomb.png' });
  // Remote
  const R = await ctx.newPage({ viewport: { width: 390, height: 844 } });
  await R.addInitScript(memStore);
  await R.goto(`http://localhost:8765/?room=${room}&local=1`);
  await R.click('#remoteToggle'); await R.fill('#pinInput', '0000'); await R.click('#remoteGo');
  await R.waitForTimeout(500);
  console.log('bad pin err:', await R.textContent('#setupErr'));
  await R.fill('#pinInput', pin); await R.click('#remoteGo');
  await R.waitForTimeout(700);
  const labels = await R.$$eval('[data-click]', els => els.map(e => e.textContent));
  console.log('remote buttons:', labels.join(' | '));
  await R.screenshot({ path: SS + 'phone-remote.png' });
  await R.click('text=← Wheel');
  await tv.waitForTimeout(300);
  console.log('TV screen after remote back:', await tv.evaluate(() => currentScreen));
  // score + persistence
  await tv.evaluate(() => addScore('santa', 1));
  await A.waitForTimeout(400);
  console.log('A score santa:', await A.textContent('#scSanta'));
  console.log('ERRORS:', errs.length ? errs.join('\n') : 'none');
  await b.close();
})();
