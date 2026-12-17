// 歷史行情改放靜態檔（資料庫免費方案只有 500 MB）
//   node updater/history.js fetch 2015-01-01 2015-12-31 out.jsonl   從證交所／櫃買抓每天全部股票
//   node updater/history.js dbexport 2023-01-01 2025-12-31 out.jsonl 從資料庫匯出
//   node updater/history.js build web/hist part1.jsonl part2.jsonl … 合併成一檔一個檔案
// 每行一天：{ d, ix, p: [[code,o,h,l,c,v,ref], …], n: {code:[name,market]} }
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fmt = d => d.toISOString().slice(0, 10);
const r2 = v => Number.isFinite(+v) && v !== null ? Math.round(+v * 100) / 100 : null;

async function fetchRange(from, to, out) {
  const { day } = require('./sources');
  const done = new Set(); if (fs.existsSync(out)) for (const l of fs.readFileSync(out, 'utf8').split('\n')) if (l) done.add(JSON.parse(l).d);
  const fails = [];
  const one = async d => {
    const x = await day(d); if (!x) { console.log(d, '非交易日'); return; }
    const n = {}; x.stocks.forEach(s => n[s.code] = [s.name, s.market]);
    fs.appendFileSync(out, JSON.stringify({ d, ix: x.index && x.index.c, p: x.prices.map(p => [p.code, r2(p.o), r2(p.h), r2(p.l), r2(p.c), p.v, p.ref == null ? null : r2(p.ref)]), n, tpex: x.tpexOk }) + '\n');
    console.log(d, x.prices.length, x.tpexOk ? '' : '（上櫃失敗）');
    if (!x.tpexOk) fails.push(d);
  };
  for (let t = Date.parse(from); t <= Date.parse(to); t += 864e5) {
    const d = fmt(new Date(t)); if ([0, 6].includes(new Date(t).getUTCDay()) || done.has(d)) continue;
    try { await one(d); } catch (e) { console.error(d, '失敗', e.message); fails.push(d); }
    await sleep(2500);
  }
  console.log('失敗或上櫃缺的日子', fails.length, fails.join(' '));
}

async function dbExport(from, to, out) {
  const db = require('./db');
  const days = (await db.select(`index_daily?select=d,c&d=gte.${from}&d=lte.${to}&order=d&limit=5000`));
  const st = []; for (let f = 0; ; f += 1000) { const r = await db.select(`stocks?select=code,name,market&order=code&offset=${f}&limit=1000`); st.push(...r); if (r.length < 1000) break; }
  const n = Object.fromEntries(st.map(s => [s.code, [s.name, s.market]]));
  fs.writeFileSync(out, '');
  for (const { d, c } of days) {
    const p = []; for (let f = 0; ; f += 1000) { const r = await db.select(`prices?select=code,o,h,l,c,v,ref&d=eq.${d}&order=code&offset=${f}&limit=1000`); p.push(...r); if (r.length < 1000) break; }
    fs.appendFileSync(out, JSON.stringify({ d, ix: +c, p: p.map(x => [x.code, r2(x.o), r2(x.h), r2(x.l), r2(x.c), +x.v || 0, x.ref == null ? null : r2(x.ref)]), n }) + '\n');
    console.log(d, p.length);
  }
}

async function chipsExport(from, to, out) {
  const db = require('./db'); const days = await db.select(`index_daily?select=d&d=gte.${from}&d=lte.${to}&order=d&limit=5000`); fs.writeFileSync(out, '');
  for (const { d } of days) { const p = []; for (let f = 0; ; f += 1000) { const r = await db.select(`chips?select=code,fi,it,dl,mb,sb&d=eq.${d}&order=code&offset=${f}&limit=1000`); p.push(...r); if (r.length < 1000) break; }
    fs.appendFileSync(out, JSON.stringify({ d, p: p.map(x => [x.code, x.fi, x.it, x.dl, x.mb, x.sb]) }) + '\n'); console.log(d, p.length); }
}
// 每月一個檔：全部股票當月的開高低收量（歷史練習一次要看很多檔、短期間時用）
function monthFiles(dir, S, only) {
  const M = {}; for (const [code, m] of Object.entries(S)) for (const [d, v] of Object.entries(m)) { const ym = d.slice(0, 7); if (only && !only.has(ym)) continue; ((M[ym] = M[ym] || {})[code] = M[ym][code] || {})[d] = v.slice(0, 5); }
  fs.mkdirSync(`${dir}/m`, { recursive: true });
  for (const [ym, cs] of Object.entries(M)) { const days = [...new Set(Object.values(cs).flatMap(x => Object.keys(x)))].sort();
    const o = { d: days.map(d => +d.slice(8)), s: {} }; for (const [code, m] of Object.entries(cs)) o.s[code] = days.map(d => m[d] || 0); fs.writeFileSync(`${dir}/m/${ym}.json`, JSON.stringify(o)); }
}
// 把資料庫裡 (until, to] 的行情併進靜態檔（每檔檔案、月檔、指數）
async function archive(dir, to) {
  const meta = JSON.parse(fs.readFileSync(`${dir}/_meta.json`, 'utf8')); if (meta.until >= to) { console.log('靜態檔已經到', meta.until); return false; }
  const nd = new Date(Date.parse(meta.until) + 864e5).toISOString().slice(0, 10); const tmp = '/tmp/arch.jsonl'; await dbExport(nd, to, tmp);
  const ymd = d => +d.replace(/-/g, '').slice(2), back = x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
  const add = {}, IX = {}, N = {}; const months = new Set();
  for (const l of fs.readFileSync(tmp, 'utf8').split('\n')) { if (!l) continue; const x = JSON.parse(l); if (x.ix) IX[x.d] = x.ix; Object.assign(N, x.n || {}); months.add(x.d.slice(0, 7));
    for (const [code, o, h, lo, c, v, ref] of x.p) (add[code] = add[code] || {})[x.d] = [o, h, lo, c, v, ref]; }
  for (const [code, m] of Object.entries(add)) { const f = `${dir}/${code}.json`; const j = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { code, name: (N[code] || [])[0] || '', market: (N[code] || [])[1] || '', d: [], o: [], h: [], l: [], c: [], v: [], r: [] };
    const have = new Set(j.d); for (const d of Object.keys(m).sort()) { if (have.has(ymd(d))) continue; const [o, h, lo, c, v, ref] = m[d]; j.d.push(ymd(d)); j.o.push(o); j.h.push(h); j.l.push(lo); j.c.push(c); j.v.push(v); j.r.push(ref); }
    fs.writeFileSync(f, JSON.stringify(j)); }
  // 月檔：受影響的月份用「舊月檔＋新資料」重建
  const S = {}; for (const ym of months) { const f = `${dir}/m/${ym}.json`; if (fs.existsSync(f)) { const o = JSON.parse(fs.readFileSync(f, 'utf8')); for (const [code, arr] of Object.entries(o.s)) arr.forEach((v, k) => { if (v) ((S[code] = S[code] || {})[`${ym}-${String(o.d[k]).padStart(2, '0')}`] = v); }); } }
  for (const [code, m] of Object.entries(add)) for (const [d, v] of Object.entries(m)) (S[code] = S[code] || {})[d] = v;
  monthFiles(dir, S, months);
  const t = JSON.parse(fs.readFileSync(`${dir}/_t00.json`, 'utf8')); const th = new Set(t.d); for (const d of Object.keys(IX).sort()) if (!th.has(ymd(d))) { t.d.push(ymd(d)); t.c.push(IX[d]); } fs.writeFileSync(`${dir}/_t00.json`, JSON.stringify(t));
  const names = JSON.parse(fs.readFileSync(`${dir}/_names.json`, 'utf8')); Object.assign(names, N); fs.writeFileSync(`${dir}/_names.json`, JSON.stringify(names));
  fs.writeFileSync(`${dir}/_meta.json`, JSON.stringify({ until: back(t.d.filter(x => x <= ymd(to)).at(-1)) }));
  console.log('靜態檔延伸到', to, '新增', Object.keys(add).length, '檔'); return true;
}
// 確認網站上的靜態檔已經更新到 to，再刪掉資料庫裡 d < cutoff 的行情（一次一個月，避免逾時）
async function prune(site, cutoff) {
  for (let k = 0; k < 40; k++) { const m = await fetch(`${site}/hist/_meta.json?t=${Date.now()}`).then(r => r.json()).catch(() => ({})); if (m.until >= cutoff && (m.chUntil || '') >= cutoff) { console.log('網站靜態檔到', m.until); break; } if (k === 39) throw new Error('網站靜態檔還沒更新，先不刪'); await sleep(30000); }
  const db = require('./db'); const first = (await db.select('prices?select=d&order=d&limit=1'))[0]; if (!first || first.d >= cutoff) { console.log('資料庫沒有要刪的'); return; }
  for (let t = Date.parse(first.d.slice(0, 7) + '-01'); ; ) { const a = new Date(t).toISOString().slice(0, 10); const nx = new Date(t); nx.setUTCMonth(nx.getUTCMonth() + 1); t = nx.getTime(); const b = new Date(t).toISOString().slice(0, 10); const end = b < cutoff ? b : cutoff;
    await db.del(`prices?d=gte.${a}&d=lt.${end}`); await db.del(`chips?d=gte.${a}&d=lt.${end}`); console.log('刪除', a, '～', end); if (end >= cutoff) break; }
}
// 籌碼靜態檔：hist/ch/<代號>.json {d:[yymmdd], v:[[外,投,自,融資,融券]]}；hist/cm/<年-月>.json {d:[日], s:{代號:[[…]|0]}}
function chipsWrite(dir, S, fresh) {
  const ymd = d => +d.replace(/-/g, '').slice(2); fs.mkdirSync(`${dir}/ch`, { recursive: true }); fs.mkdirSync(`${dir}/cm`, { recursive: true });
  const months = new Set();
  for (const [code, m] of Object.entries(S)) { const f = `${dir}/ch/${code}.json`; const j = !fresh && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { d: [], v: [] }; const have = new Set(j.d);
    for (const d of Object.keys(m).sort()) { months.add(d.slice(0, 7)); if (have.has(ymd(d))) continue; j.d.push(ymd(d)); j.v.push(m[d]); } fs.writeFileSync(f, JSON.stringify(j)); }
  for (const ym of months) { const f = `${dir}/cm/${ym}.json`; const o = !fresh && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { d: [], s: {} };
    const M = {}; o.d.forEach((dd, k) => { for (const [c, arr] of Object.entries(o.s)) if (arr[k]) (M[c] = M[c] || {})[dd] = arr[k]; });
    for (const [code, m] of Object.entries(S)) for (const [d, v] of Object.entries(m)) if (d.startsWith(ym)) (M[code] = M[code] || {})[+d.slice(8)] = v;
    const days = [...new Set(Object.values(M).flatMap(x => Object.keys(x).map(Number)))].sort((a, b) => a - b);
    fs.writeFileSync(f, JSON.stringify({ d: days, s: Object.fromEntries(Object.entries(M).map(([c, x]) => [c, days.map(dd => x[dd] || 0)])) })); }
}
async function archiveChips(dir, to) {
  const meta = JSON.parse(fs.readFileSync(`${dir}/_meta.json`, 'utf8')); const u = meta.chUntil || '2023-01-01'; if (u >= to) return false;
  const nd = new Date(Date.parse(u) + 864e5).toISOString().slice(0, 10); await chipsExport(nd, to, '/tmp/arch_ch.jsonl');
  const S = {}; for (const l of fs.readFileSync('/tmp/arch_ch.jsonl', 'utf8').split('\n')) { if (!l) continue; const x = JSON.parse(l); for (const [code, ...v] of x.p) (S[code] = S[code] || {})[x.d] = v; }
  chipsWrite(dir, S, false); meta.chUntil = to; const m2 = JSON.parse(fs.readFileSync(`${dir}/_meta.json`, 'utf8')); m2.chUntil = to; fs.writeFileSync(`${dir}/_meta.json`, JSON.stringify(m2)); return true;
}
function build(dir, files) {
  const S = {}, IX = {}, N = {};
  for (const f of files) for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (!l) continue; const x = JSON.parse(l);
    if (x.ix) IX[x.d] = x.ix; Object.assign(N, x.n || {});
    for (const [code, o, h, l2, c, v, ref] of x.p) (S[code] = S[code] || {})[x.d] = [o, h, l2, c, v, ref]; }
  fs.mkdirSync(dir, { recursive: true });
  const ymd = d => +d.replace(/-/g, '').slice(2);
  let n = 0;
  for (const [code, m] of Object.entries(S)) { const ds = Object.keys(m).sort(); if (ds.length < 20) continue;
    const o = { code, name: (N[code] || [])[0] || '', market: (N[code] || [])[1] || '', d: ds.map(ymd), o: [], h: [], l: [], c: [], v: [], r: [] };
    for (const d of ds) { const [a, b, c2, e, v, ref] = m[d]; o.o.push(a); o.h.push(b); o.l.push(c2); o.c.push(e); o.v.push(v); o.r.push(ref); }
    fs.writeFileSync(`${dir}/${code}.json`, JSON.stringify(o)); n++; }
  monthFiles(dir, S);
  const ds = Object.keys(IX).sort(); fs.writeFileSync(`${dir}/_meta.json`, JSON.stringify({ until: ds.at(-1) })); fs.writeFileSync(`${dir}/_t00.json`, JSON.stringify({ code: 't00', d: ds.map(ymd), c: ds.map(d => IX[d]) }));
  fs.writeFileSync(`${dir}/_names.json`, JSON.stringify(N));
  console.log('寫入', n, '檔，指數', ds.length, '天，', ds[0], '～', ds.at(-1));
}

module.exports = { chipsWrite, monthFiles };
if (require.main === module) (async () => {
  const [mode, a, b, c, ...rest] = process.argv.slice(2);
  if (mode === 'fetch') await fetchRange(a, b, c);
  else if (mode === 'dbexport') await dbExport(a, b, c);
  else if (mode === 'chipsexport') await chipsExport(a, b, c);
  else if (mode === 'archive') { const keep = +(a || 500); const to = new Date(Date.now() + 8 * 3600e3 - keep * 864e5).toISOString().slice(0, 10); const ch1 = await archive(b || 'web/hist', to); const ch2 = await archiveChips(b || 'web/hist', to); const ch = ch1 || ch2; fs.writeFileSync('/tmp/arch_to', to); console.log(ch ? 'CHANGED' : 'SAME'); }
  else if (mode === 'months') { const dir = a || 'web/hist', S = {}; const back = x => { const t = String(x).padStart(6, '0'); return `20${t.slice(0, 2)}-${t.slice(2, 4)}-${t.slice(4)}`; };
    for (const f of fs.readdirSync(dir)) { if (!f.endsWith('.json') || f.startsWith('_')) continue; const j = JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')); const m = S[j.code] = {}; j.d.forEach((d, i) => m[back(d)] = [j.o[i], j.h[i], j.l[i], j.c[i], j.v[i]]); }
    monthFiles(dir, S, new Set([...new Set(Object.values(S).flatMap(m => Object.keys(m).map(d => d.slice(0, 7))))].filter(ym => ym >= '2023-06'))); const t = JSON.parse(fs.readFileSync(`${dir}/_t00.json`, 'utf8')); fs.writeFileSync(`${dir}/_meta.json`, JSON.stringify({ until: back(t.d.at(-1)) })); console.log('ok'); }
  else if (mode === 'prune') await prune(a, b);
  else if (mode === 'build') build(a, [b, c, ...rest].filter(Boolean));
  else console.log('用法見檔案開頭');
})();
