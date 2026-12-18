// 模擬投資頁「模擬持股 → 今日買點」小區的畫面檢查（本機假網站＋假資料，不連外）
//   node tools/perf/paperbuy.mjs <網站根目錄> [輸出資料夾=/tmp/paperbuy]
//   情境：盤中有買點（含已持有、漲停、超過 10 檔要展開）、收盤後（每日更新前）、每日更新後、大盤濾網沒過；375px／1280px 截圖
//   另外：「帶入下單」實際點一次（只填下單區、不成交）、點名稱在同頁開 K 線圖、沒有 JS 錯誤
//   判斷要和雷達同一套：同一份假資料，用 web/brkpts.js 在 Node 裡照雷達的算法算一次，比對檔數
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { startMock, SESSION_INIT } from './mock.mjs';
const root = path.resolve(process.argv[2] || process.cwd()), OUT = process.argv[3] || '/tmp/paperbuy';
fs.mkdirSync(OUT, { recursive: true });
const m = await startMock({ root, net: { rtt: 2, bw: 1e9, lines: { cold: 5, hot: 2 }, sb: 2, sbBig: 2, stat: 1, api: 2 } });
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };

// ---------- 假資料庫（模擬帳戶）----------
const DB = { vt_accounts: [], vt_positions: [], vt_orders: [], vt_equity: [], vt_admins: [] }; let ID = 100;
const filt = (rows, qs) => { const P = new URLSearchParams(qs); let R = rows;
  for (const [k, v] of P) { if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)) continue;
    if (v.startsWith('eq.')) R = R.filter(r => String(r[k]) === decodeURIComponent(v.slice(3)));
    else if (v.startsWith('in.(')) { const S = v.slice(4, -1).split(','); R = R.filter(r => S.includes(String(r[k]))); } }
  const lim = P.get('limit'); return lim ? R.slice(0, +lim) : R; };
const INNER = globalThis.fetch;
globalThis.fetch = async (u, init = {}) => { const href = String(u instanceof URL ? u.href : u.url || u); const mm = href.match(/^https:\/\/db\.test\/rest\/v1\/(\w+)\??(.*)$/);
  if (mm && DB[mm[1]]) { const [, t, qs] = mm; const method = (init.method || 'GET').toUpperCase(); const J = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
    if (method === 'GET') return J(filt(DB[t], qs));
    if (method === 'POST') { const rows = JSON.parse(init.body); const out = []; for (const r of rows) { const n = { id: ++ID, created_at: new Date().toISOString(), ...r }; DB[t].push(n); out.push(n); } return J(out); }
    if (method === 'PATCH') { const b = JSON.parse(init.body); for (const r of filt(DB[t], qs)) Object.assign(r, b); return J([]); }
    return J([]); }
  return INNER(u, init); };
const PAPER = await import(pathToFileURL(path.join(root, 'functions/api/paper.js')).href);
const ENV = { SUPABASE_SERVICE_KEY: 'test', SUPABASE_URL: 'https://db.test' };
const callPaper = async (method, qs = '', body) => { const req = new Request('https://localhost:8443/api/paper' + qs, { method, headers: { Authorization: 'Bearer ' + 'x'.repeat(60), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return method === 'POST' ? PAPER.onRequestPost({ request: req, env: ENV }) : PAPER.onRequestGet({ request: req, env: ENV }); };

// ---------- 情境資料 ----------
const plan = m.plan, D0 = plan.d, near = plan.strat.near, MK0 = { ...plan.strat.mkt };
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10), T8 = today.replace(/-/g, '');
const r2 = v => Math.round(v * 100) / 100;
const ALL0 = near.brkAll.map(z => z.slice()), HELD0 = near.brkHeld.list.map(z => z.slice());
// 盤中突破：brkAll 前段挑 12 檔（現價＝突破價 +2%），第 3 檔漲停；brkNew 3 檔（第 1 檔模擬帳戶已持有、第 2 檔收漲停）；1 檔 K 線圖上 D0 收盤出現買點（yday）
const HC = new Set(HELD0.map(z => z[0])), FREE = ALL0.filter(z => !HC.has(z[0])).map(z => z[0]);
const BRK = FREE.slice(3, 15), LU = BRK[2], YDAY = FREE[20], NEW = FREE.slice(30, 33), HAS = NEW[0];
const SC = { px: {}, prev: {}, lu: new Set(), d: D0, ix: null };
function setup({ breakout = true, filterBad = false, updated = false }) {
  near.brkAll = ALL0.map(z => { z = z.slice(); if (BRK.includes(z[0]) || z[0] === YDAY) { z[4] = r2(z[3] * 0.9); z[7] = 0; } return z; });
  near.brkNew = { d: updated ? today : D0, list: NEW.map((c, i) => { const z = ALL0.find(y => y[0] === c); return [c, z[1], z[5], z[6], 0, i === 1 ? 1 : 0, i === 2 ? 0 : 1]; }) };
  near.brkHeld = { list: HELD0.map(z => { z = z.slice(); z[12] = 0.38; return z; }) }; // 第 13 欄：買點那天收盤離季線（高檔買點提醒，全部設成 +38%）
  plan.d = updated ? today : D0; SC.d = plan.d;
  plan.strat.mkt = filterBad ? { ...MK0, ma60: r2(MK0.close * 1.05), above60: false } : { ...MK0 };
  SC.px = {}; SC.prev = {}; for (const z of near.brkAll) { SC.prev[z[0]] = z[5]; SC.px[z[0]] = z[5]; } for (const z of near.brkHeld.list) { SC.prev[z[0]] = SC.prev[z[0]] || z[4]; SC.px[z[0]] = SC.px[z[0]] || z[4]; }
  { const z = near.brkAll.find(y => y[0] === YDAY); SC.px[YDAY] = r2(z[2] * 1.01); } // K 線圖上 D0 收盤出現買點、今天又創新高
  if (breakout) for (const c of BRK) { const z = near.brkAll.find(y => y[0] === c); SC.px[c] = r2(z[2] * 1.02); }
  SC.lu = new Set(breakout ? [LU] : []); if (breakout) { const z = near.brkAll.find(y => y[0] === LU); SC.prev[LU] = r2(z[2] * 1.02 / 1.1); SC.px[LU] = r2(SC.prev[LU] * 1.1); }
  SC.ix = MK0.close;
  DB.vt_accounts = [{ id: 1, user_id: 'u1', email: 'u@test', season: 1, start_cash: 1000000, cash: 900000, started_at: '2026-11-01T00:00:00Z', active: true, start_ix: 9000 }];
  const hz = ALL0.find(y => y[0] === HAS); DB.vt_positions = [{ account_id: 1, user_id: 'u1', code: HAS, name: hz[1], shares: 1000, cost: Math.round(hz[5] * 1000), signal: 'none', first_buy: '2026-12-01' }];
  DB.vt_orders = [{ id: ++ID, account_id: 1, user_id: 'u1', code: HAS, name: hz[1], side: 'buy', shares: 1000, status: 'filled', filled_d: '2026-12-01', note: '自己買的', created_at: '2026-12-01T01:00:00Z' }]; DB.vt_equity = [];
}
const quoteOf = c => { if (c === 't00') return { name: '加權指數', price: SC.ix, prev: MK0.close, date: T8, time: '10:30:00' };
  const prev = SC.prev[c] || 100, price = SC.px[c] || prev; const lu = r2(prev * 1.1); return { name: '測試' + c, price, prev, open: prev, date: T8, time: '10:30:00', limitUp: SC.lu.has(c) ? price : lu, limitDown: r2(prev * 0.9) }; };
const brkOf = c => { const H = near.brkHeld.list.find(z => z[0] === c), z = near.brkAll.find(y => y[0] === c);
  const b = {}, bp = {}; if (c === YDAY) { b[D0] = 1; bp[D0] = r2(z[5] * 1.01); } if (NEW.includes(c)) { b[SC.d] = 1; bp[SC.d] = r2(SC.prev[c] * 1.01); } if (H) { b[H[2]] = 1; bp[H[2]] = H[3]; }
  return { brk: { wnow: { done: BRK.indexOf(c) % 3 === 0 ? 1 : 0 }, t2060: z ? z[4] : null, stl: 0, b, s: {}, bp } }; };

// ---------- 瀏覽器 ----------
const b = await chromium.launch({ args: ['--ignore-certificate-errors'] });
const errs = []; let NQ = 0, NLS = 0, NBB = 0;
async function page(WD, at, inst) {
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: WD, height: 900 }, isMobile: WD < 600, hasTouch: WD < 600, deviceScaleFactor: 1 });
  await ctx.addInitScript(SESSION_INIT);
  const J = (r, o) => r.fulfill({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) });
  await ctx.route('**/api/paper*', async r => { const q = r.request(); const u = new URL(q.url()); const res = await callPaper(q.method(), u.search, q.method() === 'POST' ? JSON.parse(q.postData() || '{}') : null); r.fulfill({ status: res.status, headers: { 'content-type': 'application/json' }, body: await res.text() }); });
  await ctx.route('**/api/quotes*', r => { NQ++; const cs = new URL(r.request().url()).searchParams.get('codes').split(','); J(r, { at: new Date().toISOString(), quotes: Object.fromEntries(cs.map(c => [c, quoteOf(c)])) }); });
  await ctx.route('**/api/livescan*', r => { NLS++; const q = {}; for (const c of Object.keys(SC.px)) q[c] = [SC.px[c], SC.px[c], SC.prev[c], 1000, '10:30', null, SC.prev[c]]; J(r, { date: today, md: today, plan: SC.d, qAt: '', qHm: '10:30', q, ...(SC.d === today ? { done: true } : {}) }); });
  await ctx.route('**/api/brkbatch*', r => { NBB++; const cs = new URL(r.request().url()).searchParams.get('codes').split(','); J(r, { r: Object.fromEntries(cs.map(c => [c, brkOf(c)])) }); });
  const p = await ctx.newPage(); const tm = new Date(`${today}T${at}:00+08:00`); if (inst) { await p.clock.install({ time: tm }); await p.clock.resume(); } else await p.clock.setFixedTime(tm);
  p.on('pageerror', e => errs.push(`[${WD} ${at}] pageerror ${e.message}`)); p.on('console', c => { if (c.type() === 'error' && !/favicon|Failed to load resource/.test(c.text())) errs.push(`[${WD} ${at}] ${c.text()}`); });
  await p.goto('https://localhost:8443/paper.html');
  await p.waitForFunction(() => { const e = document.querySelector('#pbuy'); return e && /今日買點/.test(e.textContent) && !/讀取中/.test(e.textContent); }, null, { timeout: 60000 });
  await p.waitForTimeout(1200);
  return { p, ctx };
}
const txt = p => p.$eval('#pbuy', e => e.innerText);
const cnt = (p, s) => p.$$eval(s, a => a.length);
const SCN = [
  ['live', '盤中有買點（已持有、漲停、超過 10 檔）', '10:30', {}],
  ['close', '收盤後（每日更新前）', '14:30', {}],
  ['updated', '每日更新後', '19:00', { updated: true, breakout: false }],
  ['bad', '盤中、大盤濾網沒過', '10:30', { filterBad: true }],
];
for (const [k, lab, at, o] of SCN) { console.log(`情境：${lab}`);
  for (const WD of [375, 1280]) { setup(o); const { p, ctx } = await page(WD, at); const t = await txt(p); if (WD === 375) fs.writeFileSync(`${OUT}/${k}.txt`, t);
    const B = await p.evaluate(() => { const R = PaperBuy._build(); return R && { A: R.A.map(x => x.c), B: R.B.map(x => x.c), C: R.C.map(x => x.c) }; });
    if (WD === 375) {
      if (k === 'live') {
        ok(B.A.length === NEW.length + 1 && NEW.every(c => B.A.includes(c)) && B.A.includes(YDAY), `收盤已確認：brkNew ${NEW.length} 檔＋K 線圖上 ${D0} 收盤買點 1 檔（${B.A.length}）`);
        ok(B.B.length === BRK.length && BRK.every(c => B.B.includes(c)), `盤中暫時：${B.B.length} 檔（應 ${BRK.length}）`);
        ok(B.C.length > 0, `買點已過①類：${B.C.length} 檔`);
        { const hc = await p.evaluate(() => PaperBuy._build().C.map(x => x.hi)); await p.click('#pbuy [data-pbopen]'); await p.waitForTimeout(300); const t2 = await txt(p);
          ok(hc.length && hc.every(h => h === 0.38) && /高檔 \+38%/.test(t2), `買點已過（①類）展開後每一列標「高檔 +38%」（高檔買點提醒，${hc.length} 檔）`); await p.screenshot({ path: `${OUT}/highwarn_held_${WD}.png`, fullPage: true }); await p.click('#pbuy [data-pbopen]'); }
        ok(/盤中暫時的買點（要看收盤）/.test(t) && /收盤已確認的買點/.test(t), '分兩類標題');
        ok((await cnt(p, `#pbuy [data-pbc="${HAS}"] [data-pbf]`)) === 0 && /已持有/.test(await p.$eval(`#pbuy [data-pbc="${HAS}"]`, e => e.innerText)), '已持有：標「已持有」、沒有帶入按鈕');
        ok((await cnt(p, `#pbuy [data-pbc="${LU}"] [data-pbf]`)) === 0 && /漲停買不到/.test(await p.$eval(`#pbuy [data-pbc="${LU}"]`, e => e.innerText)), '漲停：標「漲停買不到」、沒有帶入按鈕');
        ok((await cnt(p, '#pbuy .pbr')) === NEW.length + 1 + 10 && /顯示全部 12 檔/.test(t), `超過 10 檔預設只顯示前 10（共 ${await cnt(p, '#pbuy .pbr')} 列）`);
        ok(!/大盤濾網沒過/.test(t), '大盤濾網通過：沒有「濾網沒過」字樣');
        // 和雷達同一套：同一份資料在 Node 裡照雷達 brkView 的條件算「今天的新買點」
        const BPW = {}; new Function('window', fs.readFileSync(path.join(root, 'web/brkpts.js'), 'utf8'))(BPW); const BP = BPW.BrkPts;
        const radarNew = BP.cands(near).filter(z => !NEW.includes(z[0])).filter(z => { const c = z[0], J = brkOf(c).brk; return BP.candOk(z, SC.px[c], z[4] != null ? z[4] : J.t2060, J.stl).ok && BP.holdState(BP.lastBS(J), today, D0) === 'new'; }).map(z => z[0]);
        ok(radarNew.length === B.B.length && radarNew.every(c => B.B.includes(c)), `和雷達的「今天的新買點」相同（${radarNew.length} 檔）`);
        // 展開
        await p.click('#pbuy [data-pball]'); ok((await cnt(p, '#pbuy .pbr')) === NEW.length + 1 + 12, '按「顯示全部」展開成 12 檔'); await p.click('#pbuy [data-pball]');
        ok((await cnt(p, '#pbuy .pbr [data-wa]')) === (await cnt(p, '#pbuy .pbr')), '每一列都有加入自選股的 ☆（web/watchadd.js）');
        // 帶入下單（實際點一次）
        const c0 = BRK[0], n0 = DB.vt_orders.length; const sh = +(await p.$eval(`#pbuy [data-pbf="${c0}"]`, e => e.dataset.sh));
        await p.click(`#pbuy [data-pbf="${c0}"]`); await p.waitForTimeout(800);
        const T = await p.evaluate(() => ({ code: document.querySelector('#tcode').value, qty: +document.querySelector('#tqty').value, unit: document.querySelector('#tunit').value, note: document.querySelector('#tnote').value, side: (document.querySelector('[data-side].on') || {}).dataset?.side, y: document.querySelector('#ticket').getBoundingClientRect().top }));
        const exp = sh % 1000 === 0 ? { unit: 'lot', qty: sh / 1000 } : { unit: 'share', qty: sh };
        const tot = await p.evaluate(() => { const v = [...document.querySelectorAll('.vtsum b')][0]; return v ? +v.textContent.replace(/,/g, '') : 0; });
        ok(T.code === c0 && T.side === 'buy' && T.unit === exp.unit && T.qty === exp.qty && T.note === '今日買點' && Math.abs(T.y) < 200 && DB.vt_orders.length === n0, `帶入下單：代號 ${T.code}、${T.side}、${T.qty} ${T.unit}、備註「${T.note}」、捲到下單區（${Math.round(T.y)}px）、沒有成交`);
        ok(sh === Math.floor(tot / 10 / (SC.px[c0] * 1.001425)), `建議股數＝總資產 ${tot} 的 1/10 ÷（現價×(1＋手續費)）＝${sh}`);
        await p.screenshot({ path: `${OUT}/live_fill_${WD}.png` });
        // 點名稱：同頁開 K 線圖
        await p.click(`#pbuy [data-pbv="${BRK[1]}"]`); await p.waitForTimeout(600); ok(await p.$eval('.sv', e => !e.classList.contains('hidden')).catch(() => false), '點名稱：同頁開 K 線圖（StockViewer）');
        await p.evaluate(() => StockViewer.close());
      }
      if (k === 'close') { ok(B.B.length === 0 && BRK.every(c => B.A.includes(c)), `收盤後：今天突破的 ${BRK.length} 檔改列在「收盤已確認」（照規則下個交易日開盤買）`); ok(/今天收盤出現買點，照規則下個交易日開盤買/.test(t), '寫明「照規則下個交易日開盤買」'); }
      if (k === 'updated') { ok(B.A.length === NEW.length && B.B.length === 0 && /照規則下個交易日開盤買/.test(t), `每日更新後：只列新的收盤買點 ${B.A.length} 檔、下個交易日開盤買`); }
      if (k === 'bad') { ok(/今日買點[^\n]*大盤濾網沒過：照規則不買，以下只供參考/.test(t), '大盤濾網沒過：標題旁寫清楚');
        const note = await p.$eval(`#pbuy [data-pbf="${BRK[0]}"]`, e => e.dataset.note); ok(note === '今日買點（大盤濾網沒過）', `按鈕仍可帶入，備註「${note}」`); }
    }
    await (await p.$('#pbuy')).screenshot({ path: `${OUT}/${k}_${WD}.png` });
    if (WD === 375 && k === 'live') await p.screenshot({ path: `${OUT}/live_page_${WD}.png`, fullPage: true });
    await ctx.close(); } }
// 盤中每 60 秒更新、背景停：只看計時器條件（換頁到背景後不打 API）
{ setup({}); const { p, ctx } = await page(375, '10:30', true); const n0 = NLS; await p.clock.fastForward(61e3); await p.waitForTimeout(1500); const n1 = NLS;
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); }); await p.clock.fastForward(130e3); await p.waitForTimeout(1000);
  ok(n1 > n0 && NLS === n1, `盤中 60 秒更新一次（livescan ${n0}→${n1}），頁面在背景就停（之後 ${NLS}）`); await ctx.close(); }
console.log(`API 次數：quotes ${NQ}、livescan ${NLS}、brkbatch ${NBB}`);
ok(!errs.length, `沒有 JS 錯誤${errs.length ? '：' + errs.slice(0, 6).join(' / ') : ''}`);
await b.close(); await m.close();
console.log(fails ? `\n${fails} 項失敗` : '\n全部通過'); process.exit(fails ? 1 : 0);
