// Yahoo 奇摩股市資料（網站的 Pages Function 和 Telegram Worker 共用）
// 全部是 tw.stock.yahoo.com 網頁自己在用的公開資料介面，回傳 JSON。
// 量的單位一律換成「張」。
const BASE = 'https://tw.stock.yahoo.com/_td-stock/api/resource/';
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36', Accept: 'application/json' };
const SPECIAL = { t00: '^TWII', o00: '^TWOII' };
const BACK = { '^TWII': 't00', '^TWOII': 'o00' };

export const sym = c => SPECIAL[c] || (String(c).includes('.') ? c : `${c}.TW`);
export const codeOf = s => BACK[s] || String(s).split('.')[0];
const num = x => { if (x == null) return null; const v = parseFloat(typeof x === 'object' ? x.raw : x); return Number.isFinite(v) ? v : null; };
const pos = x => { const v = num(x); return v != null && v > 0 ? v : null; };
// 台北時間的 ISO 字串（和 new Date(ms + 8h).toISOString() 完全相同）：K 線每一根都要轉，用整數算日期比建 Date 物件快很多；超出範圍或不是整數毫秒就照原本的算法
const p2 = n => (n < 10 ? '0' : '') + n, p3 = n => (n < 10 ? '00' : n < 100 ? '0' : '') + n;
const tpeISO = ms => { const t = ms + 8 * 3600e3; if (!Number.isInteger(t) || t < 0 || t >= 253402300800000) return new Date(t).toISOString();
  const z = Math.floor(t / 864e5), r = t - z * 864e5; // 1970-01-01 起第幾天（Howard Hinnant 的 civil_from_days）
  const zz = z + 719468, era = Math.floor(zz / 146097), doe = zz - era * 146097, yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100)), mp = Math.floor((5 * doy + 2) / 153), d = doy - Math.floor((153 * mp + 2) / 5) + 1, m = mp < 10 ? mp + 3 : mp - 9, y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  if (y > 9999) return new Date(t).toISOString();
  return `${String(y).padStart(4, '0')}-${p2(m)}-${p2(d)}T${p2(Math.floor(r / 3600e3))}:${p2(Math.floor(r / 60e3) % 60)}:${p2(Math.floor(r / 1e3) % 60)}.${p3(r % 1000)}Z`; };

// 快取：同一個請求在有效時間內直接用上次的結果（Cloudflare 邊緣快取，所有使用者共用；本機另有記憶體快取）
// 盤中會變的（報價、同類股）快取短；一天才變一次的（日線、法人、融資）快取長。
const MEM = new Map();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const QUOTE_PATH = 'StockServices.stockList';
// 報價（stockList）被 Yahoo 限流（回 999）或一時失敗：等 300ms 再試一次，還是不行才算失敗（由呼叫的地方決定怎麼降級）
async function yfetch(url, retry) {
  let r; try { r = await fetch(url, { headers: UA }); } catch (e) { if (!retry) throw e; r = null; }
  if (retry && (!r || r.status === 429 || r.status >= 500)) { await sleep(300); r = await fetch(url, { headers: UA }); }
  return r;
}
async function J(path, ttl = 0) {
  const url = BASE + path; const retry = path.startsWith(QUOTE_PATH);
  if (ttl > 0) {
    const m = MEM.get(url); if (m && m.exp > Date.now()) return m.data;
    const cache = typeof caches !== 'undefined' ? caches.default : null;
    if (cache) { try { const hit = await cache.match(url); if (hit) { const data = await hit.json(); MEM.set(url, { exp: Date.now() + ttl * 1000, data }); return data; } } catch (e) { /* 快取壞了就重抓 */ } }
    // 讀不到（限流 999、逾時）時：記憶體裡還有 6 小時內的舊資料就先用（日線、法人這些盤中幾乎不變），不要讓整個把脈失敗
    const old = MEM.get(url); const stale = e => { if (old && Date.now() - old.exp < 6 * 3600e3) return old.data; throw e; };
    let r; try { r = await yfetch(url, retry); } catch (e) { return stale(e); }
    if (!r.ok) return stale(new Error(`Yahoo ${r.status}（${path.split(';')[0]}）`));
    const text = await r.text(); const data = JSON.parse(text);
    MEM.set(url, { exp: Date.now() + ttl * 1000, data }); if (MEM.size > 500) MEM.delete(MEM.keys().next().value);
    if (cache) { try { await cache.put(url, new Response(text, { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${ttl}` } })); } catch (e) { /* 寫不進快取不影響結果 */ } }
    return data;
  }
  const r = await yfetch(url, retry);
  if (!r.ok) throw new Error(`Yahoo ${r.status}（${path.split(';')[0]}）`);
  return r.json();
}
export const TTL = { quote: 15, sector: 120, tick: 60, daily: 1800, chips: 6 * 3600 };

function parseQuote(m) {
  const ms = Date.parse(m.regularMarketTime); const t = Number.isFinite(ms) ? tpeISO(ms) : '';
  const price = pos(m.price);
  return {
    code: codeOf(m.symbol), symbol: m.symbol, name: String(m.symbolName || '').replace(/\*$/, ''), exchange: m.exchange, // TAI 上市、TWO 上櫃
    sectorId: m.sectorId, sectorName: m.sectorName,
    price, traded: price != null, prev: pos(m.regularMarketPreviousClose), open: pos(m.regularMarketOpen),
    high: pos(m.regularMarketDayHigh), low: pos(m.regularMarketDayLow), avg: pos(m.avgPrice),
    vol: num(m.volumeK) ?? Math.round((num(m.volume) || 0) / 1000), prevVol: num(m.previousVolumeK),
    inVol: num(m.inMarket), outVol: num(m.outMarket), // 內盤（賣方主動）、外盤（買方主動）
    limitUp: pos(m.limitUpPrice), limitDown: pos(m.limitDownPrice), turnoverM: num(m.turnoverM),
    status: m.marketStatus || null, date: t.slice(0, 10), hm: t.slice(11, 16),
  };
}

// 報價原始資料（wlive、quotes、premarket 共用）：同一組代號在 fresh 秒內只打 Yahoo 一次（所有使用者、所有分頁共用）；
// Yahoo 限流或失敗時回上一份成功的資料（最多 keep 秒前的）並標 stale，完全沒有才回 list: null。不丟錯。
// 回傳 { list, at（這份資料抓到的時間 ms）, stale, err }
const SL_MEM = new Map(), SL_RUN = new Map(), SL_FAIL = new Map();
export async function stockList(syms, { fresh = 2, keep = 60, retry = true, waitUntil = null } = {}) {
  const list = [...new Set(syms)].sort(); const arg = encodeURIComponent(list.join(','));
  const key = 'https://cache.local/stocklist/v1?s=' + arg; const cache = typeof caches !== 'undefined' ? caches.default : null;
  const isFresh = e => e && Date.now() - e.at <= fresh * 1000;
  let old = SL_MEM.get(key) || null;
  if (!isFresh(old) && cache) { try { const hit = await cache.match(key); if (hit) { const j = await hit.json(); if (j && Array.isArray(j.list) && (!old || j.at > old.at)) old = j; } } catch (e) { /* 快取壞了就重抓 */ } }
  if (isFresh(old)) return { list: old.list, at: old.at, stale: false };
  const fallback = msg => old && Date.now() - old.at <= keep * 1000 ? { list: old.list, at: old.at, stale: true, err: msg } : { list: null, at: 0, stale: false, err: msg };
  const f = SL_FAIL.get(key); if (f && Date.now() - f.t < 1500) return fallback(f.msg); // 剛剛才失敗：1.5 秒內不再打（被限流時不要越打越兇）
  if (!SL_RUN.has(key)) SL_RUN.set(key, (async () => {
    try {
      const r = await yfetch(`${BASE}${QUOTE_PATH};fields=avgPrice;symbols=${arg}`, retry);
      if (!r.ok) throw new Error(`Yahoo ${r.status}（${QUOTE_PATH}）`);
      let j; try { j = JSON.parse(await r.text()); } catch (e) { throw new Error('Yahoo 報價格式不符'); }
      if (!Array.isArray(j)) throw new Error('Yahoo 報價格式不符');
      const ent = { at: Date.now(), list: j }; SL_MEM.set(key, ent); if (SL_MEM.size > 300) SL_MEM.delete(SL_MEM.keys().next().value); SL_FAIL.delete(key);
      if (cache) { const p = cache.put(key, new Response(JSON.stringify(ent), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${keep}` } })).catch(() => { /* 寫不進快取不影響結果 */ }); if (waitUntil) waitUntil(p); else await p; }
      return ent;
    } catch (e) { SL_FAIL.set(key, { t: Date.now(), msg: e.message }); if (SL_FAIL.size > 300) SL_FAIL.delete(SL_FAIL.keys().next().value); throw e; }
    finally { SL_RUN.delete(key); }
  })());
  try { const e = await SL_RUN.get(key); return { list: e.list, at: e.at, stale: false }; } catch (e) { return fallback(e.message); }
}

// 即時報價：codes 可用 2330、6488、t00（加權）、o00（櫃買）
export async function quotes(codes, { keep = 0 } = {}) { // keep：Yahoo 限流時可以用幾秒前的上一份（預設 0＝不用，直接丟錯；模擬投資、把脈傳 300）
  const out = {}; let stale = false;
  for (let i = 0; i < codes.length; i += 50) {
    const syms = codes.slice(i, i + 50).map(sym);
    // 走共用快取：同一組代號 15 秒內共用一次（和原本的快取時間一樣）；Yahoo 限流（999）時，呼叫端有給 keep 才回上一份
    const r = await stockList(syms, { fresh: TTL.quote, keep }); const j = r.list; if (!j) throw new Error(r.err || 'Yahoo 報價讀不到'); if (r.stale) stale = true;
    if (Array.isArray(j)) for (const m of j) { const q = parseQuote(m); out[q.code] = q; }
  }
  if (stale) Object.defineProperty(out, 'stale', { value: true }); // 用到稍早的報價：不可列舉（不會出現在 Object.keys、JSON 裡），呼叫端自己看 Q.stale
  return out;
}

// K 線：mode 'd' = 日線（約一年半）；'tick' = 今天的 1 分鐘線
// symbols 要用 Yahoo 的真正代號（上櫃是 .TWO），先用 quotes() 查出來
export async function charts(symbols, mode = 'd') {
  const out = {};
  // 每檔分開抓，快取才能跨使用者共用（大家的持股組合不同）
  await Promise.all(symbols.map(async sy => {
    const part = [sy];
    const arg = encodeURIComponent(JSON.stringify(part));
    // mode：d 日線、tick 今天 1 分鐘、其他（1m、5m、15m、30m、60m、w）直接當 period
    const per = mode === 'd' ? 'period=d;' : mode === 'tick' ? '' : `period=${mode};`;
    const j = await J(`FinanceChartService.ApacLibraCharts;${per}symbols=${arg}${mode === 'tick' ? ';type=tick' : ''}`, mode === 'd' || mode === 'w' ? TTL.daily : TTL.tick);
    for (const x of j || []) {
      const c = x.chart; if (!c || !c.timestamp) continue; const q = c.indicators.quote[0];
      const bars = [];
      for (let k = 0; k < c.timestamp.length; k++) {
        const o = q.open[k], h = q.high[k], l = q.low[k], cl = q.close[k];
        if (cl == null || o == null) continue;
        const t = tpeISO(c.timestamp[k] * 1000);
        bars.push({ d: t.slice(0, 10), hm: t.slice(11, 16), o, h, l, c: cl, v: q.volume[k] || 0 });
      }
      out[codeOf(x.symbol)] = bars;
    }
  }));
  return out;
}

// 三大法人每日買賣超（張）：新到舊
export async function institutions(symbol, limit = 20) {
  const j = await J(`StockServices.tradesWithQuoteStats;limit=${limit};period=day;symbol=${encodeURIComponent(symbol)}`, TTL.chips);
  return (j.list || []).map(r => ({ d: String(r.date).slice(0, 10), foreign: r.foreignDiffVolK, trust: r.investmentTrustDiffVolK, dealer: r.dealerDiffVolK,
    total: r.totalDiffVolK, foreignHold: num(r.foreignHoldPercent), vol: num(r.volumeK), price: num(r.price) }));
}

// 融資融券（張）：新到舊
export async function credits(symbol, limit = 20) {
  const j = await J(`StockServices.credits;limit=${limit};period=day;symbol=${encodeURIComponent(symbol)}`, TTL.chips);
  const L = (j.data && j.data.result && j.data.result.credits) || [];
  return L.map(r => ({ d: String(r.date).slice(0, 10), margin: num(r.financingTotalVolK), marginUse: num(r.financingUsageRatio),
    short: num(r.shortTotalVolK), lending: num(r.lendingTotalVolK), dayTrade: num(r.dayTradingVolK) }));
}

// 同類股：Yahoo 的產業分類，exchange 用報價裡的 TAI / TWO
export async function sector(exchange, sectorId) {
  const out = [];
  for (let off = 0; off < 300; off += 30) {
    const j = await J(`StockServices.getClassQuotes;exchange=${exchange};offset=${off};sectorId=${sectorId}`, TTL.sector);
    for (const m of j.list || []) out.push(parseQuote(m));
    const next = j.pagination && j.pagination.nextOffset; if (!next || !(j.list || []).length) break;
  }
  return out;
}
