// 模擬帳戶「開盤預約單」：API（functions/api/paper.js）＋畫面（模擬投資頁、K 線圖小下單視窗）檢查（本機假網站＋假資料，不連外）
//   node tools/perf/paperpending.mjs <網站根目錄> [輸出資料夾=/tmp/paperpending]
//   全程用假時間（tools/perf/fakeclock.mjs，伺服器和瀏覽器同一個時鐘，不管哪天幾點跑都一樣）：先固定在週六 12/19 10:00（收盤後），之後撥到週一 12/21 09:30 開盤後：
//   1. 收盤後下單預設變成開盤預約單（現金不扣、保留）、可用現金不夠擋下、預約賣單保留股數、選「現在成交」馬上成交、取消預約
//   2. 模擬投資頁：成交方式選項、開盤預約單列表（可取消）、頁首「預約單保留」；K 線圖小下單視窗：成交方式選項、預約成功畫面；375／1280 截圖、沒有 JS 錯誤
//   3. 週一開盤後讀取：預約單用開盤價成交（先賣後買）、交易紀錄標「開盤預約成交」
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { clock } from './fakeclock.mjs';
// 假資料的交易日照「載入 mock.mjs 那一刻」的今天算：先撥好時間再載入（最後一個交易日＝週五 12/18）
clock.set('2026-12-19T10:00'); const setTpe = s => clock.set(s);
const { startMock, SESSION_INIT, CODES, series, SITE } = await import('./mock.mjs');
const root = path.resolve(process.argv[2] || process.cwd()), OUT = process.argv[3] || '/tmp/paperpending';
fs.mkdirSync(OUT, { recursive: true });
const m = await startMock({ root, net: { rtt: 5, bw: 1e9, lines: { cold: 10, hot: 5 }, sb: 5, sbBig: 5, stat: 1, api: 5 } });
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };


const DB = { vt_accounts: [], vt_positions: [], vt_orders: [], vt_equity: [], vt_admins: [], positions: [], settings: [] }; let ID = 100;
const filt = (rows, qs) => { const P = new URLSearchParams(qs); let R = rows;
  for (const [k, v] of P) { if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)) continue;
    if (v.startsWith('eq.')) R = R.filter(r => String(r[k]) === decodeURIComponent(v.slice(3)));
    else if (v.startsWith('in.(')) { const S = v.slice(4, -1).split(','); R = R.filter(r => S.includes(String(r[k]))); }
    else if (v === 'is.null') R = R.filter(r => r[k] == null);
    else if (v.startsWith('like.')) { const re = new RegExp('^' + decodeURIComponent(v.slice(5)).split('*').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$'); R = R.filter(r => re.test(r[k] || '')); } }
  const o = P.get('order'); if (o === 'season.desc') R = R.slice().sort((a, b) => b.season - a.season); else if (o === 'season') R = R.slice().sort((a, b) => a.season - b.season); else if (o === 'd') R = R.slice().sort((a, b) => a.d < b.d ? -1 : 1);
  else if (o === 'created_at.desc') R = R.slice().sort((a, b) => a.created_at < b.created_at ? 1 : -1); else if (o === 'created_at') R = R.slice().sort((a, b) => a.created_at < b.created_at ? -1 : 1);
  const lim = P.get('limit'); return lim ? R.slice(0, +lim) : R; };
const INNER = globalThis.fetch;
globalThis.fetch = async (u, init = {}) => {
  const href = String(u instanceof URL ? u.href : u.url || u);
  const mm = href.match(/^https:\/\/db\.test\/rest\/v1\/(\w+)\??(.*)$/);
  if (mm && mm[1] === 'daily_plan') return new Response('[]', { headers: { 'Content-Type': 'application/json' } });
  if (mm && DB[mm[1]]) { const [, t, qs] = mm; const method = (init.method || 'GET').toUpperCase(); const J = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
    if (method === 'GET') return J(filt(DB[t], qs));
    if (method === 'POST') { const rows = JSON.parse(init.body); const on = new URLSearchParams(qs).get('on_conflict'); const out = [];
      for (const r of rows) { if (on) { const ks = on.split(','); const e = DB[t].find(x => ks.every(k => String(x[k]) === String(r[k]))); if (e) { Object.assign(e, r); out.push(e); continue; } }
        const n = { id: ++ID, created_at: new Date(Date.now()).toISOString(), status: t === 'vt_orders' ? 'pending' : undefined, ...r }; DB[t].push(n); out.push(n); } return J(out); }
    if (method === 'PATCH') { const b = JSON.parse(init.body); const R = filt(DB[t], qs); for (const r of R) Object.assign(r, b); return J(R); } // 有條件 PATCH 回傳改到的列（claim）
    if (method === 'DELETE') { const del = new Set(filt(DB[t], qs)); DB[t] = DB[t].filter(r => !del.has(r)); return J([]); } }
  return INNER(u, init);
};
const PAPER = await import(pathToFileURL(path.join(root, 'functions/api/paper.js')).href);
const { fee, tax } = await import(pathToFileURL(path.join(root, 'shared/vtrade.js')).href);
const ENV = { SUPABASE_SERVICE_KEY: 'test', SUPABASE_URL: 'https://db.test' };
const callPaper = async (method, qs = '', body) => { const req = new Request(`${SITE}/api/paper` + qs, { method, headers: { Authorization: 'Bearer ' + 'x'.repeat(60), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return method === 'POST' ? PAPER.onRequestPost({ request: req, env: ENV }) : PAPER.onRequestGet({ request: req, env: ENV }); };
const post = async b => { const r = await callPaper('POST', '', b); return { status: r.status, ...(await r.json()) }; };
const get = async () => (await callPaper('GET')).json();

const C = CODES.slice(20, 26), px = c => series(c).at(-1).c, live = c => +(px(c) * (1 + ((+c % 7) - 3) / 100)).toFixed(2);
DB.vt_accounts = [{ id: 1, user_id: 'u1', email: 'u@test', season: 1, start_cash: 1000000, cash: 1000000, started_at: '2026-12-01T01:00:00Z', active: true, start_ix: 9000 }];
DB.vt_positions = [{ account_id: 1, user_id: 'u1', code: C[5], name: '測試' + C[5], shares: 2000, cost: Math.round(px(C[5]) * 2000), first_buy: '2026-12-01', signal: 'none' }];

console.log('收盤後（週六 12/19 10:00）下單');
const G0 = await get(); ok(G0.marketOpen === false && G0.nextOpen === '2026-12-21' && G0.reserve && G0.reserve.out === 0, `收盤後：marketOpen=false、下個交易日 ${G0.nextOpen}、還沒有保留`);
const p0 = live(C[0]); const b1 = await post({ action: 'order', code: C[0], side: 'buy', shares: 1000, note: '測試預約' });
const o1 = DB.vt_orders.find(o => o.id === (b1.order || {}).id);
ok(b1.ok && b1.pending && b1.day === '2026-12-21' && o1 && o1.status === 'pending' && +o1.price === p0 && /^開盤預約單：12\/21 開盤價成交/.test(o1.reason) && DB.vt_accounts[0].cash === 1000000, `預設變成開盤預約單（參考價 ${o1 && o1.price}、現金不扣：${DB.vt_accounts[0].cash}）`);
const need1 = p0 * 1000 + fee(p0 * 1000); const G1 = await get();
ok(G1.reserve.out === Math.round(need1) && G1.orders.some(o => o.id === o1.id && o.status === 'pending'), `讀取：保留 ${G1.reserve.out}（＝參考價×股數＋手續費）、委託裡有這筆預約單`);
const big = Math.floor((1000000 - need1) / (live(C[1]) * 1.001425)) + 50; const b2 = await post({ action: 'order', code: C[1], side: 'buy', shares: big });
ok(b2.status === 400 && /可用現金不夠/.test(b2.error) && /已保留給還沒成交的開盤預約單/.test(b2.error), `現金保留：超過可用現金擋下（${b2.error}）`);
const s1 = await post({ action: 'order', code: C[5], side: 'sell', shares: 2000 }); const s2 = await post({ action: 'order', code: C[5], side: 'sell', shares: 1000 });
ok(s1.pending && s2.status === 400 && /已經有開盤預約賣單/.test(s2.error), `預約賣單保留股數：再賣一次擋下（${s2.error}）`);
const cash0 = DB.vt_accounts[0].cash, pN = live(C[2]); const n1 = await post({ action: 'order', code: C[2], side: 'buy', shares: 1000, when: 'now' });
ok(n1.ok && n1.filled && +n1.order.price === pN && /收盤後選「現在成交」/.test(n1.order.reason) && Math.abs(DB.vt_accounts[0].cash - (cash0 - pN * 1000 - fee(pN * 1000))) < 1e-6, `選「現在成交」：最新成交價 ${pN} 馬上成交、現金扣掉（${n1.order && n1.order.reason}）`);
const c1 = await post({ action: 'cancel', id: o1.id }); const c2 = await post({ action: 'cancel', id: o1.id });
ok(c1.ok && DB.vt_orders.find(o => o.id === o1.id).status === 'cancelled' && c2.status === 400, '取消預約：變成取消，再取消一次擋下');
const b3 = await post({ action: 'order', code: C[3], side: 'buy', shares: 2000, note: '週一開盤買' }); const b4 = await post({ action: 'order', code: C[4], side: 'buy', shares: 500 });
ok(b3.pending && b4.pending, '再預約兩筆買單（給畫面和週一成交用）');

// ---------- 畫面 ----------
const b = await chromium.launch({ args: ['--ignore-certificate-errors'] }); const errs = [];
for (const WD of [375, 1280]) {
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: WD, height: 900 }, isMobile: WD < 600, hasTouch: WD < 600, deviceScaleFactor: 1 });
  await ctx.addInitScript(SESSION_INIT); await clock.page(ctx); // 瀏覽器也是 12/19 10:00
  await ctx.route('**/api/paper*', async r => { const q = r.request(); const u = new URL(q.url()); const res = await callPaper(q.method(), u.search, q.method() === 'POST' ? JSON.parse(q.postData() || '{}') : null); r.fulfill({ status: res.status, headers: { 'content-type': 'application/json' }, body: await res.text() }); });
  const p = await ctx.newPage(); p.on('pageerror', e => errs.push(`[${WD}] pageerror ${e.message}`)); p.on('console', c => { if (c.type() === 'error' && !/favicon|Failed to load resource/.test(c.text())) errs.push(`[${WD}] ${c.text()}`); });
  await p.goto(`${SITE}/paper.html`); await p.waitForSelector('#vtpend', { timeout: 60000 }); await p.waitForTimeout(800);
  const t = await p.$eval('#vt', e => e.innerText); const st = await p.$eval('#status', e => e.innerText);
  ok(/下單預設 12\/21 開盤成交/.test(st) && /預約單保留/.test(t), `[${WD}] 頁首「收盤後：下單預設 12/21 開盤成交」、現金旁「預約單保留」`);
  const pend = await p.$eval('#vtpend', e => e.innerText); ok(/開盤預約單\s*3 筆/.test(pend) && /12\/21 開盤價/.test(pend) && (await p.$$('#vtpend [data-cancel]')).length === 3, `[${WD}] 開盤預約單 3 筆（2 買 1 賣），每筆可取消`);
  ok(await p.$('#ticket input[name="twhen"][value="open"]:checked') && await p.$('#ticket input[name="twhen"][value="now"]'), `[${WD}] 下單區有「成交方式」：預設開盤成交、可選現在成交`);
  ok(/開盤預約取消/.test(t) && /收盤後選「現在成交」/.test(t), `[${WD}] 交易紀錄：取消的預約單標「開盤預約取消」、現在成交那筆寫清楚`);
  await p.screenshot({ path: `${OUT}/paper_pending_${WD}.png`, fullPage: true });
  await (await p.$('#vtpend')).screenshot({ path: `${OUT}/paper_pending_list_${WD}.png` }).catch(() => {});
  await (await p.$('#ticket')).screenshot({ path: `${OUT}/paper_ticket_${WD}.png` }).catch(() => {});
  // 下單區：預約買進 → 確認視窗寫「12/21 開盤價」→ 已預約
  await p.fill('#tcode', C[1]); await p.press('#tcode', 'Enter'); await p.waitForFunction(() => /現價/.test(document.querySelector('#tinfo').textContent), null, { timeout: 15000 });
  ok(/12\/21 開盤價成交/.test(await p.$eval('#tinfo', e => e.innerText)), `[${WD}] 下單資訊：「12/21 開盤價成交（現價只當參考）」`);
  await p.click('#tgo'); await p.waitForSelector('.vtmodal'); const ct = await p.$eval('.vtmodal', e => e.innerText);
  ok(/12\/21 開盤價/.test(ct) && /開盤預約單/.test(ct) && /預約買進/.test(ct), `[${WD}] 確認視窗：12/21 開盤價（開盤預約單），按鈕「預約買進」`);
  await (await p.$('.vtbox')).screenshot({ path: `${OUT}/paper_confirm_${WD}.png` });
  await p.click('.vtmodal [data-x="1"]'); await p.waitForFunction(() => /已預約/.test(document.querySelector('#tmsg').textContent), null, { timeout: 20000 });
  await p.waitForFunction(() => document.querySelectorAll('#vtpend [data-cancel]').length === 4, null, { timeout: 15000 }).catch(() => {}); // 列表是送出後重新讀取才更新（機器忙的時候會比「已預約」晚一點）
  ok(/已預約.*12\/21 開盤價成交/.test(await p.$eval('#tmsg', e => e.innerText)) && (await p.$$('#vtpend [data-cancel]')).length === 4, `[${WD}] 送出：「已預約…12/21 開盤價成交」、列表變 4 筆`);
  // 取消剛剛那筆
  const last = DB.vt_orders.filter(o => o.status === 'pending').at(-1); await p.click(`[data-cancel="${last.id}"]`); await p.waitForSelector('.vtmodal'); await p.click('.vtmodal [data-x="1"]');
  await p.waitForFunction(() => document.querySelectorAll('#vtpend [data-cancel]').length === 3, null, { timeout: 20000 }); ok(DB.vt_orders.find(o => o.id === last.id).status === 'cancelled', `[${WD}] 列表按「取消」：那筆取消、剩 3 筆`);
  // K 線圖的小下單視窗
  const q = await ctx.newPage(); q.on('pageerror', e => errs.push(`[${WD}] chart pageerror ${e.message}`));
  await q.goto(`${SITE}/chart.html#${C[1]}`); await q.waitForFunction(() => !!window.QuickOrder, null, { timeout: 30000 }); await q.waitForTimeout(500);
  await q.evaluate(c => QuickOrder.open(c, 'buy', { name: '測試' }), C[1]); await q.waitForSelector('.qobox #qoGo', { timeout: 30000 }); await q.waitForTimeout(300);
  const qt = await q.$eval('.qobox', e => e.innerText);
  ok(/12\/21 開盤成交/.test(qt) && /現在用最新成交價成交/.test(qt) && /已保留/.test(qt) && /預約買進/.test(await q.$eval('#qoGo', e => e.textContent)), `[${WD}] 小下單視窗：成交方式（預設 12/21 開盤成交）、可用現金寫已保留、按鈕「預約買進」`);
  await (await q.$('.qobox')).screenshot({ path: `${OUT}/quickorder_open_${WD}.png` });
  await q.check('.qobox input[name="qowhen"][value="now"]'); await q.waitForTimeout(200); ok(/確認買進/.test(await q.$eval('#qoGo', e => e.textContent)), `[${WD}] 改選「現在成交」：按鈕變「確認買進」`);
  await q.check('.qobox input[name="qowhen"][value="open"]'); await q.waitForTimeout(200);
  await q.fill('#qoQty', '1'); await q.click('#qoGo'); await q.waitForFunction(() => /已預約/.test((document.querySelector('.qobox h3') || {}).textContent || ''), null, { timeout: 20000 });
  const qd = await q.$eval('.qobox', e => e.innerText); ok(/12\/21 開盤價/.test(qd) && /可以取消/.test(qd), `[${WD}] 小下單視窗送出：「已預約：開盤成交」畫面`);
  await (await q.$('.qobox')).screenshot({ path: `${OUT}/quickorder_done_${WD}.png` });
  const mine = DB.vt_orders.filter(o => o.status === 'pending').at(-1); await post({ action: 'cancel', id: mine.id }); // 復原，給下一個寬度
  await q.close(); await ctx.close();
}

console.log('週一 12/21 09:30（開盤後）讀取');
setTpe('2026-12-21T09:30');
const before = DB.vt_accounts[0].cash; const G2 = await get(); const O = id => DB.vt_orders.find(o => o.id === id);
const so = O(s1.order.id), bo3 = O(b3.order.id), bo4 = O(b4.order.id);
ok([so, bo3, bo4].every(o => o.status === 'filled' && /^開盤預約成交：2026-12-21 開盤價/.test(o.reason) && o.filled_d === '2026-12-21'), `3 筆預約單都用開盤價成交：${[so, bo3, bo4].map(o => o.code + ' ' + o.side + ' @' + o.price).join('、')}`);
ok([so, bo3, bo4].every(o => +o.price === px(o.code)), '成交價＝當天開盤價（假報價的開盤＝前一天收盤）');
const amt = c => O(c).price * O(c).shares; const sa = amt(s1.order.id), ba = amt(b3.order.id) + amt(b4.order.id);
ok(Math.abs(DB.vt_accounts[0].cash - (before + sa - fee(sa) - tax(sa) - ba - fee(amt(b3.order.id)) - fee(amt(b4.order.id)))) < 1e-6 && !DB.vt_positions.some(p => p.code === C[5]) && DB.vt_positions.find(p => p.code === C[3]).shares === 2000, `現金、持股更新（現金 ${Math.round(DB.vt_accounts[0].cash)}）`);
ok(G2.reserve.out === 0 && G2.orders.filter(o => o.status === 'filled' && /^開盤預約成交/.test(o.reason)).length === 3 && G2.positions.some(p => p.code === C[3]), '這次讀取就看到成交結果（保留歸零）');
ok(await get().then(G => G.orders.filter(o => /^開盤預約成交/.test(o.reason)).length === 3), '再讀一次不會重複成交');
// 交易紀錄標籤
{ const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: 375, height: 900 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(SESSION_INIT); await clock.page(ctx); await ctx.route('**/api/paper*', async r => { const q = r.request(); const u = new URL(q.url()); const res = await callPaper(q.method(), u.search, q.method() === 'POST' ? JSON.parse(q.postData() || '{}') : null); r.fulfill({ status: res.status, headers: { 'content-type': 'application/json' }, body: await res.text() }); });
  const p = await ctx.newPage(); p.on('pageerror', e => errs.push(`[375 週一] pageerror ${e.message}`));
  await p.goto(`${SITE}/paper.html`); await p.waitForSelector('#vt .tagpend', { timeout: 60000 }); const t = await p.$eval('#vt', e => e.innerText);
  ok((t.match(/開盤預約成交/g) || []).length >= 3 && !(await p.$('#vtpend')), '交易紀錄：3 筆標「開盤預約成交」、預約單列表沒了');
  await p.screenshot({ path: `${OUT}/paper_filled_375.png`, fullPage: true }); await ctx.close(); }

ok(!errs.length, `沒有 JS 錯誤${errs.length ? '：' + errs.slice(0, 6).join(' / ') : ''}`);
await b.close(); await m.close(); console.log(fails ? `\n${fails} 項失敗` : '\n全部通過'); process.exit(fails ? 1 : 0);
