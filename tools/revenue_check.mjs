// 檢查 data/revenue/ 月營收資料：
//   1. 每年、每月、每個市場幾檔（月份缺、檔數突然掉很多 → 抓取不完整）
//   2. 每檔從第一次出現到最後一次出現之間，有沒有缺月
//   3. 官方欄位自洽：年增率（當月 vs 去年當月）、月增率、累計營收、累計年增率自算 vs 官方
//   4. 跨月一致：「去年當月營收」vs 我們自己一年前那筆「當月營收」（不同 → 事後更正或個別／合併改變）
//   5. 和 web/hist 普通股清單對照：有交易的月份裡，月營收的覆蓋率
// 用法：node tools/revenue_check.mjs [資料夾，預設 data/revenue] [--hist web/hist] [--json 輸出.json]
import fs from 'node:fs';
import path from 'node:path';
import { fromCSV } from './revenue_lib.mjs';

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const dir = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--'))) || 'data/revenue';
const histDir = opt('--hist') || 'web/hist';
const jsonOut = opt('--json');

const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^\d{4}\.csv$/.test(f)).sort() : [];
if (!files.length) { console.log(`${dir} 沒有 YYYY.csv，先跑工作流程「月營收歷史資料（手動）」`); process.exit(0); }

// 往前 k 個月（k 為負就是往後）
const prevYM = (ym, k = 1) => { const [y, m] = ym.split('-').map(Number); const t = y * 12 + (m - 1) - k; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; };
const R = new Map(); // code|ym → row
const byMonth = {}; // ym → {L, O}
for (const f of files) for (const r of fromCSV(fs.readFileSync(path.join(dir, f), 'utf8'))) {
  R.set(r.code + '|' + r.ym, r);
  (byMonth[r.ym] ||= { L: 0, O: 0 })[r.mkt]++;
}
const out = { rows: R.size, files, months: byMonth, issues: {} };
const add = (k, v) => (out.issues[k] ||= []).push(v);
console.log(`讀了 ${files.length} 個檔、${R.size} 列`);

// 1. 每月檔數
const yms = Object.keys(byMonth).sort();
const all = []; for (let ym = yms[0]; ym <= yms.at(-1); ym = prevYM(ym, -1)) all.push(ym);
console.log('\n== 1. 每月檔數（上市 L／上櫃 O）');
for (const ym of all) {
  const c = byMonth[ym] || { L: 0, O: 0 };
  for (const mk of ['L', 'O']) {
    const nb = [prevYM(ym), prevYM(ym, -1)].map(x => byMonth[x]?.[mk]).filter(Boolean);
    const ref = nb.length ? Math.max(...nb) : 0;
    if (!c[mk]) add('月份沒有資料', `${ym} ${mk}`);
    else if (ref && c[mk] < ref * 0.9) add('檔數突然變少', `${ym} ${mk} ${c[mk]}（前後月 ${nb.join('/')}）`);
  }
}
for (const y of [...new Set(all.map(x => x.slice(0, 4)))]) console.log(y, all.filter(x => x.startsWith(y)).map(x => `${x.slice(5)}:${byMonth[x]?.L || 0}/${byMonth[x]?.O || 0}`).join(' '));

// 2. 每檔缺月
const span = {};
for (const r of R.values()) { const s = (span[r.code] ||= { a: r.ym, b: r.ym, n: 0 }); if (r.ym < s.a) s.a = r.ym; if (r.ym > s.b) s.b = r.ym; s.n++; }
let gapStocks = 0, gapMonths = 0;
for (const [code, s] of Object.entries(span)) {
  const miss = []; for (let ym = s.a; ym <= s.b; ym = prevYM(ym, -1)) if (!R.has(code + '|' + ym)) miss.push(ym);
  if (miss.length) { gapStocks++; gapMonths += miss.length; add('中間缺月', `${code} ${miss.length} 個月：${miss.slice(0, 6).join(',')}${miss.length > 6 ? '…' : ''}`); }
}

// 3＆4. 欄位自洽、跨月一致
const pc = (a, b) => (b ? (a / b - 1) * 100 : null);
const stat = {}; const S = y => (stat[y] ||= { n: 0, yoyBad: 0, momBad: 0, cumBad: 0, cumYoyBad: 0, lyCmp: 0, lyDiff: 0, pmCmp: 0, pmDiff: 0, cumSumCmp: 0, cumSumDiff: 0 });
const near = (off, calc) => off === '' || calc == null ? true : Math.abs(+off - calc) <= 0.015 + Math.abs(calc) * 1e-4;
for (const r of R.values()) {
  const s = S(r.ym.slice(0, 4)); s.n++;
  if (!near(r.yoy, pc(r.rev, r.rev_ly))) { s.yoyBad++; if (s.yoyBad <= 3) add('年增率官方≠自算', `${r.code} ${r.ym} 官方 ${r.yoy} 自算 ${pc(r.rev, r.rev_ly)?.toFixed(2)}`); }
  if (!near(r.mom, pc(r.rev, r.rev_pm))) s.momBad++;
  if (!near(r.cum_yoy, pc(r.cum, r.cum_ly))) s.cumYoyBad++;
  if (r.ym.endsWith('-01') && r.cum != null && r.rev != null && r.cum !== r.rev) s.cumBad++;
  // 跨月：去年當月營收 vs 一年前自己的當月營收
  const ly = R.get(r.code + '|' + prevYM(r.ym, 12));
  if (ly && ly.rev != null && r.rev_ly != null) { s.lyCmp++; if (Math.abs(ly.rev - r.rev_ly) > Math.max(1, Math.abs(r.rev_ly) * 0.001)) { s.lyDiff++; if (s.lyDiff <= 3) add('去年當月營收≠一年前公布值', `${r.code} ${r.ym} 表內 ${r.rev_ly} 一年前 ${ly.rev}`); } }
  const pm = R.get(r.code + '|' + prevYM(r.ym));
  if (pm && pm.rev != null && r.rev_pm != null) { s.pmCmp++; if (Math.abs(pm.rev - r.rev_pm) > Math.max(1, Math.abs(r.rev_pm) * 0.001)) s.pmDiff++; }
  // 累計＝今年 1 月到當月加總
  const m = +r.ym.slice(5); let sum = 0, ok = true;
  for (let k = 1; k <= m; k++) { const x = R.get(`${r.code}|${r.ym.slice(0, 4)}-${String(k).padStart(2, '0')}`); if (!x || x.rev == null) { ok = false; break; } sum += x.rev; }
  if (ok && r.cum != null && m > 1) { s.cumSumCmp++; if (Math.abs(sum - r.cum) > Math.max(m, Math.abs(r.cum) * 0.001)) s.cumSumDiff++; }
}
console.log('\n== 3＆4. 欄位自洽（官方百分比 vs 自算，容許 0.015 個百分點）與跨月一致');
console.log('年份  列數  年增≠ 月增≠ 累計年增≠ 1月累計≠當月 | 去年當月≠一年前(比對數) 上月≠上月公布(比對數) 累計≠逐月加總(比對數)');
const pct1 = (a, b) => (b ? (a / b * 100).toFixed(2) + '%' : '-');
for (const [y, s] of Object.entries(stat).sort()) console.log(`${y} ${String(s.n).padStart(6)} ${String(s.yoyBad).padStart(5)} ${String(s.momBad).padStart(5)} ${String(s.cumYoyBad).padStart(8)} ${String(s.cumBad).padStart(8)}     | ${s.lyDiff}/${s.lyCmp}=${pct1(s.lyDiff, s.lyCmp)}  ${s.pmDiff}/${s.pmCmp}=${pct1(s.pmDiff, s.pmCmp)}  ${s.cumSumDiff}/${s.cumSumCmp}=${pct1(s.cumSumDiff, s.cumSumCmp)}`);
out.stat = stat;

// 量級檢查：台積電月營收（千元）應該在 1 億～1 兆之間
const t = [...R.values()].filter(r => r.code === '2330');
if (t.length) { const bad = t.filter(r => !(r.rev > 1e7 && r.rev < 1e9)); console.log(`\n台積電 ${t.length} 個月，量級異常 ${bad.length}（單位應為千元）`); if (bad.length) add('量級異常', bad.slice(0, 3).map(r => `${r.ym}:${r.rev}`).join(' ')); }

// 5. 和 web/hist 普通股對照
if (fs.existsSync(histDir)) {
  console.log(`\n== 5. 和 ${histDir} 普通股（4 位數代號、不含 ETF）對照：該月有交易、而且該月月營收已有資料的月份裡，有幾成找得到`);
  const cov = {}; const missBy = {}; const names = {};
  const have = new Set(Object.keys(byMonth));
  for (const f of fs.readdirSync(histDir)) {
    const code = f.replace(/\.json$/, ''); if (!/^[1-9]\d{3}$/.test(code)) continue;
    const j = JSON.parse(fs.readFileSync(path.join(histDir, f), 'utf8')); names[code] = j.name;
    const traded = new Set((j.d || []).map(d => { const s = String(d).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}`; }));
    for (const ym of traded) {
      if (!have.has(ym)) continue;
      const c = (cov[ym.slice(0, 4)] ||= { need: 0, got: 0 }); c.need++;
      if (R.has(code + '|' + ym)) c.got++; else (missBy[code] ||= []).push(ym);
    }
  }
  for (const [y, c] of Object.entries(cov).sort()) console.log(`${y} 覆蓋 ${c.got}/${c.need} = ${pct1(c.got, c.need)}`);
  const top = Object.entries(missBy).sort((a, b) => b[1].length - a[1].length);
  console.log(`找不到月營收的股票 ${top.length} 檔；缺最多的前 30 檔：`);
  console.log(top.slice(0, 30).map(([c, m]) => `${c}${names[c] || ''}(${m.length})`).join(' '));
  out.coverage = cov; out.missingVsHist = Object.fromEntries(top.map(([c, m]) => [c, { name: names[c], n: m.length, first: m.sort()[0], last: m.at(-1) }]));
} else console.log(`\n（沒有 ${histDir}，略過覆蓋率）`);

console.log('\n== 問題摘要');
for (const [k, v] of Object.entries(out.issues)) console.log(`${k}：${v.length} 件；例：${v.slice(0, 5).join('；')}`);
console.log(`每檔中間缺月：${gapStocks} 檔、共 ${gapMonths} 個月（下市後重新上市、暫停交易、改上市櫃會出現）`);
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(out, null, 1));
