// 歷史相似情況（伺服器端）：依 多空狀態 × 動能 × 大盤在 60 日線上下 分組；網頁只拿到這一格的統計
// 統計檔（tools/gen_forecast.mjs 產生）存的是「報酬 ÷ 當時 20 日波動度^alpha」的分位數；這裡乘回這檔現在的 20 日波動度^alpha，
// 波動大的股票範圍寬、波動小的窄（逐年回測各波動度組的八成範圍都涵蓋約八成）。
import FC from './data/forecast.json';
export const fcKey = (st, mom, above, cells = FC.cells) => { if (st == null || !Number.isFinite(mom)) return null; const E = FC.momEdges; let k = 0; while (k < E.length && mom >= E[k]) k++; const a = above ? 1 : 0; return cells[`${st}_${k}_${a}`] ? `${st}_${k}_${a}` : cells[`${st}_x_${a}`] ? `${st}_x_${a}` : null; };
// 20 日波動度：最近 20 個日報酬的母體標準差（至少 15 個），和統計檔的定義相同。
// rows 有 rc（原始收盤）和 adj（還原差）時用含息報酬 (rc_i + 當天除權息金額) / rc_{i-1} - 1（同研究用的還原價 TRI）；
// 只有收盤價時（例如把脈的 Yahoo 日線）用收盤價報酬，配息那天會多算一點跌幅。|報酬| ≥ 60% 當成資料錯誤，算 0（同 TRI）。
export function vol20(rows) {
  const n = rows.length; if (n < 16) return NaN; let s = 0, s2 = 0, m = 0;
  for (let i = Math.max(1, n - 20); i < n; i++) { const r = rows[i], p = rows[i - 1]; let x;
    if (r.rc > 0 && p.rc > 0 && Number.isFinite(r.adj) && Number.isFinite(p.adj)) x = (r.rc + (p.adj - r.adj)) / p.rc - 1; else x = r.c / p.c - 1;
    if (!Number.isFinite(x)) continue; if (!(Math.abs(x) < 0.6)) x = 0; s += x; s2 += x * x; m++; }
  return m >= 15 ? Math.sqrt(Math.max(0, s2 / m - (s / m) ** 2)) : NaN;
}
// 回傳這一格、已經乘回波動度的分位數（q[天數][0..4] 對應 FC.q 的百分位）；vol 算不出來就不給
export const fcCell = (st, mom, above, vol) => { const k = fcKey(st, mom, above); if (!k || !(vol > 0)) return null; const c = FC.cells[k], f = Math.pow(vol, FC.alpha);
  return { days: FC.days, n: c.n, q: c.q.map(a => a.map(x => Math.round(x * f * 1e4) / 1e4)), up: c.up, p: FC.q, vol: Math.round(vol * 1e4) / 1e4, wf: FC.wf }; };
