// K 線還原（比例還原）：網站、每日更新都經過 shared/calc.js 的 adjust 呼叫這裡（2026-12 起取代舊的減法還原）。
// 輸出欄位和 calc.js 的 adjust 相同（compute、weekly、brkMachine 不用改就能吃），另外多幾個欄位：
//   o h l c ：還原價＝原始價 × fa（fa＝這一天之後所有事件因子的連乘；最後一根 fa＝1）
//   ro rh rl rc：當時實際股價（原始價）
//   v ：還原成交量（只有股數變動的大事件：分割、反分割、減資、大額配股，才換算成「現在的股數」；一般配息不動）；rv：原始成交量
//   adj：rc − c（收盤的「加法差」，只為了相容舊程式：圖上刻度、壓縮傳輸）。**比例還原下 adj 的差不再等於配息金額**，要算含息報酬請用 c[i]/c[i-1]−1
//   fa：累積還原因子；ev：事件日才有 { f, src, why }（f＝這一天的因子，之前的價格都乘上 f）
//
// 規則（事件日因子 f＝參考價 ÷ 前收；之前所有價格乘上 f）：
//   1. 外部事件表（opts.events，例如之後 data/patch/ 的除權息、減資、分割表）有這一天 → 以外部表為準
//      opts.eventsOnly＝[起, 迄]：這段期間只認外部表（外部表完整之後用）
//   2. 有參考價：
//      a. 參考價明顯錯（收盤對參考價超過漲跌停、但對前收沒超過）→ 不用，記錄在 opts.log，改走第 3 條
//      b. 前一個交易日（照市場日曆）有成交 → 參考價≠前收就是事件（上下都算：除權息、減資、分割、反分割）
//      c. 中間隔了缺日（整個市場缺的資料日、或這檔沒成交）：
//         - 熱門股（前 20 筆都沒有自己缺日、成交值中位數 ≥ 3,000 萬），而且缺的是這檔自己的日子（停牌）→ 停牌期間參考價不會動，≠前收就是事件
//         - 否則（冷門股沒成交、或整個市場缺一天）：價格本來就可能在缺的那幾天漲跌（冷門股沒成交時參考價會跟著最後買賣價跳動），
//           只有超出「缺幾天 × 每天漲跌停」的範圍才當事件
//   3. 沒有參考價（ref＝null）：
//      a. 上櫃、前一個交易日有成交、不是盤中即時那一根：上櫃資料在除權息日沒有參考價（等於事件標記），用開盤價估參考價（f≈開盤÷前收）
//         開盤比前收高（估不出配息）或差不到 0.2% 就不調整
//      b. 其他（上市沒成交之後、Yahoo 補的、即時那一根）：只有開盤或收盤對前收超出漲跌停範圍（停牌股：1 天；冷門股：缺的天數＋1）才當事件，用開盤估
//
// opts：
//   cal       市場日曆（交易日字串陣列，或 makeCal() 的結果）；沒給就當每一筆都是連續的交易日（缺日判斷會失效）
//   market    'TWSE'｜'TPEx'（上櫃除權息日沒參考價的標記、上櫃 2017-02-22 整天缺）
//   code      代號（只用在記錄）
//   events    外部事件表 { 'YYYY-MM-DD': { f } 或 { ref } }，或 [{ d, f|ref }]
//   eventsOnly [起, 迄]：這段期間只認外部事件表
//   nullRef   'auto'（預設，照上面第 3 條）｜'off'（沒參考價一律不還原）｜{ gap: 0.02 }（研究用：開盤跳空超過 2% 就當事件）
//   volAdj    true（預設）：大事件換算成交量
//   log       陣列：放每個事件與被忽略的參考價（研究、除錯用）

// 整天缺的交易日（抓取時漏掉的週六補班日；上櫃 2017-02-22）：個股那天其實有交易，算缺日
const MISSING_ALL = ['2016-01-30', '2016-06-04', '2016-09-10', '2017-02-18', '2017-06-03', '2017-09-30', '2018-03-31', '2018-12-22'];
const MISSING_TPEX = ['2017-02-22'];

// 市場日曆 → { ix: Map(日期→第幾個交易日), miss: Set(整天缺的日子) }
//   web/hist 已經補上這些日子（data/patch，2026-12）：日曆裡有的就不算整天缺
function makeCal(dates, market) {
  const have = new Set(dates || []);
  const miss = new Set(MISSING_ALL.concat(market === 'TPEx' ? MISSING_TPEX : []).filter(d => !have.has(d)));
  const all = [...new Set([...(dates || []), ...miss])].sort();
  return { ix: new Map(all.map((d, i) => [d, i])), miss, all, market };
}

const limOf = d => d < '2015-06-01' ? 0.07 : 0.10; // 漲跌幅限制（2015-06-01 起 10%）
const LIQ = 3e7; // 熱門股門檻：近 20 筆成交值中位數（元）
const VOL_LO = 0.85, VOL_HI = 1.18; // 因子在這個範圍外才當股數變動（分割、反分割、減資、大額配股），成交量跟著換算

function extMap(ev) {
  if (!ev) return null; if (ev instanceof Map) return ev;
  if (Array.isArray(ev)) return new Map(ev.map(e => [e.d, e]));
  return new Map(Object.entries(ev));
}

// 這一天和前一筆之間缺幾個交易日：k 全部、kM 其中整個市場缺的
function gapOf(C, pd, d) {
  if (!C) return { k: 0, kM: 0 };
  const a = C.ix.get(pd), b = C.ix.get(d);
  if (a == null || b == null) { // 日曆沒有這兩天（例如盤中今天）：只算整天缺的
    let kM = 0; for (const m of C.miss) if (m > pd && m < d) kM++; return { k: kM, kM }; }
  let kM = 0; if (b - a > 1) for (const m of C.miss) if (m > pd && m < d) kM++;
  return { k: b - a - 1, kM };
}

function adjust2(rows, opts = {}) {
  const n = rows.length, f = new Array(n).fill(1), why = new Array(n).fill(null), src = new Array(n).fill(null);
  const C = opts.cal ? (opts.cal.ix ? opts.cal : makeCal(opts.cal, opts.market)) : null;
  const market = opts.market || (C && C.market) || null, E = extMap(opts.events), only = opts.eventsOnly || null;
  const nullRef = opts.nullRef ?? 'auto', log = opts.log || null;
  const ownGap = new Array(n).fill(0); // 這一筆前面是不是缺了這檔自己的交易日（不算整個市場缺的）
  for (let i = 1; i < n; i++) {
    const p = rows[i - 1], r = rows[i], pc = p.c, d = r.d.slice(0, 10), pd = p.d.slice(0, 10);
    if (!(pc > 0)) continue;
    const { k, kM } = gapOf(C, pd, d); ownGap[i] = k - kM > 0 ? 1 : 0;
    const lim = limOf(d);
    // 熱門股：前 20 筆都沒有自己缺日、而且成交值中位數 ≥ 3,000 萬（冷門股沒成交時參考價會跟著最後買賣價跳動，熱門股只有停牌才會缺日）
    //   只在用得到的時候才算（多數日子有參考價、前一天也有成交，用不到；算法和結果都不變，只是省掉每一根都排序一次）
    let liq = null; const isLiquid = () => { if (liq !== null) return liq;
      let liquid = i >= 20; if (liquid) for (let q = i - 19; q < i; q++) if (ownGap[q]) { liquid = false; break; }
      if (liquid) { const a = []; for (let q = i - 20; q < i; q++) a.push(rows[q].c * rows[q].v); a.sort((x, y) => x - y); liquid = a[10] >= LIQ; }
      return (liq = liquid); };
    const set = (x, s, w) => { if (Number.isFinite(x) && x > 0 && Math.abs(x - 1) > 1e-6) { f[i] = x; src[i] = s; why[i] = w; if (log) log.push({ code: opts.code, d, f: x, src: s, why: w, k, pc, ref: r.ref ?? null, o: r.o, c: r.c }); } };
    // 1. 外部事件表
    if (E) { const e = E.get(d); if (e) { const x = e.f != null ? +e.f : e.ref != null ? +e.ref / pc : NaN; set(x, 'ext', e.kind || '外部事件表'); continue; } }
    if (only && d >= only[0] && d <= only[1]) continue;
    // 2. 有參考價
    let ref = r.ref != null && +r.ref > 0 ? +r.ref : null;
    if (ref != null && i >= 5) { const t = lim + 0.012; // 參考價錯誤：收盤對參考價超過漲跌停，對前收卻沒超過
      if (Math.abs(r.c / ref - 1) > t && Math.abs(r.c / pc - 1) <= t && (k === 0 || Math.abs(r.c / pc - 1) <= t)) {
        if (log) log.push({ code: opts.code, d, f: 1, src: 'badref', why: '參考價疑似錯誤，忽略', k, pc, ref, o: r.o, c: r.c }); ref = null; } }
    if (ref != null) {
      const x = ref / pc; if (Math.abs(x - 1) < 1e-6) continue;
      if (k === 0) { set(x, 'ref', x < 1 ? '參考價下調' : '參考價上調'); continue; }
      if (kM === 0 && isLiquid()) { set(x, 'ref-halt', '停牌後參考價≠前收'); continue; }
      const lo = Math.pow(1 - lim, k) * 0.995, hi = Math.pow(1 + lim, k) * 1.005;
      if (x < lo || x > hi) set(x, 'ref-gap', `缺 ${k} 天後參考價超出漲跌停範圍`);
      continue;
    }
    // 3. 沒有參考價
    if (nullRef === 'off' || r.live) {
      // 即時那一根沒有參考價（應由呼叫端帶入 Yahoo 的平盤價）：只處理明顯的分割、減資
      if (nullRef !== 'off') { const x = r.o / pc; if (x < 1 - lim - 0.03 || x > 1 + lim + 0.03) set(x, 'live-open', '即時：開盤超出漲跌停，估為事件'); }
      continue;
    }
    if (typeof nullRef === 'object' && nullRef.gap != null) { // 研究用：單純開盤跳空
      const x = r.o / pc; if (x < 1 - nullRef.gap) set(x, 'null-gap', '開盤跳空'); continue; }
    const x = r.o / pc;
    if (market === 'TPEx' && k === 0 && !r.yf) { // 上櫃除權息日標記（r.yf：Yahoo 補的那幾天，沒有參考價不代表除權息，呼叫端要標）
      if (x < 0.998) set(x, 'null-tpex', '上櫃無參考價（除權息日），用開盤估');
      else if (x > 1 + lim + 0.012) set(x, 'null-tpex', '上櫃無參考價、開盤超出漲停，用開盤估');
      continue; }
    if (i < 5 || (opts.code && !/^[1-9]\d{3}$/.test(opts.code))) continue; // 新上市前 5 天沒有漲跌幅限制；ETF 等有些沒有漲跌幅限制，這條不適用
    const kk = kM === 0 && isLiquid() ? 1 : k + 1, lo = Math.pow(1 - lim, kk) * 0.995, hi = Math.pow(1 + lim, kk) * 1.005;
    const yc = r.c / pc;
    if (x < lo || x > hi || yc < lo || yc > hi) set(x, 'null-limit', `無參考價、價格超出 ${kk} 天漲跌停範圍，用開盤估`);
  }
  // 由後往前累積因子
  const out = new Array(n); let F = 1, V = 1; const volAdj = opts.volAdj !== false;
  for (let i = n - 1; i >= 0; i--) {
    const x = rows[i];
    const o = { ...x, ro: x.o, rh: x.h, rl: x.l, rc: x.c, rv: x.v, o: x.o * F, h: x.h * F, l: x.l * F, c: x.c * F, v: volAdj ? x.v / V : x.v, adj: x.c - x.c * F, fa: F };
    if (f[i] !== 1) o.ev = { f: f[i], src: src[i], why: why[i] };
    out[i] = o; F *= f[i]; if (f[i] < VOL_LO || f[i] > VOL_HI) V *= f[i];
  }
  return out;
}

// 盤中即時那一根（前一個交易日有成交、k＝0）的事件因子，和上面 adjust2 對最後一根的判斷完全相同：
//   有參考價（Yahoo 平盤價）：參考價明顯錯（收盤對參考價超過漲跌停、對前收沒超過）就不用；否則 參考價÷前收（≠1 就是事件）
//   沒有參考價：開盤超出漲跌停 3% 以上才當事件（分割、減資），用 開盤÷前收
//   pc 前收（原始價）；d 今天日期（決定漲跌幅限制）；i 這一根是第幾根（< 5 不做參考價錯誤檢查）
function liveFactor(pc, ref, o, c, d, i = 99) {
  if (!(pc > 0)) return 1; const lim = limOf(String(d || '9999').slice(0, 10));
  let r = ref != null && +ref > 0 ? +ref : null;
  if (r != null && i >= 5) { const t = lim + 0.012; if (Math.abs(c / r - 1) > t && Math.abs(c / pc - 1) <= t) r = null; }
  if (r != null) { const x = r / pc; return Math.abs(x - 1) < 1e-6 ? 1 : x; }
  const x = o / pc; return (x < 1 - lim - 0.03 || x > 1 + lim + 0.03) ? x : 1;
}

export { adjust2, makeCal, liveFactor, limOf, MISSING_ALL, MISSING_TPEX, VOL_LO, VOL_HI };
