// 自選股「今天這根」：到昨天為止的 K 線＋一筆即時報價 → 三條線、K 棒狀態（純計算）。伺服器 /api/wlive 和瀏覽器（shared/calcworker.js）共用這一份
import { compute } from './calc.js';
import { liveFactor, VOL_LO, VOL_HI } from './adjust2.js';
const r2 = v => Number.isFinite(v) ? Math.round(v * 100) / 100 : null, r4 = v => Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : null;
export const WMIN = 160, WN = 260; // 到昨天為止至少要 160 根；只帶最後 260 根（和伺服器原本相同）
export const wbase = rows => rows.map(x => ({ d: x.d, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v, rc: x.rc })); // /api/lines?until=昨天&n=260 的 rows → 只留用得到的欄位
// 報價是不是比 K 線新的一天、而且已經成交（不是就沒有「今天這根」）
export const wready = (B, q) => !!(q && q.price && q.date && q.date > B[B.length - 1].d && q.open && q.high && q.low);
export const wkey = q => q.price + '|' + q.prev + '|' + q.open + '|' + q.high + '|' + q.low + '|' + q.vol + '|' + q.date; // 同一份 K 線＋同一筆報價，算出來的一定一樣
export function wone(B, q) {
  const last = B[B.length - 1];
  // 今天除權息、減資：參考價（Yahoo 平盤價）≠ 昨收 → 昨天以前全部乘上因子 f＝參考價 ÷ 昨收（比例還原，和 /api/lines 盤中那一根的判斷相同，見 shared/adjust2.js liveFactor）
  const f = last.rc ? liveFactor(last.rc, q.prev, q.open, q.price, q.date, B.length) : 1, vf = f < VOL_LO || f > VOL_HI ? f : 1, g = f !== 1 ? last.rc - last.rc * f : 0;
  const rows = B.map(r => f !== 1 ? { ...r, o: r.o * f, h: r.h * f, l: r.l * f, c: r.c * f, v: r.v / vf } : r);
  const bar = { d: q.date, o: q.open, h: Math.max(q.high, q.price), l: Math.min(q.low, q.price), c: q.price, v: (q.vol || 0) * 1000 };
  // 自選股清單的「即時強弱」用：昨天的高低、前 20 個交易日的最高收盤（和今天的價格同一個尺度）
  const y = rows[rows.length - 1]; let h20 = -Infinity; for (let i = Math.max(0, rows.length - 20); i < rows.length; i++) h20 = Math.max(h20, rows[i].c);
  rows.push(bar);
  const L = compute(rows); const k = rows.length - 1;
  return { d: bar.d, o: r2(bar.o), h: r2(bar.h), l: r2(bar.l), c: r2(bar.c), v: Math.round(bar.v), g: r2(g), f: +f.toPrecision(10), yh: r2(y.h), yl: r2(y.l), h20: r2(h20),
    trend: r4(L.trend[k]), flow: r4(L.flow[k]), mom: r4(L.mom[k]), state: L.state[k], m26: r2(L.m26[k]) };
}
