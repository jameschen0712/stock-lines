// 量 Pages Function CPU 時間用的本機環境（真實大小的資料，不連外）：
//   - 靜態檔（env.ASSETS）：直接讀 web/ 底下的檔案（web/hist、web/hist/ev、web/lines/… 都是真的）
//   - 資料庫（prices、index_daily）：2025-08 起（資料庫只留最近約 500 天）＝ web/hist 的真實 2025 下半年＋照官方事件表接上的 2026 假走勢（每檔固定亂數，有除權息參考價）
//   - Yahoo：報價物件照真實欄位數量補齊（一檔約 1.5 KB）、日線約一年半
//   - 同站的 /api/… 子請求：直接呼叫那支 handler，CPU 另外記（Cloudflare 上子請求是另一次呼叫，不算在呼叫端的 CPU 裡）
//   用法：import { setup } from './cpuenv.mjs'; const E = await setup(root); const r = await E.call('lines', 'code=2330&tf=d&z=1'); r.cpu（毫秒）
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
register('data:text/javascript,' + encodeURIComponent(`
  import { readFile } from 'node:fs/promises';
  export async function load(url, ctx, next) { if (url.endsWith('.json')) return { format: 'module', shortCircuit: true, source: 'export default ' + await readFile(new URL(url), 'utf8') }; return next(url, ctx); }`));

export const SITE = 'https://stock-lines.test';
const r2 = v => Math.round(v * 100) / 100;
const ymd = x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
const cpuNow = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };

export async function setup(root, { today, syn = [], evToday = [], pre: PRELIST = [] } = {}) {
  // PRELIST：剛上櫃、Yahoo 卻有上櫃前（興櫃）日線的：第一檔 2025-12-22 上櫃（像 7777）、第二檔 2026-12-01 上櫃（官方日線不到 30 根）
  const LISTED = new Map(PRELIST.map((c, i) => [c, i ? '2026-12-01' : '2025-12-22'])); syn = syn.concat(PRELIST);
  const SYN = new Set(syn), EVT = new Set(evToday); // syn：沒有靜態檔、只有資料庫的新股；evToday：今天除權息（Yahoo 平盤價＝昨收 × 0.95）
  const T = today || new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const DAYS = []; for (let t = Date.parse('2026-01-02T00:00:00Z'); t < Date.parse(T + 'T00:00:00Z'); t += 864e5) if (![0, 6].includes(new Date(t).getUTCDay())) DAYS.push(new Date(t).toISOString().slice(0, 10));
  const DB_FROM = '2025-08-01';
  const readJ = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
  const SER = new Map();
  // 一檔的資料庫列（2025-08 起）
  function series(code) {
    if (SER.has(code)) return SER.get(code);
    let H = readJ(path.join(root, 'web/hist', (code === 't00' ? '_t00' : code) + '.json')); if (!H && SYN.has(code)) H = { d: [], o: [], h: [], l: [], c: [], v: [], r: [] }; if (!H) { SER.set(code, null); return null; }
    const EV = readJ(path.join(root, 'web/hist/ev', code + '.json')); const evm = new Map((EV && EV.e || []).map(e => [ymd(e[0]), +e[1]]));
    const out = []; for (let i = 0; i < H.d.length; i++) { const d = ymd(H.d[i]); if (d < DB_FROM) continue;
      out.push(code === 't00' ? { d, c: H.c[i] } : { d, o: H.o[i], h: H.h[i], l: H.l[i], c: H.c[i], v: H.v[i], ref: H.r[i] }); }
    let s = [...code].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) % 2147483647 || 7; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
    let p = out.length ? out.at(-1).c : 50; const drift = (rnd() - 0.5) * 0.001;
    for (const d of DAYS) { const f = evm.get(d) || 1; const ref = r2(p * f); const o = ref * (1 + (rnd() - 0.5) * 0.02); const c = Math.max(1, o * (1 + (rnd() - 0.5) * 0.04 + drift));
      out.push(code === 't00' ? { d, c: r2(c) } : { d, o: r2(o), h: r2(Math.max(o, c) * (1 + rnd() * 0.01)), l: r2(Math.min(o, c) * (1 - rnd() * 0.01)), c: r2(c), v: Math.round(1e6 + rnd() * 3e7), ref }); p = r2(c); }
    if (LISTED.has(code)) { const d0 = LISTED.get(code); for (let i = out.length - 1; i >= 0; i--) if (out[i].d < d0) out.splice(i, 1); if (d0 < '2026-01-01') out.unshift(...['2025-12-22', '2025-12-23', '2025-12-24', '2025-12-25', '2025-12-26', '2025-12-29', '2025-12-30', '2025-12-31'].map((d, i) => ({ d, o: 48 + i, h: 50 + i, l: 47 + i, c: 49 + i, v: 2e6, ref: 48 + i }))); }
    SER.set(code, out); return out;
  }
  const market = code => { if (LISTED.has(code)) return 'TPEx'; if (SYN.has(code)) return null; const EV = readJ(path.join(root, 'web/hist/ev', code + '.json')); if (EV && EV.m) return EV.m; const H = readJ(path.join(root, 'web/hist', code + '.json')); return H && H.market || 'TWSE'; };
  const symOf = c => c === 't00' ? '^TWII' : c === 'o00' ? '^TWOII' : `${c}.${market(c) === 'TPEx' ? 'TWO' : 'TW'}`;
  const codeOfSym = s => s === '^TWII' ? 't00' : s === '^TWOII' ? 'o00' : s.split('.')[0];
  const last = c => { const S = series(c === 'o00' ? 't00' : c); return S ? S.at(-1) : null; };
  const QMOD = new Map(), PRE_OPEN = { on: false }; /* QMOD：代號 → 報價要改的欄位（漲停、零成交…）；PRE_OPEN：Yahoo 還停在上一個交易日（盤前、假日、收盤資料已入庫） */ let BUMP = 0; const livePx = c => { const L = last(c); return r2(L.c * (1 + ((+String(c).replace(/\D/g, '') || 3) % 7 - 3) / 200 + BUMP * 1e-4)); }; // BUMP：模擬報價在變（wlive 輪詢）
  const QT = new Date(Math.floor(Date.now() / 60e3) * 60e3).toISOString(); const nowIso = () => QT; // 報價時間：開始時的那一分鐘（比對測試新舊兩次跑出來才會一樣）
  // 真實 Yahoo 報價物件大約的欄位（多出來的欄位只影響解析的成本）
  const PAD = Object.fromEntries(Array.from({ length: 48 }, (_, i) => ['f' + i, i % 3 ? String(1234.5 + i) : { raw: String(12.3 + i), fmt: '12.3' }]));
  const yquote = s => { const c = codeOfSym(s), L = last(c); if (!L) return null; const p = PRE_OPEN.on ? L.c : livePx(c);
    const Z = { ...PAD, symbol: c === 't00' || c === 'o00' ? s : symOf(c), systexId: c, symbolName: c === 't00' ? '加權指數' : '名稱' + c, exchange: market(c) === 'TPEx' ? 'TWO' : 'TAI', sectorId: '40', sectorName: '半導體業',
      price: String(p), regularMarketPreviousClose: String(EVT.has(c) ? r2(L.c * 0.95) : L.c), regularMarketOpen: String(L.c), regularMarketDayHigh: String(r2(Math.max(L.c, p) * 1.005)), regularMarketDayLow: String(r2(Math.min(L.c, p) * 0.995)),
      volumeK: 4321, volume: '4321000', regularMarketTime: nowIso(), marketStatus: 'open', limitUpPrice: String(r2(L.c * 1.1)), limitDownPrice: String(r2(L.c * 0.9)) };
    if (PRE_OPEN.on) Object.assign(Z, { regularMarketPreviousClose: String(L.c), regularMarketTime: L.d + 'T05:30:00Z' }); return QMOD.has(c) ? { ...Z, ...QMOD.get(c)(L, Z) } : Z; };
  const ts = d => Date.parse(`${d}T01:00:00Z`) / 1000;
  const ychart = (symbol, bars) => ({ symbol, chart: { timestamp: bars.map(b => b.t), indicators: { quote: [{ open: bars.map(b => b.o), high: bars.map(b => b.h), low: bars.map(b => b.l), close: bars.map(b => b.c), volume: bars.map(b => b.v) }] } } });
  const yDaily = sym => { const c = codeOfSym(sym), S = series(c === 'o00' ? 't00' : c) || []; const bars = S.slice(-370).map(r => ({ t: ts(r.d), o: r.o ?? r.c, h: r.h ?? r.c, l: r.l ?? r.c, c: r.c, v: Math.round((r.v || 0) / 1000) }));
    if (LISTED.has(c)) { const d0 = LISTED.get(c); let p = 30, k = 0; const pre = []; for (let t = Date.parse('2025-07-01T00:00:00Z'); t < Date.parse(d0 + 'T00:00:00Z'); t += 864e5) { if ([0, 6].includes(new Date(t).getUTCDay())) continue; p = r2(p * (1 + ((k++ * 7) % 11 - 4.6) / 200)); pre.push({ t: ts(new Date(t).toISOString().slice(0, 10)), o: p, h: r2(p * 1.02), l: r2(p * 0.98), c: r2(p * 1.004), v: 300 + k }); } bars.unshift(...pre); } // 興櫃價
    const L = S.at(-1), qm = QMOD.has(c) ? QMOD.get(c)(L, {}) : null; if (L && !PRE_OPEN.on && !(qm && qm.price === null)) { const p = livePx(c); bars.push({ t: ts(T), o: L.c, h: Math.max(L.c, p) * 1.005, l: Math.min(L.c, p) * 0.995, c: p, v: 1234 }); } return ychart(sym, bars); };
  const yMin = sym => { const c = codeOfSym(sym), L = last(c) || { c: 100 }; return ychart(sym, Array.from({ length: 270 }, (_, i) => ({ t: ts(T) + i * 60, o: L.c + i * 0.01, h: L.c + i * 0.01 + 0.2, l: L.c + i * 0.01 - 0.2, c: L.c + i * 0.01 + 0.1, v: 10 + i }))); };

  const DB = { positions: [], daily_plan: [], settings: [{ cash: 500000 }], extra: {} };
  function rest(table, qs) {
    const P = new URLSearchParams(qs); const off = +(P.get('offset') || 0), lim = +(P.get('limit') || 1e6);
    const eq = k => { const v = P.get(k); return v && v.startsWith('eq.') ? decodeURIComponent(v.slice(3)) : null; };
    const dr = rows => { const ds = P.getAll('d'); return rows.filter(r => ds.every(x => x.startsWith('gte.') ? r.d >= x.slice(4) : x.startsWith('lte.') ? r.d <= x.slice(4) : x.startsWith('gt.') ? r.d > x.slice(3) : x.startsWith('lt.') ? r.d < x.slice(3) : x.startsWith('eq.') ? r.d === x.slice(3) : true)); };
    const sel = P.get('select') || '*'; let rows;
    if (table === 'prices') { const c = eq('code'); rows = dr(series(c) || []); if (/ref/.test(sel)) rows = rows.map(r => ({ d: r.d, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v, ref: r.ref })); }
    else if (table === 'index_daily') rows = dr(series('t00')).map(r => /o,h/.test(sel) ? { d: r.d, o: r.c, h: r.c, l: r.c, c: r.c, v: 0 } : { d: r.d, c: r.c });
    else if (table === 'stocks') { const c = eq('code'); rows = c ? [{ market: market(c) || 'TWSE' }] : []; }
    else if (table === 'positions') rows = DB.positions;
    else if (table === 'settings') rows = DB.settings;
    else if (table === 'daily_plan' || table === 'daily_plan_public') rows = dr(DB.daily_plan).map(r => { const o = {}; for (const it of sel.split(',')) { const m = it.match(/^(?:(\w+):)?(\w+)((?:->\w+)*)$/); if (!m) continue; const name = m[1] || (m[3] ? m[3].split('->').pop() : m[2]); let v = r[m[2]]; for (const k of m[3].split('->').filter(Boolean)) v = v == null ? null : v[k]; o[name] = v ?? null; } return o; });
    else rows = DB.extra[table] || [];
    return rows.slice(off, off + lim);
  }
  // CPU 記帳：子請求（同站 /api/…）另外記，從呼叫端扣掉
  const MODS = new Map(); let GEN = 0; const mod = async name => { if (!MODS.has(name)) { const f = path.join(root, 'functions/api', name + '.js'); MODS.set(name, fs.existsSync(f) ? await import(pathToFileURL(f).href + (GEN ? '?gen=' + GEN : '')) : null); } return MODS.get(name); }; // 「冷 isolate」：換一個網址重新載入（模組裡的記憶體快取是空的）
  let SUB = 0, LOCK = Promise.resolve(); const SUBLOG = []; const stats = { sub: 0, subApi: 0 };
  const YFAIL = { on: false, status: 999 };
  const J = (o, h = {}) => new Response(typeof o === 'string' ? o : JSON.stringify(o), { headers: { 'Content-Type': 'application/json', ...h } });
  const PRE = new Map(); const pre = (k, f) => { if (!PRE.has(k)) PRE.set(k, JSON.stringify(f())); return PRE.get(k); }; // 假資料先轉好字串，不把「產生假資料」算進 CPU
  globalThis.fetch = async (u, init = {}) => {
    stats.sub++; const href = String(u instanceof URL ? u.href : u.url || u); const url = decodeURIComponent(href);
    if (url.includes('tw.stock.yahoo.com')) {
      if (YFAIL.on) return new Response('rate limited', { status: YFAIL.status });
      if (url.includes('StockServices.stockList')) { const syms = url.split('symbols=')[1].split(','); return J(pre(url, () => syms.map(yquote).filter(Boolean))); }
      if (url.includes('FinanceChartService.ApacLibraCharts')) { const sym = JSON.parse(url.split('symbols=')[1].split(';')[0])[0]; return J(pre(url, () => [url.includes('period=d') ? yDaily(sym) : yMin(sym)])); }
      if (url.includes('tradesWithQuoteStats')) return J(pre(url, () => ({ list: Array.from({ length: 20 }, (_, i) => ({ date: DAYS[DAYS.length - 1 - i] + 'T00:00:00', foreignDiffVolK: 100 - i, investmentTrustDiffVolK: i, dealerDiffVolK: -i, totalDiffVolK: 50, foreignHoldPercent: '70.1', volumeK: 30000, price: '1000' })) })));
      if (url.includes('StockServices.credits')) return J(pre(url, () => ({ data: { result: { credits: Array.from({ length: 21 }, (_, i) => ({ date: DAYS[DAYS.length - 1 - i] + 'T00:00:00', financingTotalVolK: 1000 + i, financingUsageRatio: 0.1, shortTotalVolK: 10, lendingTotalVolK: 5, dayTradingVolK: 100 })) } } })));
      if (url.includes('getClassQuotes')) return J(pre(url, () => ({ list: ['2330', '2454', '2303', '3711', '2379', '3034', '2408', '6415', '3008', '2449', '5347', '3105', '6488', '8069', '3529', '6274', '2344', '2337', '3443', '3661', '5274', '6770', '2401', '3189', '4966', '6531', '3035', '2436', '6147', '8016'].map(c => yquote(symOf(c))).filter(Boolean), pagination: {} })));
      return new Response('nf', { status: 404 });
    }
    if (url.includes('/auth/v1/user')) return J({ id: 'u1', email: 'u@test' });
    if (url.includes('/rest/v1/')) { const q = href.split('/rest/v1/')[1]; const [tbl, qs] = q.split('?'); if (init.method && init.method !== 'GET') return J('[]'); return J(pre('db:' + q, () => rest(tbl, qs || ''))); }
    const m = href.startsWith(SITE + '/api/') && href.slice(SITE.length).match(/^\/api\/(\w+)/);
    if (m) { stats.subApi++; const prev = LOCK; let rel; LOCK = new Promise(r => rel = r); await prev; // 同站子請求一個一個跑（CPU 才分得清楚是誰的）
      try { const r = await call(m[1], href.split('?')[1] || '', { sub: true }); return r.res; } finally { rel(); } }
    throw new Error('沒有準備這個網址：' + url);
  };
  const CACHE = new Map(); const keyOf = k => typeof k === 'string' ? k : k.url;
  globalThis.caches = { default: {
    async match(k) { const e = CACHE.get(keyOf(k)); if (!e || e.exp <= Date.now()) return undefined; return new Response(e.body, { headers: e.headers }); },
    async put(k, res) { const body = await res.text(); const age = +((res.headers.get('Cache-Control') || '').match(/max-age=(\d+)/) || [0, 0])[1]; CACHE.set(keyOf(k), { body, headers: [...res.headers], exp: Date.now() + age * 1000 }); },
    async delete(k) { return CACHE.delete(keyOf(k)); } } };
  const MIME = { '.json': 'application/json', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript' };
  const ASSETS = { fetch: async (u) => { stats.sub++; const p = new URL(String(u instanceof URL ? u.href : u.url || u)); let f = path.join(root, 'web', decodeURIComponent(p.pathname)); if (p.pathname === '/') f = path.join(root, 'web/index.html');
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { if (fs.existsSync(f + '.html')) f += '.html'; else return new Response('nf', { status: 404 }); }
    return new Response(fs.readFileSync(f), { headers: { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' } }); } };
  const ENV = { SUPABASE_SERVICE_KEY: 'test', SUPABASE_URL: 'https://db.test', ASSETS };
  // 呼叫一次 handler：cpu＝這一次呼叫自己的 CPU（不含子請求），subs＝子請求數
  async function call(name, qs, { sub = false, auth = true } = {}) {
    const m = await mod(name); const req = new Request(`${SITE}/api/${name}?${qs}`, { headers: auth ? { Authorization: 'Bearer ' + 'x'.repeat(60) } : {} });
    const s0 = SUB, sb0 = stats.sub; const c0 = cpuNow(); const W = [];
    let res; try { res = await m.onRequestGet({ request: req, env: ENV, waitUntil: p => W.push(Promise.resolve(p).catch(() => { })), next: () => new Response('') }); } catch (e) { res = new Response(JSON.stringify({ error: String(e && e.stack || e) }), { status: 500 }); }
    const body = await res.clone().text(); await Promise.all(W);
    const total = cpuNow() - c0; const subCpu = SUB - s0; const own = total - subCpu; SUB += own; // 自己的 CPU 加進「子請求」總帳，給外層扣
    if (sub) SUBLOG.push({ name, qs, cpu: own });
    return { res, body, status: res.status, cpu: own, subCpu, subs: stats.sub - sb0, headers: Object.fromEntries(res.headers) };
  }
  return { call, QMOD, PRE_OPEN, market, DB, series, CACHE, YFAIL, SUBLOG, stats, clearCache: () => CACHE.clear(), resetMods: () => { MODS.clear(); GEN++; }, bumpQuotes: () => { BUMP = (BUMP + 1) % 50; PRE.clear(); const fc = globalThis.__fakeClock; if (fc) fc.set(fc.now() + 3000); /* 報價 2 秒內共用：時間往前 3 秒 */ for (const k of [...CACHE.keys()]) if (/stocklist/.test(k)) CACHE.delete(k); }, ENV, days: DAYS };
}
