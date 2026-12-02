// Needs Playwright (npm i -D playwright). Run: node tools/sync-test.js
// Two "devices" (browser contexts) against a stand-in Supabase. Asserts plans made on one show up on the other.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), SB = 'https://test.supabase.co';
const srv = http.createServer((req, res) => {
  let f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  if (f.endsWith('/')) f += 'index.html';
  fs.readFile(f, (err, buf) => {
    if (err) { res.writeHead(404); return res.end(); }
    let body = buf;
    if (f.endsWith('app.js')) body = buf.toString().replace(/const CLOUD = \{[^}]*\};/, `const CLOUD = { url: '${SB}', key: 'anon-test' };`);
    res.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html' });
    res.end(body);
  });
}).listen(8765);
const db = {}, calls = [];
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Content-Type': 'application/json' };
const who = email => email === 'other@example.com' ? 'U2' : 'U1';
const session = id => ({ access_token: 'at-' + id, refresh_token: 'rt-' + id, expires_in: 3600, user: { id, email: id === 'U2' ? 'other@example.com' : 'coach@example.com' } });
async function mock(ctx) {
  await ctx.route(SB + '/**', async route => {
    const r = route.request(), u = r.url(), m = r.method();
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    calls.push(m + ' ' + u.replace(SB, ''));
    if (r.headers().apikey !== 'anon-test') return route.fulfill({ status: 401, headers: cors, body: '{}' });
    if (u.includes('/auth/v1/signup') || u.includes('grant_type=password') || u.includes('grant_type=refresh_token'))
      return route.fulfill({ status: 200, headers: cors, body: JSON.stringify(session(u.includes('refresh') ? JSON.parse(r.postData()).refresh_token.slice(3) : who(JSON.parse(r.postData()).email))) });
    if (u.includes('/rest/v1/practicebook')) {
      const id = (r.headers().authorization || '').replace('Bearer at-', ''); // row level security: a token only reaches its own row
      if (!['U1', 'U2'].includes(id)) return route.fulfill({ status: 401, headers: cors, body: '{}' });
      if (m === 'GET') return route.fulfill({ status: 200, headers: cors, body: JSON.stringify(db[id] ? [{ state: db[id] }] : []) });
      if (m === 'POST') { const b = JSON.parse(r.postData()); if (b.user_id !== id) return route.fulfill({ status: 403, headers: cors, body: '{}' }); db[id] = b.state; return route.fulfill({ status: 201, headers: cors, body: '' }); }
    }
    route.fulfill({ status: 404, headers: cors, body: '{}' });
  });
}
const plans = p => p.evaluate(() => Object.values(JSON.parse(localStorage.getItem('practicebook.v1')).plans).map(x => x.name).sort().join(', '));
const pill = p => p.evaluate(() => document.querySelector('#sync').textContent.trim());
const wait = ms => new Promise(r => setTimeout(r, ms));
async function signIn(p, create, email = 'coach@example.com') {
  await p.click('#sync button'); await p.fill('#cloudform input[name=email]', email); await p.fill('#cloudform input[name=password]', 'hoops123');
  if (create) await p.click('[data-act="cloudup"]'); else await p.click('#cloudform button[type=submit]');
  await wait(2200);
}
(async () => {
  const b = await chromium.launch(); let ok = true;
  const check = (label, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra ? ' | ' + extra : '')); ok = ok && cond; };
  const A = await b.newContext(); await mock(A); const pa = await A.newPage();
  const errs = []; pa.on('pageerror', e => errs.push(e.message));
  await pa.goto('http://localhost:8765/'); await wait(600);
  check('signed-out pill', await pill(pa) === 'Sign in to sync', await pill(pa));
  await pa.evaluate(() => document.querySelector('[data-act="newplan"]').click()); await wait(200);
  await pa.evaluate(() => document.querySelector('[data-act="mkplan"][data-v="plan11"]').click()); await wait(300);
  await signIn(pa, true);
  check('device A synced', await pill(pa) === 'Synced to your account', await pill(pa));
  check('A pushed its plans', !!db.U1 && Object.keys(db.U1.plans).length === 2, db.U1 ? Object.values(db.U1.plans).map(x => x.name).join(', ') : 'nothing stored');

  const B = await b.newContext(); await mock(B); const pb = await B.newPage(); pb.on('pageerror', e => errs.push(e.message));
  await pb.goto('http://localhost:8765/'); await wait(600);
  await signIn(pb, false);
  check('device B got A\'s plans', await plans(pb) === 'Defense Day, Regular Day', await plans(pb));
  await pb.evaluate(() => document.querySelector('[data-act="newplan"]').click()); await wait(200);
  await pb.evaluate(() => document.querySelector('[data-act="mkplan"][data-v="plan12"]').click()); await wait(1800);
  check('B pushed its new plan', Object.keys(db.U1.plans).length === 3);

  await pa.evaluate(() => { const s = JSON.parse(localStorage.getItem('practicebook.cloud')); s.exp = 0; localStorage.setItem('practicebook.cloud', JSON.stringify(s)); });
  await pa.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await wait(800);
  check('A picked up B\'s plan when it came back into view', await plans(pa) === 'Defense Day, Offense Day, Regular Day', await plans(pa));
  check('expired token was refreshed', calls.some(c => c.includes('grant_type=refresh_token')));

  await pa.evaluate(() => document.querySelector('#sync button').click()); await wait(200);
  await pa.evaluate(() => document.querySelector('[data-act="cloudout"]').click()); await wait(300);
  check('sign out keeps local plans', await plans(pa) === 'Defense Day, Offense Day, Regular Day');
  check('pill after sign out', await pill(pa) === 'Sign in to sync', await pill(pa));
  await signIn(pa, true, 'other@example.com');
  check('a second coach on this device does not get the first coach\'s plans', await plans(pa) === 'Regular Day', await plans(pa));
  check('and none of them land in the second account', !!db.U2 && Object.keys(db.U2.plans).length === 1, db.U2 ? Object.values(db.U2.plans).map(x => x.name).join(', ') : 'nothing stored');
  await pa.evaluate(() => document.querySelector('#sync button').click()); await wait(200);
  await pa.evaluate(() => document.querySelector('[data-act="cloudout"]').click()); await wait(300);
  await signIn(pa, false);
  check('the first coach signs back in and has his plans again', await plans(pa) === 'Defense Day, Offense Day, Regular Day', await plans(pa));
  check('no page errors', errs.length === 0, errs.join(' / '));
  await b.close(); srv.close();
  console.log(ok ? 'ALL PASS' : 'SOMETHING FAILED');
  process.exit(ok ? 0 : 1);
})();
