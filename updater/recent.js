// 把資料庫裡最近一年多的日線變成靜態檔（瀏覽器自己算 K 線用；格式見 updater/recentfmt.js）。只讀資料庫，不寫
//   node updater/recent.js backfill          整批重做（第一次、或資料庫較早的日子有修正時；GitHub Actions「K 線靜態檔回補」手動按）
//   node updater/recent.js daily             每日更新：只重寫 t/ 的 256 個小檔；每月 12 日起把上個月收進 r/。還沒 backfill 過就什麼都不做
//   node updater/recent.js listed            不連資料庫，用現有靜態檔重做 web/data/listed.json（近兩年多才上市櫃的股票的官方首日；把脈、導師、Telegram 用它排除上市櫃前的興櫃價，見 shared/listed.js）。backfill、daily 會自動做
//   node updater/recent.js ver               不連資料庫，只重算 hist／ev 改過之後的版本（搬舊行情、改除權息表之後用）
// 檔案怎麼分（2026-12 量過，見 README「K 線在瀏覽器算」）：每檔一個 r/（一個月才動一次）＋每天只動 256 個小檔，瀏覽器開一檔多 2 個小請求，repo 整理後一年約多 30 MB
const fs = require('fs'), path = require('path'), crypto = require('crypto'); const F = require('./recentfmt');
const DIR = process.env.HIST_DIR || path.join(__dirname, '..', 'web', 'hist'), R_ = path.join(DIR, 'r'), T_ = path.join(DIR, 't'), VER = path.join(T_, '_ver.json');
const day = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10), back = x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
let wrote = 0; const write = (f, o) => { const t = JSON.stringify(o); if (fs.existsSync(f) && fs.readFileSync(f, 'utf8') === t) return; fs.writeFileSync(f, t); wrote++; };
const sum = files => { const h = crypto.createHash('sha1'); for (const f of files.sort()) { h.update(path.relative(DIR, f)); h.update(fs.readFileSync(f)); } return h.digest('hex').slice(0, 10); };
const jsons = d => fs.existsSync(d) ? fs.readdirSync(d).filter(f => f.endsWith('.json')).map(f => path.join(d, f)) : [];
const hSum = () => sum(jsons(DIR).filter(f => !path.basename(f).startsWith('_')).concat(jsons(path.join(DIR, 'ev'))));
async function pages(q) { const db = require('./db'), out = []; for (let f = 0; ; f += 1000) { const r = await db.select(`${q}&offset=${f}&limit=1000`); out.push(...r); if (r.length < 1000) return out; } }
const COL = 'd,o,h,l,c,v,ref', okCode = c => /^[0-9A-Za-z]{2,7}$/.test(c);
async function pool(a, n, f) { let k = 0; await Promise.all(Array.from({ length: n }, async () => { while (k < a.length) await f(a[k++]); })); }

// 加權指數（和 /api/lines 相同：資料庫第一天之前用靜態檔 _t00.json）
async function index() { const db = await pages('index_daily?select=d,c&d=gte.2015-01-01&order=d'), t = read(path.join(DIR, '_t00.json')); const first = db.length ? db[0].d : '9999';
  return (t ? t.d.map((d, i) => ({ d: back(d), c: t.c[i] })) : []).filter(r => r.d < first).concat(db.map(r => ({ d: r.d, c: +r.c }))); }
// (from, to] 每一天的全市場日線；逐日讀（含週末補班日），沒有資料的日子自動略過
async function daysOf(from, to) { const by = new Map(), days = []; const L = []; for (let d = day(from, 1); d <= to; d = day(d, 1)) L.push(d);
  await pool(L, 4, async d => { const rows = await pages(`prices?select=code,${COL}&d=eq.${d}&order=code`); if (rows.length) days.push(d); for (const r of rows) { if (!by.has(r.code)) by.set(r.code, new Map()); by.get(r.code).set(r.d, r); } });
  return { by, days: days.sort() }; }
function finish(ix, by, days, codes, R) {
  fs.mkdirSync(T_, { recursive: true }); const IX = new Map(ix.map(r => [r.d, r.c])); const all = [...new Set([...days, ...ix.filter(r => r.d > R).map(r => r.d)])].sort(); const to = ix.at(-1).d;
  for (const c of codes) if (!by.has(c)) by.set(c, new Map());
  const flag = c => (fs.existsSync(path.join(R_, c + '.json')) ? 1 : 0) + (fs.existsSync(path.join(DIR, c + '.json')) ? 2 : 0) + (fs.existsSync(path.join(DIR, 'ev', c + '.json')) ? 4 : 0);
  const out = F.tailFiles(all.map(d => ({ d, c: IX.has(d) ? IX.get(d) : null })), by, flag, R, to); for (const [k, o] of Object.entries(out)) write(path.join(T_, k + '.json'), o);
  const nL = listed(out, to, dbFirstOf());
  write(VER, { v: F.V, sh: F.SH, R, to, h: hSum(), r: sum(jsons(R_)), t: sum(jsons(T_).filter(f => !f.endsWith('_ver.json'))) });
  console.log(`K 線靜態檔：到 ${to}，r/ 到 ${R}，t/ ${all.length} 個交易日、${by.size} 檔，近兩年多才上市櫃 ${nL} 檔，改了 ${wrote} 個檔`); }
// 正式上市櫃首日＝官方日線最早那一天（hist → r → t）。只列 800 天內的（Yahoo 日線約一年半，更早的不用管）；
//   官方資料從資料庫第一天才開始、又沒有更早靜態檔的，分不出是不是那天才上市 → 不列（維持原樣）
function listed(tails, to, dbFirst) {
  const c = {}, min = F.y6(day(to, -800)), codes = new Set(Object.values(tails).flatMap(o => Object.keys(o.s)));
  for (const code of [...codes].sort()) { const h = read(path.join(DIR, code + '.json')); let d = h && h.d && h.d.length ? h.d[0] : null;
    if (d == null) { const r = read(path.join(R_, code + '.json')); d = r && r.d.length ? r.d[0] : null; if (d != null && d <= dbFirst) continue; }
    if (d == null) { const T = tails[F.shardOf(code)], k = T.s[code].findIndex(Boolean); if (k >= 0) d = T.d[k]; }
    if (d != null && d > min) c[code] = d; }
  write(process.env.LISTED_FILE || path.join(DIR, '..', 'data', 'listed.json'), { to, c }); return Object.keys(c).length; }
const dbFirstOf = () => Math.min(...jsons(R_).filter(f => !f.endsWith('_ix.json')).map(f => (read(f) || { d: [] }).d[0] || 999999)); // 資料庫目前保留的第一天
async function backfill() {
  const ix = await index(), R = F.cutR(ix.at(-1).d); const codes = (await pages('stocks?select=code&order=code')).map(r => r.code).filter(okCode);
  fs.rmSync(R_, { recursive: true, force: true }); fs.mkdirSync(R_, { recursive: true }); write(path.join(R_, '_ix.json'), F.ixFile(ix.filter(r => r.d <= R), R)); let n = 0;
  await pool(codes, 8, async c => { const rows = await pages(`prices?select=${COL}&code=eq.${encodeURIComponent(c)}&d=gte.2015-01-01&d=lte.${R}&order=d`); if (rows.length) { write(path.join(R_, c + '.json'), F.rFile(c, rows, R)); n++; } });
  console.log(`r/ ${n} 檔`); const T = await daysOf(R, day(ix.at(-1).d, 1)); finish(ix, T.by, T.days, codes, R); }
async function daily() {
  const v = read(VER); if (!v || !fs.existsSync(path.join(R_, '_ix.json'))) { console.log('還沒回補（web/hist/t/_ver.json 不在），略過；網站照舊用 /api/lines'); return; }
  const ix = await index(), R = F.cutR(ix.at(-1).d) > v.R ? F.cutR(ix.at(-1).d) : v.R; const codes = (await pages('stocks?select=code&order=code')).map(r => r.code).filter(okCode);
  const T = await daysOf(v.R, day(ix.at(-1).d, 1)); // 從 r/ 的下一天開始
  if (R > v.R) { // 每月一次：上個月收進 r/（每一檔的 to 都要跟著改，瀏覽器靠它確認兩段接得起來）
    for (const c of new Set([...jsons(R_).map(f => path.basename(f, '.json')).filter(c => c !== '_ix'), ...T.by.keys()])) { const f = path.join(R_, c + '.json'), o = read(f), add = [...(T.by.get(c) || new Map()).values()].filter(r => r.d <= R).sort((a, b) => a.d < b.d ? -1 : 1); if (!o && !add.length) continue;
      const x = F.rFile(c, add, R); if (o) for (const k of ['d', 'o', 'h', 'l', 'c', 'v', 'r']) x[k] = o[k].concat(x[k]); write(f, x); }
    for (const M of T.by.values()) for (const d of [...M.keys()]) if (d <= R) M.delete(d); T.days = T.days.filter(d => d > R); }
  write(path.join(R_, '_ix.json'), F.ixFile(ix.filter(r => r.d <= R), R)); finish(ix, T.by, T.days, codes, R); }
module.exports = { backfill, daily };
if (require.main === module) (async () => { const m = process.argv[2];
  if (m === 'backfill') await backfill(); else if (m === 'daily') await daily();
  else if (m === 'listed') { const v = read(VER); if (v) console.log('listed.json', listed(Object.fromEntries(jsons(T_).filter(f => !f.endsWith('_ver.json')).map(f => [path.basename(f, '.json'), read(f)])), v.to, dbFirstOf()), '檔'); }
  else if (m === 'ver') { const v = read(VER); if (v) { write(VER, { ...v, h: hSum() }); console.log('版本已重算', wrote ? '（有變）' : '（沒變）'); } }
  else { console.log('用法見檔案開頭'); process.exitCode = 1; } })().catch(e => { console.error('K 線靜態檔失敗：', e.message); process.exit(1); });
