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
  const ds = Object.keys(IX).sort(); fs.writeFileSync(`${dir}/_t00.json`, JSON.stringify({ code: 't00', d: ds.map(ymd), c: ds.map(d => IX[d]) }));
  fs.writeFileSync(`${dir}/_names.json`, JSON.stringify(N));
  console.log('寫入', n, '檔，指數', ds.length, '天，', ds[0], '～', ds.at(-1));
}

(async () => {
  const [mode, a, b, c, ...rest] = process.argv.slice(2);
  if (mode === 'fetch') await fetchRange(a, b, c);
  else if (mode === 'dbexport') await dbExport(a, b, c);
  else if (mode === 'chipsexport') await chipsExport(a, b, c);
  else if (mode === 'build') build(a, [b, c, ...rest].filter(Boolean));
  else console.log('用法見檔案開頭');
})();
