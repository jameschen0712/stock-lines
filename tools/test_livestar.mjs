// 比對測試：盤中即時星星（shared/livestar.js）＝ K 線圖（functions/api/lines.js）。
// 用 web/hist 的真實日線，把某一天 T 當成「今天」：
//   1. 假的資料庫只放到 T 的前一個交易日，真的跑一次每日更新的 makePlan → daily_plan.data.scarry（carry）
//   2. 假的資料庫放到 T，對雷達範圍（scan）每一檔呼叫真的 /api/lines，拿日三線最後值（r4）和 brk.wnow
//   3. 用 carry＋T 當天的高、低、收、量、參考價（除權息日資料庫的 ref；盤中是 Yahoo 的平盤價）算 liveStar，逐檔比 6 顆星
// 全部用假的 fetch，不連外。另外也測 /api/livescan（正常、Yahoo 999、盤後）。
//   node tools/test_livestar.mjs [日期,日期,...]
import { register, createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path'; import fs from 'node:fs'; import os from 'node:os';
register('data:text/javascript,' + encodeURIComponent(`
  import { readFile } from 'node:fs/promises';
  export async function load(url, ctx, next) { if (url.endsWith('.json')) return { format: 'module', shortCircuit: true, source: 'export default ' + await readFile(new URL(url), 'utf8') }; return next(url, ctx); }`));
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); const require = createRequire(import.meta.url);
const DATES = (process.argv[2] || '2025-07-10,2025-07-03,2025-08-18,2025-09-01,2025-11-17,2025-12-31').split(','), WITH_API = process.argv[3] !== 'noapi';
// 多個日期：每個日期另外開一個 node 跑（lines.js 在同一個程式裡會記住讀過的靜態檔，換日期要重來；也省記憶體）；/api/livescan 只在最後一個日期測
if (DATES.length > 1) { const { spawnSync } = await import('node:child_process'); let bad = 0;
  DATES.forEach((d, i) => { const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), d, i === DATES.length - 1 ? 'api' : 'noapi'], { stdio: 'inherit' }); if (r.status !== 0) bad++; });
  console.log(bad ? `\n${bad} 個日期沒過` : `\n${DATES.length} 個日期全部通過`); process.exit(bad ? 1 : 0); }
const KEEP = 500, OVERLAP = 30;
const ymd = x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
const LS = await import(pathToFileURL(path.join(ROOT, 'shared/livestar.js')).href);

// ---- 真實日線（讀一次）----
const HD = path.join(ROOT, 'web', 'hist'); const T00 = JSON.parse(fs.readFileSync(path.join(HD, '_t00.json'), 'utf8')); const IDXALL = T00.d.map((d, i) => ({ d: ymd(d), c: T00.c[i] }));
const ALL = new Map(), META = new Map();
for (const f of fs.readdirSync(HD)) { const m = /^([1-9]\d{3})\.json$/.exec(f); if (!m) continue; const j = JSON.parse(fs.readFileSync(path.join(HD, f), 'utf8')); if (!['TWSE', 'TPEx'].includes(j.market)) continue;
  META.set(m[1], j); ALL.set(m[1], j.d.map((d, i) => ({ code: m[1], d: ymd(d), o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: j.v[i], ref: j.r[i] }))); }

const J = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
let CUT = '', S = null; // S：這個日期的假資料庫
function setup(T) { const IDX = IDXALL.filter(r => r.d <= T); const DB_FROM = IDX[IDX.length - KEEP].d, HIST_TO = IDX[IDX.length - KEEP + OVERLAP].d;
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'livestar-')); const STOCKS = [], PX = new Map(), HISTJ = new Map();
  for (const [code, j] of META) { const all = ALL.get(code).filter(r => r.d <= T); if (!all.length) continue; STOCKS.push({ code, name: j.name, market: j.market }); PX.set(code, all.filter(r => r.d >= DB_FROM));
    const k = j.d.findIndex(d => ymd(d) > HIST_TO), cut = a => k < 0 ? a : a.slice(0, k); const hj = JSON.stringify({ code, name: j.name, market: j.market, d: cut(j.d), o: cut(j.o), h: cut(j.h), l: cut(j.l), c: cut(j.c), v: cut(j.v), r: cut(j.r) });
    HISTJ.set(code, hj); fs.writeFileSync(path.join(TMP, code + '.json'), hj); }
  HISTJ.set('_t00', JSON.stringify({ code: 't00', d: T00.d.filter(d => ymd(d) <= HIST_TO), c: T00.c.filter((c, i) => ymd(T00.d[i]) <= HIST_TO) }));
  return { IDX, DB_FROM, STOCKS, PX, HISTJ, TMP, DBIDX: IDX.filter(r => r.d >= DB_FROM), QC: new Map() }; }
function dbq(q) { const tbl = q.split('?')[0], g = re => (q.match(re) || [])[1]; const off = +(g(/offset=(\d+)/) || 0), lim = +(g(/limit=(\d+)/) || 1000); const key = CUT + q.replace(/&offset=\d+|&limit=\d+/g, '');
  let R = S.QC.get(key); if (!R) { const gte = g(/d=gte\.([\d-]+)/) || '0', lte = g(/d=lte\.([\d-]+)/) || '9999', lt = g(/d=lt\.([\d-]+)/) || '9999', inD = r => r.d >= gte && r.d <= lte && r.d < lt && r.d <= CUT;
    if (tbl === 'stocks') R = g(/code=eq\.(\w+)/) ? S.STOCKS.filter(s => s.code === g(/code=eq\.(\w+)/)) : S.STOCKS;
    else if (tbl === 'index_daily') { R = S.DBIDX.filter(inD); if (/order=d\.desc/.test(q)) R = R.slice().reverse(); }
    else if (tbl === 'prices') { const codes = g(/code=in\.\(([^)]*)\)/) ? g(/code=in\.\(([^)]*)\)/).split(',') : [g(/code=eq\.(\w+)/)]; R = []; for (const c of codes.slice().sort()) for (const r of S.PX.get(c) || []) if (inD(r)) R.push(r); }
    else if (tbl === 'daily_plan') R = PLANROW ? [PLANROW] : [];
    else R = []; S.QC.clear(); S.QC.set(key, R); }
  return J(R.slice(off, off + lim)); }
let YAHOO = () => J([]), PLANROW = null, NYAHOO = 0;
globalThis.caches = { default: { async match() { return undefined; }, async put() { } } };
globalThis.fetch = async (u, init = {}) => { const url = decodeURIComponent(String(u instanceof URL ? u.href : u.url || u));
  if (url.includes('StockServices.stockList')) { NYAHOO++; return YAHOO(url); }
  if (url.startsWith('https://db.test/auth/v1/user')) return J({ id: 'u' });
  if (url.startsWith('https://db.test/rest/v1/')) { if ((init.method || 'GET') === 'POST') return new Response('', { status: 201 }); return dbq(url.split('/rest/v1/')[1]); }
  throw new Error('測試沒有準備這個網址：' + url.slice(0, 80)); };
const ENV = { SUPABASE_SERVICE_KEY: 'test', SUPABASE_URL: 'https://db.test', ASSETS: { fetch: async u => { const ev = /\/hist\/ev\/(\w+)\.json$/.exec(String(u)); if (ev) { const f = path.join(ROOT, 'web', 'hist', 'ev', ev[1] + '.json'); return fs.existsSync(f) ? new Response(fs.readFileSync(f, 'utf8'), { headers: { 'Content-Type': 'application/json' } }) : new Response('', { status: 404 }); } /* 外部事件表：用真的 web/hist/ev（和每日更新讀的同一份） */ const m = /\/hist\/(\w+)\.json$/.exec(String(u)); const s = m && S.HISTJ.get(m[1]); return s ? new Response(s) : new Response('', { status: 404 }); } } };
const AUTH = { Authorization: 'Bearer ' + 'x'.repeat(60) };
process.env.SUPABASE_URL = 'https://db.test'; process.env.SUPABASE_SERVICE_KEY = 'test';
const brkheld = require(path.join(ROOT, 'updater', 'brkheld.js')); const build0 = brkheld.build; let HISTDIR = null; brkheld.build = o => build0({ ...o, histDir: HISTDIR });
const signals = require(path.join(ROOT, 'updater', 'signals.js'));
const lines = await import(pathToFileURL(path.join(ROOT, 'functions/api/lines.js')).href);
const linesOf = async code => JSON.parse(await (await lines.onRequestGet({ request: new Request(`https://site.test/api/lines?code=${code}&tf=d&n=5`, { headers: AUTH }), env: ENV, waitUntil() { } })).text());
const norm = r => ({ h: +r.h || +r.c, l: +r.l || +r.c, c: +r.c, v: +r.v || 0, ref: r.ref == null ? null : +r.ref }); // 和 lines.js 讀進來的格式相同

// 盤中的參考價是 Yahoo 的平盤價；歷史資料裡上櫃除權息日的 ref 是空的（每日抓取 2026-12 才修好），這時用官方除權息表（web/hist/ev）的因子 × 昨收當平盤價
const refFix = (code, T, b) => { if (b.ref != null) return b; let e = null; try { e = JSON.parse(fs.readFileSync(path.join(ROOT, 'web', 'hist', 'ev', code + '.json'), 'utf8')); } catch (x) { return b; }
  const k = +T.replace(/-/g, '').slice(2), z = e.e.find(q => q[0] === k); if (!z) return b; const px = S.PX.get(code) || [], i = px.findIndex(r => r.d === T); return i > 0 ? { ...b, ref: +(px[i - 1].c * z[1]).toFixed(4) } : b; };
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };
let lastPlan = null, lastT = null;
for (const T of DATES) {
  if (!IDXALL.some(r => r.d === T)) { console.log('不是交易日：', T); fails++; continue; }
  S = setup(T); HISTDIR = S.TMP; const Tp = S.IDX.at(-2).d;
  // 一、到前一個交易日為止跑每日更新
  CUT = Tp; Date.now = () => Date.parse(Tp + 'T00:00:00Z') + 864e5; const log0 = console.log; console.log = () => { };
  let plan; try { ({ plan } = await signals.makePlan()); } finally { console.log = log0; }
  const SC = plan.scarry; const size = JSON.stringify(SC).length;
  // 二、資料庫放到 T，逐檔和 K 線圖比
  CUT = T; Date.now = () => Date.parse(T + 'T00:00:00Z') + 864e5; S.QC.clear();
  const bad = [], exd = [], exdBad = []; let n = 0, nSkip = 0, nEx = 0, nNull = 0; const kinds = { b6: 0, b5: 0, s5: 0, s6: 0 }, kinds0 = { b6: 0, b5: 0, s5: 0, s6: 0 }; let nFlip = 0;
  const kind = v => { if (v == null || v & 64) return ''; let c = 0; for (const b of [1, 2, 4, 8, 16, 32]) if (v & b) c++; return c === 6 ? 'b6' : c === 5 ? 'b5' : c === 1 ? 's5' : c === 0 ? 's6' : ''; };
  for (const r of plan.scan) { const code = r[0]; const Jn = await linesOf(code); const row = (S.PX.get(code) || []).find(x => x.d === T);
    if (!row || !Jn.rows || Jn.rows.at(-1).d !== T) { nSkip++; continue; } n++;
    const L3 = Jn.L, w = Jn.brk && Jn.brk.wnow; const want = (L3.trend.at(-1) > 0 ? 1 : 0) | (L3.flow.at(-1) > 0 ? 2 : 0) | (L3.mom.at(-1) > 0 ? 4 : 0) | (!w || w.na ? 64 : (w.t > 0 ? 8 : 0) | (w.f > 0 ? 16 : 0) | (w.m > 0 ? 32 : 0));
    const got = LS.liveStar(SC.c[code], SC.d, T, refFix(code, T, norm(row))); if (got == null) { nNull++; bad.push([code, '算不出來', want]); continue; }
    if (got & 128) { nEx++; exd.push(code); }
    if ((got & 127) !== want) { (got & 128 ? exdBad : bad).push([code, got & 127, want, got & 128 ? '除權息日' : '']); }
    if (kind(got & 127)) kinds[kind(got & 127)]++; if (kind(r[27])) kinds0[kind(r[27])]++; if (kind(got & 127) !== kind(r[27])) nFlip++; }
  const wk = LS.wkOf(T) !== LS.wkOf(Tp) ? '（新的一週：週星改看上週）' : '';
  console.log(`\n${T}（前一個交易日 ${Tp}）${wk}｜carry ${Object.keys(SC.c).length} 檔、${(size / 1024).toFixed(1)} KB`);
  ok(bad.length === 0 && exdBad.length === 0 && n > 400, `雷達 ${plan.scan.length} 檔：比對 ${n} 檔（當天沒交易略過 ${nSkip}），6 顆星逐檔和 K 線圖一致 ${n - bad.length - exdBad.length}、不一致 ${bad.length + exdBad.length}（其中除權息日 ${exdBad.length}）｜當天除權息 ${nEx} 檔`);
  bad.concat(exdBad).slice(0, 10).forEach(b => console.log('     ', b.join(' ')));
  console.log(`  （參考）即時版 多頭六星 ${kinds.b6}、五星 ${kinds.b5}、空頭五星 ${kinds.s5}、六星 ${kinds.s6}｜前一個收盤版 ${kinds0.b6}/${kinds0.b5}/${kinds0.s5}/${kinds0.s6}｜分類不同 ${nFlip} 檔`);
  if (T === DATES.at(-1)) { lastPlan = plan; lastT = T; } else fs.rmSync(S.TMP, { recursive: true, force: true });
}

if (!WITH_API) { fs.rmSync(S.TMP, { recursive: true, force: true }); console.log(fails ? `\n有 ${fails} 項沒過` : '\n全部通過'); process.exit(fails ? 1 : 0); }
// ---- 三、/api/livescan（本機 mock）----
console.log('\n/api/livescan');
const LSC = await import(pathToFileURL(path.join(ROOT, 'functions/api/livescan.js')).href);
const T = lastT, P = lastPlan; PLANROW = { d: P.d, sc: P.scarry }; CUT = T;
const rowT = new Map(P.scan.map(r => [r[0], (S.PX.get(r[0]) || []).find(x => x.d === T)]));
const hm = '10:30'; const yq = (code, x, hhmm) => ({ symbol: code + (META.get(code).market === 'TPEx' ? '.TWO' : '.TW'), symbolName: META.get(code).name, price: String(x.c), regularMarketDayHigh: String(x.h), regularMarketDayLow: String(x.l), regularMarketOpen: String(x.o),
  regularMarketPreviousClose: String(x.ref != null ? x.ref : (S.PX.get(code).at(-2) || {}).c), volumeK: Math.round(x.v / 1000), regularMarketTime: new Date(Date.parse(T + 'T' + hhmm + ':00+08:00')).toISOString() });
const okYahoo = hhmm => url => { const syms = /symbols=([^;&]+)/.exec(url)[1].split(','); return J(syms.map(s => s.split('.')[0]).filter(c => rowT.get(c)).map(c => yq(c, rowT.get(c), hhmm))); };
// 邊緣快取：用記憶體模擬（測試「所有使用者共用」）
const EDGE = new Map(); globalThis.caches = { default: { async match(k) { const u = typeof k === 'string' ? k : k.url; const e = EDGE.get(u); if (!e) return undefined; if (Date.now() > e.exp) { EDGE.delete(u); return undefined; } return new Response(e.body, { headers: e.h }); },
  async put(k, res) { const u = typeof k === 'string' ? k : k.url; const cc = res.headers.get('Cache-Control') || ''; const m = /max-age=(\d+)/.exec(cc); const body = await res.text(); EDGE.set(u, { body, h: Object.fromEntries(res.headers), exp: Date.now() + (m ? +m[1] : 0) * 1000 }); } } };
const call = async () => { const W = []; const r = await LSC.onRequestGet({ request: new Request('https://site.test/api/livescan', { headers: AUTH }), env: ENV, waitUntil: p => W.push(p) }); await Promise.all(W); return { r, j: JSON.parse(await r.text()) }; };
const at = (hhmm, sec = 0) => { const t = Date.parse(T + 'T' + hhmm + ':00+08:00') + sec * 1000; Date.now = () => t; };
// 1. 盤中正常
YAHOO = okYahoo(hm); at(hm, 5); NYAHOO = 0; let { r, j } = await call();
const n1 = NYAHOO; const codes = Object.keys(j.q || {}); let agree = 0, nStar = 0; for (const c of codes) { const s = j.q[c][5]; if (s == null) continue; nStar++; const want = LS.liveStar(P.scarry.c[c], P.d, T, { ...rowT.get(c), ref: rowT.get(c).ref != null ? rowT.get(c).ref : (S.PX.get(c).at(-2) || {}).c, v: Math.round(rowT.get(c).v / 1000) * 1000 }); if (want === s) agree++; }
ok(r.status === 200 && !j.stale && codes.length > 400 && nStar === agree && nStar > 400, `盤中正常：${codes.length} 檔報價、${nStar} 檔有即時星星（和 liveStar 相同 ${agree}）｜打 Yahoo ${n1} 次（每批 50 檔）｜回應 ${(JSON.stringify(j).length / 1024).toFixed(1)} KB｜Cache-Control ${r.headers.get('Cache-Control')}`);
const DUMP = process.env.LS_DUMP; if (DUMP) { fs.mkdirSync(DUMP, { recursive: true }); fs.writeFileSync(path.join(DUMP, 'plan.json'), JSON.stringify(P)); fs.writeFileSync(path.join(DUMP, 'live.json'), JSON.stringify(j)); } // 給畫面測試用的假資料
console.log('    例：', JSON.stringify(Object.entries(j.q).slice(0, 2)), '｜', JSON.stringify({ ...j, q: undefined }));
NYAHOO = 0; at(hm, 40); ({ r, j } = await call()); ok(NYAHOO === 0 && !j.stale, `同一分鐘內第二個人：從邊緣快取拿，打 Yahoo ${NYAHOO} 次`);
// 1b. 有一檔讀不到參考價（平盤價）：不知道今天有沒有除權息 → 日三線不算（256），週星照給
YAHOO = url => { const r0 = okYahoo('10:31')(url); return r0.json().then(a => J(a.map(m => m.symbol.startsWith('1101.') ? { ...m, regularMarketPreviousClose: null } : m))); }; at('10:31', 3); ({ r, j } = await call());
{ const z = j.q['1101'], e = P.scarry.c['1101']; ok(z && z[5] === ((LS.weekOfCarry(e, P.d, T)) | 256) && z[6] == null, `讀不到參考價的那一檔：星星＝週星｜256（網頁日星顯示「—」），其他照算（${j.nStar} 檔有星星）`); }
// 2. Yahoo 999
YAHOO = () => new Response('', { status: 999 }); NYAHOO = 0; at('10:33', 1); ({ r, j } = await call());
if (DUMP) fs.writeFileSync(path.join(DUMP, 'live_stale.json'), JSON.stringify(j));
ok(r.status === 200 && j.stale === true && Object.keys(j.q || {}).length === codes.length && j.qAt && /照上一個收盤|讀不到/.test(j.err || ''), `Yahoo 999：回上一份（${j.qHm} 的）並標 stale，打 Yahoo ${NYAHOO} 次（第一批失敗就不再打）｜err＝${j.err}｜Cache-Control ${r.headers.get('Cache-Control')}`);
EDGE.clear(); for (const k of Object.keys(LSC.__mem || {})) delete LSC.__mem[k]; if (LSC.__reset) LSC.__reset(); NYAHOO = 0; at('10:36', 1); ({ r, j } = await call());
if (DUMP) fs.writeFileSync(path.join(DUMP, 'live_none.json'), JSON.stringify(j));
ok(r.status === 200 && j.stale === true && !Object.keys(j.q || {}).length, `Yahoo 999 而且沒有上一份：回空的 q、stale（網頁照收盤版星星），不報錯｜err＝${j.err}`);
// 3. 盤後：拿最後一份，不再打 Yahoo
YAHOO = okYahoo('13:30'); at('13:31', 1); ({ r, j } = await call()); const nClose = NYAHOO;
NYAHOO = 0; at('15:00'); ({ r, j } = await call()); if (DUMP) fs.writeFileSync(path.join(DUMP, 'live_after.json'), JSON.stringify(j)); ok(NYAHOO === 0 && j.after === true && Object.keys(j.q).length > 400, `盤後 15:00：回收盤那一份（${j.qHm}），打 Yahoo ${NYAHOO} 次｜Cache-Control ${r.headers.get('Cache-Control')}`);
NYAHOO = 0; at('20:00'); EDGE.delete([...EDGE.keys()].find(k => /\/b\//.test(k))); ({ r, j } = await call()); ok(NYAHOO === 0 && Object.keys(j.q).length > 400, `盤後 20:00（換一個時段）：照樣回最後一份，打 Yahoo ${NYAHOO} 次`);
// 4a. 盤後拿最後一份，但每日更新已經跑完（isolate 記住的 carry 過期後）：最後一份也標 done、星星拿掉
PLANROW = { d: T, sc: { ...P.scarry, d: T } }; S.QC.clear(); NYAHOO = 0; at('20:15'); const t0 = Date.now(); Date.now = () => t0 + 700e3; ({ r, j } = await call()); if (process.env.DBG) console.log(JSON.stringify({ ...j, q: Object.values(j.q || {}).slice(0, 2) }));
ok(NYAHOO === 0 && j.done === true && Object.values(j.q).every(x => x[5] == null) && Object.keys(j.q).length > 400, `盤後 20:26、每日更新已跑完（isolate 記住的 carry 10 分鐘後重讀）：最後一份照樣給價格，星星拿掉、done＝true（打 Yahoo ${NYAHOO} 次）`);
// 4. 每日更新已經跑完（carry 的日期＝今天）：不算即時星星
PLANROW = { d: T, sc: { ...P.scarry, d: T } }; S.QC.clear(); EDGE.clear(); if (LSC.__reset) LSC.__reset(); NYAHOO = 0; at('17:30'); ({ r, j } = await call());
if (process.env.DBG) console.log(JSON.stringify({ ...j, q: Object.keys(j.q || {}).length })); ok(Object.values(j.q).every(x => x[5] == null) && j.done === true, `每日更新跑完後（carry 日期＝今天）：不給即時星星、done＝true，網頁改用 scan`);
// 5. carry 還沒有（每日更新還沒跑過新版）：只給報價
PLANROW = { d: P.d, sc: null, scan: P.scan }; S.QC.clear(); EDGE.clear(); if (LSC.__reset) LSC.__reset(); YAHOO = okYahoo(hm); at(hm, 2); ({ r, j } = await call());
if (process.env.DBG) console.log(JSON.stringify({ ...j, q: Object.keys(j.q || {}).length })); ok(r.status === 200 && Object.keys(j.q).length > 400 && Object.values(j.q).every(x => x[5] == null) && j.nocarry === true, `daily_plan 還沒有 carry：照樣回 ${Object.keys(j.q).length} 檔報價、星星 null、nocarry＝true`);
fs.rmSync(S.TMP, { recursive: true, force: true });
console.log(fails ? `\n有 ${fails} 項沒過` : '\n全部通過'); process.exit(fails ? 1 : 0);
