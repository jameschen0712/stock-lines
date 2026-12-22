// 官方彙總表沒列到的缺月：用官方其他月份表內的數字補（tools/revenue_gaps.mjs 補抓後仍缺的才用）
//   node tools/revenue_derive.mjs        本月營收＝隔月表的「上月營收」；沒有隔月時＝隔年同月表的「去年當月營收」
//   兩個都有時要一致（差 0.1% 內）才寫；都沒有就不寫。累計只在隔月同年時由「隔月累計−隔月營收」得到，其他欄沒有依據就留空。
//   note 以「［補］」開頭。注意：這是事後表內的數字，可能含重編。
import fs from 'node:fs';
import { loadAll, gaps } from './revenue_gaps.mjs';
import { fromCSV, toCSV, pubDate } from './revenue_lib.mjs';
import { prevYM } from './auto/plan.mjs';
const DIR = 'data/revenue', R = loadAll(DIR), add = [], miss = [], near = (a, b) => Math.abs(a - b) <= Math.max(2, Math.abs(b) * 0.001);
const p2 = (a, b) => b > 0 ? Math.round((a / b - 1) * 1e4) / 100 : '';
for (const g of gaps(R).filter(x => x.real)) for (const ym of [...g.months].reverse()) {
  const M = R.get(g.code), nx = M.get(prevYM(ym, -1)), ny = M.get(`${+ym.slice(0, 4) + 1}${ym.slice(4)}`);
  const a = nx && nx.rev_pm > 0 ? nx.rev_pm : null, b = ny && ny.rev_ly > 0 ? ny.rev_ly : null;
  if (a == null && b == null) { miss.push(`${g.code} ${ym}：沒有其他月份的官方數字`); continue; }
  if (a != null && b != null && !near(a, b)) { miss.push(`${g.code} ${ym}：隔月表 ${a}、隔年表 ${b} 不一致`); continue; }
  const rev = a ?? b, pv = M.get(prevYM(ym)), ly = M.get(`${+ym.slice(0, 4) - 1}${ym.slice(4)}`), cum = nx && typeof nx.cum === 'number' && nx.cum > nx.rev && !ym.endsWith('-12') ? nx.cum - nx.rev : '';
  const rm = pv ? pv.rev : '', rl = ly ? ly.rev : '';
  const row = { code: g.code, ym, mkt: g.after.mkt, rev, rev_pm: rm, rev_ly: rl, mom: rm === '' ? '' : p2(rev, rm), yoy: rl === '' ? '' : p2(rev, rl), cum, cum_ly: '', cum_yoy: '', pub: pubDate(ym), note: `［補］取自${a != null ? '隔月表的上月營收' : '隔年表的去年當月營收'}` };
  M.set(ym, row); add.push(row); }
for (const y of new Set(add.map(r => r.ym.slice(0, 4)))) { const f = `${DIR}/${y}.csv`, old = fs.readFileSync(f, 'utf8'), L = fromCSV(old);
  if (toCSV(L) !== old) throw new Error(f + ' 重寫會改到別的內容，停止');
  fs.writeFileSync(f, toCSV(L.concat(add.filter(r => r.ym.startsWith(y))).sort((p, q) => p.ym < q.ym ? -1 : p.ym > q.ym ? 1 : p.code < q.code ? -1 : 1))); }
const t = `== 用官方其他月份表補（tools/revenue_derive.mjs）\n補到 ${add.length} 個月：\n${add.map(r => `  ${r.code} ${r.ym} ${r.rev} 千元 ${r.note}`).join('\n')}\n補不到 ${miss.length} 個月：\n${miss.map(x => '  ' + x).join('\n')}\n`;
console.log(t); if (add.length) fs.appendFileSync('data/check/revenue_gaps.txt', '\n' + t);
