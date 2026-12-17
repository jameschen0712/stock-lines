// 檢查 data/fund 完整度：node tools/fund/check.mjs [data/fund] [--from 2014] [--to 今年]
// 有「✗」就是要補抓的（結尾會列出建議重跑的 workflow 參數），結束碼：0＝沒有錯誤、1＝有錯誤。
// 台積電已知值（官方年度財報公布的全年基本每股盈餘）：2022 年 39.20 元、2023 年 32.34 元；2014-07-14 除息現金 3 元。
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';

const argv = process.argv.slice(2);
const DIR = argv.find(a => !a.startsWith('--') && !/^\d{4}$/.test(a)) || 'data/fund';
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const Y0 = +opt('from', 2014), Y1 = +opt('to', +today.slice(0, 4));
const errs = [], warns = []; const redo = { valuation: new Set(), financials: new Set(), dividends: new Set() };
const bad = (part, y, msg) => { errs.push(`✗ ${part} ${y}：${msg}`); redo[part]?.add(y); };
const read = (part, y) => { const f = path.join(DIR, part, `${y}.csv.gz`); return fs.existsSync(f) ? L.fromCSV(L.gunz(fs.readFileSync(f))) : null; };
const status = (part, y) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, part, `${y}.status.json`), 'utf8')); } catch { return null; } };
const N = v => (v === '' || v == null ? null : +v);
const kb = f => { try { return Math.round(fs.statSync(f).size / 1024); } catch { return 0; } };

console.log(`== 本益比／殖利率／淨值比（每月最後交易日） ${Y0}～${Y1}`);
for (let y = Y0; y <= Y1; y++) {
  const rows = read('valuation', y); const st = status('valuation', y);
  if (!rows) { bad('valuation', y, '沒有檔案'); continue; }
  const by = {}; for (const r of rows) { const k = r.d.slice(0, 7) + ' ' + r.mkt; (by[k] ||= { d: r.d, n: 0, pe: 0 }); by[k].n++; if (r.pe !== '') by[k].pe++; }
  const miss = [];
  for (let m = 1; m <= 12; m++) { const ym = `${y}-${L.pad(m)}`; if (L.monthEnd(ym) >= today) continue; for (const mk of ['L', 'O']) { const x = by[`${ym} ${mk}`]; if (!x) miss.push(`${ym} ${mk}`); else if (x.n < (mk === 'L' ? 700 : 500)) miss.push(`${ym} ${mk} 只有 ${x.n} 檔`); } }
  const nL = Object.entries(by).filter(([k]) => k.endsWith('L')).map(([, v]) => v.n), nO = Object.entries(by).filter(([k]) => k.endsWith('O')).map(([, v]) => v.n);
  const rg = a => (a.length ? `${Math.min(...a)}～${Math.max(...a)}` : '0');
  console.log(`${y}：${rows.length} 列，上市每月 ${rg(nL)} 檔、上櫃 ${rg(nO)} 檔，${kb(path.join(DIR, 'valuation', `${y}.csv.gz`))} KB`);
  if (miss.length) bad('valuation', y, '缺 ' + miss.join('、'));
  if (st && (st.failed.length || st.todo.length)) warns.push(`valuation ${y}：失敗 ${st.failed.length}、未完成 ${st.todo.length}`);
  const odd = rows.filter(r => (N(r.pe) != null && (N(r.pe) <= 0 || N(r.pe) > 5000)) || (N(r.pb) != null && (N(r.pb) < 0 || N(r.pb) > 500)) || (N(r.yld) != null && (N(r.yld) < 0 || N(r.yld) > 100)));
  if (odd.length > rows.length * 0.001) warns.push(`valuation ${y}：${odd.length} 列數值超出合理範圍（例 ${JSON.stringify(odd[0])}）`);
}

console.log(`\n== 季報（一般產業 fmt=gen） ${Y0}～${Y1}`);
for (let y = Y0; y <= Y1; y++) {
  const rows = read('financials', y); const st = status('financials', y);
  if (!rows) { if (L.availOf(y, 1) <= today) bad('financials', y, '沒有檔案'); continue; }
  const line = [];
  for (let q = 1; q <= 4; q++) {
    if (L.availOf(y, q) > today) continue;
    for (const mk of ['L', 'O']) {
      const rs = rows.filter(r => +r.q === q && r.mkt === mk); const g = rs.filter(r => r.fmt === 'gen');
      const pct = f => (g.length ? Math.round(g.filter(r => r[f] !== '').length / g.length * 100) : 0);
      line.push(`Q${q}${mk} ${g.length}/${rs.length}`);
      if (g.length < (mk === 'L' ? 600 : 450)) bad('financials', y, `Q${q} ${mk} 一般產業只有 ${g.length} 家`);
      for (const f of ['rev', 'gross', 'net', 'eps', 'assets', 'liab', 'equity']) if (g.length && pct(f) < 90) bad('financials', y, `Q${q} ${mk} 欄位 ${f} 只有 ${pct(f)}% 有值（欄名可能變了，看 status.json 的 headGen／headBS）`);
      const neg = g.filter(r => N(r.assets) != null && N(r.liab) != null && N(r.liab) > N(r.assets) * 3).length; if (neg) warns.push(`financials ${y}Q${q} ${mk}：${neg} 家負債 > 3 倍資產`);
    }
  }
  console.log(`${y}：${rows.length} 列（一般產業/全部）${line.join('  ')}`);
  if (st && (st.failed.length || st.todo.length)) bad('financials', y, `失敗 ${st.failed.length}、未完成 ${st.todo.length}：${[...st.failed, ...st.todo].slice(0, 3).join('；')}`);
}
// 台積電已知全年 EPS
for (const [y, v] of [[2022, 39.2], [2023, 32.34]]) {
  if (y < Y0 || y > Y1) continue;
  if (!read('financials', y)) continue; // 沒有檔案前面已經報過
  const r = read('financials', y).find(x => x.code === '2330' && +x.q === 4);
  if (!r) bad('financials', y, `找不到 2330 Q4`); else if (Math.abs(N(r.eps) - v) > 0.011) bad('financials', y, `2330 全年 EPS ${r.eps}，應該是 ${v}`); else console.log(`✓ 2330 ${y} 全年 EPS ${r.eps}（應為 ${v}）`);
}

console.log(`\n== 除權息（股利） ${Y0}～${Y1}`);
for (let y = Y0; y <= Y1; y++) {
  const rows = read('dividends', y); const st = status('dividends', y);
  if (!rows) { bad('dividends', y, '沒有檔案'); continue; }
  const L_ = rows.filter(r => r.mkt === 'L'), O_ = rows.filter(r => r.mkt === 'O'); const unk = rows.filter(r => r.cash === '');
  console.log(`${y}：上市 ${L_.length} 筆、上櫃 ${O_.length} 筆，現金不明 ${unk.length}`);
  if (L_.length < 300 || O_.length < 250) bad('dividends', y, `筆數太少（上市 ${L_.length}、上櫃 ${O_.length}）`);
  if (unk.length) bad('dividends', y, `${unk.length} 筆「權息」還沒查到現金（例 ${unk.slice(0, 3).map(r => r.code + ' ' + r.exd).join('、')}）`);
  if (st && st.failed.length) bad('dividends', y, `失敗 ${st.failed.length}：${st.failed.slice(0, 3).join('；')}`);
}
if (Y0 <= 2014 && Y1 >= 2014 && read('dividends', 2014)) { const r = (read('dividends', 2014) || []).find(x => x.code === '2330' && x.exd === '2014-07-14'); if (!r || Math.abs(N(r.cash) - 3) > 0.01) bad('dividends', 2014, `2330 2014-07-14 現金股利 ${r && r.cash}，應約 3 元`); else console.log(`✓ 2330 2014-07-14 現金股利 ${r.cash}（實際 3 元）`); }

const fm = path.join(DIR, 'metrics.csv.gz');
if (fs.existsSync(fm)) { const m = L.fromCSV(L.gunz(fs.readFileSync(fm))); const t = m.filter(r => r.roe_ttm !== ''); console.log(`\n== metrics：${m.length} 列，有 ROE(TTM) ${t.length} 列，${kb(fm)} KB；dividends_by_year ${kb(path.join(DIR, 'dividends_by_year.csv.gz'))} KB`); }
else warns.push('還沒有 metrics.csv.gz（跑 node tools/fund/build.mjs）');

console.log('\n== 結果');
warns.forEach(w => console.log('！' + w));
errs.forEach(e => console.log(e));
const seg = s => { const a = [...s].sort(); if (!a.length) return ''; const out = []; let st = a[0], pv = a[0]; for (const y of a.slice(1)) { if (y === pv + 1) { pv = y; continue; } out.push(`${st}-${pv}`); st = pv = y; } out.push(`${st}-${pv}`); return out.join(','); };
for (const [p, s] of Object.entries(redo)) if (s.size) console.log(`→ 建議重跑：part=${p}  years=${seg(s)}`);
console.log(errs.length ? `有 ${errs.length} 個問題` : '全部完整 ✓');
process.exit(errs.length ? 1 : 0);
