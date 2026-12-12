// 照網頁「全市場回放」的同一套做法，從不同起點跑到最後，檢查每個策略是否穩定賺
const fs = require('fs'); const DIR = '/home/claude/stock-lines/web/data/cand';
function load(SK) { const IDX = JSON.parse(fs.readFileSync(`${DIR}/index.json`)); const G = { gd: [], gix: [], cand: [], px: {} };
  for (const y of IDX.years) { const f = `${DIR}/${SK}/${y}.json`; if (!fs.existsSync(f)) continue; const J = JSON.parse(fs.readFileSync(f)); const ds = J.dates.split(',').map(x => '20' + x.slice(0, 2) + '-' + x.slice(2, 4) + '-' + x.slice(4));
    ds.forEach((d, i) => { G.gd[J.a + i] = d; G.gix[J.a + i] = J.ix[i]; G.cand[J.a + i] = J.cand[i]; });
    for (const [c, v] of Object.entries(J.px)) { const P0 = G.px[c] = G.px[c] || { c: [], ev: {} }; v.c.forEach((x, k) => P0.c[v.s + k] = x); (v.ev || []).forEach(([i, g]) => P0.ev[i] = g); } } return G; }
function sim(SK, G, from, to, slots = 10) {
  const { gd, gix, cand, px } = G; const a = gd.findIndex(d => d && d >= from), b = gd.findLastIndex(d => d && d <= to);
  const fee1 = x => Math.max(1, Math.round(x * 0.001425)); let cash = 1e6, park = 0; const pos = []; const eq = []; let n = 0, w = 0;
  const val = (p, i) => { const c = px[p.code] && px[p.code].c[i]; return c > 0 ? p.inv * c * p.fs * p.dm / p.ep : p.last; };
  for (let i = a; i <= b; i++) { if (SK === 'safe' && i > a) park *= gix[i] / gix[i - 1];
    for (const p of pos) { const g = px[p.code].ev[i]; if (g && i > p.e) { const pc = px[p.code].c[i - 1]; if (pc > 0 && g < pc) { if (g / pc > 0.15) p.fs *= pc / (pc - g); else p.dm *= pc / (pc - g); } } }
    const buy = (sd, open) => { const L = cand[sd] || []; const equity = cash + park + pos.reduce((t, p) => t + val(p, i - (open ? 1 : 0)), 0), per = equity / slots;
      for (const c of L) { if (pos.length >= slots) break; if (pos.some(p => p.code === c[0]) || c[11] !== i) continue; if (SK === 'safe' && cash < per) { const tk = Math.min(per - cash, park); park -= tk; cash += tk; }
        const amt = Math.min(per, cash); if (amt < per * 0.3) break; const ep = c[12], sh = Math.floor(amt / (ep * 1.001425)); if (sh < 1) break; const inv = sh * ep; cash -= inv + fee1(inv);
        pos.push({ code: c[0], e: i, ep, inv, fs: 1, dm: 1, x: c[13], mult: c[15], last: inv }); } };
    if (SK !== 'safe') buy(i - 1, true);
    for (const p of [...pos]) { if (p.x !== i) continue; const g = p.inv * p.mult; cash += g - fee1(g) - Math.round(g * 0.003); n++; if (p.mult > 1.006) w++; pos.splice(pos.indexOf(p), 1); }
    if (SK === 'safe') { buy(i, false); if (cash > 0) { park += cash * (1 - 0.001425); cash = 0; } }
    for (const p of pos) p.last = val(p, i); eq.push(cash + park + pos.reduce((t, p) => t + p.last, 0)); }
  let pk = 0, mdd = 0; eq.forEach(v => { pk = Math.max(pk, v); mdd = Math.min(mdd, v / pk - 1); }); const yrs = eq.length / 245;
  return { cagr: Math.pow(eq.at(-1) / 1e6, 1 / yrs) - 1, ix: Math.pow(gix[b] / gix[a], 1 / yrs) - 1, mdd, n, win: w / n };
}
const pc = v => (v * 100).toFixed(1).padStart(6) + '%';
for (const SK of (process.argv[2] || 'mom,pull,brk,safe').split(',')) { const G = load(SK); const rows = [];
  for (const y of ['2016', '2017', '2018', '2019', '2020', '2021', '2022', '2023', '2024', '2025']) { const r = sim(SK, G, y + '-01-01', '2026-12-31'); rows.push(r); console.log(SK, y + '起', '年報酬', pc(r.cagr), '大盤', pc(r.ix), '贏', pc(r.cagr - r.ix), 'MDD', pc(r.mdd), '筆', r.n); }
  // 各 3 年期間
  for (const y of [2016, 2018, 2020, 2022, 2023]) { const r = sim(SK, G, `${y}-01-01`, `${y + 2}-12-31`); console.log(SK, `${y}-${y + 2} 三年`, '年報酬', pc(r.cagr), '大盤', pc(r.ix), 'MDD', pc(r.mdd)); }
}
