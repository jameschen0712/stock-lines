// 突破新高買賣點的「持有狀態機」（只看個股自己的 K 線、不含大盤濾網）。
// K 線圖（functions/api/lines.js 的 brkCalc）和每日更新（updater/brkheld.js 的「買點已過、還沒賣」名單）共用這一份，
// 兩邊才不會對不上。**這裡是買賣點規則本身，不要在這裡改規則。**
//   買點（2026-12-25 起多一條「上方套牢 5% 以下」，見 shared/overhang.js）：收盤創前 20 日新高、站上季線、月線在季線上、K 棒不是空頭反彈、上方套牢 ≤ 5%
//   rows：還原後的日 K（shared/calc.js adjust 的結果，比例還原：o／c 還原價、ro／rc 當時實際股價）
//   C：rows.map(r => r.c)；state：compute(rows).state（0 多頭強、1 多頭整理、2 空頭反彈、3 空頭）；E：只算到第幾根（不含）

import { overOk } from './overhang.js';

// 訊號日 i 的成交價：隔天開盤（a 還原尺度、r 當時實際股價、i 成交那根）；訊號日是最後一根（隔天還沒有資料）時，先用訊號日收盤暫代（nx = 0）
const brkPx = (rows, C, E) => i => { const n = i + 1 < E ? rows[i + 1] : null; return n && Number.isFinite(n.o) && (n.ro ?? n.o) > 0 ? { a: n.o, r: n.ro ?? n.o, i: i + 1, nx: 1 } : { a: C[i], r: rows[i].rc ?? C[i], i, nx: 0 }; };
const brkMa = (A, n, i) => { if (i < n - 1) return NaN; let t = 0; for (let k = i - n + 1; k <= i; k++) { if (!Number.isFinite(A[k])) return NaN; t += A[k]; } return t / n; };

// 回傳 { ev: [[第幾根, 'b'] 或 [第幾根, 's', 賣出原因]]（照時間順序）, holding: 最後是不是還在持有, b0: 最後一個買點是第幾根 }
// 同一個 C 的均線記住算過的值（同一個 brkMa 算出來的，結果完全相同；只是同一天的季線、月線不用重算好幾次）
const brkMaMemo = C => { const M = new Map(); return (A, n, i) => { if (A !== C) return brkMa(A, n, i); let a = M.get(n); if (!a) M.set(n, a = []); const v = a[i]; if (v !== undefined) return v; return (a[i] = brkMa(A, n, i)); }; };
// noOver＝true：不看上方套牢（2026-12-24 以前的買點規則；只給 shared/doctor.js 分類「改規則以前買的」持股用）
function brkMachine(rows, C, state, E, ma = brkMaMemo(C), noOver = false) { const V = rows.map(r => r.v || 0); const px = brkPx(rows, C, E); const ev = []; let holding = false, b0 = -1, pk = -Infinity, e0 = null;
  for (let i = 61; i < E; i++) { const m60 = ma(C, 60, i), m20 = ma(C, 20, i), p20 = ma(C, 20, i - 1); const ok = true, stop = false; // 圖上買賣點只看個股自己的 K 線（大盤濾網由使用者自己判斷，今日操作／雷達另外提醒）
    const hi = k => { let h = -Infinity; for (let q = k - 20; q < k; q++) h = Math.max(h, C[q]); return C[k] > h && C[k] > ma(C, 60, k) && ma(C, 20, k) > ma(C, 60, k) && state[k] !== 2 && (noOver || overOk(C, V, k)); }; // K 棒還在空頭反彈的、上方套牢超過 5% 的突破不算買點
    if (!holding && ok && hi(i)) { ev.push([i, 'b']); holding = true; b0 = i; pk = -Infinity; e0 = null; }
    else if (holding) { if (!e0) e0 = px(b0); pk = Math.max(pk, C[i]); const g = pk / e0.a - 1; // 買進後最高曾賺（和回測同一個定義）：買進價是訊號隔天的開盤價，最高收盤從買進那天起算；比例還原下用還原價相除（含息報酬）
      const big = g >= 0.3 && state[i] === 1 && state[i - 1] === 1; // (乙) 賺過 30% 後：K 棒連 2 天多頭整理（多頭轉弱）就賣
      const wk = g >= 0.5 && C[i] < m20 && state[i] !== 0 && C[i - 1] < p20 && state[i - 1] !== 0; // (丙) 賺過 50% 後：連 2 天「收盤低於 20 日線、K 棒不是多頭強」就賣
      if (m20 < m60 || stop || big || wk) { ev.push([i, 's', m20 < m60 ? 'm2060' : big ? 'weak2' : 'weakma']); holding = false; } } }
  return { ev, holding, b0 }; }

export { brkMachine, brkPx, brkMa, brkMaMemo };
