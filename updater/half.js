// 一半大一半小（測試）：系統用 100 萬模擬，一半的錢照現在的規則買（最多 10 檔），一半買「小型股的突破買點」（最多 10 檔）。只給人和「現在的規則」並排比較，不影響任何買賣點、開盤的單、導師建議、提醒。
//   小型股的突破買點＝和現在的買點相同的個股條件（創 20 日新高、站上季線、月線在季線上、K 棒不是空頭反彈、上方套牢 5% 以下），改成：
//     近 20 天平均成交值 1000 萬以上（現在是 5000 萬）、股價 50 元以下（一張 5 萬以內）、當天成交量沒有到前 60 天平均的 5 倍；成交值小的先買；只買整張
//   大盤濾網、個股賣點、隔天開盤成交都和現在的規則相同；每年第一個交易日把兩份調回一半一半
//   研究：rs/day/mll（R39～R41、R62、R68，2026-12-28）。回測 2016–2026 年化 23.3%、最大回檔 −29%（同期現在的規則 28.7%、−37%）；比較穩，不是比較賺。看過同一批歷史才組出來的，要打折看
const Tri = require('./tri'); const { overOk } = require('../shared/overhang.js');
const MIN = 1e7, MAXPX = 50, VOLX = 5;
const mean = (a, i, j) => { let t = 0; for (let k = i; k <= j; k++) t += a[k]; return t / (j - i + 1); };
// 今天的小型股名單（成交值小的在前）。adjust：updater/plan.js 的還原
function list(stocks, rows, index, adjOpt, adjust) { const days = index.map(r => r.d), N = days.length, d = days[N - 1], out = [];
  for (const st of stocks) { if (!['TWSE', 'TPEx'].includes(st.market) || !/^[1-9]\d{3}$/.test(st.code)) continue; const raw = rows[st.code]; if (!raw || raw.length < 152) continue; const n = raw.length, last = raw[n - 1];
    if (last.d !== d || !(last.c <= MAXPX) || days.indexOf(raw[n - 20].d) !== N - 20) continue; let val = 0; for (let k = n - 20; k < n; k++) val += raw[k].c * raw[k].v; val /= 20; if (val < MIN) continue;
    const R = adjust(raw, adjOpt(st.code, st.market)); if (R.length !== n) continue; let jump = false; for (let k = n - 121; k < n; k++) if (Math.abs(R[k].raw.c / R[k - 1].raw.c - 1) > 0.105 && !(R[k].ref > 0)) { jump = true; break; } if (jump) continue;
    const C = R.map(r => r.c), V = R.map(r => r.v), i = n - 1, m20 = mean(C, n - 20, i), m60 = mean(C, n - 60, i); if (!(C[i] > Math.max(...C.slice(n - 21, i)) && C[i] > m60 && m20 > m60)) continue;
    const tr = (C[i] - mean(C, n - 72, i)) - (C[i - 72] - mean(C, i - 143, i - 72)), mo = C[i] / mean(C, n - 26, i) - 1; if (tr <= 0 && mo > 0) continue; // K 棒是空頭反彈
    if (!overOk(C, V, i)) continue; const pv = V.slice(n - 61, i).filter(x => x > 0); if (pv.length <= 36 || V[i] >= VOLX * pv.reduce((a, b) => a + b, 0) / pv.length) continue; // 爆量 5 倍以上不買
    out.push({ code: st.code, name: st.name, close: last.c, val20: Math.round(val) }); }
  return out.sort((a, b) => a.val20 - b.val20); }
const CFG = { ks: ['big', 'small'], slots: 10, src: (strat, k) => k === 'big' ? strat.brk : strat.small, rk: () => -1, lot: k => k === 'small', top: k => k === 'small',
  why: (k, x) => k === 'big' ? '創 20 日新高、站上季線、上方套牢少' : `創 20 日新高、站上季線、上方套牢少；一天約成交 ${Math.round(x.val20 / 1e4).toLocaleString('en-US')} 萬` };
module.exports = { list, CFG, step: (prev, plan, io) => Tri.step(prev, plan, io, CFG) };
