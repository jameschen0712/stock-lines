// 模擬投資「帶入真實持股」的畫面檢查（本機假網站＋假資料，不連外）
//   node tools/perf/paperimport.mjs <網站根目錄> [輸出資料夾=/tmp/realcost]
//   2026-12-21 起全部用券商真實成本（shared/vimport.js MODE='real'）：
//   情境：第 2 期（成本記成真實成本、起始資金＝現金＋真實成本）帶入 5 檔，賣掉 4 檔、1 檔還持有；
//   檢查頁首起始資金／報酬、帶入說明、成績分析、交易紀錄的「帶入」列（成交價＝真實均價）、賣出列沒有「真實 …」小字、持股卡片沒有參考行、
//   各期紀錄、管理者學員成績、導師病歷卡都用真實成本；375／1280 截圖、沒有 JS 錯誤。
//   另外用 API 開一期新的帶入（open + import_real），確認起始資金＝現金＋真實成本合計、大盤起點＝帶入當下、有帶入紀錄。
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { startMock, SESSION_INIT, CODES, series } from './mock.mjs';
const root = path.resolve(process.argv[2] || process.cwd()), OUT = process.argv[3] || '/tmp/realcost';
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

console.log('API（真實成本，不換算）');
const G = await (await callPaper('GET')).json();
const want = Math.round(CASH0 + REAL);
ok(G.account.start_cash === want && G.account.start_cash_real === undefined, `起始資金 ${G.account.start_cash} ＝ 帶入時現金 ${CASH0} ＋ 真實成本合計 ${Math.round(REAL)}（資料庫存的）`);
const simSells = G.orders.filter(o => o.side === 'sell');
ok(simSells.length === 4 && simSells.every(o => { const x = PICK.find(y => y.code === o.code), amt = x.sellPx * x.sell; return !o.imported && o.pnl_real === undefined && Math.abs(o.pnl - (amt - fee(amt) - tax(amt) - Math.round(x.real * x.sell))) <= 1; }), `已實現＝（賣出價 − 真實均價）× 股數 − 費用：合計 ${simSells.reduce((a, o) => a + o.pnl, 0)}（＝資料庫 ${oldReal}）`);
const held = G.positions.find(p => p.code === PICK[4].code);
ok(!held.import_px && held.cost === Math.round(PICK[4].real * PICK[4].shares) && held.first_buy === '2025-06-02', `還持有的那檔：成本＝真實成本 ${held.cost}、買進日＝真實買進日 ${held.first_buy}`);
const IA = G.account.import;
ok(IA && IA.mode === 'real' && IA.items.length === 5 && IA.realCost === Math.round(REAL) && IA.items.every(x => { const y = PICK.find(z => z.code === x.code); return Math.abs(x.px - Math.round(y.real * y.shares) / y.shares) < 0.01; }) && Math.abs(G.account.start_ix - 8000) > 1, `帶入資訊 5 檔、均價＝真實均價、真實成本合計、加權起點從帶入日起算（${G.account.start_ix}）`);
const S2 = G.seasons.find(x => x.id === 2), S1 = G.seasons.find(x => x.id === 1); ok(S2.start_cash === want && !S2.start_cash_real && S1.start_cash === 1000000, '各期紀錄：第 2 期起始資金＝真實（沒有「原本記」）、第 1 期不動');
const total = G.equity.at(-1).total, ret = total / G.account.start_cash - 1;
ok(ret < -0.15, `報酬 ${(ret * 100).toFixed(2)}%（帶入前的虧損算進模擬成績）`);
{ const pv = G.positions.filter(p => +p.shares > 0).reduce((a, p) => a + p.shares * series(p.code).at(-1).c, 0), un = pv - G.positions.filter(p => +p.shares > 0).reduce((a, p) => a + +p.cost, 0);
  const tot = +G.account.cash + pv, rz = simSells.reduce((a, o) => a + o.pnl, 0);
  ok(Math.abs(tot - want - rz - un) <= 2, `對帳：總資產 − 起始資金 ${Math.round(tot - want)} ＝ 已實現 ${rz} ＋ 未實現 ${Math.round(un)}`); }
const AD = await (await callPaper('GET', '?all=1')).json(); const r2 = AD.rows.find(r => r.id === 2);
ok(r2.start_cash === want && Math.abs(r2.ret - ((r2.total) / want - 1)) < 1e-9 && r2.imported && r2.wins === simSells.filter(o => o.pnl > 0).length, `管理者學員成績：起始 ${r2.start_cash}、報酬 ${(r2.ret * 100).toFixed(2)}%、賺錢 ${r2.wins}/${r2.closed}`);
const PU = await (await callPaper('GET', '?pulse=1')).json(); const pc = PU.pulse && PU.pulse.cards && PU.pulse.cards.find(c => c.code === PICK[4].code);
ok(pc && pc.hold && Math.abs(pc.hold.cost - Math.round(PICK[4].real * PICK[4].shares) / PICK[4].shares) < 0.01 && pc.hold.buy_date === '2025-06-02', `導師病歷卡用真實成本、真實買進日（${pc && pc.hold ? pc.hold.cost + '，' + pc.hold.buy_date : pc && pc.error}）`);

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
  const md = d => +d.slice(5, 7) + '/' + +d.slice(8, 10);
  ok(t.includes(`起始 ${n(want)}`) && t.includes(`這一期 ${md(DAY)} 帶入 5 檔真實持股，成本用你在券商的真實成本（帶入前的損益也算在模擬成績裡）`) && !/舊算法|模擬成本用/.test(t), `[${WD}] 頁首起始 ${n(want)}、帶入說明改成真實成本、沒有舊說明`);
  ok(/帶入的真實持股\s+4 筆/.test(t) && !/用你的真實成本算是/.test(t), `[${WD}] 成績分析：帶入的 4 筆用真實成本，沒有另寫參考值`);
  const rows = await p.$$eval('.vtimprow', R => R.map(r => [...r.cells].map(c => c.innerText.trim())));
  ok(rows.length === 5 && rows.every(r => r[2] === '帶入' && r[8] === '帶入真實持股｜成本用你在券商的真實成本') && rows.every(r => { const y = PICK.find(z => r[1].includes(z.code)); const avg = Math.round(y.real * y.shares) / y.shares; return r[4] === avg.toLocaleString('zh-TW', { minimumFractionDigits: avg >= 1000 ? 0 : 2, maximumFractionDigits: avg >= 1000 ? 0 : 2 }); }), `[${WD}] 交易紀錄：5 筆「帶入」列、成交價＝真實均價（${rows.map(r => r[4]).join('、')}）、備註改成真實成本`);
  ok(!/真實 -?[\d,]+/.test(await p.$eval('#vt', e => [...e.querySelectorAll('table.mct td')].map(x => x.innerText).join('\n'))), `[${WD}] 賣出列沒有「真實 …」小字`);
  const rl = await p.$eval('#phold', e => e.innerText).catch(() => ''); ok(rl.length > 0 && !(await p.$('#phold .phreal')) && !/參考，不算進模擬成績/.test(rl), `[${WD}] 持股卡片：沒有「模擬成本／真實成本參考」那一行（成本就是真實）`);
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
const rc = PICK.slice(0, 3).reduce((a, x) => a + Math.round(x.real * x.shares), 0), NA = DB.vt_accounts.find(a => a.id === N.account.id);
ok(mk.length === 3 && mk.every(o => o.status === 'info' && o.price > 0) && N.account.start_cash === 50000 + rc && NA.start_cash === 50000 + rc, `起始資金（存的、讀的都）＝ 50,000 ＋ 真實成本合計 ${rc}；帶入紀錄 3 筆`);
ok(!N.orders.some(o => o.status === 'info') && N.positions.every(p => !p.import_px && p.cost === Math.round(PICK.find(x => x.code === p.code).real * p.shares)) && N.account.import.mode === 'real', '交易紀錄不混進帶入紀錄；持股成本＝真實成本');
ok(NA.start_ix > 0 && N.account.start_ix === NA.start_ix, `大盤比較從帶入當下起算（${N.account.start_ix}）`);
{ const pv = N.positions.reduce((a, p) => a + p.shares * series(p.code).at(-1).c, 0); const r = (+N.account.cash + pv) / N.account.start_cash - 1;
  ok(r < -0.05, `剛開的一期報酬 ${(r * 100).toFixed(2)}%（帶入前的虧損就算在裡面）`); }

ok(!errs.length, `沒有 JS 錯誤${errs.length ? '：' + errs.slice(0, 6).join(' / ') : ''}`);
await b.close(); await m.close(); console.log(fails ? `\n${fails} 項失敗` : '\n全部通過'); process.exit(fails ? 1 : 0);
