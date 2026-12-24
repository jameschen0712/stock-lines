// 上方套牢（2026-12-25 起是買點條件之一）：前 250 個交易日（不含當天）的成交量裡，收盤價比「現在的價格」高的占多少。5% 以下才算買點。
//   研究（rs/learn，2026-12-24）：5% 是用 2016 年後的資料定的，再拿沒看過的 2005–2014 上市股票考過。10 檔、不含急跌買進：2005–2014 年化 13.3%→16.9%、2016–2026 27.0%→32.4%，最大回檔差不多。
//   K 線圖（shared/brkstate.js）、每日更新（updater/plan.js、brkheld.js）、把脈（shared/doctor.js）共用這一份；網頁盤中只比「門檻價」（overPx），公式不放在網頁上。
//   C：還原收盤；V：還原成交量（shared/calc.js adjust 的 v）；i：要看哪一根。上市不到 250 天的，有多少天算多少天。
export const OV_N = 250, OV_MAX = 0.05;
// 第 i 根的上方套牢（0～1）；前面沒有成交量時回 null
export function overAt(C, V, i, p = C[i]) { let a = 0, b = 0; for (let k = Math.max(0, i - OV_N); k < i; k++) { const w = V[k]; if (!(w > 0) || !(C[k] > 0)) continue; b += w; if (C[k] > p) a += w; } return b > 0 ? a / b : null; }
export const overOk = (C, V, i) => { const x = overAt(C, V, i); return x != null && x <= OV_MAX; };
// 第 i 根要收在多少以上（含）套牢才會是 5% 以下：把前 250 天的收盤由高到低累加成交量，剛好超過 5% 的那個價位。只用第 i 根以前的資料，所以前一天收盤後就能先算好
export function overPx(C, V, i) { const L = []; let b = 0; for (let k = Math.max(0, i - OV_N); k < i; k++) if (V[k] > 0 && C[k] > 0) { L.push([C[k], V[k]]); b += V[k]; } if (!(b > 0)) return null;
  L.sort((x, y) => y[0] - x[0]); let a = 0; for (const [p, w] of L) { a += w; if (a > b * OV_MAX) return p; } return L[L.length - 1][0]; }
