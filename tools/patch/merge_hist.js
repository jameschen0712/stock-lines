// 把 data/patch 的官方補資料併進靜態歷史檔 web/hist（格式和 updater/history.js 的 archive() 相同）
//   1. days.jsonl：缺漏日（8 個週六補班日、上櫃 2017-02-22、2019-04-29）全市場日行情 → 各檔 <代號>.json；那天原本有的資料以官方為準覆蓋
//      加權指數 _t00.json 補上缺的日子
//   2. newstocks.jsonl：新股上市日到 2025-12-31 的前段 → 沒有檔案的新建、有的只補缺的日子；名稱補進 _names.json；受影響月份重建月檔 m/
// 只加資料、不刪資料；重跑結果相同。用法：node tools/patch/merge_hist.js [web/hist] [data/patch]
const fs = require('fs'), path = require('path');
const DIR = process.argv[2] || path.join(__dirname, '..', '..', 'web', 'hist'), P = process.argv[3] || path.join(__dirname, '..', '..', 'data', 'patch');
const r2 = v => v === null || v === undefined || !Number.isFinite(+v) ? null : Math.round(+v * 100) / 100;
const ymd = d => +d.replace(/-/g, '').slice(2), back = x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
const keep = code => /^[1-9]\d{3}$/.test(code) || /^00\d{2,4}[A-Z]?$/.test(code);
const jl = f => fs.readFileSync(path.join(P, f), 'utf8').split('\n').filter(Boolean).map(JSON.parse);
const { monthFiles } = require('../../updater/history.js');
const until = JSON.parse(fs.readFileSync(path.join(DIR, '_meta.json'), 'utf8')).until;

const add = {}; // 代號 → { 日期: [o,h,l,c,v,ref, 覆蓋?] }
const st = { days: {}, newstocks: {}, replaced: 0, changed: 0, added: 0, created: [] };
const names = JSON.parse(fs.readFileSync(path.join(DIR, '_names.json'), 'utf8'));
for (const d of jl('days.jsonl')) { if (!d.p || !d.p.length || d.d > until) continue; let n = 0;
  for (const [code, o, h, l, c, v, ref] of d.p) { if (!keep(code) || !(c > 0)) continue; (add[code] = add[code] || {})[d.d] = [r2(o), r2(h), r2(l), r2(c), Math.round(+v || 0), ref == null ? null : r2(ref), true]; n++; }
  st.days[d.d] = n; }
const NEW = {};
for (const x of jl('newstocks.jsonl')) { NEW[x.code] = x; let n = 0;
  for (const [d, o, h, l, c, v, ref] of x.p) { if (d > until || !(c > 0)) continue; const m = add[x.code] = add[x.code] || {}; if (m[d]) continue; m[d] = [r2(o), r2(h), r2(l), r2(c), Math.round(+v || 0), ref == null ? null : r2(ref), false]; n++; }
  st.newstocks[x.code] = n; if (!names[x.code]) names[x.code] = [x.name, x.market]; }

const S = {}; const months = new Set(); // 月檔要重建的月份（只有 2023-06 以後有月檔）
for (const [code, m] of Object.entries(add)) {
  const f = path.join(DIR, `${code}.json`); const exists = fs.existsSync(f);
  if (!exists && !NEW[code]) continue; // 缺漏日裡、但沒有歷史檔的代號（2025 前就下市、或只有零星幾天）不新建
  const j = exists ? JSON.parse(fs.readFileSync(f, 'utf8')) : { code, name: NEW[code].name, market: NEW[code].market, d: [], o: [], h: [], l: [], c: [], v: [], r: [] };
  if (!exists) st.created.push(code);
  const M = new Map(j.d.map((d, i) => [d, [j.o[i], j.h[i], j.l[i], j.c[i], j.v[i], j.r[i]]]));
  for (const [d, row] of Object.entries(m)) { const k = ymd(d), old = M.get(k), nv = row.slice(0, 6);
    if (old && !row[6]) continue; // 新股前段只補缺的
    if (old) { st.replaced++; if (JSON.stringify(old) !== JSON.stringify(nv)) st.changed++; } else st.added++;
    M.set(k, nv); if (d >= '2023-06') months.add(d.slice(0, 7)); }
  const ds = [...M.keys()].sort((a, b) => a - b); const o = { ...j, d: ds, o: [], h: [], l: [], c: [], v: [], r: [] };
  for (const k of ds) { const [a, b, c2, e, v, ref] = M.get(k); o.o.push(a); o.h.push(b); o.l.push(c2); o.c.push(e); o.v.push(v); o.r.push(ref); }
  fs.writeFileSync(f, JSON.stringify(o));
}
// 月檔：受影響月份用所有檔案重建
if (months.size) { for (const fn of fs.readdirSync(DIR)) { if (!/^[0-9A-Za-z]+\.json$/.test(fn) || fn.startsWith('_')) continue; const j = JSON.parse(fs.readFileSync(path.join(DIR, fn), 'utf8'));
    j.d.forEach((d, i) => { const dd = back(d); if (months.has(dd.slice(0, 7))) ((S[j.code] = S[j.code] || {})[dd] = [j.o[i], j.h[i], j.l[i], j.c[i], j.v[i]]); }); }
  monthFiles(DIR, S, months); }
// 加權指數
const t = JSON.parse(fs.readFileSync(path.join(DIR, '_t00.json'), 'utf8')); const T = new Map(t.d.map((d, i) => [d, t.c[i]])); const ixAdd = [];
for (const d of jl('days.jsonl')) if (d.ix > 0 && d.d <= until && !T.has(ymd(d.d))) { T.set(ymd(d.d), d.ix); ixAdd.push(d.d); }
const td = [...T.keys()].sort((a, b) => a - b); fs.writeFileSync(path.join(DIR, '_t00.json'), JSON.stringify({ ...t, d: td, c: td.map(d => T.get(d)) }));
fs.writeFileSync(path.join(DIR, '_names.json'), JSON.stringify(names));
console.log(JSON.stringify({ ...st, months: [...months], ixAdd }));
