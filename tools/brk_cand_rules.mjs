// 全市場回放（web/data/cand/brk/*.json）的突破新高名單，改成和模擬帳號同一套規則。
// 用法：node tools/brk_cand_rules.mjs <研究資料夾（含 meta.json、o/h/l/c/v/r.f32）> [--check]
//   原本的檔案是舊規則：大盤在季線上、創 20 日新高、站上季線就列入；賣點只有月線跌破季線。
//   新規則比舊規則嚴，所以直接從原本的名單裡篩（排名、成交值、籌碼等欄位照舊），再重算每一筆的賣點：
//   買：原名單（大盤在 60 日線上）＋ 20 日線在 60 日線上 ＋ K 棒狀態不是 2（空頭反彈）＋ 大盤沒有跌破 120 日線 3% ＋ 上方套牢 5% 以下（2026-12-25 起；比例還原的收盤和量，見 shared/overhang.js）
//   賣（訊號隔天開盤）：m2060 月線跌破季線｜weak2 最高曾賺 ≥ 30% 且 K 棒連 2 天多頭整理｜weakma 最高曾賺 ≥ 50% 且連 2 天收盤低於 20 日線、K 棒不是多頭強｜mk120 大盤跌破 120 日線 3%
//   最高曾賺＝買進日起最高還原收盤 ÷ 買進價（買進日開盤）− 1；均線、K 棒狀態用 shared/calc.js（和 K 線圖、模擬帳號相同）
//   沒有做：急跌買進（大盤比季線低 10% 時買成交值前 10 大）
// 每筆 c = [code, r120, rk, close, val20(億), 上櫃, 格局分數, 量比, r20, 籌碼, 規則, e 買進日, 進場價, x 賣出日, 出場價, 報酬倍數, 原因]；e、x 是全域日期索引
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url'; import { adjustSub as adjust, adjust as adjustMul, compute } from '../shared/calc.js'; import { overOk } from '../shared/overhang.js'; /* 研究用：沿用舊版減法還原 */
const B = process.argv[2], CHECK = process.argv.includes('--check'); if (!B) { console.error('要給研究資料夾'); process.exit(1); }
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../web/data/cand');
const M = JSON.parse(fs.readFileSync(path.join(B, 'meta.json'))); const N = M.dates.length, S = M.codes.length;
const ld = k => new Float32Array(fs.readFileSync(path.join(B, k + '.f32')).buffer.slice(0)); const A = Object.fromEntries(['o', 'h', 'l', 'c', 'v', 'r'].map(k => [k, ld(k)]));
const f2 = x => Math.round(x * 100) / 100;
const IX = M.ix; const ixma = n => { const m = new Float64Array(N).fill(NaN); for (let i = n - 1; i < N; i++) { let s = 0; for (let k = i - n + 1; k <= i; k++) s += IX[k]; m[i] = s / n; } return m; };
const IX60 = ixma(60), IX120 = ixma(120); const stop120 = g => IX[g] < IX120[g] * 0.97;
const cache = new Map();
function stock(code) { if (cache.has(code)) return cache.get(code); const j = M.codes.indexOf(code); let s = null;
  if (j >= 0) { const raw = [], gi = []; for (let i = 0; i < N; i++) { const p = i * S + j; if (A.c[p] > 0) { raw.push({ d: M.dates[i], o: f2(A.o[p] || A.c[p]), h: f2(A.h[p] || A.c[p]), l: f2(A.l[p] || A.c[p]), c: f2(A.c[p]), v: A.v[p] || 0, ref: A.r[p] > 0 ? f2(A.r[p]) : null }); gi.push(i); } }
    if (raw.length >= 152) { const rows = adjust(raw), st = compute(rows).state, C = rows.map(x => x.c);
      const RM = adjustMul(raw); s = { rows, st, gi, CM: RM.map(x => x.c), VM: RM.map(x => x.v || 0), at: new Map(gi.map((g, k) => [g, k])), C, ma: (n, k) => { if (k < n - 1) return NaN; let t = 0; for (let q = k - n + 1; q <= k; q++) t += C[q]; return t / n; } }; } } // 均線照 K 線圖、模擬帳號的寫法逐項相加（兩條線剛好相等時，才不會因為浮點誤差差一天）
  cache.set(code, s); return s; }
const IDX = JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'))); const files = IDX.years.map(y => path.join(DIR, 'brk', y + '.json')).filter(f => fs.existsSync(f));
const tot = { before: 0, kept: 0, noData: 0, ma: 0, st2: 0, mk: 0, ov: 0, why: {}, win: 0, closed: 0 };
for (const f of files) { const J = JSON.parse(fs.readFileSync(f)); const ds = J.dates.split(',').map(x => '20' + x.slice(0, 2) + '-' + x.slice(2, 4) + '-' + x.slice(4));
  ds.forEach((d, i) => { if (M.dates[J.a + i] !== d) throw new Error(`日期對不上 ${f} ${d}`); });
  const need = {}; // code → [最早, 最晚] 全域索引（回放算市值要用的收盤價範圍）
  J.cand = J.cand.map((Lc, i) => { const g = J.a + i, out = []; for (const c of Lc || []) { tot.before++; const s = stock(c[0]), k = s && s.at.get(g), ke = s && s.at.get(c[11]);
      if (k == null || ke == null || ke <= k || Math.abs(s.rows[ke].ro - c[12]) > 0.011) { tot.noData++; continue; }
      const { rows, C, ma, st, gi } = s;
      if (!(ma(20, k) > ma(60, k))) { tot.ma++; continue; } if (st[k] == null || st[k] === 2) { tot.st2++; continue; } if (stop120(g) || !(IX[g] > IX60[g])) { tot.mk++; continue; } if (!overOk(s.CM, s.VM, k)) { tot.ov++; continue; }
      // 賣點：從買進日收盤開始每天檢查（和 updater/portfolio.js 的順序相同）
      const ea = rows[ke].o, er = rows[ke].ro; let pk = -Infinity, why = null, q = ke;
      for (; q < rows.length; q++) { pk = Math.max(pk, C[q]); const gain = (pk - ea) / er, m20 = ma(20, q), m60 = ma(60, q);
        if (m20 < m60) why = 'm2060'; else if (gain >= 0.3 && st[q] === 1 && st[q - 1] === 1) why = 'weak2';
        else if (gain >= 0.5 && C[q] < m20 && st[q] !== 0 && C[q - 1] < ma(20, q - 1) && st[q - 1] !== 0) why = 'weakma';
        else { const g1 = q + 1 < rows.length ? gi[q + 1] : gi[q] + 1; for (let t = gi[q]; t < g1; t++) if (stop120(t)) { why = 'mk120'; break; } } // 停牌期間大盤跌破也算，復牌那天開盤賣
        if (why) break; }
      const sold = why && q + 1 < rows.length, kx = sold ? q + 1 : rows.length - 1, xp = sold ? rows[kx].ro : rows[kx].rc;
      let fs_ = 1, dm = 1; for (let t = ke + 1; t <= kx; t++) { const gp = rows[t - 1].adj - rows[t].adj, pc = rows[t - 1].rc; if (gp > 0.011 && gp < pc) { if (gp / pc > 0.15) fs_ *= pc / (pc - gp); else dm *= pc / (pc - gp); } } // 分割／配股算股數、配息當作再投入（和回放頁同一個算法）
      const mult = +(xp * fs_ * dm / c[12]).toFixed(5); const n = c.slice(0, 13); n[13] = sold ? gi[kx] : -1; n[14] = xp; n[15] = mult; n[16] = sold ? why : 'open'; out.push(n);
      tot.kept++; tot.why[n[16]] = (tot.why[n[16]] || 0) + 1; if (sold) { tot.closed++; if (mult * (1 - 0.004425) > 1.001425) tot.win++; }
      const R = need[c[0]] = need[c[0]] || [Infinity, -Infinity]; R[0] = Math.min(R[0], g); R[1] = Math.max(R[1], sold ? gi[kx] : N - 1); }
    return out; });
  J.px = {}; for (const code of Object.keys(need).sort()) { const s = stock(code), [g0, g1] = need[code]; const c = [], ev = []; let last = 0;
    for (let g = g0; g <= g1; g++) { const k = s.at.get(g); if (k != null) { last = s.rows[k].rc; if (k > 0) { const gp = +(s.rows[k - 1].adj - s.rows[k].adj).toFixed(2); if (gp > 0.011 && g > g0) ev.push([g, gp]); } } c.push(last); } // 停牌那幾天沿用前一個收盤
    J.px[code] = ev.length ? { s: g0, c, ev } : { s: g0, c }; }
  if (!CHECK) fs.writeFileSync(f, JSON.stringify(J)); }
IDX.strat.brk = { trades: tot.kept, win: +(tot.win / Math.max(1, tot.closed)).toFixed(3) };
if (!CHECK) fs.writeFileSync(path.join(DIR, 'index.json'), JSON.stringify(IDX));
console.log(JSON.stringify(tot), CHECK ? '（只檢查，沒有寫檔）' : '已寫入 ' + files.length + ' 個檔');
