// 效能量測用的本機假網站（不連外、不碰真正的資料庫／Yahoo）：
//   SITE＝https://localhost:<埠>  網站（web/ 靜態檔＋functions/api/ 真正的 Pages Functions 程式，Supabase／Yahoo 用假資料）
//   SB  ＝https://127.0.0.1:<埠>  假 Supabase（REST＋auth）
//   埠：環境變數 PERF_PORT／PERF_SB_PORT 指定，沒指定就自動找空的埠（多個測試同時跑不會衝突）；測試裡一律用匯出的 SITE、SB
//   時間：用 ./fakeclock.mjs 的假時鐘（環境變數 PERF_NOW=2026-12-21T10:30 撥到那個台北時間；假資料的最後一個交易日＝撥好的「今天」前一個平日）
// 模擬手機 4G：每個請求 RTT 80ms、新連線多 2 個 RTT、下行 10Mbps（所有回應共用，用 gzip 後大小算）
// /api/lines：邊緣快取沒有時伺服器約 600ms、有時約 100ms（不含 RTT）
//   用法：import { startMock } from './mock.mjs'; const m = await startMock({ root });  m.resetEdge(); m.log; m.close()
import http2 from 'node:http2';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { register, createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { execSync } from 'node:child_process';
import net from 'node:net';
import { clock } from './fakeclock.mjs';
const RF = createRequire(import.meta.url)('../../updater/recentfmt.js');
export { clock };
export const EXTRA = {}; // 測試另外塞的資料表（例如 EXTRA.positions = [...]），瀏覽器和伺服器端都讀得到
const freePort = () => new Promise((ok, no) => { const sv = net.createServer(); sv.unref(); sv.on('error', no); sv.listen(0, '127.0.0.1', () => { const { port } = sv.address(); sv.close(() => ok(port)); }); });
export const PORT = +process.env.PERF_PORT || await freePort(), SB_PORT = +process.env.PERF_SB_PORT || await freePort();
export const SITE = `https://localhost:${PORT}`, SB = `https://127.0.0.1:${SB_PORT}`;
register('data:text/javascript,' + encodeURIComponent(`
  import { readFile } from 'node:fs/promises';
  export async function load(url, ctx, next) { if (url.endsWith('.json')) return { format: 'module', shortCircuit: true, source: 'export default ' + await readFile(new URL(url), 'utf8') }; return next(url, ctx); }`));

export const NET = { rtt: 80, bw: 10e6, lines: { cold: 600, hot: 100 }, sb: 60, sbBig: 150, stat: 5, api: 40 };
const sleep = ms => new Promise(r => setTimeout(r, Math.max(0, ms)));
const RN = () => clock.RealDate.now(); // 模擬網路延遲用真的時間（假時鐘往回撥時不會睡上好幾個小時）

// ---------- 假資料 ----------
const TPE = () => new Date(Date.now() + 8 * 3600e3); const TODAY = TPE().toISOString().slice(0, 10); const NOWD = () => TPE().toISOString().slice(0, 10); // TODAY：載入時的今天（決定假資料的交易日）；NOWD：現在（假時鐘撥過之後的今天，給即時報價）
const DAYS = []; for (let t = Date.parse('2015-01-05T00:00:00Z'); t < Date.parse(TODAY + 'T00:00:00Z'); t += 864e5) if (![0, 6].includes(new Date(t).getUTCDay())) DAYS.push(new Date(t).toISOString().slice(0, 10));
const N_STOCK = 1800; export const CODES = Array.from({ length: N_STOCK }, (_, i) => String(1101 + i * 4));
const NAME = c => '測試' + c; const KNOWN = new Set(CODES);
const r2 = v => Math.round(v * 100) / 100;
const SER = new Map();
export function series(code) {
  if (SER.has(code)) return SER.get(code);
  let s = [...code].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) % 2147483647 || 7; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const drift = (rnd() - 0.5) * 0.0008; let p = 20 + rnd() * 200;
  const out = DAYS.map(d => { const o = p * (1 + (rnd() - 0.5) * 0.02); const c = Math.min(3000, Math.max(5, o * (1 + (rnd() - 0.5) * 0.04 + drift))); p = c;
    return { d, o: r2(o), h: r2(Math.max(o, c) * (1 + rnd() * 0.01)), l: r2(Math.min(o, c) * (1 - rnd() * 0.01)), c: r2(c), v: Math.round(2e6 + rnd() * 2e7), ref: null }; });
  SER.set(code, out); return out;
}
const IDX = (() => { let x = 9000; let s = 3; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; return DAYS.map(d => { x *= 1 + (rnd() - 0.47) * 0.01; return { d, o: r2(x), h: r2(x * 1.004), l: r2(x * 0.996), c: r2(x), v: 3e11 }; }); })();
const lastOf = c => series(c).at(-1);
// 每日計畫（雷達要的部分），照 updater/plan.js 的欄位
function plan() {
  const D = DAYS.at(-1);
  const scan = CODES.map((c, i) => { const R = series(c), L = R.at(-1), P = R.at(-2); return [c, NAME(c), i % 3 ? 1 : 0, String(24 + (i % 10)).padStart(2, '0'), L.c, r2(L.c / P.c - 1), i % 4, (i + 1) % 4, 1 + (i % 30), 0.0123, 0.0456, 0.0789, 0.05, 0.12, (i % 100) / 100, Math.round(100 + i), i % 2, i % 5 === 0 ? 1 : 0, 0, 0.06, 3, -2, 1, 0.11, 0.12, 0, i % 7 === 0 ? 1 : 0, i % 64]; });
  const breadth = DAYS.slice(-120).map(d => [d, 400, 300, 500, 600, 20, 30]);
  const val20 = c => { const R = series(c).slice(-20); return R.reduce((a, r) => a + r.c * r.v, 0) / 20; };
  const ranked = CODES.map(c => [c, val20(c)]).sort((a, b) => b[1] - a[1]);
  const brkAll = ranked.map(([c, v]) => { const C = series(c).map(r => r.c), n = C.length; let hh = -Infinity, s59 = 0, s19 = 0; for (let j = n - 20; j < n; j++) hh = Math.max(hh, C[j]); for (let j = n - 59; j < n; j++) s59 += C[j]; for (let j = n - 19; j < n; j++) s19 += C[j];
    return [c, NAME(c), r2(hh), r2(s59 / 59), r2((s59 - 3 * s19) / 2), C[n - 1], Math.round(v), 0]; }).filter(z => z[5] >= z[2] * 0.9).slice(0, 300);
  const held = ranked.slice(0, 400).filter((_, i) => i % 5 === 1).slice(0, 70).map(([c, v], i) => { const R = series(c), n = R.length, b = n - 10 - (i % 15), L = R.at(-1);
    return [c, NAME(c), R[b].d, r2(L.c * (1 + ((i % 9) - 4) / 100)), L.c, Math.round(v), i % 6 === 0 ? 1 : 0, r2(L.c * 0.92), 10 + (i % 15), i % 3 ? 1 : 0, i % 4 === 0 ? 1 : 0, 0.03]; });
  const mkt = { dipList: [], above60: true, close: IDX.at(-1).c, ma60: r2(IDX.at(-1).c * 0.97), exit: false, ma120: r2(IDX.at(-1).c * 0.95), stop120: false, dipBuy: false, dipExit: true, dipLine: 0, etf: null };
  // brkHold：全部還在持有期間（brkHeld 那些＋離買進價超過 12% 的 40 檔，其中幾檔是高檔買點），欄位見 web/brkpts.js 的 holdAll
  const y6 = d => +d.slice(2).replace(/-/g, ''), inAll = new Set(brkAll.map(z => z[0])), inHeld = new Set(held.map(z => z[0]));
  const far = ranked.filter(([c]) => !inAll.has(c) && !inHeld.has(c)).filter((_, i) => i % 7 === 3).slice(0, 40).map(([c], i) => { const R = series(c), L = R.at(-1); return [c, y6(R[R.length - 30 - i].d), r2(L.c / (1.2 + (i % 5) * 0.1)), r2(L.c * 0.9), i % 4 === 0 ? 0.36 : 0]; });
  const brkHold = { d: D, v: 1, list: held.map(z => [z[0], y6(z[2]), z[3], z[7], 0]).concat(far).sort((a, b) => a[0] < b[0] ? -1 : 1) };
  return { d: D, scan, breadth, strat: { mkt, near: { brkAll, brkHeld: { list: held }, brkHold } }, buys: [] };
}
const PLAN = plan();
export const WATCH = PLAN.strat.near.brkAll.slice(0, 24).map(z => z[0]);

// ---------- 假 Yahoo／假 Supabase（給 Pages Function 用：伺服器那一端的 fetch）----------
const ts = (d, hm = '01:00') => Date.parse(`${d}T${hm}:00Z`) / 1000;
const ychart = (symbol, bars) => ({ symbol, chart: { timestamp: bars.map(b => b.t), indicators: { quote: [{ open: bars.map(b => b.o), high: bars.map(b => b.h), low: bars.map(b => b.l), close: bars.map(b => b.c), volume: bars.map(b => b.v) }] } } });
const codeOfSym = s => s === '^TWII' ? 't00' : s === '^TWOII' ? 'o00' : s.split('.')[0];
const srcOf = c => c === 't00' || c === 'o00' ? IDX : series(c);
const livePx = c => { const L = srcOf(c).at(-1); return r2(L.c * (1 + ((+c.replace(/\D/g, '') || 3) % 7 - 3) / 100)); };
const yDaily = sym => { const c = codeOfSym(sym), src = srcOf(c); const bars = src.slice(-40).map(r => ({ t: ts(r.d), o: r.o, h: r.h, l: r.l, c: r.c, v: Math.round((r.v || 0) / 1000) })); const L = src.at(-1), p = livePx(c);
  bars.push({ t: ts(NOWD()), o: L.c, h: Math.max(L.c, p) * 1.005, l: Math.min(L.c, p) * 0.995, c: p, v: 1234 }); return ychart(sym, bars); };
const yMin = sym => { const c = codeOfSym(sym), L = srcOf(c).at(-1); return ychart(sym, Array.from({ length: 120 }, (_, i) => ({ t: ts(NOWD(), '01:00') + i * 60, o: L.c + i * 0.01, h: L.c + i * 0.01 + 0.2, l: L.c + i * 0.01 - 0.2, c: L.c + i * 0.01 + 0.1, v: 10 + i }))); };
const yquote = s => { const c = codeOfSym(s), L = srcOf(c).at(-1), p = livePx(c);
  return { symbol: s.startsWith('^') ? s : `${c}.TW`, systexId: c, symbolName: c === 't00' ? '加權指數' : NAME(c), exchange: 'TAI', price: String(p), regularMarketPreviousClose: String(L.c), regularMarketOpen: String(L.c), regularMarketDayHigh: String(r2(Math.max(L.c, p) * 1.005)), regularMarketDayLow: String(r2(Math.min(L.c, p) * 0.995)), volumeK: 4321, regularMarketTime: new Date(Date.now() - 60e3).toISOString() }; };
const J = (o, h = {}) => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json', ...h } });
function rest(table, q, accept) {
  const P = new URLSearchParams(q); const off = +(P.get('offset') || 0), lim = +(P.get('limit') || 100000);
  const eq = k => { const v = P.get(k); return v && v.startsWith('eq.') ? decodeURIComponent(v.slice(3)) : null; };
  const dr = rows => { const ds = P.getAll('d'); return rows.filter(r => ds.every(x => x.startsWith('gte.') ? r.d >= x.slice(4) : x.startsWith('lte.') ? r.d <= x.slice(4) : x.startsWith('gt.') ? r.d > x.slice(3) : x.startsWith('eq.') ? r.d === x.slice(3) : true)); };
  const sel = (P.get('select') || '*');
  let rows;
  if (table === 'prices') { const c = eq('code'); rows = c && KNOWN.has(c) ? dr(series(c)) : []; }
  else if (table === 'index_daily') rows = dr(IDX);
  else if (table === 'stocks') { const c = eq('code'); rows = CODES.filter(x => !c || x === c).map((x, i) => ({ code: x, name: NAME(x), market: c || i % 3 ? 'TWSE' : 'TPEx' })); } // 查單一檔時和假 Yahoo 的 .TW 一致（不然同一檔還原方式會看誰先被查到而不同）
  else if (table === 'daily_plan_public' || table === 'daily_plan') {
    const all = [{ d: PLAN.d, data: { scan: PLAN.scan, breadth: PLAN.breadth, strat: PLAN.strat, buys: [], generated: '', market: {}, rules: {}, signals: [], sells: [], swing: [], strong: [] } }];
    rows = dr(all).map(r => { const o = {}; for (const it of sel.split(',')) { const m = it.match(/^(?:(\w+):)?(\w+)((?:->\w+)*)$/); if (!m) continue; const name = m[1] || m[2]; let v = r[m[2]]; for (const k of m[3].split('->').filter(Boolean)) v = v == null ? null : v[k]; if (!m[1] && m[3]) { o[m[3].split('->').pop()] = v; } else o[name] = v ?? null; } return o; });
  }
  else if (table === 'watchlist') rows = WATCH.map((c, i) => ({ id: i + 1, code: c, name: NAME(c), grp: '自選股1', note: null, created_at: '2026-12-01' }));
  else rows = EXTRA[table] || [];
  rows = rows.slice(off, off + lim);
  if (/vnd\.pgrst\.object/.test(accept || '')) return rows[0] || null;
  return rows;
}
const REAL_FETCH = globalThis.fetch; let HANDLE = null; // HANDLE(name, request) → Response（本機的 Pages Function）
globalThis.fetch = async (u, init = {}) => {
  const href = String(u instanceof URL ? u.href : u.url || u); const url = decodeURIComponent(href);
  if (url.includes('StockServices.stockList')) { const syms = url.split('symbols=')[1].split(',').filter(x => x.startsWith('^') || KNOWN.has(codeOfSym(x))); return J(syms.map(yquote)); }
  if (url.includes('FinanceChartService.ApacLibraCharts')) { const sym = JSON.parse(url.split('symbols=')[1].split(';')[0])[0]; return J([url.includes('period=d') ? yDaily(sym) : yMin(sym)]); }
  if (url.startsWith('https://db.test/auth/v1/user')) return J({ id: 'u1', email: 'u@test' });
  if (url.startsWith('https://db.test/rest/v1/')) { const q = href.split('/rest/v1/')[1]; const [tbl, qs] = q.split('?'); return J(rest(tbl, qs || '', '')); }
  const m = href.startsWith(SITE + '/api/') && href.slice(SITE.length).match(/^\/api\/(\w+)/); if (m && HANDLE) return HANDLE(m[1], new Request(href, init), true);
  if (href.startsWith(SITE + '/')) return new Response('', { status: 404 });
  throw new Error('假網站沒有準備這個網址：' + url);
};
// 邊緣快取（照 max-age 過期）
const CACHE = new Map(); const keyOf = k => typeof k === 'string' ? k : k.url;
globalThis.caches = { default: {
  async match(k) { const e = CACHE.get(keyOf(k)); if (!e || e.exp <= Date.now()) return undefined; return new Response(e.body, { headers: e.headers }); },
  async put(k, res) { const body = await res.text(); const age = +((res.headers.get('Cache-Control') || '').match(/max-age=(\d+)/) || [0, 0])[1]; CACHE.set(keyOf(k), { body, headers: [...res.headers], exp: Date.now() + age * 1000 }); },
  async delete(k) { return CACHE.delete(keyOf(k)); } } };

// ---------- 靜態行情檔（瀏覽器計算用，格式見 updater/recentfmt.js）：同一批假股票；DB_FROM 起是「資料庫」那一段 ----------
const TO = DAYS.at(-1), R_ = RF.cutR(TO), DB_FROM = '2025-08-01', HIST_TO = '2025-12-31'; const VF = new Map(); let TAIL = null;
export const STATIC = { on: true, miss: null, ver: 1 }; // on:false＝還沒回補（整組 404）；miss(path)＝這個檔讀不到；ver 改了＝有新資料
function vfile(p) {
  if (p.startsWith('/calc/') && STATIC.miss && STATIC.miss(p)) return null;
  const M = p.match(/^\/hist\/(r\/|t\/|ev\/|)([0-9A-Za-z_]+)\.json$/); if (!M) return undefined; const [, dir, k] = M;
  if (dir === '' && (k.startsWith('_') || !KNOWN.has(k))) return undefined; if (!STATIC.on && dir !== '') return null; if (STATIC.miss && STATIC.miss(p)) return null;
  const key = p + '|' + (dir === 't/' ? STATIC.ver : ''); if (VF.has(key)) return VF.get(key); let o = null; const raw = rows => rows.map(r => ({ ...r }));
  if (dir === '') { const { r, ...x } = RF.rFile(k, raw(series(k).filter(r => r.d <= HIST_TO)), null); delete x.to; o = { code: k, name: NAME(k), market: 'TWSE', ...x, r }; }
  else if (dir === 'ev/') o = null;
  else if (dir === 'r/') o = k === '_ix' ? RF.ixFile(IDX.filter(r => r.d <= R_), R_) : KNOWN.has(k) ? RF.rFile(k, raw(series(k).filter(r => r.d >= DB_FROM && r.d <= R_)), R_) : null;
  else if (k === '_ver') o = { v: RF.V, sh: RF.SH, R: R_, to: TO, h: 'h1', r: 'r1', t: 't' + STATIC.ver };
  else { if (!TAIL) TAIL = RF.tailFiles(IDX.filter(r => r.d > R_), new Map(CODES.map(c => [c, new Map(series(c).filter(r => r.d > R_).map(r => [r.d, r]))])), () => 3, R_, TO); o = TAIL[k] || null; }
  const b = o ? Buffer.from(JSON.stringify(o)) : null; VF.set(key, b); return b;
}

// ---------- 伺服器 ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const gzlen = b => b.length < 200 ? b.length : zlib.gzipSync(b, { level: 6 }).length;
function cert() {
  const dir = '/tmp/perfcert'; if (!fs.existsSync(dir + '/key.pem')) { fs.mkdirSync(dir, { recursive: true });
    execSync(`openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=localhost -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" -keyout ${dir}/key.pem -out ${dir}/cert.pem 2>/dev/null`); }
  return { key: fs.readFileSync(dir + '/key.pem'), cert: fs.readFileSync(dir + '/cert.pem'), allowHTTP1: true };
}
export async function startMock({ root, net = NET } = {}) {
  const log = []; let linkFree = 0; const MODS = new Map(); let FAIL = null; const m_fails = []; // FAIL(url) → 狀態碼：這個 /api 請求改回 Cloudflare 式的錯誤
  const mod = async name => { if (!MODS.has(name)) { const f = path.join(root, 'functions/api', name + '.js'); MODS.set(name, fs.existsSync(f) ? await import(pathToFileURL(f).href) : null); } return MODS.get(name); };
  const ENV = { SUPABASE_SERVICE_KEY: 'test', SUPABASE_URL: 'https://db.test', ASSETS: { fetch: async () => new Response('', { status: 404 }) } };
  // Pages Function：internal＝從另一支 Function 呼叫（伺服器內部，不算手機的 RTT）
  HANDLE = async (name, req, internal) => {
    const m = await mod(name); if (!m || !m.onRequestGet) return new Response('not found', { status: 404 });
    const t0 = Date.now(), r0 = RN(); const W = []; let res;
    // 和正式網站一樣經過 functions/api/_middleware.js（加 X-Fn、5xx 的 X-Err-Src）
    const mw = await mod('_middleware'); const run = () => m.onRequestGet({ request: req, env: ENV, waitUntil: p => W.push(Promise.resolve(p).catch(() => {})) });
    try { res = mw && mw.onRequest ? await mw.onRequest({ request: req, env: ENV, next: run }) : await run(); } catch (e) { res = new Response(JSON.stringify({ error: String(e) }), { status: 500 }); }
    await Promise.all(W);
    const target = name === 'lines' ? (res.headers.get('X-Lines-Cache') === 'hit' ? net.lines.hot : net.lines.cold) : net.api;
    await sleep(target - (RN() - r0)); if (internal) log.push({ t: Date.now(), internal: 1, url: req.url, ms: RN() - r0, hit: res.headers.get('X-Lines-Cache') });
    return res;
  };
  // 回應：上行半個 RTT → 處理 → 下行半個 RTT＋共用頻寬
  // 行情靜態檔：假股票是亂數、壓不小，下載時間照線上真檔壓縮後的大小算（2026-12-22：hist 38 KB、r 3.9 KB、t 4.3 KB、_ix 17.6 KB）
  const REAL = p => (/^\/hist\/r\/_ix/.test(p) ? 17600 : /^\/hist\/r\//.test(p) ? 3900 : /^\/hist\/t\/\d/.test(p) ? 4300 : /^\/hist\/[0-9]/.test(p) ? 38000 : 0);
  const send = async (stream, hs, t0, status, headers, body, first) => {
    const len = (status === 200 && REAL(hs[':path'])) || gzlen(body); const arrive = RN() + net.rtt / 2; const start = Math.max(arrive, linkFree); linkFree = start + len * 8 / net.bw * 1000;
    await sleep(linkFree - RN());
    log.push({ t0, t: Date.now(), url: hs[':path'], host: hs[':authority'], m: hs[':method'], status, len, raw: body.length, first });
    if (stream.destroyed || stream.closed) return; stream.on('error', () => {}); if (status === 204 || status === 304) { stream.respond({ ':status': status, ...headers }, { endStream: true }); return; } stream.respond({ ':status': status, ...headers }); stream.end(body);
  };
  const pre = async (sess) => { const first = !sess.__used; sess.__used = 1; await sleep(net.rtt / 2 + (first ? net.rtt * 2 : 0)); return first; };
  const site = http2.createSecureServer(cert());
  site.on('stream', async (stream, hs) => { stream.on('error', () => {}); const t0 = Date.now(); const first = await pre(stream.session); const p = new URL(hs[':path'], SITE);
    try {
      if (p.pathname.startsWith('/api/') && FAIL) { const st = FAIL(p); if (st) { m_fails.push(p.href); // 模擬 Cloudflare 自己擋下來（Error 1102 等）：HTML、沒有 X-Fn
          return send(stream, hs, t0, st, { 'content-type': 'text/html' }, Buffer.from('<html><body>error code: 1102</body></html>'), first); } }
      if (p.pathname.startsWith('/api/')) { const name = p.pathname.slice(5).replace(/\/$/, ''); const req = new Request(p.href, { headers: { Authorization: hs.authorization || '' } });
        const res = await HANDLE(name, req, false); const body = Buffer.from(await res.arrayBuffer()); const h = {}; res.headers.forEach((v, k) => { h[k] = v; });
        return send(stream, hs, t0, res.status, h, body, first); }
      let f = path.join(root, 'web', decodeURIComponent(p.pathname)); if (p.pathname === '/' ) f = path.join(root, 'web/index.html');
      const vf = vfile(p.pathname); if (vf === null) return send(stream, hs, t0, 404, {}, Buffer.from('nf'), first);
      if (vf === undefined) if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { if (fs.existsSync(f + '.html')) f += '.html'; else return send(stream, hs, t0, 404, {}, Buffer.from('nf'), first); }
      let body = vf || fs.readFileSync(f); if (p.pathname === '/config.js') body = Buffer.from(body.toString().replace(/supabaseUrl: '[^']*'/, `supabaseUrl: '${SB}'`));
      const et = '"' + crypto.createHash('md5').update(body).digest('hex') + '"'; await sleep(net.stat);
      if (hs['if-none-match'] === et) return send(stream, hs, t0, 304, { etag: et, 'cache-control': 'no-cache' }, Buffer.alloc(0), first);
      return send(stream, hs, t0, 200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', etag: et, 'cache-control': p.pathname.startsWith('/calc/') ? 'public, max-age=31536000, immutable' : 'no-cache' }, body, first); // /calc/：檔名帶雜湊，web/_headers 設長效
    } catch (e) { return send(stream, hs, t0, 500, {}, Buffer.from(String(e.stack)), first); }
  });
  const sbs = http2.createSecureServer(cert());
  const CORS = { 'access-control-allow-origin': SITE, 'access-control-allow-headers': 'authorization,apikey,x-client-info,content-type,accept,accept-profile,content-profile,prefer,range,x-supabase-api-version', 'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS', 'access-control-expose-headers': 'content-range' };
  sbs.on('stream', async (stream, hs) => { stream.on('error', () => {}); const t0 = Date.now(); const first = await pre(stream.session); const p = new URL(hs[':path'], SB);
    if (hs[':method'] === 'OPTIONS') return send(stream, hs, t0, 204, CORS, Buffer.alloc(0), first);
    if (p.pathname.startsWith('/auth/v1/user')) { await sleep(net.sb); return send(stream, hs, t0, 200, { ...CORS, 'content-type': 'application/json' }, Buffer.from(JSON.stringify({ id: 'u1', email: 'u@test' })), first); }
    if (p.pathname.startsWith('/rest/v1/')) { const tbl = p.pathname.slice(9); if (hs[':method'] !== 'GET') { await sleep(net.sb); return send(stream, hs, t0, 201, { ...CORS, 'content-type': 'application/json' }, Buffer.from('[]'), first); }
      const out = rest(tbl, p.search.slice(1), hs.accept); await sleep(tbl === 'daily_plan_public' ? net.sbBig : net.sb);
      return send(stream, hs, t0, 200, { ...CORS, 'content-type': 'application/json' }, Buffer.from(JSON.stringify(out)), first); }
    return send(stream, hs, t0, 404, CORS, Buffer.from('{}'), first);
  });
  // 瀏覽器關掉分頁時還沒回應的請求會被重設（ECONNRESET）：每個 stream 一開始就接住錯誤（上面），連線層也接住，不然假網站整個掛掉
  for (const sv of [site, sbs]) sv.on('session', ss => ss.on('error', () => {}));
  await Promise.all([new Promise(r => site.listen(PORT, r)), new Promise(r => sbs.listen(SB_PORT, r))]);
  return { log, resetEdge: () => { for (const k of [...CACHE.keys()]) if (/lines-cache|brkbatch/.test(k)) CACHE.delete(k); }, clearEdge: () => CACHE.clear(),
    api: (name, qs, auth = true) => HANDLE(name, new Request(SITE + '/api/' + name + '?' + qs, { headers: auth ? { Authorization: 'Bearer ' + 'x'.repeat(60) } : {} }), true),
    warmLines: qs => HANDLE('lines', new Request(SITE + '/api/lines?' + qs, { headers: { Authorization: 'Bearer ' + 'x'.repeat(60) } }), true),
    setFail: f => { FAIL = f; }, fails: m_fails,
    close: () => Promise.all([new Promise(r => site.close(r)), new Promise(r => sbs.close(r))]), plan: PLAN };
}
// 瀏覽器端：先放好登入狀態（假的 session，過期時間很久以後）；也把瀏覽器的時鐘撥到和伺服器一樣（載入 mock.mjs 那一刻的假時鐘位移；之後再撥時間的測試要另外 clock.page(ctx)）
export const SESSION_INIT = clock.script() + `(() => { try { const exp = Math.floor(Date.now() / 1000) + 30 * 86400; const tok = 'eyJhbGciOiJIUzI1NiJ9.' + btoa(JSON.stringify({ sub: 'u1', exp, role: 'authenticated' })).replace(/=/g, '') + '.' + 'x'.repeat(43);
  localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: tok, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: exp, user: { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'u@test' } })); } catch (e) {} })();`;
