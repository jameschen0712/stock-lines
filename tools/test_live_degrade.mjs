// 本機測試：Yahoo 報價（StockServices.stockList）被限流回 999 時，/api/lines 要降級而不是失敗；wlive／quotes 要回上一份並標 stale。
// 全部用假的 fetch／快取／時鐘，不連外（連不到真正的 Yahoo，也不碰真正的資料庫）。
//   node tools/test_live_degrade.mjs                 只測現在的程式
//   node tools/test_live_degrade.mjs /path/to/舊版   另外比對「正常情況下回應內容和舊版完全相同」（舊版可用 git worktree add 取出）
import { register } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
// Cloudflare 可以直接 import JSON，Node 要加這個轉接
register('data:text/javascript,' + encodeURIComponent(`
  import { readFile } from 'node:fs/promises';
  export async function load(url, ctx, next) { if (url.endsWith('.json')) return { format: 'module', shortCircuit: true, source: 'export default ' + await readFile(new URL(url), 'utf8') }; return next(url, ctx); }`));

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), OLD = process.argv[2] ? path.resolve(process.argv[2]) : null;
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };

// ---- 假時鐘：2026-12-15（二）10:00 台北，盤中 ----
const T0 = Date.parse('2026-12-15T02:00:00Z'); let T = T0; Date.now = () => T;
const TODAY = '2026-12-15';
// ---- 假資料：資料庫日線到昨天（12/14），Yahoo 日線多一根今天 ----
const days = []; for (let t = Date.parse('2025-01-02T00:00:00Z'); t <= Date.parse('2026-12-14T00:00:00Z'); t += 864e5) if (![0, 6].includes(new Date(t).getUTCDay())) days.push(new Date(t).toISOString().slice(0, 10));
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
let p = 100, x = 20000; const PX = days.map((d, i) => { const o = p * (1 + (rnd() - 0.48) * 0.02), c = o * (1 + (rnd() - 0.47) * 0.03); p = c; const r2 = v => Math.round(v * 100) / 100;
  return { d, o: r2(o), h: r2(Math.max(o, c) * 1.01), l: r2(Math.min(o, c) * 0.99), c: r2(c), v: Math.round(5e6 + rnd() * 5e6), ref: null }; });
const IDX = days.map(d => { x *= 1 + (rnd() - 0.48) * 0.01; return { d, o: x, h: x, l: x, c: Math.round(x * 100) / 100, v: 0 }; });
const LASTC = PX.at(-1).c;
const ts = (d, hm = '01:00') => Date.parse(`${d}T${hm}:00Z`) / 1000;
const chart = (symbol, bars) => ({ symbol, chart: { timestamp: bars.map(b => b.t), indicators: { quote: [{ open: bars.map(b => b.o), high: bars.map(b => b.h), low: bars.map(b => b.l), close: bars.map(b => b.c), volume: bars.map(b => b.v) }] } } });
const yDaily = sym => { const src = sym === '^TWII' ? IDX : PX; const bars = src.slice(-40).map(r => ({ t: ts(r.d), o: r.o, h: r.h, l: r.l, c: r.c, v: Math.round((r.v || 0) / 1000) }));
  bars.push({ t: ts(TODAY), o: LASTC, h: LASTC * 1.02, l: LASTC * 0.99, c: LASTC * 1.01, v: 1234 }); return chart(sym, bars); };
const yMin = sym => chart(sym, Array.from({ length: 60 }, (_, i) => ({ t: ts(TODAY, '01:00') + i * 60, o: LASTC + i * 0.1, h: LASTC + i * 0.1 + 0.2, l: LASTC + i * 0.1 - 0.2, c: LASTC + i * 0.1 + 0.1, v: 10 + i })));
const quote = s => s === '^TWII' ? { symbol: '^TWII', symbolName: '加權指數', price: '20100', regularMarketPreviousClose: '20000', regularMarketOpen: '20050', regularMarketDayHigh: '20150', regularMarketDayLow: '20010', volumeK: 0, regularMarketTime: '2026-12-15T02:00:00Z' }
  : { symbol: s, symbolName: '測試股', exchange: 'TAI', price: String(Math.round(LASTC * 101) / 100), regularMarketPreviousClose: String(LASTC), regularMarketOpen: String(LASTC), regularMarketDayHigh: String(Math.round(LASTC * 102) / 100), regularMarketDayLow: String(Math.round(LASTC * 99) / 100), volumeK: 4321, regularMarketTime: '2026-12-15T02:00:00Z' };

// ---- 假快取（照 max-age 過期，記下每次寫入）----
const CACHE = new Map(), PUTS = [];
const keyOf = k => typeof k === 'string' ? k : k.url;
globalThis.caches = { default: {
  async match(k) { const e = CACHE.get(keyOf(k)); if (!e || e.exp <= T) return undefined; return new Response(e.body, { headers: e.headers }); },
  async put(k, res) { const body = await res.text(); const age = +((res.headers.get('Cache-Control') || '').match(/max-age=(\d+)/) || [0, 0])[1]; PUTS.push({ url: keyOf(k), age }); CACHE.set(keyOf(k), { body, headers: [...res.headers], exp: T + age * 1000 }); } } };

// ---- 假 fetch ----
let YQ = 'ok', nQuote = 0, nChart = 0, HANDLER = null; // YQ：'ok'｜'999'｜'empty'（Yahoo 回空陣列＝查不到這個代號）
const J = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
const ctxOf = req => ({ request: req, env: ENV, waitUntil: pr => { WAIT.push(Promise.resolve(pr).catch(() => { })); } }); const WAIT = [];
const ENV = { SUPABASE_SERVICE_KEY: 'test', SUPABASE_URL: 'https://db.test', ASSETS: { fetch: async () => new Response('', { status: 404 }) } };
globalThis.fetch = async (u, init = {}) => {
  const url = decodeURIComponent(String(u instanceof URL ? u.href : u.url || u));
  if (url.includes('StockServices.stockList')) { nQuote++; if (YQ === '999') return { ok: false, status: 999, text: async () => '<html>999</html>', json: async () => { throw new Error('not json'); } };
    const syms = url.split('symbols=')[1].split(','); return J(YQ === 'empty' ? [] : syms.map(quote)); }
  if (url.includes('FinanceChartService.ApacLibraCharts')) { nChart++; const sym = JSON.parse(url.split('symbols=')[1].split(';')[0])[0]; return J([url.includes('period=d') ? yDaily(sym) : yMin(sym)]); }
  if (url.startsWith('https://db.test/auth/v1/user')) return J({ id: 'u' });
  if (url.startsWith('https://db.test/rest/v1/')) { const q = url.split('/rest/v1/')[1]; const tbl = q.split('?')[0];
    const gte = (q.match(/d=gte\.([\d-]+)/) || [])[1] || '0', lte = (q.match(/d=lte\.([\d-]+)/) || [])[1] || '9', off = +((q.match(/offset=(\d+)/) || [])[1] || 0), lim = +((q.match(/limit=(\d+)/) || [])[1] || 1000);
    if (tbl === 'stocks') return J([{ market: 'TWSE' }]); if (tbl === 'chips') return J([]);
    const src = tbl === 'index_daily' ? IDX : PX; return J(src.filter(r => r.d >= gte && r.d <= lte).slice(off, off + lim)); }
  if (url.startsWith('https://site.test/api/lines')) return HANDLER(ctxOf(new Request(String(u instanceof URL ? u.href : u), init)));
  throw new Error('測試沒有準備這個網址：' + url);
};
const AUTH = { Authorization: 'Bearer ' + 'x'.repeat(60) };
async function call(mod, qs, pathName = 'lines') { PUTS.length = 0; nQuote = 0; nChart = 0; const r = await mod.onRequestGet(ctxOf(new Request(`https://site.test/api/${pathName}?${qs}`, { headers: AUTH }))); await Promise.all(WAIT.splice(0));
  const text = await r.text(); return { status: r.status, text, j: JSON.parse(text), cc: r.headers.get('Cache-Control'), xc: r.headers.get('X-Lines-Cache'), puts: PUTS.slice(), nQuote, nChart }; }
let STEP = 0; const reset = () => { CACHE.clear(); T = T0 + (++STEP) * 310e3; YQ = 'ok'; }; // 清快取、時間往後 310 秒（記憶體裡 15 秒的報價、60 秒的分 K 都過期；整個測試都還在盤中）
const load = async (root, f, tag = '') => import(pathToFileURL(path.join(root, f)).href + tag); // tag：要一份全新的模組（記憶體是空的）時用

const CASES = ['code=2330&demo=1&tf=d', 'code=2330&demo=1&tf=d&z=1', 'code=2330&demo=1&tf=d&n=22&z=1', 'code=2330&demo=1&tf=d&basic=1&z=1', 'code=2330&demo=1&tf=w&z=1', 'code=2330&demo=1&tf=1m&basic=1&n=300&z=1', 'code=2330&demo=1&tf=5m&z=1', 'code=2330&demo=1&tf=d&sim=mid&simn=20&z=1', 'code=t00&demo=1&tf=d&z=1'];
async function normal(root) { const mod = await load(root, 'functions/api/lines.js'); HANDLER = mod.onRequestGet; const out = {};
  let i = 0; for (const yq of ['ok', 'empty']) for (const c of CASES) { CACHE.clear(); T = T0 + (++i) * 60e3; YQ = yq; /* 新舊版用同樣的時間 */ const q = yq === 'empty' ? c.replace('code=2330&demo=1', 'code=9999') : c; /* 查不到報價的情況用另一個代號（程式會記住查到過的代號） */ const r = await call(mod, q); out[yq + ' ' + c] = { status: r.status, text: r.text, age: r.puts.filter(x => x.url.includes('lines-cache')).map(x => x.age).join() }; }
  return out; }

console.log('一、正常情況（Yahoo 有回報價）');
const NEW = await normal(ROOT);
{ const j = JSON.parse(NEW['ok code=2330&demo=1&tf=d'].text); ok(j.rows.at(-1).d === TODAY && !('liveErr' in j), `日 K 最後一根是今天（${j.rows.at(-1).d}），沒有 liveErr`); ok(NEW['ok code=2330&demo=1&tf=d'].age === '30', '盤中快取 30 秒（和原本一樣）'); }
if (OLD) { const O = await normal(OLD); let same = 0; for (const k of Object.keys(NEW)) { const e = NEW[k].status === O[k].status && NEW[k].text === O[k].text && NEW[k].age === O[k].age; if (e) same++; else ok(false, `和舊版不同：${k}`); }
  ok(same === Object.keys(NEW).length, `和舊版逐字相同（含 z=1 精簡格式、快取秒數）：${same}／${Object.keys(NEW).length} 種請求`); }
else console.log('  （沒給舊版路徑，略過和舊版的逐字比對）');

const mod = await load(ROOT, 'functions/api/lines.js'); HANDLER = mod.onRequestGet;
console.log('二、Yahoo 報價回 999：日 K 降級');
{ STEP = 20; reset(); YQ = '999'; const r = await call(mod, 'code=9999&tf=d&z=1'); const j = r.j;
  ok(r.status === 200 && !j.error, `回 200、沒有 error（status ${r.status}）`); ok(j.liveErr === '即時報價暫時讀不到', `liveErr＝${j.liveErr}`);
  ok(j.z === 1 && j.R && j.R.n === PX.length, `完整日線 ${j.R && j.R.n} 根（資料庫有 ${PX.length} 根），仍是 z=1 精簡格式`);
  ok(j.brk && typeof j.brk.b === 'object' && j.brk.tday === PX.at(-1).d, `有 brk，算到 ${j.brk && j.brk.tday}（上一個交易日）`);
  ok(r.nQuote === 2, `報價打了 ${r.nQuote} 次（第一次 999，300ms 後重試一次）`);
  const lp = r.puts.filter(x => x.url.includes('lines-cache')); ok(lp.length === 1 && lp[0].age === 15, `降級結果只快取 ${lp.map(x => x.age)} 秒`); ok(r.cc === 'private, max-age=5', `瀏覽器快取 ${r.cc}`);
  // 內容＝舊程式在「Yahoo 沒有這檔報價」時用資料庫算出來的結果，只多一個 liveErr
  const base = JSON.parse(NEW['empty code=2330&demo=1&tf=d&z=1'].text); const { liveErr, ...rest } = j; for (const k of Object.keys(base)) if (JSON.stringify(rest[k]) !== JSON.stringify(base[k])) console.log('    不同的欄位：', k, JSON.stringify(rest[k]).slice(0, 300), '｜', JSON.stringify(base[k]).slice(0, 300));
  ok(JSON.stringify(rest) === JSON.stringify(base), '除了 liveErr，其他欄位和「只用資料庫日線」算出來的完全相同（買賣點、三條線沒有被動到）');
  T += 10e3; const r2 = await call(mod, 'code=9999&tf=d&z=1'); ok(r2.xc === 'hit' && r2.nQuote === 0 && r2.cc === 'private, max-age=5', '10 秒內再問：用快取、不打 Yahoo');
  reset(); YQ = '999'; const r1 = await call(mod, 'code=2330&demo=1&tf=d&z=1'); ok(r1.j.liveErr && r1.j.R.n === PX.length, '另一檔（2330，記得代號）：同樣降級');
  T += 16e3; YQ = 'ok'; const r3 = await call(mod, 'code=2330&demo=1&tf=d&z=1'); ok(r3.xc === 'miss' && !r3.j.liveErr && r3.text === NEW['ok code=2330&demo=1&tf=d&z=1'].text, '16 秒後 Yahoo 恢復：重新算，回到有今天那一根的正常內容（和正常情況逐字相同）'); }
{ reset(); YQ = '999'; const r = await call(mod, 'code=2330&demo=1&tf=d'); ok(r.status === 200 && r.j.liveErr && r.j.rows.at(-1).d === PX.at(-1).d && Object.keys(r.j).at(-1) === 'liveErr', `不壓縮的格式也一樣：最後一根 ${r.j.rows.at(-1).d}，liveErr 排在最後一個欄位`); }
{ reset(); YQ = '999'; const r = await call(mod, 'code=2330&demo=1&tf=w&z=1'); ok(r.status === 200 && r.j.liveErr && r.j.R.n > 50 && r.puts.some(x => x.url.includes('lines-cache') && x.age === 15), `週 K：200、liveErr、${r.j.R.n} 根、快取 15 秒`); }
{ reset(); YQ = '999'; const r = await call(mod, 'code=2330&demo=1&tf=d&basic=1&z=1'); ok(r.status === 200 && r.j.liveErr && r.j.basic === 1, '一般模式（basic=1）日 K：200、liveErr'); }
console.log('三、分 K');
{ reset(); YQ = '999'; const m2 = await load(ROOT, 'functions/api/lines.js', '?fresh1'); HANDLER = m2.onRequestGet; const r = await call(m2, 'code=2330&demo=1&tf=5m&z=1');
  ok(r.status === 200 && !r.j.error && r.j.R.n === 60 && !r.j.liveErr, `報價 999、也不記得代號：改查股票清單得到代號，分 K 照樣回 ${r.j.R && r.j.R.n} 根`); ok(r.puts.some(x => x.url.includes('lines-cache') && x.age === 15), '這份分 K（裡面用到降級的日 K）只快取 15 秒'); HANDLER = mod.onRequestGet; }
{ reset(); const a = await call(mod, 'code=2330&demo=1&tf=1m&basic=1&n=300&z=1'); T += 120e3; const b = await call(mod, 'code=2330&demo=1&tf=1m&basic=1&n=300&z=1&_=2');
  ok(b.status === 200 && b.nQuote === 0 && b.xc === 'miss', `走勢小圖（1 分 K）：記得代號後不再打報價（這次重算打報價 ${b.nQuote} 次，舊程式每次重算都打 1 次）`); }
console.log('四、/api/wlive');
{ reset(); const W = await load(ROOT, 'functions/api/wlive.js'); const a = await call(W, 'codes=2330,t00', 'wlive'); ok(a.status === 200 && a.j.q['2330'] && a.j.s['2330'] && !a.j.stale && a.nQuote === 1, '正常：有報價（q）和今天這根（s），打 Yahoo 1 次');
  if (OLD) { const Wo = await load(OLD, 'functions/api/wlive.js'); const o = await call(Wo, 'codes=2330,t00', 'wlive'); ok(JSON.stringify(o.j.q) === JSON.stringify(a.j.q) && JSON.stringify(o.j.s) === JSON.stringify(a.j.s), '報價（q）和今天這根、三條線（s）和舊版相同'); }
  T += 1000; const b = await call(W, 'codes=t00,2330', 'wlive'); ok(b.nQuote === 0 && JSON.stringify(b.j.q) === JSON.stringify(a.j.q), '1 秒後同一組代號（順序不同）：共用快取，不打 Yahoo');
  T += 1500; YQ = '999'; const c = await call(W, 'codes=2330,t00', 'wlive'); ok(c.status === 200 && c.j.stale === true && JSON.stringify(c.j.q) === JSON.stringify(a.j.q) && c.j.s['2330'] && c.nQuote === 2, `Yahoo 回 999：回上一份並標 stale（qAt ${c.j.qAt}），不丟錯`);
  T += 500; const c2 = await call(W, 'codes=2330,t00', 'wlive'); ok(c2.j.stale === true && c2.nQuote === 0, '剛失敗的 1.5 秒內：直接回上一份，不再打 Yahoo');
  T += 61e3; const d0 = await call(W, 'codes=2330,t00', 'wlive'); ok(d0.status === 200 && d0.j.stale === true && JSON.stringify(d0.j.q) === JSON.stringify(a.j.q), '61 秒後還是讀不到：5 分鐘內照樣回上一份（標 stale）');
  T += 240e3; const d = await call(W, 'codes=2330,t00', 'wlive'); ok(d.status === 200 && d.j.liveErr && !Object.keys(d.j.q).length && !d.j.error, '超過 5 分鐘都讀不到：回 liveErr、q 是空的，仍然不是錯誤'); }
console.log('五、/api/quotes');
{ reset(); const Qm = await load(ROOT, 'functions/api/quotes.js'); const a = await call(Qm, 'codes=2330,t00', 'quotes'); ok(a.status === 200 && a.j.quotes['2330'].price > 0 && a.j.failed === 0 && !a.j.stale && a.cc === 'max-age=15', '正常：有報價，快取 15 秒');
  if (OLD) { const Qo = await load(OLD, 'functions/api/quotes.js'); CACHE.clear(); const o = await call(Qo, 'codes=2330,t00', 'quotes'); ok(JSON.stringify(o.j.quotes) === JSON.stringify(a.j.quotes), '報價內容和舊版相同'); CACHE.clear(); T += 100; await call(Qm, 'codes=2330,t00', 'quotes'); }
  T += 20e3; YQ = '999'; const b = await call(Qm, 'codes=2330,t00', 'quotes'); ok(b.status === 200 && b.j.stale === true && b.j.quotes['2330'].price === a.j.quotes['2330'].price && b.cc === 'max-age=3', 'Yahoo 回 999：回上一份並標 stale，只快取 3 秒');
  T += 70e3; const c0 = await call(Qm, 'codes=2330,t00', 'quotes'); ok(c0.status === 200 && c0.j.stale === true && c0.j.quotes['2330'].price === a.j.quotes['2330'].price, '70 秒後還是讀不到：5 分鐘內照樣回上一份（標 stale）');
  T += 240e3; const c = await call(Qm, 'codes=2330,t00', 'quotes'); ok(c.status === 200 && c.j.failed === 1 && c.j.missing === 2, '超過 5 分鐘都讀不到：failed＝1、quotes 是空的（和原本失敗時的格式相同）'); }
console.log(fails ? `\n有 ${fails} 項沒過` : '\n全部通過'); process.exit(fails ? 1 : 0);
