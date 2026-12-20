// 比對測試：每日更新算的「買點已過、還沒賣」名單（updater/brkheld.js）要和 K 線圖（functions/api/lines.js 的 brk）逐檔一致。
// 用 web/hist 裡的真實歷史日線，假裝「今天」是某一天：資料庫只有最近 500 個交易日、更早的在靜態檔（和線上相同的分法，中間故意重疊 30 天），
// 真的跑一次每日更新的 makePlan（假的資料庫），再對範圍內每一檔呼叫真的 /api/lines，比「是不是持有中、買點日、買進價、新股、收盤」。全部用假的 fetch，不連外。
// 多空星星（scan 第 27 欄，雷達「選股篩選」的五星六星）：範圍內每一檔都和 K 線圖回應的日三線最後值、brk.wnow 的 t/f/m 比。
// 名單每列後面四欄（買點後第幾個交易日、收盤 ≥ 月線、K 棒狀態、買進後最高曾賺；雷達用來分兩類）另外獨立核對：不用 brkheld.js 的算法，
//   改拿 K 線圖回應裡的 K 棒（比例還原的還原價）和狀態重算一次，名單裡每一檔都比。
//   node tools/test_brkheld.mjs [今天=2025-12-31] [舊版程式的資料夾（另外比對 lines.js 的回應和舊版逐字相同）]
import { register, createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path'; import fs from 'node:fs'; import os from 'node:os';
register('data:text/javascript,' + encodeURIComponent(`
  import { readFile } from 'node:fs/promises';
  export async function load(url, ctx, next) { if (url.endsWith('.json')) return { format: 'module', shortCircuit: true, source: 'export default ' + await readFile(new URL(url), 'utf8') }; return next(url, ctx); }`));
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); const require = createRequire(import.meta.url);
const TODAY = /^\d{4}-\d{2}-\d{2}$/.test(process.argv[2] || '') ? process.argv[2] : '2025-12-31', OLD = process.argv[3] ? path.resolve(process.argv[3]) : null;
const KEEP = 500, OVERLAP = 30; // 資料庫留幾個交易日；靜態檔和資料庫重疊幾天
const ymd = x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };

// ---- 真實日線 → 假的資料庫＋假的靜態檔 ----
const HD = path.join(ROOT, 'web', 'hist'); const T00 = JSON.parse(fs.readFileSync(path.join(HD, '_t00.json'), 'utf8'));
const IDX = T00.d.map((d, i) => ({ d: ymd(d), c: T00.c[i] })).filter(r => r.d <= TODAY); if (IDX.length < KEEP + 100 || IDX.at(-1).d !== TODAY) { console.error('這一天不是歷史檔裡的交易日，或資料太少：', TODAY); process.exit(2); }
const DB_FROM = IDX[IDX.length - KEEP].d, HIST_TO = IDX[IDX.length - KEEP + OVERLAP].d; const DBIDX = IDX.filter(r => r.d >= DB_FROM);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'brkheld-')); const STOCKS = [], PX = new Map(), HISTJ = new Map();
for (const f of fs.readdirSync(HD)) { const m = /^([1-9]\d{3})\.json$/.exec(f); if (!m) continue; const j = JSON.parse(fs.readFileSync(path.join(HD, f), 'utf8')); if (!['TWSE', 'TPEx'].includes(j.market)) continue; const code = m[1];
  const all = j.d.map((d, i) => ({ code, d: ymd(d), o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: j.v[i], ref: j.r[i] })).filter(r => r.d <= TODAY); if (!all.length) continue;
  STOCKS.push({ code, name: j.name, market: j.market }); PX.set(code, all.filter(r => r.d >= DB_FROM));
  const k = j.d.findIndex(d => ymd(d) > HIST_TO), cut = a => k < 0 ? a : a.slice(0, k); const hj = JSON.stringify({ code, name: j.name, market: j.market, d: cut(j.d), o: cut(j.o), h: cut(j.h), l: cut(j.l), c: cut(j.c), v: cut(j.v), r: cut(j.r) });
  HISTJ.set(code, hj); fs.writeFileSync(path.join(TMP, f), hj); }
HISTJ.set('_t00', JSON.stringify({ code: 't00', d: T00.d.filter(d => ymd(d) <= HIST_TO), c: T00.c.filter((c, i) => ymd(T00.d[i]) <= HIST_TO) }));
console.log(`今天＝${TODAY}｜股票 ${STOCKS.length} 檔｜資料庫 ${DB_FROM} 起（${KEEP} 個交易日）｜靜態檔到 ${HIST_TO}`);

// ---- 假時鐘（隔天早上 8 點，還沒開盤）、假 fetch ----
const T0 = Date.parse(TODAY + 'T00:00:00Z') + 864e5; Date.now = () => T0;
globalThis.caches = { default: { async match() { return undefined; }, async put() { } } }; // 不快取：每次都重算
const J = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
const QC = new Map(); let nOlder = 0, nOlderRows = 0, PLAN = null;
function dbq(q) { const tbl = q.split('?')[0], g = re => (q.match(re) || [])[1]; const off = +(g(/offset=(\d+)/) || 0), lim = +(g(/limit=(\d+)/) || 1000); const key = q.replace(/&offset=\d+|&limit=\d+/g, '');
  let R = QC.get(key); if (!R) { const gte = g(/d=gte\.([\d-]+)/) || '0', lte = g(/d=lte\.([\d-]+)/) || '9999', lt = g(/d=lt\.([\d-]+)/) || '9999', inD = r => r.d >= gte && r.d <= lte && r.d < lt;
    if (tbl === 'stocks') R = g(/code=eq\.(\w+)/) ? STOCKS.filter(s => s.code === g(/code=eq\.(\w+)/)) : STOCKS;
    else if (tbl === 'index_daily') { R = DBIDX.filter(inD); if (/order=d\.desc/.test(q)) R = R.slice().reverse(); }
    else if (tbl === 'prices') { const codes = g(/code=in\.\(([^)]*)\)/) ? g(/code=in\.\(([^)]*)\)/).split(',') : [g(/code=eq\.(\w+)/)]; R = []; for (const c of codes.slice().sort()) for (const r of PX.get(c) || []) if (inD(r)) R.push(r);
      if (/d=lt\./.test(q)) { nOlder++; nOlderRows += R.length; } }
    else R = []; QC.clear(); QC.set(key, R); }
  return J(R.slice(off, off + lim)); }
globalThis.fetch = async (u, init = {}) => { const url = decodeURIComponent(String(u instanceof URL ? u.href : u.url || u));
  if (url.includes('StockServices.stockList')) return J([]); // Yahoo 查不到報價：K 線圖只用資料庫＋靜態檔的日線（收盤後、隔天開盤前看到的樣子）
  if (url.startsWith('https://db.test/auth/v1/user')) return J({ id: 'u' });
  if (url.startsWith('https://db.test/rest/v1/')) { if ((init.method || 'GET') === 'POST') { PLAN = JSON.parse(init.body)[0].data; return new Response('', { status: 201 }); } return dbq(url.split('/rest/v1/')[1]); }
  throw new Error('測試沒有準備這個網址：' + url.slice(0, 80)); };
const ENV = { SUPABASE_SERVICE_KEY: 'test', SUPABASE_URL: 'https://db.test', ASSETS: { fetch: async u => { const ev = /\/hist\/ev\/(\w+)\.json$/.exec(String(u)); if (ev) { const f = path.join(ROOT, 'web', 'hist', 'ev', ev[1] + '.json'); return fs.existsSync(f) ? new Response(fs.readFileSync(f, 'utf8'), { headers: { 'Content-Type': 'application/json' } }) : new Response('', { status: 404 }); } /* 外部事件表：用真的 web/hist/ev（和每日更新讀的同一份） */ const m = /\/hist\/(\w+)\.json$/.exec(String(u)); const s = m && HISTJ.get(m[1]); return s ? new Response(s) : new Response('', { status: 404 }); } } };
const AUTH = { Authorization: 'Bearer ' + 'x'.repeat(60) };
const lines = async (mod, code, qs = 'tf=d&n=5') => { const r = await mod.onRequestGet({ request: new Request(`https://site.test/api/lines?code=${code}&${qs}`, { headers: AUTH }), env: ENV, waitUntil() { } }); return r.text(); };

// ---- 一、真的跑每日更新的 makePlan ----
process.env.SUPABASE_URL = 'https://db.test'; process.env.SUPABASE_SERVICE_KEY = 'test';
const brkheld = require(path.join(ROOT, 'updater', 'brkheld.js')); const build0 = brkheld.build; brkheld.build = o => build0({ ...o, histDir: TMP }); // 靜態檔改讀這次測試切出來的那一份
const log0 = console.log; const LOG = []; console.log = (...a) => LOG.push(a.join(' '));
const t1 = performance.now(); const { plan } = await require(path.join(ROOT, 'updater', 'signals.js')).makePlan(); console.log = log0; const dt = ((performance.now() - t1) / 1000).toFixed(1);
LOG.filter(s => /買點已過/.test(s)).forEach(s => console.log('  更新程式：' + s));
const H = plan.strat.near.brkHeld; let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };
ok(H && Array.isArray(H.list), `計畫裡有 strat.near.brkHeld（${H ? H.list.length : 0} 檔，資料 ${H ? (JSON.stringify(H).length / 1024).toFixed(1) : 0} KB；makePlan 共 ${dt} 秒；補讀更早日線 ${nOlder} 次查詢、${nOlderRows} 列）`);
if (!H) process.exit(1);
ok(plan.d === TODAY && H.d === TODAY, `計畫日期 ${plan.d}`);

// ---- 二、和 K 線圖逐檔比（範圍＝雷達的全部股票）----
const mod = await import(pathToFileURL(path.join(ROOT, 'functions/api/lines.js')).href), old = OLD ? await import(pathToFileURL(path.join(OLD, 'functions/api/lines.js')).href) : null;
const NEWL = (plan.strat.near.brkNew && plan.strat.near.brkNew.list) || null, FRESH = new Map((NEWL || []).map(z => [z[0], z])), badF = [], luDiff = []; let nFreshK = 0, nLu = 0;
const THRB = []; const mine = new Map(H.list.map(z => [z[0], z])); const bad = []; let nLate = 0, nMaSkip = 0, mxErr = 0, nG2 = 0, nGood = 0, nWarn = 0; const cW = [0, 0, 0, 0, 0]; let nHi = 0, nHiY = 0, nHiF = 0, nHeld = 0, nIn = 0, nCmp = 0, nOldDiff = 0, nOldCmp = 0, nThr = 0, nThrBad = 0; const allB = new Map((plan.strat.near.brkAll || []).map(z => [z[0], z]));
const HL = plan.strat.near.brkHold, HOLDM = new Map(((HL && HL.list) || []).map(y => [y[0], y])), badH = []; let nHoldK = 0, nHoldFar = 0;
const badS = [], cS = { na: 0, doneDiff: 0, 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 }; let nStar = 0;
for (const r of plan.scan) { const code = r[0]; const text = await lines(mod, code); const Jn = JSON.parse(text); nCmp++;
  if (old) { for (const qs of ['tf=d&n=5', 'tf=d&z=1', 'tf=w&n=60&z=1']) { nOldCmp++; if ((qs === 'tf=d&n=5' ? text : await lines(mod, code, qs)) !== await lines(old, code, qs)) { nOldDiff++; if (nOldDiff <= 5) console.log('  ✗ 和舊版回應不同：', code, qs); } } }
  const B = Jn.brk || {}; const lb = Object.keys(B.b || {}).sort().pop() || null, ls = Object.keys(B.s || {}).sort().pop() || null; const held = !!lb && !(ls && ls > lb); if (held) nHeld++;
  const bp = held && B.bp && Number.isFinite(B.bp[lb]) ? B.bp[lb] : null, rc = Jn.rows.at(-1).rc; const want = held && bp != null && Math.abs(rc / bp - 1) <= 0.12; if (want) nIn++;
  { const f = FRESH.get(code), wantF = held && lb === TODAY && bp == null; if (wantF) nFreshK++; // 今天收盤才出現的新買點（strat.near.brkNew，「明天開盤的單」用）：也要和 K 線圖逐檔一致
    if (!!f !== wantF) badF.push([code, wantF ? 'K 線圖今天是買點但新買點名單沒有' : '新買點名單有但 K 線圖今天不是買點', lb, ls]);
    else if (f) { const wn = B.wnow ? (B.wnow.na ? -1 : B.wnow.done) : null, R2 = Jn.rows.filter(r => !r.ghost), chg = R2.at(-1).rc / R2.at(-2).rc - 1;
      if (f[2] !== rc) badF.push([code, '新買點收盤不同', f[2], rc]); if (f[6] !== wn) badF.push([code, '新買點週三線不同', f[6], wn]); if (!!f[4] !== !!(B.nw && B.nw[lb])) badF.push([code, '新買點新股標籤不同', f[4]]); { const hk = B.hi && B.hi[lb] != null ? B.hi[lb] : null, hm = f[7] != null && f[7] >= 0.3 - 1e-9 ? f[7] : null; if (hm != null) nHiF++; if (hk !== hm) badF.push([code, '新買點高檔（離季線）不同', f[7], hk]); }
      if (f[5]) nLu++; if (!!f[5] !== (chg >= 0.095)) luDiff.push(`${code} 漲停 ${f[5]}／漲幅 ${(chg * 100).toFixed(2)}%`); } }
  { const v = r[27], L3 = Jn.L, w = B.wnow; // 多空星星（scan 第 27 欄）：和 K 線圖回應的日三線最後值、brk.wnow 的 t/f/m 逐檔比（自選股的星星就是看這幾個數字）
    const want = !L3 || !w ? undefined : ((L3.trend.at(-1) > 0 ? 1 : 0) | (L3.flow.at(-1) > 0 ? 2 : 0) | (L3.mom.at(-1) > 0 ? 4 : 0) | (w.na ? 64 : (w.t > 0 ? 8 : 0) | (w.f > 0 ? 16 : 0) | (w.m > 0 ? 32 : 0)));
    if (v !== want) badS.push([code, '星星不同', v, want]); else { nStar++; if (v & 64) cS.na++; else { const up = [1, 2, 4, 8, 16, 32].filter(b => v & b).length; cS[up]++; if (!!w.done !== ((v & 56) === 56)) cS.doneDiff++; } } }
  { const y = HOLDM.get(code), wantH = held && bp != null; if (wantH) nHoldK++; // 完整的「還在持有期間」（strat.near.brkHold）：不限 ±12%、不限成交值，也要和 K 線圖逐檔一致
    if (!!y !== wantH) badH.push([code, wantH ? 'K 線圖持有中但完整名單沒有' : '完整名單有但 K 線圖不是持有中', lb, ls, bp]);
    else if (y) { const yd = ymd(y[1]); if (yd !== lb) badH.push([code, '買點日不同', yd, lb]); if (y[2] !== bp) badH.push([code, '買進價不同', y[2], bp]);
      { const hk = B.hi && B.hi[lb] != null ? B.hi[lb] : null, hm = y[4] ? y[4] : null; if (hk !== hm) badH.push([code, '高檔買點不同', y[4], hk]); }
      const z0 = mine.get(code); if (z0 && (z0[7] !== y[3] || z0[2] !== yd || z0[3] !== y[2])) badH.push([code, '和 brkHeld 那一列對不上', JSON.stringify(z0.slice(2, 8)), JSON.stringify(y)]);
      if (!(Number.isFinite(y[3]))) badH.push([code, '賣點臨界價不是數字', y[3]]); if (Math.abs(rc / bp - 1) > 0.12) nHoldFar++; } }
  const z = mine.get(code); if (Jn.rows.at(-1).d !== TODAY) bad.push([code, 'K 線圖最後一根不是今天', Jn.rows.at(-1).d]);
  if (!!z !== want) bad.push([code, want ? 'K 線圖持有中但名單沒有' : '名單有但 K 線圖不是持有中（或超過 12%）', lb, ls, bp, rc]);
  else if (z) { if (z[2] !== lb) bad.push([code, '買點日不同', z[2], lb]); if (z[3] !== bp) bad.push([code, '買進價不同', z[3], bp]); if (z[4] !== rc) bad.push([code, '收盤不同', z[4], rc]); if (!!z[6] !== !!(B.nw && B.nw[lb])) bad.push([code, '新股標籤不同', z[6], B.nw && B.nw[lb]]);
    { const hk = B.hi && B.hi[lb] != null ? B.hi[lb] : null, hm = z[12] != null && z[12] >= 0.3 - 1e-9 ? z[12] : null; nHi++; if (hm != null) nHiY++; if (hk !== hm) bad.push([code, '高檔買點（離季線）不同', z[12], hk]); } // 高檔買點：K 線圖只記 ≥30% 的
    // 後面四欄的獨立核對（用 K 線圖的回應重算；K 線圖的價格四捨五入到分，所以月線剛好貼著收盤的不比、最高曾賺容許 0.15 個百分點）
    if (z.length < 12) bad.push([code, '沒有分類用的四欄']); else { nLate++; const R = JSON.parse(await lines(mod, code, 'tf=d&n=3000')).rows.filter(r => !r.ghost), n = R.length, ib = R.findIndex(r => r.d === lb);
      if (ib < 0 || R[n - 1].d !== TODAY) bad.push([code, 'K 線圖找不到買點那一根']); else {
        const days = n - 1 - ib; if (z[8] !== days) bad.push([code, '買點後天數不同', z[8], days]);
        let s20 = 0; for (let q = n - 20; q < n; q++) s20 += R[q].c; const m20 = s20 / 20, gapM = R[n - 1].c - m20; if (Math.abs(gapM) < 0.006) nMaSkip++; else if (z[9] !== (gapM >= 0 ? 1 : 0)) bad.push([code, '收盤是否在月線上不同', z[9], R[n - 1].c, m20.toFixed(3)]);
        const st = B.stl == null ? -1 : B.stl; if (z[10] !== st) bad.push([code, 'K 棒狀態不同', z[10], st]); if (st !== (Jn.L.state.at(-1) ?? -1)) bad.push([code, 'K 線圖自己的狀態對不上', st, Jn.L.state.at(-1)]);
        const ep = R[ib + 1].o / R[ib].c; let t = 1, m = ep; for (let q = ib + 1; q < n; q++) { t *= R[q].c / R[q - 1].c; m = Math.max(m, t); } /* 比例還原：還原價相除＝含息報酬 */ const mx = m / ep - 1; mxErr = Math.max(mxErr, Math.abs(mx - z[11]));
        if (!(Math.abs(mx - z[11]) <= 0.0015)) bad.push([code, '買進後最高曾賺不同', z[11], mx.toFixed(4)]);
        let pkc = -Infinity; for (let q = ib + 1; q < n; q++) pkc = Math.max(pkc, R[q].c); const g2 = Math.max(0, pkc / R[ib + 1].o - 1); if (Math.abs(g2 - z[11]) > 0.01) nG2++; // （參考）和 K 線圖賣點規則用的「最高曾賺」（還原價差 ÷ 實際買進價）比，兩種算法只差在股息有沒有再投入
        const w = (z[8] > 20) + (z[9] ? 0 : 1) + (z[10] !== 0) + (z[11] >= 0.1); if (w) nWarn++; else nGood++; if (z[8] > 20) cW[0]++; if (!z[9]) cW[1]++; if (z[10] !== 0) cW[2]++; if (z[10] === -1) cW[4]++; if (z[11] >= 0.1) cW[3]++; } }
    const a = allB.get(code); if (a) { nThr++; if (Math.abs(a[4] - z[7]) > 0.011) { nThrBad++; THRB.push(`${code} 名單 ${z[7]}／基準表 ${a[4]}`); } } } }
ok(nCmp === plan.scan.length && nCmp > 100, `比對 ${nCmp} 檔（雷達全部股票）：K 線圖上持有中 ${nHeld} 檔，其中買進價已知且收盤離買進價 12% 內 ${nIn} 檔；名單 ${H.list.length} 檔`);
ok(bad.length === 0, `不一致 ${bad.length} 檔`); ok(badS.length === 0 && nStar === nCmp, `多空星星（scan 第 27 欄）：${nCmp} 檔逐檔和 K 線圖的日三線最後值、brk.wnow 的 t/f/m 比，一致 ${nStar} 檔、不一致 ${badS.length} 檔`); badS.slice(0, 20).forEach(b => console.log('     ', b.join(' ')));
console.log(`  （參考）翻多顆數：6 顆 ${cS[6]}、5 顆 ${cS[5]}、4 顆 ${cS[4]}、3 顆 ${cS[3]}、2 顆 ${cS[2]}、1 顆 ${cS[1]}、0 顆 ${cS[0]}｜週線算不出來（新股）${cS.na}｜週三星和 wnow.done（未四捨五入的判斷）不同 ${cS.doneDiff} 檔`);
console.log(`  （參考）高檔買點（買點那天收盤離季線 30% 以上）：買點已過名單 ${nHiY}／${nHi} 檔、今天的新買點 ${nHiF} 檔，和 K 線圖 brk.hi 逐檔比（不一致算在上面的「不一致」裡）`);
ok(nLate === H.list.length, `分類用的四欄：名單 ${nLate} 檔每一檔都用 K 線圖的回應重算比對（月線剛好貼著收盤、因四捨五入不比的 ${nMaSkip} 檔；最高曾賺最大差 ${(mxErr * 100).toFixed(3)} 個百分點）`);
console.log(`  （參考）照四欄分類：① 四條都符合 ${nGood} 檔、② 其他 ${nWarn} 檔（超過 20 天 ${cW[0]}、收盤跌破月線 ${cW[1]}、K 棒不是多頭強 ${cW[2]}〔其中資料不足 ${cW[4]}〕、漲過 10% 又跌回 ${cW[3]}；可重複）｜最高曾賺和 K 線圖賣點規則的算法差超過 1 個百分點的 ${nG2} 檔`); bad.slice(0, 20).forEach(b => console.log('     ', b.join(' ')));
console.log(`  （參考）賣點臨界價和今日買點基準表 brkAll 比：${nThr} 檔裡不同 ${nThrBad} 檔${THRB.length ? '：' + THRB.slice(0, 5).join('、') + '（基準表用每日更新自己的還原，沒有參考價的除權息日算法和 K 線圖不同；名單用的是 K 線圖那一套）' : ''}`);
ok(!!HL && HL.d === TODAY && badH.length === 0 && HOLDM.size === nHoldK, `完整的「還在持有期間」strat.near.brkHold：名單 ${HOLDM.size} 檔（其中離買進價超過 12% 或成交值不到 5,000 萬、舊名單 brkHeld 沒有的 ${HOLDM.size - [...HOLDM.keys()].filter(c => mine.has(c)).length} 檔；超過 ±12% 的 ${nHoldFar} 檔）、K 線圖上持有中（買進價已知）${nHoldK} 檔，逐檔比買點日、買進價、高檔，不一致 ${badH.length} 檔；資料 ${HL ? (JSON.stringify(HL).length / 1024).toFixed(1) : 0} KB`); badH.slice(0, 20).forEach(b => console.log('     ', b.join(' ')));
if (HL) console.log('  例：' + HL.list.slice(0, 3).map(y => JSON.stringify(y)).join(' '));
ok(!!NEWL && plan.strat.near.brkNew.d === TODAY && badF.length === 0, `今天的新買點 strat.near.brkNew：名單 ${NEWL ? NEWL.length : '沒有'} 檔、K 線圖上今天是買點 ${nFreshK} 檔，不一致 ${badF.length} 檔（收盤、週三線、新股標籤、高檔買點逐檔比）；收漲停 ${nLu} 檔`); badF.slice(0, 20).forEach(b => console.log('     ', b.join(' ')));
console.log(`  （參考）漲停判斷和「漲幅 ≥ 9.5%」不同的 ${luDiff.length} 檔${luDiff.length ? '：' + luDiff.slice(0, 8).join('、') : ''}`); if (NEWL) console.log('  例：' + NEWL.slice(0, 3).map(z => JSON.stringify(z)).join(' '));
if (old) ok(nOldDiff === 0, `lines.js 的回應和舊版逐字相同：比 ${nOldCmp} 次、不同 ${nOldDiff} 次`);
if (process.env.DUMP_PLAN) fs.writeFileSync(process.env.DUMP_PLAN, JSON.stringify(plan)); // 給畫面測試用的假資料
// 名單內容抽看
console.log('  例：' + H.list.slice(0, 3).map(z => JSON.stringify(z)).join(' '));
const age = H.list.map(z => IDX.findIndex(r => r.d === TODAY) - IDX.findIndex(r => r.d === z[2])).sort((a, b) => a - b); if (age.length) console.log(`  買點離今天：最近 ${age[0]} 個交易日、中位數 ${age[age.length >> 1]}、最久 ${age.at(-1)} 個交易日（超過 260 天視窗的 ${age.filter(a => a > 198).length} 檔）`);
fs.rmSync(TMP, { recursive: true, force: true });
console.log(fails ? `\n有 ${fails} 項沒過` : '\n全部通過'); process.exit(fails ? 1 : 0);
