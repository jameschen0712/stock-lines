// 模擬投資「帶入真實持股」換算的畫面檢查（本機假網站＋假資料，不連外）
//   node tools/perf/paperimport.mjs <網站根目錄> [輸出資料夾=/tmp/importfix]
//   情境：第 2 期（舊的帶入：成本記成真實成本、起始資金＝現金＋真實成本）帶入 5 檔，賣掉 4 檔、1 檔還持有；
//   檢查頁首起始資金／報酬、成績分析、交易紀錄、持股卡片的「你的真實成本」、各期紀錄、管理者學員成績；375／1280 截圖、沒有 JS 錯誤。
//   另外用 API 開一期新的帶入（open + import_real），確認起始資金＝現金＋帶入當下市值、有帶入紀錄。
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { startMock, SESSION_INIT, CODES, series } from './mock.mjs';
const root = path.resolve(process.argv[2] || process.cwd()), OUT = process.argv[3] || '/tmp/importfix';
fs.mkdirSync(OUT, { recursive: true });
const m = await startMock({ root, net: { rtt: 5, bw: 1e9, lines: { cold: 10, hot: 5 }, sb: 5, sbBig: 5, stat: 1, api: 5 } });
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };

const DB = { vt_accounts: [], vt_positions: [], vt_orders: [], vt_equity: [], vt_admins: [{ user_id: 'u1' }], positions: [], settings: [] }; let ID = 100;
const filt = (rows, qs) => { const P = new URLSearchParams(qs); let R = rows;
  for (const [k, v] of P) { if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)) continue;
    if (v.startsWith('eq.')) R = R.filter(r => String(r[k]) === decodeURIComponent(v.slice(3)));
    else if (v.startsWith('in.(')) { const S = v.slice(4, -1).split(','); R = R.filter(r => S.includes(String(r[k]))); }
    else if (v === 'is.null') R = R.filter(r => r[k] == null);
    else if (v.startsWith('like.')) { const re = new RegExp('^' + decodeURIComponent(v.slice(5)).split('*').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$'); R = R.filter(r => re.test(r[k] || '')); } }
  const o = P.get('order'); if (o === 'season.desc') R = R.slice().sort((a, b) => b.season - a.season); else if (o === 'season') R = R.slice().sort((a, b) => a.season - b.season); else if (o === 'd.desc') R = R.slice().sort((a, b) => a.d < b.d ? 1 : -1); else if (o === 'd') R = R.slice().sort((a, b) => a.d < b.d ? -1 : 1);
  const lim = P.get('limit'); return lim ? R.slice(0, +lim) : R; };
const INNER = globalThis.fetch;
globalThis.fetch = async (u, init = {}) => {
  const href = String(u instanceof URL ? u.href : u.url || u);
  const mm = href.match(/^https:\/\/db\.test\/rest\/v1\/(\w+)\??(.*)$/);
  if (mm && mm[1] === 'index_daily') { const qs = new URLSearchParams(mm[2]); const lim = qs.get('limit'); qs.delete('limit'); const R = await (await INNER(`https://db.test/rest/v1/index_daily?${qs}`)).json();
    if (qs.get('order') === 'd.desc') R.sort((a, b) => a.d < b.d ? 1 : -1); return new Response(JSON.stringify(lim ? R.slice(0, +lim) : R), { headers: { 'Content-Type': 'application/json' } }); }
  if (mm && DB[mm[1]]) { const [, t, qs] = mm; const method = (init.method || (u.method) || 'GET').toUpperCase(); const J = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
    if (method === 'GET') return J(filt(DB[t], qs));
    if (method === 'POST') { const rows = JSON.parse(init.body); const on = new URLSearchParams(qs).get('on_conflict'); const out = [];
      for (const r of rows) { if (on) { const ks = on.split(','); const e = DB[t].find(x => ks.every(k => String(x[k]) === String(r[k]))); if (e) { Object.assign(e, r); out.push(e); continue; } }
        const n = { id: ++ID, created_at: new Date().toISOString(), started_at: t === 'vt_accounts' ? new Date().toISOString() : undefined, active: t === 'vt_accounts' ? true : undefined, ...r }; DB[t].push(n); out.push(n); } return J(out); }
    if (method === 'PATCH') { const b = JSON.parse(init.body); for (const r of filt(DB[t], qs)) Object.assign(r, b); return J([]); }
    if (method === 'DELETE') { const del = new Set(filt(DB[t], qs)); DB[t] = DB[t].filter(r => !del.has(r)); return J([]); } }
  const res = await INNER(u, init);
  // 假 Yahoo 日線只有 41 根，把脈要 60 根以上：前面接上同一支假股票更早的日線（和 papermentor.mjs 一樣）
  if (href.includes('FinanceChartService.ApacLibraCharts') && href.includes('period=d')) { const j = await res.json(); for (const x of j) { const q = x.chart.indicators.quote[0], T = x.chart.timestamp; const d0 = new Date(T[0] * 1000).toISOString().slice(0, 10);
      const sym = x.symbol, c = sym.startsWith('^') ? null : sym.split('.')[0]; let pre = c ? series(c).filter(r => r.d < d0).slice(-260) : [];
      if (!c) { const D = series('1101').filter(r => r.d < d0).slice(-260); pre = D.map((r, i) => { const v = q.close[0] * (0.93 + 0.07 * i / D.length); return { d: r.d, o: v, h: v * 1.003, l: v * 0.997, c: v, v: 3e8 }; }); }
      x.chart.timestamp = [...pre.map(r => Date.parse(r.d + 'T01:00:00Z') / 1000), ...T]; for (const [k, f] of [['open', 'o'], ['high', 'h'], ['low', 'l'], ['close', 'c'], ['volume', 'v']]) q[k] = [...pre.map(r => f === 'v' ? Math.round(r.v / 1000) : r[f]), ...q[k]]; }
    return new Response(JSON.stringify(j), { headers: { 'Content-Type': 'application/json' } }); }
  return res;
};
const PAPER = await import(pathToFileURL(path.join(root, 'functions/api/paper.js')).href);
const { fill, fee, tax } = await import(pathToFileURL(path.join(root, 'shared/vtrade.js')).href);
const ENV = { SUPABASE_SERVICE_KEY: 'test', SUPABASE_URL: 'https://db.test' };
const callPaper = async (method, qs = '', body) => { const req = new Request('https://localhost:8443/api/paper' + qs, { method, headers: { Authorization: 'Bearer ' + 'x'.repeat(60), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return method === 'POST' ? PAPER.onRequestPost({ request: req, env: ENV }) : PAPER.onRequestGet({ request: req, env: ENV }); };

// ---------- 第 2 期：舊的帶入（5 檔，真實成本比帶入那天收盤高） ----------
const S = series(CODES[0]); const DAY = S.at(-6).d; // 帶入那天：5 個交易日前（假 Yahoo 日線有最近 40 根）
const PICK = CODES.slice(10, 15).map((c, i) => { const R = series(c), b = R.find(r => r.d === DAY), sh = [1000, 2000, 500, 3000, 1000][i];
  return { code: c, name: '測試' + c, shares: sh, px0: b.c, real: Math.round(b.c * (i === 4 ? 0.8 : 1.35) * 100) / 100, sellPx: R.at(-3).c, sell: i < 4 ? sh : 0 }; });
const CASH0 = 200000, REAL = PICK.reduce((a, x) => a + x.real * x.shares, 0), V0 = PICK.reduce((a, x) => a + x.px0 * x.shares, 0);
DB.vt_accounts = [{ id: 1, user_id: 'u1', email: 'u@test', season: 1, start_cash: 1000000, cash: 1012345, started_at: '2026-11-01T01:00:00Z', ended_at: DAY + 'T02:00:00Z', active: false, start_ix: 9000 },
  { id: 2, user_id: 'u1', email: 'u@test', season: 2, start_cash: Math.round(CASH0 + REAL), cash: CASH0, started_at: DAY + 'T03:00:00Z', active: true, start_ix: 8000 }];
DB.vt_equity = [{ account_id: 1, user_id: 'u1', d: DAY, cash: 1012345, value: 0, total: 1012345, ix: 9100 }];
DB.vt_positions = PICK.map(x => ({ account_id: 2, user_id: 'u1', code: x.code, name: x.name, shares: x.shares, cost: Math.round(x.real * x.shares), first_buy: '2025-06-02', signal: 'real' }));
const A2 = DB.vt_accounts[1];
for (const x of PICK.filter(x => x.sell)) { const o = { account_id: 2, user_id: 'u1', code: x.code, name: x.name, side: 'sell', shares: x.sell, signal: null, note: null };
  const r = await fill({ get: async p => (await (await globalThis.fetch('https://db.test/rest/v1/' + p)).json()), patch: async (p, b) => { await globalThis.fetch('https://db.test/rest/v1/' + p, { method: 'PATCH', body: JSON.stringify(b) }); }, del: async p => { await globalThis.fetch('https://db.test/rest/v1/' + p, { method: 'DELETE' }); }, insert: async () => [] }, A2, o, x.sellPx, { date: S.at(-3).d });
  DB.vt_orders.push({ id: ++ID, ...o, ...r, filled_at: S.at(-3).d + 'T03:00:00Z', created_at: S.at(-3).d + 'T03:00:00Z', reason: '測試賣出' }); }
// 每天的資產紀錄（市值算法，本來就對）
DB.vt_equity.push(...S.slice(-6, -1).map((r, i) => ({ account_id: 2, user_id: 'u1', d: r.d, cash: CASH0, value: Math.round(V0 * (1 + i * 0.002)), total: Math.round(CASH0 + V0 * (1 + i * 0.002)), ix: 9000 + i * 10 })));
const oldReal = DB.vt_orders.reduce((a, o) => a + +o.pnl, 0);
console.log(`假資料：帶入日 ${DAY}，真實成本 ${Math.round(REAL)}，帶入日市值 ${Math.round(V0)}，舊算法已實現 ${oldReal}`);

console.log('API（讀取時換算）');
const G = await (await callPaper('GET')).json();
const want = Math.round(CASH0 + V0);
ok(G.account.start_cash === want && G.account.start_cash_real === Math.round(CASH0 + REAL), `起始資金 ${G.account.start_cash} ＝ 帶入時現金 ${CASH0} ＋ 帶入日市值 ${Math.round(V0)}（舊的 ${G.account.start_cash_real}）`);
const simSells = G.orders.filter(o => o.side === 'sell');
ok(simSells.every(o => { const x = PICK.find(y => y.code === o.code), amt = x.sellPx * x.sell; return o.imported && o.pnl === Math.round(amt - fee(amt) - tax(amt) - x.px0 * x.sell); }), `已實現（模擬）＝（賣出價 − 帶入日收盤）× 股數 − 費用：合計 ${simSells.reduce((a, o) => a + o.pnl, 0)}；真實 ${simSells.reduce((a, o) => a + o.pnl_real, 0)}（參考）`);
const held = G.positions.find(p => p.code === PICK[4].code);
ok(held.import_px === PICK[4].px0 && held.cost === Math.round(PICK[4].px0 * PICK[4].shares) && held.real_cost === Math.round(PICK[4].real * PICK[4].shares) && held.first_buy === DAY, '還持有的那檔：模擬成本＝帶入價 × 股數，真實成本另外保留，買進日＝帶入日');
ok(G.account.import && G.account.import.items.length === 5 && G.account.import.realCost === Math.round(REAL) && Math.abs(G.account.start_ix - 8000) > 1, `帶入資訊 5 檔、真實成本合計、加權起點換成帶入日（${G.account.start_ix}）`);
const S2 = G.seasons.find(x => x.id === 2), S1 = G.seasons.find(x => x.id === 1); ok(S2.start_cash === want && S1.start_cash === 1000000, '各期紀錄：第 2 期起始資金換算、第 1 期不動');
const total = G.equity.at(-1).total, ret = total / G.account.start_cash - 1, oldRet = total / G.account.start_cash_real - 1;
ok(Math.abs(ret) < 0.1 && oldRet < -0.15, `報酬：舊 ${(oldRet * 100).toFixed(2)}% → 新 ${(ret * 100).toFixed(2)}%`);
const AD = await (await callPaper('GET', '?all=1')).json(); const r2 = AD.rows.find(r => r.id === 2);
ok(r2.start_cash === want && Math.abs(r2.ret - ((r2.total) / want - 1)) < 1e-9 && r2.imported && r2.wins === simSells.filter(o => o.pnl > 0).length, `管理者學員成績：起始 ${r2.start_cash}、報酬 ${(r2.ret * 100).toFixed(2)}%、賺錢 ${r2.wins}/${r2.closed}`);
const PU = await (await callPaper('GET', '?pulse=1')).json(); const pc = PU.pulse && PU.pulse.cards && PU.pulse.cards.find(c => c.code === PICK[4].code);
ok(pc && pc.hold && Math.abs(pc.hold.cost - PICK[4].px0) < 0.01 && pc.hold.buy_date === DAY, `導師病歷卡也用帶入價當成本、帶入日當買進日（${pc && pc.hold ? pc.hold.cost + '，' + pc.hold.buy_date : pc && pc.error}）`);

// ---------- 畫面 ----------
const b = await chromium.launch({ args: ['--ignore-certificate-errors'] }); const errs = [];
for (const WD of [375, 1280]) {
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: WD, height: 900 }, isMobile: WD < 600, hasTouch: WD < 600, deviceScaleFactor: 1 });
  await ctx.addInitScript(SESSION_INIT);
  await ctx.route('**/api/paper*', async r => { const q = r.request(); const u = new URL(q.url()); const res = await callPaper(q.method(), u.search, q.method() === 'POST' ? JSON.parse(q.postData() || '{}') : null); r.fulfill({ status: res.status, headers: { 'content-type': 'application/json' }, body: await res.text() }); });
  const p = await ctx.newPage(); p.on('pageerror', e => errs.push(`[${WD}] pageerror ${e.message}`)); p.on('console', c => { if (c.type() === 'error' && !/favicon|Failed to load resource/.test(c.text())) errs.push(`[${WD}] ${c.text()}`); });
  await p.goto('https://localhost:8443/paper.html'); await p.waitForFunction(() => { const e = document.querySelector('#vttoday'); return e && !/計算中/.test(e.textContent); }, null, { timeout: 60000 });
  await p.waitForFunction(() => !!document.querySelector('#adminBox table'), null, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(800);
  const t = await p.$eval('#vt', e => e.innerText); if (WD === 375) fs.writeFileSync(`${OUT}/paper_import.txt`, t);
  const n = v => Math.round(v).toLocaleString('zh-TW');
  ok(t.includes(`起始 ${n(want)}`) && t.includes(`帶入 5 檔真實持股`) && t.includes(`帶入時現金 ${n(CASH0)}`) && t.includes(`舊算法把起始資金記成 ${n(CASH0 + REAL)}`), `[${WD}] 頁首起始 ${n(want)}、帶入說明（帶入時現金＋持股市值、舊算法的數字）`);
  ok(/帶入的真實持股\s+4 筆/.test(t) && /用你的真實成本算是 -?[\d,]+ 元（只當參考/.test(t), `[${WD}] 成績分析：帶入的 4 筆用模擬成本，另寫真實成本算的（參考）`);
  ok((t.match(/\n帶入\t|\t帶入\t/g) || []).length >= 5 || (await p.$$('.vtimprow')).length === 5, `[${WD}] 交易紀錄：5 筆「帶入」列`);
  await p.waitForFunction(() => !!document.querySelector('#phold .phreal'), null, { timeout: 15000 }).catch(() => {});
  const rl = await p.$eval('#phold', e => e.innerText).catch(() => ''); ok(/你的真實成本均價/.test(rl) && /參考，不算進模擬成績/.test(rl), `[${WD}] 持股卡片：你的真實成本均價、真實損益（參考）`);
  const ad = await p.$eval('#adminBox', e => e.innerText).catch(() => ''); ok(ad.includes(n(want)), `[${WD}] 管理者學員成績：起始資金 ${n(want)}`);
  await p.screenshot({ path: `${OUT}/paper_import_${WD}.png`, fullPage: true });
  await (await p.$('.vtsum')).screenshot({ path: `${OUT}/paper_import_sum_${WD}.png` }).catch(() => {});
  await (await p.$('#phold')).screenshot({ path: `${OUT}/paper_import_cards_${WD}.png` }).catch(() => {});
  await ctx.close(); }

// ---------- 新的帶入：開新一期 ----------
console.log('開新一期（新的帶入）');
DB.positions = PICK.slice(0, 3).map((x, i) => ({ id: i + 1, user_id: 'u1', code: x.code, name: x.name, shares: x.shares, buy_price: x.real, buy_date: '2025-06-02', sell_date: null }));
const QQ = await (await callPaper('POST', '', { action: 'open', start_cash: 50000, import_real: true })).json();
ok(QQ.ok && QQ.imported === 3, '帶入 3 檔');
const N = await (await callPaper('GET')).json(); const mk = DB.vt_orders.filter(o => o.account_id === N.account.id && o.side === 'import');
const v0 = mk.reduce((a, o) => a + o.price * o.shares, 0);
ok(mk.length === 3 && mk.every(o => o.status === 'info' && o.price > 0) && N.account.start_cash === Math.round(50000 + v0) && DB.vt_accounts.find(a => a.id === N.account.id).start_cash === Math.round(50000 + v0), `起始資金（存的、讀的都）＝ 50,000 ＋ 帶入當下市值 ${Math.round(v0)}；帶入紀錄 3 筆`);
ok(!N.orders.some(o => o.status === 'info') && N.positions.every(p => p.import_px && p.real_cost), '交易紀錄不混進帶入紀錄；持股有模擬成本＋真實成本');
ok(Math.abs(N.equity.at(-1).total / N.account.start_cash - 1) < 0.001, `剛開的一期報酬 ≈ 0（${((N.equity.at(-1).total / N.account.start_cash - 1) * 100).toFixed(3)}%）`);

ok(!errs.length, `沒有 JS 錯誤${errs.length ? '：' + errs.slice(0, 6).join(' / ') : ''}`);
await b.close(); await m.close(); console.log(fails ? `\n${fails} 項失敗` : '\n全部通過'); process.exit(fails ? 1 : 0);
