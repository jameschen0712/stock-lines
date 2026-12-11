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
const tpeISO = ms => new Date(ms + 8 * 3600e3).toISOString();

async function J(path) {
  const r = await fetch(BASE + path, { headers: UA });
  if (!r.ok) throw new Error(`Yahoo ${r.status}（${path.split(';')[0]}）`);
  return r.json();
}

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

// 即時報價：codes 可用 2330、6488、t00（加權）、o00（櫃買）
export async function quotes(codes) {
  const out = {};
  for (let i = 0; i < codes.length; i += 50) {
    const syms = codes.slice(i, i + 50).map(sym);
    const j = await J(`StockServices.stockList;fields=avgPrice;symbols=${encodeURIComponent(syms.join(','))}`);
    if (Array.isArray(j)) for (const m of j) { const q = parseQuote(m); out[q.code] = q; }
  }
  return out;
}

// K 線：mode 'd' = 日線（約一年半）；'tick' = 今天的 1 分鐘線
// symbols 要用 Yahoo 的真正代號（上櫃是 .TWO），先用 quotes() 查出來
export async function charts(symbols, mode = 'd') {
  const out = {};
  for (let i = 0; i < symbols.length; i += 10) {
    const part = symbols.slice(i, i + 10);
    const arg = encodeURIComponent(JSON.stringify(part));
    const j = await J(`FinanceChartService.ApacLibraCharts;${mode === 'd' ? 'period=d;' : ''}symbols=${arg}${mode === 'd' ? '' : ';type=tick'}`);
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
  }
  return out;
}

// 三大法人每日買賣超（張）：新到舊
export async function institutions(symbol, limit = 20) {
  const j = await J(`StockServices.tradesWithQuoteStats;limit=${limit};period=day;symbol=${encodeURIComponent(symbol)}`);
  return (j.list || []).map(r => ({ d: String(r.date).slice(0, 10), foreign: r.foreignDiffVolK, trust: r.investmentTrustDiffVolK, dealer: r.dealerDiffVolK,
    total: r.totalDiffVolK, foreignHold: num(r.foreignHoldPercent), vol: num(r.volumeK), price: num(r.price) }));
}

// 融資融券（張）：新到舊
export async function credits(symbol, limit = 20) {
  const j = await J(`StockServices.credits;limit=${limit};period=day;symbol=${encodeURIComponent(symbol)}`);
  const L = (j.data && j.data.result && j.data.result.credits) || [];
  return L.map(r => ({ d: String(r.date).slice(0, 10), margin: num(r.financingTotalVolK), marginUse: num(r.financingUsageRatio),
    short: num(r.shortTotalVolK), lending: num(r.lendingTotalVolK), dayTrade: num(r.dayTradingVolK) }));
}

// 同類股：Yahoo 的產業分類，exchange 用報價裡的 TAI / TWO
export async function sector(exchange, sectorId) {
  const out = [];
  for (let off = 0; off < 300; off += 30) {
    const j = await J(`StockServices.getClassQuotes;exchange=${exchange};offset=${off};sectorId=${sectorId}`);
    for (const m of j.list || []) out.push(parseQuote(m));
    const next = j.pagination && j.pagination.nextOffset; if (!next || !(j.list || []).length) break;
  }
  return out;
}
