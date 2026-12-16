// 盤中即時的多空星星（雷達「選股篩選」的多頭／空頭五星、六星）：伺服器（functions/api/livescan.js）、每日更新（updater/brkheld.js）、比對測試共用
//   公式和 K 線圖完全相同（shared/calc.js 的 adjust／compute），只是把「昨天以前」先算好（carry），盤中只要今天的高、低、現價、累計量就能算出今天的日三線最後值：
//     趨勢 = X(今天) − X(72 天前)，X = 收盤 − 72 日均線
//     動能 = 收盤 ÷ 26 日均線 − 1
//     資金 = EMA8(上漲量) ÷ (EMA8(上漲量) + EMA8(下跌量)) − 0.5；上漲／下跌量看 P＝(高＋低＋收)÷3 和前一天比，乘當天成交量（股）
//   還原價是「減法還原」：最後一根不調整，每遇到除權息日，之前的價格全部往下減那一天的缺口（昨收 − 參考價）。
//     所以今天沒有除權息時，昨天以前的還原價完全不變；今天除權息（缺口 g）時，昨天以前全部再減 g：
//       均線的和要減 n×g；X(72 天前)、EMA 的上漲／下跌量是「差」，不受影響；昨天的 P 要減 g。
//   公式不放在網頁上：網頁只拿伺服器算好的星星。
import { sma, ema } from './calc.js';

const K8 = 2 / (8 + 1); // 和 calc.js 的 ema(·, 8) 相同
const r4 = v => Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : null; // 和 lines.js 相同
const rd = (v, d) => Number.isFinite(v) ? +v.toFixed(d) : null, rp = v => Number.isFinite(v) ? +v.toPrecision(9) : null;

// rows：adjust() 之後、到「昨天」（最後一個收盤）為止的日 K（和 K 線圖同一份完整歷史）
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

// 今天的缺口（和 calc.js 的 adjust 同一條規則）：有參考價用「昨收 − 參考價」；沒有參考價、價格掉到昨收 6 成以下的當作分割；只處理往下調、超過 0.011 的
function gapOf(yc, ref, c) {
  let g = 0;
  if (ref != null && ref > 0) g = yc - ref;
  else if (c / yc < 0.6) { const k = Math.round(yc / c); if (k >= 2) g = yc * (1 - 1 / k); }
  return Math.abs(g) > 0.011 && g > 0 ? g : 0;
}

// cy：carryOf 的結果；bar：今天的 { h, l, c（原始價）, v（股）, ref（參考價：盤中用 Yahoo 的昨收／平盤價，歷史用資料庫的 ref；沒有就 null） }
// 回傳 { trend, flow, mom, g（今天的除權息缺口，0＝沒有） }
function liveDay(cy, bar) {
  const [yc, s71, x72, s25, Py, U, D] = cy; const { h, l, c, v } = bar;
  const g = gapOf(yc, bar.ref, c);
  const trend = s71 != null && x72 != null ? (c - (s71 - 71 * g + c) / 72) - x72 : NaN;
  const mom = s25 != null ? c / ((s25 - 25 * g + c) / 26) - 1 : NaN;
  const P = (h + l + c) / 3, Pp = Py - g;
  const U1 = Math.max(P - Pp, 0) * v * K8 + U * (1 - K8), D1 = Math.max(Pp - P, 0) * v * K8 + D * (1 - K8);
  const q = U1 / (U1 + D1) - 0.5;
  return { trend, flow: Number.isFinite(q) ? q : 0, mom, g };
}
// 日三線的星星位元（1 趨勢、2 資金、4 動能；和 updater/brkheld.js 的 starsOf 一樣：四捨五入到小數 4 位後 > 0 算翻多）
function dayBits(L) { const p = v => { const x = r4(v); return x != null && x > 0; }; return (p(L.trend) ? 1 : 0) | (p(L.flow) ? 2 : 0) | (p(L.mom) ? 4 : 0); }

// 週星的位元（8 趨勢、16 資金、32 動能；64＝週線算不出來）：LW＝compute(weekly(rows))，q＝要看的那一週
function weekBits(LW, q) {
  if (!(q >= 0 && Number.isFinite(LW.trend[q]) && Number.isFinite(LW.mom[q]))) return 64;
  return (+(LW.trend[q]).toFixed(2) > 0 ? 8 : 0) | (+(LW.flow[q]).toFixed(3) > 0 ? 16 : 0) | (+(LW.mom[q]).toFixed(4) > 0 ? 32 : 0);
}

const wkOf = d => { const t = new Date(String(d).slice(0, 10) + 'T00:00:00Z'); return new Date(t - ((t.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10); };
// 盤中星星：e＝每日更新存的一檔 [...carryOf, 週星(上一個收完的週), 週星(把最後一週當收完)]；planD＝那份 carry 的日期；today＝報價的日期
//   週星：今天和 planD 同一週 → 用「上一個收完的週」；今天已經是新的一週 → planD 那一週已經收完，用它
//   回傳整數（和 scan 第 27 欄同一套位元）＋ 128＝今天除權息（已照參考價還原）；算不出來回 null
const weekOfCarry = (e, planD, today) => Array.isArray(e) && e.length >= 9 ? (wkOf(today) === wkOf(planD) ? e[7] : e[8]) : null;
function liveStar(e, planD, today, bar) {
  if (!Array.isArray(e) || e.length < 9 || !(bar && bar.c > 0 && bar.h > 0 && bar.l > 0) || !(e[0] > 0)) return null;
  const L = liveDay(e, bar); const w = weekOfCarry(e, planD, today);
  if (!Number.isInteger(w)) return null;
  return dayBits(L) | w | (L.g ? 128 : 0);
}

export { carryOf, gapOf, liveDay, dayBits, weekBits, liveStar, weekOfCarry, wkOf };
