// 今日頁「回報賣出」畫面測試（假網站）：node tools/perf/sellreport.mjs <根目錄>
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { startMock, SESSION_INIT, SITE, EXTRA, WATCH, series } from './mock.mjs';
const [A, B, C] = WATCH; const root = process.argv[2] || process.cwd(); let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const seed = () => { EXTRA.positions = [[A, '甲', 1000, 1000], [B, '乙', 500, 1500], [C, '丙', 2, 6000]].map(([code, name, shares, buy_price], i) => ({ id: i + 1, user_id: 'u1', code, name, shares, buy_price, buy_date: series(code).at(-30).d, note: '導師', rule: 'X', sell_date: null, sell_price: null }));
  EXTRA.settings = [{ user_id: 'u1', cash: 50000, mentor: true }]; EXTRA.mentor_actions = [{ id: 7, code: A, kind: 'sell', status: 'done', applied: false, price: null }]; };
seed(); const m = await startMock({ root, net: { rtt: 5, bw: 1e8, lines: { cold: 20, hot: 5 }, sb: 5, sbBig: 10, stat: 1, api: 5 } }), b = await chromium.launch({ args: ['--ignore-certificate-errors'] });
for (const WD of [375, 1280]) { console.log(WD + 'px'); seed(); const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: WD, height: 800 }, isMobile: WD < 600, hasTouch: WD < 600 }); await ctx.addInitScript(SESSION_INIT); const p = await ctx.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message)); let failCash = false;
  await p.route('**/rest/v1/**', async r => { const q = r.request(), u = new URL(q.url()), t = u.pathname.split('/').pop(), me = q.method(); if (!['positions', 'settings', 'mentor_actions'].includes(t) || me === 'OPTIONS') return r.continue(); const H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };
    const J = (x, s = 200) => r.fulfill({ status: s, headers: H, body: JSON.stringify(x) }), id = (u.searchParams.get('id') || '').replace('eq.', ''); let T = EXTRA[t];
    if (me === 'GET') { if (t === 'mentor_actions') T = T.filter(a => !u.searchParams.get('applied') || !a.applied); if (u.searchParams.get('sell_date')) T = T.filter(x => !x.sell_date); return J(T); }
    if (me === 'DELETE') { EXTRA[t] = T.filter(x => String(x.id) !== id); return J([]); }
    const body = q.postDataJSON(); if (me === 'PATCH') { Object.assign(T.find(x => String(x.id) === id), body); return J([]); }
    if (t === 'settings') { if (failCash) return J({ message: '測試斷線' }, 500); Object.assign(T[0], Array.isArray(body) ? body[0] : body); return J([], 201); }
    const row = { user_id: 'u1', id: 100 + T.length, ...(Array.isArray(body) ? body[0] : body) }; T.push(row); return J({ id: row.id }, 201); });
  await p.goto(SITE + '/index.html'); await p.waitForSelector('.srtop [data-sellrep]', { timeout: 20000 });
  const base = JSON.stringify([EXTRA.positions, EXTRA.settings, EXTRA.mentor_actions]), snap = () => JSON.stringify([EXTRA.positions, EXTRA.settings, EXTRA.mentor_actions]);
  await p.click('.srtop [data-sellrep]'); await p.waitForSelector('.srbox'); ok(await p.isDisabled('.srbox [data-ok]'), '沒勾選不能送出');
  await p.click('[data-srall]'); await p.fill(`.srrow[data-c="${A}"] [data-p]`, '1100'); await p.fill(`.srrow[data-c="${B}"] [data-s]`, '200'); await p.fill(`.srrow[data-c="${B}"] [data-p]`, '1400'); await p.fill(`.srrow[data-c="${C}"] [data-p]`, '4155');
  ok(await p.evaluate(() => { const x = document.querySelector('.srbox'); return x.scrollWidth <= x.clientWidth + 1 && x.getBoundingClientRect().right <= innerWidth; }), '視窗沒有超出畫面'); await p.screenshot({ path: `/tmp/sr_${WD}.png` });
  failCash = true; await p.click('.srbox [data-ok]'); await p.waitForFunction(() => /儲存失敗/.test(document.querySelector('#srErr').textContent)); ok(snap() === base, '現金存失敗：全部還原，視窗還在'); failCash = false;
  await p.click('.srbox [data-ok]'); await p.waitForSelector('#srBar'); const P = EXTRA.positions, net = [[1100, 1000], [1400, 200], [4155, 2]].reduce((a, [x, n]) => { const v = x * n; return a + v - Math.max(1, Math.round(v * .001425)) - Math.round(v * .003); }, 50000);
  ok(P.find(x => x.id === 1).sell_price === 1100 && P.find(x => x.id === 2).shares === 300 && !P.find(x => x.id === 2).sell_date && P.some(x => x.code === B && x.shares === 200 && x.sell_price === 1400) && P.find(x => x.id === 3).sell_date, '三檔都登記，部分賣出拆成兩筆'); ok(EXTRA.settings[0].cash === net, `現金 ${EXTRA.settings[0].cash}`); ok(EXTRA.mentor_actions[0].applied === true, 'Telegram 未登記的賣出建議不會再算一次');
  await p.waitForTimeout(2500); ok(/持有 1 檔/.test(await p.textContent('.srtop')) && !(await p.$('#srBar .err')), '畫面更新成只剩 1 檔'); await p.click('#srBar [data-u]'); await p.waitForFunction(() => /已復原/.test(document.querySelector('#srBar').textContent)); ok(snap() === base, '復原後和原本相同'); ok(!errs.length, '沒有 JS 錯誤 ' + errs.slice(0, 2).join('；')); await ctx.close(); }
console.log(fails ? `有 ${fails} 項沒過` : '全部通過'); await b.close(); process.exit(fails ? 1 : 0);
