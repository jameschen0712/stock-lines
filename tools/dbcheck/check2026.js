// 資料庫日線／籌碼完整度檢查（唯讀）：node tools/dbcheck/check2026.js [--year 2026] [--official 1|0] [--out data/check]
//   只在 GitHub Actions 跑（.github/workflows/dbcheck.yml）：用 SUPABASE_URL、SUPABASE_SERVICE_KEY 只發 GET，只讀 prices、chips、index_daily、stocks 四張公開行情表
//   不讀任何使用者資料表、不寫資料庫；輸出只有日期、股票代號、檔數。錯誤訊息不印網址和回應內容。
// 比對對象：官方交易日曆（data/patch/calendar.json，之後的月份現抓證交所 FMTQIK／櫃買 inx）；
//   --official 1 時每個交易日再抓證交所 MI_INDEX、櫃買 dailyQuotes，用和每日更新一樣的規則（普通股＋ETF、當天有成交）逐檔比
'use strict';
const fs = require('fs'), path = require('path');
const L = require('../patch/lib');
const ROOT = path.resolve(__dirname, '../..'), TABLES = new Set(['prices', 'chips', 'index_daily', 'stocks']);
const MK = ['TWSE', 'TPEx'], NM = { TWSE: '上市', TPEx: '上櫃' };
const median = a => { const b = [...a].sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0; };
const common = c => /^[1-9]\d{3}$/.test(c);

// ---------- 比對（純函式，測試 tools/dbcheck/test_check.js） ----------
// cal {TWSE:[日],TPEx:[日]}；db {日:Set代號}；chips {日:Map 代號→[有法人,有融資券]}；mkt {代號:市場}；idx Set 日；official {日:{TWSE:Set|null,TPEx:Set|null}}
function compare({ cal, db, chips, mkt, idx, official = {} }) {
  const all = [...new Set([...cal.TWSE, ...cal.TPEx])].sort(), inCal = new Set(all), R = { days: [], missDays: { TWSE: [], TPEx: [] }, lowDays: [], extraDays: [], missIndex: [], missStocks: {}, extraStocks: {}, gaps: {}, chipsMissDays: { TWSE: [], TPEx: [] }, chipsLow: [], officialDays: 0, officialFail: [] };
  const cnt = {}, cc = {};
  for (const d of all) { cnt[d] = { TWSE: 0, TPEx: 0, 不明: 0 }; for (const c of db[d] || []) cnt[d][mkt[c] || '不明']++;
    cc[d] = { TWSE: [0, 0], TPEx: [0, 0] }; for (const [c, [a, b]] of chips[d] || []) { const m = cc[d][mkt[c]]; if (m) { m[0] += a; m[1] += b; } } }
  const med = {}, cmed = {}; for (const m of MK) { med[m] = median(all.map(d => cnt[d][m]).filter(Boolean)); cmed[m] = [0, 1].map(i => median(all.map(d => cc[d][m][i]).filter(Boolean))); }
  for (const d of all) { R.days.push([d, cnt[d].TWSE, cnt[d].TPEx, cc[d].TWSE[0], cc[d].TWSE[1], cc[d].TPEx[0], cc[d].TPEx[1]]); if (!idx.has(d)) R.missIndex.push(d);
    for (const m of MK) { if (!cal[m].includes(d)) continue; const n = cnt[d][m];
      if (!n) R.missDays[m].push(d); else if (n < med[m] * 0.9) R.lowDays.push([d, m, n, med[m]]);
      const [a, b] = cc[d][m]; if (!a && !b) R.chipsMissDays[m].push(d); else ['法人', '融資融券'].forEach((k, i) => { if ([a, b][i] < cmed[m][i] * 0.9) R.chipsLow.push([d, m, k, [a, b][i], cmed[m][i]]); });
      const o = official[d]; if (o) { if (!o[m]) R.officialFail.push(`${d} ${m}`); else { for (const c of o[m]) if (!(db[d] && db[d].has(c))) (R.missStocks[c] ||= []).push(d); } } }
    const o = official[d]; if (o && o.TWSE && o.TPEx) { R.officialDays++; for (const c of db[d] || []) if (!o.TWSE.has(c) && !o.TPEx.has(c)) (R.extraStocks[c] ||= []).push(d); } }
  R.extraDays = Object.keys(db).filter(d => !inCal.has(d) && db[d].size).sort();
  // 中間空白：第一次到最後一次出現之間、那天市場有資料但這檔沒有（可能只是沒成交或暫停交易，要看官方比對）
  const seen = {}; all.forEach((d, i) => { for (const c of db[d] || []) (seen[c] ||= []).push(i); });
  for (const [c, a] of Object.entries(seen)) { const S = new Set(a), m = mkt[c] || 'TWSE', g = []; for (let i = a[0]; i <= a[a.length - 1]; i++) if (!S.has(i) && cnt[all[i]][m]) g.push(all[i]); if (g.length) R.gaps[c] = g; }
  return { ...R, med, cmed };
}
const ranges = (ds, cal) => { const o = []; for (const d of ds) { const l = o[o.length - 1], i = cal.indexOf(d); if (l && l[2] === i - 1) { l[1] = d; l[2] = i; } else o.push([d, d, i]); } return o.map(([a, b]) => (a === b ? a : `${a}～${b}`)).join('、') || '沒有'; };
function text(R, cal, info) {
  const all = R.days.map(x => x[0]), T = [], p = x => T.push(x); p(`資料庫 ${info.year} 年日線檢查（唯讀，${info.at}）：官方交易日 上市 ${cal.TWSE.length} 天、上櫃 ${cal.TPEx.length} 天，${all[0]}～${all[all.length - 1]}`);
  p('\n== 結論'); for (const m of MK) { p(`${NM[m]}日線缺整天：${R.missDays[m].length} 天：${ranges(R.missDays[m], all)}`); } p(`日線檔數偏少（低於中位數 90%）：${R.lowDays.map(x => `${x[0]} ${NM[x[1]]} ${x[2]}（中位數 ${x[3]}）`).join('、') || '沒有'}`);
  p(`加權指數缺：${ranges(R.missIndex, all)}`); p(`資料庫有、官方不是交易日：${R.extraDays.join('、') || '沒有'}`);
  for (const m of MK) p(`${NM[m]}籌碼缺整天：${R.chipsMissDays[m].length} 天：${ranges(R.chipsMissDays[m], all)}`); p(`籌碼偏少（低於中位數 90%）：${R.chipsLow.map(x => `${x[0]} ${NM[x[1]]}${x[2]} ${x[3]}（中位數 ${x[4]}）`).join('、') || '沒有'}`);
  const whole = new Set([...R.missDays.TWSE, ...R.missDays.TPEx]), top = o => Object.entries(o).map(([c, ds]) => [c, ds.filter(d => !whole.has(d))]).filter(x => x[1].length).sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1));
  if (info.official) { const a = top(R.missStocks), b = top(R.extraStocks); p(`\n== 缺哪些股票（和官方當天行情逐檔比，${R.officialDays} 天兩個市場都比到；不含整天缺的日子）：${a.length} 檔、共 ${a.reduce((s, x) => s + x[1].length, 0)} 筆`); for (const [c, ds] of a) p(`${c}（${ds.length} 天）${ranges(ds, all)}`);
    p(`資料庫有、官方當天沒有：${b.length} 檔${b.slice(0, 50).map(([c, ds]) => ` ${c}(${ds.length})`).join('')}`); if (R.officialFail.length) p(`官方行情沒抓到、沒比到的日子：${R.officialFail.join('、')}`); }
  const g = top(R.gaps).filter(([c]) => common(c)); p(`\n== 普通股中間有空白（可能是當天沒成交或暫停交易${info.official ? '，以上面的官方比對為準' : '，要確認請用 official=true 重跑'}）：${g.length} 檔；最多的 40 檔：${g.slice(0, 40).map(([c, ds]) => `${c}(${ds.length})`).join(' ')}`);
  p('\n== 每天檔數：日期 上市 上櫃｜籌碼 上市法人 上市資券 上櫃法人 上櫃資券'); for (const x of R.days) p(`${x[0]} ${x[1]} ${x[2]}｜${x.slice(3).join(' ')}`); return T.join('\n') + '\n';
}
module.exports = { compare, text, ranges };
if (require.main !== module) return;

// ---------- 讀資料庫（只有 GET） ----------
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const YEAR = arg('year', '2026'), OFFICIAL = arg('official', '1') !== '0', OUT = arg('out', path.join(ROOT, 'data/check'));
const U = process.env.SUPABASE_URL, K = process.env.SUPABASE_SERVICE_KEY; if (!U || !K || !/^\d{4}$/.test(YEAR)) { console.error('缺少 SUPABASE_URL／SUPABASE_SERVICE_KEY，或年份不對'); process.exit(2); }
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10), sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(table, q) { if (!TABLES.has(table)) throw new Error('不允許的資料表'); let last = '';
  for (let a = 1; a <= 4; a++) { try { const r = await fetch(`${U}/rest/v1/${table}?${q}`, { method: 'GET', headers: { apikey: K, Authorization: `Bearer ${K}` }, signal: AbortSignal.timeout(60000) }); if (r.ok) return await r.json(); last = 'HTTP ' + r.status; } catch (e) { last = '連線失敗'; } await sleep(2000 * a); }
  throw new Error(`讀 ${table} 失敗：${last}`); }
async function pages(table, q) { const out = []; for (;;) { const r = await get(table, `${q}&limit=1000&offset=${out.length}`); if (!r.length) return out; out.push(...r); if (r.length < 1000) return out; } }
(async () => {
  // 官方交易日：日曆檔到哪裡，之後的月份現抓；只比到昨天（今天的還在更新）
  const C = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/patch/calendar.json'), 'utf8')), cal = {}, end = `${YEAR}-12-31` < today ? `${YEAR}-12-31` : L.addDays(today, -1);
  for (const [m, k] of [['TWSE', 'twse'], ['TPEx', 'tpex']]) { const ds = new Set(Object.keys(C[k])), last = [...ds].sort().pop();
    if (last < end) for (const ym of L.months(last > `${YEAR}-01` ? last.slice(0, 7) : `${YEAR}-01`, end.slice(0, 7))) { const { j } = await L.getJSON(k === 'twse' ? L.twseURL('afterTrading/FMTQIK', { date: ym.replace('-', '') + '01' }) : L.tpexURL('indexInfo/inx', { date: ym.replace('-', '/') + '/01' })); (k === 'twse' ? (L.twseOK(j) ? L.parseFmtqik(j) : []) : L.parseTpexInx(j)).forEach(r => ds.add(r.d)); }
    cal[m] = [...ds].filter(d => d.startsWith(YEAR) && d <= end).sort(); }
  console.log(`官方交易日 上市 ${cal.TWSE.length}、上櫃 ${cal.TPEx.length}（到 ${end}）`);
  const mkt = {}; for (const r of await pages('stocks', 'select=code,market&order=code')) mkt[r.code] = r.market;
  const idx = new Set((await pages('index_daily', `select=d&d=gte.${YEAR}-01-01&d=lte.${end}&order=d`)).map(r => r.d)), db = {}, chips = {};
  const wk = []; for (let d = `${YEAR}-01-01`; d <= end; d = L.addDays(d, 1)) if (L.dow(d) % 6 || cal.TWSE.includes(d) || cal.TPEx.includes(d)) wk.push(d); // 平日全查，才看得到「不該有的日子」
  let i = 0; await Promise.all([0, 1, 2].map(async () => { while (i < wk.length) { const d = wk[i++]; db[d] = new Set((await pages('prices', `select=code&d=eq.${d}&order=code`)).map(r => r.code));
    if (cal.TWSE.includes(d) || cal.TPEx.includes(d)) chips[d] = new Map((await pages('chips', `select=code,fi,mb&d=eq.${d}&order=code`)).map(r => [r.code, [r.fi == null ? 0 : 1, r.mb == null ? 0 : 1]])); } }));
  console.log(`資料庫讀完：${Object.values(db).reduce((s, x) => s + x.size, 0)} 筆日線、${Object.values(chips).reduce((s, x) => s + x.size, 0)} 筆籌碼`);
  const official = {}, okP = p => p.c > 0 && p.o > 0 && p.h > 0 && p.l > 0; // 和 updater/sources.js day() 同一套篩選
  if (OFFICIAL) { for (const d of new Set([...cal.TWSE, ...cal.TPEx])) official[d] = { TWSE: null, TPEx: null };
    const T0 = Date.now(), one = async (m, f) => { for (const d of cal[m]) { if (Date.now() - T0 > 100 * 60e3) return; try { const s = new Set((await f(d)).filter(okP).map(p => p.code)); if (s.size > 100) official[d][m] = s; } catch (e) { console.log(`官方 ${d} ${NM[m]} 沒抓到`); } } };
    await Promise.all([one('TWSE', async d => L.parseTwseMiIndex((await L.getJSON(L.twseURL('afterTrading/MI_INDEX', { date: L.ymd8(d), type: 'ALLBUT0999' }))).j).prices), one('TPEx', async d => L.parseTpexQuotes((await L.getJSON(L.tpexURL('afterTrading/dailyQuotes', { date: L.slash(d) }))).j))]); }
  const R = compare({ cal, db, chips, mkt, idx, official }), t = text(R, cal, { year: YEAR, at: today, official: OFFICIAL });
  fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, `db${YEAR}.txt`), t); fs.writeFileSync(path.join(OUT, `db${YEAR}.json`), JSON.stringify({ year: YEAR, at: today, official: OFFICIAL, missDays: R.missDays, lowDays: R.lowDays, missIndex: R.missIndex, extraDays: R.extraDays, missStocks: R.missStocks, chipsMissDays: R.chipsMissDays, chipsLow: R.chipsLow, officialFail: R.officialFail, days: R.days }) + '\n'); console.log(t);
})().catch(e => { console.error('檢查中斷：' + String(e.message).split(U).join('***').split(K).join('***')); process.exit(1); });
