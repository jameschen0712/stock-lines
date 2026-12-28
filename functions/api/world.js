// GET /api/world → 世界股市（首頁那一列）：主要指數、和台股最有關的外國公司、匯率、原物料。只收「重要或和台股有關」的，要增減改下面的 G 就好，網頁不用改
// GET /api/world?s=代號&tf=d|w → 這一個的 K 線（日線約兩年、週線約五年）和三條線、K 棒多空狀態，公式和台股 K 線圖同一份（shared/calc.js）。只接受下面清單裡的代號
// GET /api/world?s=代號&tf=t → 最近一個交易日的 1 分鐘走勢 { d, rows: [[時間, 價]…] }（台北時間），點開時畫「今天走勢」
// GET /api/world?st=第幾批 → 每個代號最新的日 K 多空狀態與維持幾天（一批 8 個，邊緣快取 30 分鐘），卡片上的多空標籤用。只是看圖的描述，沒有回測過，不是買賣點
// 資料：Yahoo 奇摩股市（和台股報價同一個來源）。免費行情有延遲（2026/12/28 實測：日本約 15 分、韓國約 20 分、原物料約 10 分、匯率幾乎即時）；每筆都附成交時間 t，網頁照實寫「約晚幾分鐘」
import { authorized } from '../../shared/edgeauth.js';
import { stockList, charts } from '../../shared/yahoo.js';
import { compute } from '../../shared/calc.js';
// [Yahoo 代號, 名稱, 說明, 選項]：k 收合時也顯示（數字＝順序）；d 小數位；y 殖利率（漲跌寫百分點）；adr [台股代號, 1 張存託憑證＝幾股]
export const G = [
  ['美國', [['^SOX', '費城半導體', '和台股電子股最有關', { k: 1 }], ['^IXIC', '那斯達克', '美國科技股', { k: 3 }], ['^GSPC', '標普 500', '美國大型股'], ['^DJI', '道瓊', '美國傳統大型股'], ['^VIX', '恐慌指數 VIX', '越高代表越緊張']]],
  ['亞洲', [['^N225', '日經 225', '日本', { k: 4 }], ['^KS11', '韓國綜合', '韓國', { k: 5 }], ['^HSI', '香港恆生', '香港'], ['000001.SS', '上證指數', '中國']]],
  ['歐洲', [['^GDAXI', '德國 DAX', '德國'], ['^STOXX50E', '歐洲 50', '歐元區大型股'], ['^FTSE', '英國富時 100', '英國']]],
  ['台灣公司在美國', [['TSM', '台積電 ADR', '', { k: 2, adr: ['2330', 5] }], ['UMC', '聯電 ADR', '', { adr: ['2303', 5] }], ['ASX', '日月光 ADR', '', { adr: ['3711', 2] }]]],
  ['和台股有關的公司', [['NVDA', '輝達', 'AI 晶片；AI 伺服器、散熱'], ['AMD', '超微', 'AI 晶片、處理器'], ['AVGO', '博通', '網通、客製化 AI 晶片'], ['MU', '美光', '記憶體'], ['000660.KS', 'SK 海力士', '記憶體（韓國）'], ['005930.KS', '三星電子', '記憶體、手機（韓國）'], ['AAPL', '蘋果', 'iPhone 供應鏈'], ['MSFT', '微軟', '雲端、AI 伺服器訂單'], ['GOOGL', 'Google', '雲端、AI 伺服器訂單'], ['AMZN', '亞馬遜', '雲端、AI 伺服器訂單'], ['META', 'Meta', 'AI 伺服器訂單'], ['DELL', '戴爾', '伺服器、筆電代工'], ['QCOM', '高通', '手機晶片'], ['INTC', '英特爾', '處理器'], ['ASML', '艾司摩爾', '半導體設備（荷蘭）'], ['AMAT', '應用材料', '半導體設備'], ['8035.T', '東京威力科創', '半導體設備（日本）'], ['6857.T', '愛德萬測試', '晶片測試設備（日本）'], ['TSLA', '特斯拉', '電動車、車用零件']]],
  ['匯率、利率、原物料', [['USDTWD=X', '美元兌台幣', '數字變大＝台幣變便宜', { d: 3, fx: 1 }], ['USDJPY=X', '美元兌日圓', '數字變大＝日圓變便宜', { d: 2, fx: 1 }], ['^TNX', '美國 10 年期利率', '單位 %；漲跌是百分點', { y: 1 }], ['CL=F', '原油', '美元／桶'], ['GC=F', '黃金', '美元／盎司'], ['HG=F', '銅', '美元／磅']]],
];
const STN = 8, noVol = B => B.filter(b => b.v > 0).length < B.length * 0.5 ? 1 : 0; // noVol：沒有成交量（費半、VIX、匯率、利率），籌碼線算不出來，多空只看趨勢和動能
const ALL = new Map(G.flatMap(([, L]) => L.map(x => [x[0], x])));
// 這筆報價屬於哪一個交易日（當地日期）：日 K 的日期用台北時間寫，美股開盤那天的日期和紐約日期相同，所以可以直接比
const FXF = /=[XF]$/, tzOf = s => /\.KS$|^\^KS/.test(s) ? 'Asia/Seoul' : /\.T$|^\^N225$/.test(s) ? 'Asia/Tokyo' : /\.SS$|^\^HSI$/.test(s) ? 'Asia/Shanghai' : /GDAXI|STOXX/.test(s) ? 'Europe/Berlin' : s === '^FTSE' ? 'Europe/London' : FXF.test(s) ? 'Asia/Taipei' : 'America/New_York';
const day = (t, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
// 日 K 有 30 分鐘快取，最後一根用現價補上（同一天就更新，新的一天就加一根），顏色和三條線才會跟著盤中變。回傳最後一根是不是報價那一天
function patch(B, q, s, tf) { const L = B[B.length - 1]; if (!q || !q.p || !q.t || !L) return 0; const sd = day(q.t, tzOf(s)), gap = (Date.parse(sd) - Date.parse(L.d)) / 864e5; if (tf === 'w' ? gap >= 0 && gap < 7 : gap === 0) { L.c = q.p; L.h = Math.max(L.h, q.p, tf === 'd' && q.h || 0); L.l = Math.min(L.l, q.p, tf === 'd' && q.l || Infinity); return 1; }
  if (tf === 'd' && gap > 0 && !FXF.test(s) && q.o && q.h && q.l) { B.push({ d: sd, hm: '', o: q.o, h: q.h, l: q.l, c: q.p, v: 0 }); return 1; } return 0; }
const num = x => { if (x == null) return null; const v = parseFloat(typeof x === 'object' ? x.raw : x); return Number.isFinite(v) && v > 0 ? v : null; };
const quote = m => m ? { p: num(m.price), v: num(m.regularMarketPreviousClose), o: num(m.regularMarketOpen), h: num(m.regularMarketDayHigh), l: num(m.regularMarketDayLow), t: Date.parse(m.regularMarketTime) || null } : null;
export async function onRequestGet({ request, env, waitUntil }) {
  const json = (o, s = 200, age = 20) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': s === 200 ? `private, max-age=${age}` : 'no-store' } });
  if (!(await authorized(request, env))) return json({ error: '請先登入' }, 401);
  const u = new URL(request.url).searchParams, s = u.get('s'), st = u.get('st');
  if (s != null) { if (!ALL.has(s)) return json({ error: '沒有這個代號' }, 400);
    try { if (u.get('tf') === 't') { const B = Object.values(await charts([s], '1m'))[0] || [], d = B.length ? B[B.length - 1].d : null; return json({ s, d, rows: B.map(b => [b.hm, b.c]) }, 200, 30); }
      const tf = u.get('tf') === 'w' ? 'w' : 'd'; const [R, ql] = await Promise.all([charts([s], tf), stockList([s], { fresh: 30, keep: 600, waitUntil: p => waitUntil(p) }).catch(() => ({}))]); const B = (Object.values(R)[0] || []).map(b => ({ ...b })); if (B.length < 30) return json({ error: '走勢暫時讀不到' }, 502);
      const lt = patch(B, quote((ql.list || [])[0]), s, tf);
      const L = compute(B), r = (a, m) => a.map(v => Number.isFinite(v) ? +v.toPrecision(m) : null); return json({ s, tf, lt, nv: noVol(B), rows: B.map(b => [b.d, b.o, b.h, b.l, b.c, b.v]), L: { trend: r(L.trend, 5), flow: r(L.flow, 4), mom: r(L.mom, 4), m26: r(L.m26, 7), state: L.state } }, 200, 60); } catch (e) { return json({ error: e.message }, 502); } }
  if (st != null) { const all = [...ALL.keys()], i = +st, part = Number.isInteger(i) && i >= 0 ? all.slice(i * STN, i * STN + STN) : []; if (!part.length) return json({ error: '沒有這一批' }, 400);
    const key = `https://cache.local/world-st/v1?i=${i}`, C0 = typeof caches !== 'undefined' ? caches.default : null; if (C0) { try { const h = await C0.match(key); if (h) return json(await h.json(), 200, 600); } catch (e) { /* 快取壞了就重算 */ } }
    try { const R = await charts(part, 'd'), o = { n: Math.ceil(all.length / STN), st: {} }; for (const sy of part) { const B = R[sy.split('.')[0]]; if (!B || B.length < 150) continue; const S = compute(B).state, e = S.length - 1; if (S[e] == null) continue; let d = 1; while (e - d >= 0 && S[e - d] === S[e]) d++; o.st[sy] = [S[e], d]; }
      if (C0 && Object.keys(o.st).length) waitUntil(C0.put(key, new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=1800' } })).catch(() => { })); return json(o, 200, 600); } catch (e) { return json({ error: e.message }, 502); } }
  const Q = {}; let stale = false, err = null; const w = p => waitUntil(p);
  const fx = [...ALL.values()].filter(x => x[3] && x[3].fx).map(x => x[0]), adr = [...ALL.values()].filter(x => x[3] && x[3].adr).map(x => x[3].adr[0] + '.TW');
  // 匯率要單獨查（和其他代號放同一批，Yahoo 有時候會回空的）。全部使用者 30 秒共用一次；Yahoo 限流時用 6 小時內的上一份
  await Promise.all([[...ALL.keys()].filter(x => !fx.includes(x)).concat(adr), fx].map(async b => { const r = await stockList(b, { fresh: 30, keep: 6 * 3600, waitUntil: w }); if (r.stale) stale = true; if (!r.list) { err = r.err; return; } for (const m of r.list) Q[m.symbol] = quote(m); }));
  if (!Object.keys(Q).length) return json({ error: err || '行情讀不到' }, 502);
  const now = Date.now(), usd = (Q['USDTWD=X'] || {}).p;
  const groups = G.map(([name, L]) => ({ name, items: L.map(([sy, n, note, o = {}]) => { const q = Q[sy] || {}; const x = { s: sy, n, note, p: q.p ?? null, t: q.t, live: !!(q.t && now - q.t < 25 * 60e3) }; for (const k of ['v', 'o', 'h', 'l']) if (q[k]) x[k] = q[k]; if (o.k) x.k = o.k; if (o.d) x.d = o.d; if (q.p && q.v) { if (o.y) { x.y = 1; x.dv = +(q.p - q.v).toFixed(3); } else x.c = +(q.p / q.v - 1).toFixed(5); }
    if (o.adr && q.p && usd) { const tw = q.p * usd / o.adr[1], h = Q[o.adr[0] + '.TW'] || {}; x.tw = +tw.toFixed(tw >= 100 ? 0 : 1); if (h.p || h.v) x.pr = +(tw / (h.p || h.v) - 1).toFixed(4); } return x; }) }));
  return json({ at: new Date(now).toISOString(), ...(stale ? { stale: true } : {}), groups });
}
