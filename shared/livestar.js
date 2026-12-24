// 盤中即時的多空星星（雷達「選股篩選」的多頭／空頭五星、六星）：伺服器（functions/api/livescan.js）、每日更新（updater/brkheld.js）、比對測試共用
//   公式和 K 線圖完全相同（shared/calc.js 的 adjust／compute），只是把「昨天以前」先算好（carry），盤中只要今天的高、低、現價、累計量就能算出今天的日三線最後值：
//     趨勢 = X(今天) − X(72 天前)，X = 收盤 − 72 日均線
//     動能 = 收盤 ÷ 26 日均線 − 1
//     資金 = EMA8(上漲量) ÷ (EMA8(上漲量) + EMA8(下跌量)) − 0.5；上漲／下跌量看 P＝(高＋低＋收)÷3 和前一天比，乘當天成交量（股）
//   還原價是「比例還原」（shared/calc.js adjust → shared/adjust2.js）：最後一根不調整，每遇到事件日（除權息、減資、分割…），之前的價格全部乘上那一天的因子 f（參考價 ÷ 昨收）。
//     所以今天沒有事件時，昨天以前的還原價完全不變；今天有事件（因子 f）時，昨天以前全部再乘 f：
//       均線的和、X(72 天前)、昨天的 P 都乘 f；EMA 的上漲／下跌量是「價差 × 量」，價差乘 f；
//       大事件（f < 0.85 或 > 1.18：分割、減資…）之前的成交量也換算成現在的股數（÷ f），上漲／下跌量就不變。
//   公式不放在網頁上：網頁只拿伺服器算好的星星。
import { sma, ema } from './calc.js';
import { liveFactor, VOL_LO, VOL_HI } from './adjust2.js';

const K8 = 2 / (8 + 1); // 和 calc.js 的 ema(·, 8) 相同
const r4 = v => Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : null; // 和 lines.js 相同
const rd = (v, d) => Number.isFinite(v) ? +v.toFixed(d) : null, rp = v => Number.isFinite(v) ? +v.toPrecision(9) : null;

// rows：adjust()（比例還原）之後、到「昨天」（最後一個收盤）為止的日 K（和 K 線圖同一份完整歷史）
// 回傳 [昨收（原始價）, 最近 71 天還原收盤和, X(明天往前 72 天), 最近 25 天還原收盤和, 昨天 P, 昨天 EMA8 上漲量, 昨天 EMA8 下跌量]；資料不夠算的欄位是 null
//   數字照用途四捨五入（均線的和到小數 4 位、X 和 P 到 6 位、EMA 留 9 位有效數字），誤差遠小於判斷用的小數 4 位
function carryOf(rows) {
  const n = rows.length; if (n < 2) return null;
  const C = rows.map(r => r.c); let s71 = null, s25 = null, x72 = null;
  if (n >= 71) { s71 = 0; for (let i = n - 71; i < n; i++) s71 += C[i]; }
  if (n >= 25) { s25 = 0; for (let i = n - 25; i < n; i++) s25 += C[i]; }
  const j = n - 72; if (j >= 71) { const m72 = sma(C, 72); x72 = C[j] - m72[j]; } // 明天的位置是 n，72 天前是 n−72；那天要有 72 日均線（位置 ≥ 71）
  const P = rows.map(r => (r.h + r.l + r.c) / 3);
  const up = P.map((v, i) => i ? Math.max(v - P[i - 1], 0) * rows[i].v : 0), dn = P.map((v, i) => i ? Math.max(P[i - 1] - v, 0) * rows[i].v : 0);
  const last = rows[n - 1];
  return [rd(last.rc ?? last.c, 4), rd(s71, 4), rd(x72, 6), rd(s25, 4), rd(P[n - 1], 6), rp(ema(up, 8)[n - 1]), rp(ema(dn, 8)[n - 1])];
}

// 今天的事件因子（和 adjust2 對盤中那一根的判斷相同，見 shared/adjust2.js 的 liveFactor）：有參考價用「參考價 ÷ 昨收」（明顯錯的參考價不用）；
//   沒有參考價：開盤超出漲跌停 3% 以上才當事件（這裡沒有開盤價時不判斷）
function factorOf(yc, ref, c, o, d) { return liveFactor(yc, ref, o > 0 ? o : yc, c, d); }

// cy：carryOf 的結果；bar：今天的 { h, l, c（原始價）, v（股）, ref（參考價：盤中用 Yahoo 的昨收／平盤價，歷史用資料庫的 ref；沒有就 null）, o（開盤，可省略）, d（日期，可省略） }
// 回傳 { trend, flow, mom, f（今天的事件因子，1＝沒有）, g（相容：今天有事件時＝昨收 − 參考價，沒有＝0） }
// f0：直接給事件因子（週線用，因子是日線算好的）
function liveDay(cy, bar, f0) {
  const [yc, s71, x72, s25, Py, U, D] = cy; const { h, l, c, v } = bar;
  const f = f0 ?? factorOf(yc, bar.ref, c, bar.o, bar.d), vf = f < VOL_LO || f > VOL_HI ? f : 1, k = f / vf; // k：上漲／下跌量（價差 × 量）的倍數
  const trend = s71 != null && x72 != null ? (c - (s71 * f + c) / 72) - x72 * f : NaN;
  const mom = s25 != null ? c / ((s25 * f + c) / 26) - 1 : NaN;
  const P = (h + l + c) / 3, Pp = Py * f;
  const U1 = Math.max(P - Pp, 0) * v * K8 + U * k * (1 - K8), D1 = Math.max(Pp - P, 0) * v * K8 + D * k * (1 - K8);
  const q = U1 / (U1 + D1) - 0.5;
  return { trend, flow: Number.isFinite(q) ? q : 0, mom, f, g: f !== 1 ? yc - yc * f : 0 };
}
// 日三線的星星位元（1 趨勢、2 資金、4 動能；和 updater/brkheld.js 的 starsOf 一樣：四捨五入到小數 4 位後 > 0 算翻多）
function dayBits(L) { const p = v => { const x = r4(v); return x != null && x > 0; }; return (p(L.trend) ? 1 : 0) | (p(L.flow) ? 2 : 0) | (p(L.mom) ? 4 : 0); }

// 週星的位元（8 趨勢、16 資金、32 動能；64＝週線算不出來）：LW＝compute(weekly(rows))，q＝要看的那一週
function weekBits(LW, q) {
  if (!(q >= 0 && Number.isFinite(LW.trend[q]) && Number.isFinite(LW.mom[q]))) return 64;
  return (+(LW.trend[q]).toFixed(2) > 0 ? 8 : 0) | (+(LW.flow[q]).toFixed(3) > 0 ? 16 : 0) | (+(LW.mom[q]).toFixed(4) > 0 ? 32 : 0);
}

// 本週到現在為止的週星（和 K 線圖 brk.wnow 同一套）：同一週→ 週 carry（不含本週）＋本週到昨天的高低量併上今天；新的一週→ 週 carry（含上週）＋今天。舊的 carry 沒有這三欄回 null
function liveWeek(e, same, bar, f) {
  if (e.length < 12) return null; const cy = same ? e[9] : e[11]; if (!cy) return 64; let { h, l, c, v } = bar;
  if (same) { const [ph, pl, pv] = e[10], vf = f < VOL_LO || f > VOL_HI ? f : 1; h = Math.max(h, ph * f); l = Math.min(l, pl * f); v += pv / vf; }
  const L = liveDay(cy, { h, l, c, v }, f); return weekBits({ trend: [L.trend], flow: [L.flow], mom: [L.mom] }, 0); }

const wkOf = d => { const t = new Date(String(d).slice(0, 10) + 'T00:00:00Z'); return new Date(t - ((t.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10); };
// 盤中星星：e＝每日更新存的一檔 [...carryOf, 週星(上一個收完的週), 週星(把最後一週當收完)]；planD＝那份 carry 的日期；today＝報價的日期
//   週星：本週到現在為止（liveWeek）；舊 carry 沒有週的欄位時退回上一個收完的週
//   回傳整數（和 scan 第 27 欄同一套位元）＋ 128＝今天除權息（已照參考價還原）；算不出來回 null
const weekOfCarry = (e, planD, today) => Array.isArray(e) && e.length >= 9 ? (wkOf(today) === wkOf(planD) ? e[7] : e[8]) : null;
function liveStar(e, planD, today, bar) {
  if (!Array.isArray(e) || e.length < 9 || !(bar && bar.c > 0 && bar.h > 0 && bar.l > 0) || !(e[0] > 0)) return null;
  const L = liveDay(e, bar), w = liveWeek(e, wkOf(today) === wkOf(planD), bar, L.f) ?? weekOfCarry(e, planD, today);
  if (!Number.isInteger(w)) return null;
  return dayBits(L) | w | (L.f !== 1 ? 128 : 0);
}

export { carryOf, factorOf, liveDay, dayBits, weekBits, liveStar, liveWeek, weekOfCarry, wkOf };
