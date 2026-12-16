// 向證交所／櫃買中心抓「補資料」用的公開資料，結果放 data/patch/（不碰資料庫、不改 web/hist）
//   node tools/patch/fetch.js --parts calendar,days,newstocks,refcheck,exright,corp,raw \
//        [--from 2015-01-01] [--to 今天] [--markets twse,tpex] [--dates auto|2016-01-30,2017-02-22] [--out data/patch] [--budget 330]
// 每一段做完就寫檔；同一段重跑會合併（以日期／代號為鍵覆蓋），所以可以分好幾次跑、失敗的再補。
// 詳細欄位說明見 data/patch/README.md
'use strict';
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => { if (x.startsWith('--')) a.push([x.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : '1']); return a; }, []));
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const PARTS = (args.parts || 'calendar,days,newstocks,refcheck,exright,corp,raw').split(',').map(s => s.trim()).filter(Boolean);
const FROM = args.from || '2015-01-01', TO = (args.to && args.to < today ? args.to : today);
const MK = new Set((args.markets || 'twse,tpex').split(',').map(s => s.trim().toLowerCase()));
const OUT = args.out || 'data/patch';
const T0 = Date.now(), BUDGET = (+args.budget || 330) * 60e3; // 超過預算就停在段落之間（GitHub 單一工作最長 6 小時）
const ROOT = path.resolve(__dirname, '../..');
const TG = JSON.parse(fs.readFileSync(path.join(__dirname, 'targets.json'), 'utf8'));
fs.mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log(new Date(Date.now() + 8 * 3600e3).toISOString().slice(11, 19), ...a);
const overtime = () => Date.now() - T0 > BUDGET;

// ---------- 檔案（合併寫入） ----------
const P = f => path.join(OUT, f);
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(P(f), 'utf8')); } catch { return d; } };
const readJSONL = f => { try { return fs.readFileSync(P(f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
function mergeJSONL(f, recs, key) { const M = new Map(readJSONL(f).map(r => [key(r), r])); for (const r of recs) M.set(key(r), r); const all = [...M.values()].sort((a, b) => (key(a) < key(b) ? -1 : 1)); fs.writeFileSync(P(f), all.map(r => JSON.stringify(r)).join('\n') + (all.length ? '\n' : '')); return all.length; }
const status = readJSON('_status.json', {});
function done(part, info) { status[part] = { ...info, at: new Date().toISOString() }; fs.writeFileSync(P('_status.json'), JSON.stringify(status, null, 1)); }

// ======================================================================
// calendar：官方交易日（兩個市場各自）、加權收盤、櫃買指數開高低收、開休市表與補行上班的週六
// ======================================================================
async function calendar() {
  const C = readJSON('calendar.json', { twse: {}, tpex: {}, holidays: { twse: {}, tpex: {} }, makeup: {}, months: { twse: [], tpex: [] } });
  const fails = []; const ms = L.months(FROM.slice(0, 7), TO.slice(0, 7));
  const save = () => fs.writeFileSync(P('calendar.json'), JSON.stringify(C));
  for (const ym of ms) {
    if (overtime()) break;
    if (MK.has('twse') && !C.months.twse.includes(ym) || (MK.has('twse') && ym >= TO.slice(0, 7))) try {
      const { j } = await L.getJSON(L.twseURL('afterTrading/FMTQIK', { date: ym.replace('-', '') + '01' }), { log });
      const rows = L.twseOK(j) ? L.parseFmtqik(j) : [];
      rows.forEach(r => { C.twse[r.d] = r.ix; }); if (!C.months.twse.includes(ym)) C.months.twse.push(ym);
      log('證交所日曆', ym, rows.length, '天');
    } catch (e) { fails.push(`twse ${ym}: ${e.message}`); }
    if (MK.has('tpex') && !C.months.tpex.includes(ym) || (MK.has('tpex') && ym >= TO.slice(0, 7))) try {
      const { j } = await L.getJSON(L.tpexURL('indexInfo/inx', { date: ym.replace('-', '/') + '/01' }), { log });
      const rows = L.parseTpexInx(j);
      rows.forEach(r => { C.tpex[r.d] = [r.o, r.h, r.l, r.c]; }); if (!C.months.tpex.includes(ym)) C.months.tpex.push(ym);
      log('櫃買日曆＋櫃買指數', ym, rows.length, '天');
    } catch (e) { fails.push(`tpex ${ym}: ${e.message}`); }
    save();
  }
  // 開休市日期表（含補行上班日）：櫃買 2006 起；證交所 API 只有 2021 起
  for (let y = +FROM.slice(0, 4); y <= +TO.slice(0, 4) + 1 && !overtime(); y++) {
    const old = y < +today.slice(0, 4); // 今年以前的開休市表抓過就不再抓；櫃買這個端點常不穩，GET 不行改 POST
    if (MK.has('tpex') && !(old && C.holidays.tpex[y])) try { const u = L.tpexURL('bulletin/tradingDate', { date: `${y}/01/01` }); const { j } = await L.getJSON(u, { log, tries: 2 }).catch(() => L.getJSON(u.split('?')[0], { method: 'POST', body: u.split('?')[1], log, tries: 2 })); const rows = L.parseHoliday(j); if (rows.length) { C.holidays.tpex[y] = rows; C.makeup[y] = [...new Set([...(C.makeup[y] || []), ...L.makeupSaturdays(rows, y)])].sort(); } } catch (e) { fails.push(`tpex holiday ${y}: ${e.message}`); }
    if (MK.has('twse') && y >= 2021 && !(old && C.holidays.twse[y])) try { const { j } = await L.getJSON(L.twseURL('holidaySchedule/holidaySchedule', { date: `${y}` }), { log, tries: 2 }); const rows = L.parseHoliday(j); if (rows.length) { C.holidays.twse[y] = rows; C.makeup[y] = [...new Set([...(C.makeup[y] || []), ...L.makeupSaturdays(rows, y)])].sort(); } } catch (e) { fails.push(`twse holiday ${y}: ${e.message}`); }
    save();
  }
  C.months.twse.sort(); C.months.tpex.sort(); save();
  const sat = [...new Set([...Object.keys(C.twse), ...Object.keys(C.tpex)])].filter(d => L.dow(d) === 6 || L.dow(d) === 0).sort();
  log('週末有交易的日子', sat.join(' ') || '（無）');
  done('calendar', { twseDays: Object.keys(C.twse).length, tpexDays: Object.keys(C.tpex).length, weekendTrading: sat, fails });
  return C;
}

// ======================================================================
// days：缺漏日的全市場日行情（格式同 updater/history.js 的 jsonl 行，多了 tix、lim、rs）
// ======================================================================
function histDays() { // web/hist 已有的加權日期（_t00.json）
  try { const t = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/hist/_t00.json'), 'utf8')); const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/hist/_meta.json'), 'utf8'));
    const back = x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; }; return { have: new Set(t.d.map(back)), until: m.until }; } catch { return { have: new Set(), until: '' }; }
}
function wantDays(C) {
  const spec = args.dates || 'auto'; let ds = new Set();
  if (spec === 'auto' || spec.includes('auto')) {
    TG.days.forEach(d => ds.add(d)); TG.weekdayChecks.forEach(d => ds.add(d));
    const { have, until } = histDays(); const cal = new Set([...Object.keys(C.twse || {}), ...Object.keys(C.tpex || {})]);
    for (const d of cal) if (d <= until && d >= FROM && !have.has(d)) ds.add(d); // 官方有交易、web/hist 沒有
    for (const d of cal) if (L.dow(d) === 6 && d >= FROM && d <= TO) ds.add(d); // 所有週六交易日（不論 hist 有沒有）
  }
  spec.split(',').map(s => s.trim()).filter(s => /^\d{4}-\d{2}-\d{2}$/.test(s)).forEach(d => ds.add(d));
  return [...ds].sort();
}
function prevTradingDay(C, mk, d) { const all = Object.keys(C[mk] || {}).filter(x => x < d).sort(); return all.length ? all[all.length - 1] : null; }

async function twseDay(d) {
  const { j } = await L.getJSON(L.twseURL('afterTrading/MI_INDEX', { date: L.ymd8(d), type: 'ALLBUT0999' }), { log });
  if (!L.twseOK(j)) return null;
  const x = L.parseTwseMiIndex(j); let n49 = 0;
  if (x.prices.some(p => p.x)) { // 除權息日參考價另查 TWT49U
    try { const { j: t } = await L.getJSON(L.twseURL('exRight/TWT49U', { startDate: L.ymd8(d), endDate: L.ymd8(d) }), { log, tries: 3 });
      const refs = {}; L.parseExRight(t, 'TWSE').forEach(r => { if (r.d === d) refs[r.code] = r.base || r.ref; });
      x.prices.forEach(p => { if (p.x && refs[p.code] > 0) { p.ref = refs[p.code]; n49++; } });
    } catch (e) { log('  TWT49U 失敗', d, e.message); }
  }
  return { ...x, n49 };
}
async function tpexQuotes(d) { const { j } = await L.getJSON(L.tpexURL('afterTrading/dailyQuotes', { date: L.slash(d) }), { log }); return L.parseTpexQuotes(j); }

async function days(C) {
  if (!C) C = readJSON('calendar.json', null);
  const has = k => C && Object.keys(C[k] || {}).length > 0;
  if (!C || (MK.has('twse') && !has('twse')) || (MK.has('tpex') && !has('tpex'))) C = await calendar(); // 要抓的市場還沒有官方日曆就先抓
  const list = wantDays(C); log('要抓的日子', list.length, list.join(' '));
  const fails = [], recs = [], info = [];
  for (const d of list) {
    if (overtime()) { fails.push(`${d}: 超過時間預算，下次再跑`); continue; }
    const onT = d in (C.twse || {}), onO = d in (C.tpex || {});
    const old = readJSONL('days.jsonl').find(r => r.d === d);
    const rec = old || { d, ix: null, tix: null, p: [], n: {}, lim: {}, twse: false, tpex: false, rs: {} };
    rec.official = { twse: has('twse') ? onT : null, tpex: has('tpex') ? onO : null }; // null＝這個市場的日曆還沒抓
    if (!onT && !onO && has('twse') && has('tpex')) { log(d, '官方日曆：兩個市場都休市'); info.push(`${d} 休市`); recs.push(rec); mergeJSONL('days.jsonl', recs, r => r.d); continue; }
    if (MK.has('twse') && onT) try {
      const x = await twseDay(d);
      if (x) { rec.p = rec.p.filter(r => (rec.n[r[0]] || [])[1] !== 'TWSE'); x.prices.filter(p => p.o > 0 && p.h > 0 && p.l > 0).forEach(p => { rec.p.push([p.code, L.r2(p.o), L.r2(p.h), L.r2(p.l), L.r2(p.c), p.v, p.ref == null ? null : L.r2(p.ref)]); rec.n[p.code] = [p.name, 'TWSE']; });
        rec.ix = x.ix ?? C.twse[d] ?? null; rec.twse = true; rec.rs.twse49 = x.n49; rec.rs.twseNull = x.prices.filter(p => p.ref == null).length; log(d, '上市', x.prices.length, '檔', '加權', rec.ix); }
      else fails.push(`${d} 上市：證交所說沒有資料`);
    } catch (e) { fails.push(`${d} 上市: ${e.message}`); }
    if (MK.has('tpex') && onO) try {
      const today_ = await tpexQuotes(d); const pd = prevTradingDay(C, 'tpex', d); const prev = pd ? await tpexQuotes(pd) : [];
      const { rows, rs } = L.tpexDay(today_, prev);
      rec.p = rec.p.filter(r => (rec.n[r[0]] || [])[1] !== 'TPEx'); rec.lim = {};
      rows.forEach(r => { rec.p.push([r.code, L.r2(r.o), L.r2(r.h), L.r2(r.l), L.r2(r.c), r.v, r.ref == null ? null : L.r2(r.ref)]); rec.n[r.code] = [r.name, 'TPEx']; if (r.up || r.dn) rec.lim[r.code] = [r.up, r.dn]; });
      rec.mgmt = rows.filter(r => r.mgmt).map(r => r.code); rec.tix = (C.tpex[d] || [])[3] ?? null; rec.tpex = rows.length > 0; rec.prevTpex = pd; Object.assign(rec.rs, { tpexPrevNext: rs.prevNext, tpexDiff: rs.diff, tpexNull: rs.none });
      log(d, '上櫃', rows.length, '檔（前一日', pd, '）參考價來源', JSON.stringify(rs));
    } catch (e) { fails.push(`${d} 上櫃: ${e.message}`); }
    rec.p.sort((a, b) => (a[0] < b[0] ? -1 : 1)); recs.push(rec); mergeJSONL('days.jsonl', recs, r => r.d);
  }
  done('days', { dates: list, info, fails });
}

// ======================================================================
// newstocks：13 檔新股從上市日到 web/hist 起點前（2025-12-31）的日行情
// refcheck：稽核找到的 11 筆疑似錯誤參考價，抓該月個股日成交核對
// ======================================================================
async function stockMonth(code, market, ym) {
  if (market === 'TWSE') { const { j } = await L.getJSON(L.twseURL('afterTrading/STOCK_DAY', { date: ym.replace('-', '') + '01', stockNo: code }), { log }); return { rows: L.twseOK(j) ? L.parseTwseStockDay(j) : [], title: j.title || '' }; }
  const { j } = await L.getJSON(L.tpexURL('afterTrading/tradingStock', { code, date: ym.replace('-', '/') + '/01' }), { log }); return { rows: L.parseTpexTradingStock(j), title: ((j.tables || [])[0] || {}).subtitle || '' };
}
async function newstocks() {
  const recs = [], fails = [];
  for (const s of TG.newstocks) {
    if (!MK.has(s.market.toLowerCase()) || overtime()) continue;
    const rows = [];
    for (const ym of L.months(s.listed.slice(0, 7), TG.newstocksUntil.slice(0, 7))) {
      try { const x = await stockMonth(s.code, s.market, ym); rows.push(...x.rows.filter(r => r.d >= s.listed && r.d <= TG.newstocksUntil && r.c > 0)); if (!s.name && x.title) s.name = (x.title.match(new RegExp(s.code + '\\s*(\\S+)')) || [])[1] || ''; }
      catch (e) { fails.push(`${s.code} ${ym}: ${e.message}`); }
    }
    log('新股', s.code, s.name, rows.length, '天', rows[0] && rows[0].d, '～', rows.length ? rows[rows.length - 1].d : '');
    recs.push({ code: s.code, name: s.name, market: s.market, listed: s.listed, p: rows.map(r => [r.d, L.r2(r.o), L.r2(r.h), L.r2(r.l), L.r2(r.c), r.v, r.ref == null ? null : L.r2(r.ref)]), firstMark: (rows.find(r => r.first) || {}).d || null });
    mergeJSONL('newstocks.jsonl', recs, r => r.code);
  }
  done('newstocks', { n: recs.length, fails });
}
async function refcheck() {
  const recs = [], fails = [];
  for (const t of TG.refcheck) {
    if (!MK.has(t.market.toLowerCase()) || overtime()) continue;
    try { const x = await stockMonth(t.code, t.market, t.d.slice(0, 7)); const i = x.rows.findIndex(r => r.d === t.d); const r = x.rows[i];
      recs.push({ ...t, official: r || null, prev: i > 0 ? x.rows[i - 1] : null, officialRef: r ? r.ref : null, note: !r ? '官方該月沒有這天' : r.x ? '官方標 X（除權息／減資等），參考價看 exright/corp' : '' });
      log('參考價核對', t.code, t.d, 'hist', t.ref, '官方推算', r && r.ref, r && r.diffText);
    } catch (e) { fails.push(`${t.code} ${t.d}: ${e.message}`); }
    mergeJSONL('refcheck.jsonl', recs, r => r.code + '|' + r.d);
  }
  done('refcheck', { n: recs.length, fails });
}

// ======================================================================
// exright：除權除息計算結果表（上櫃 2015 起每年一次查詢；上市每月一次）
// ======================================================================
async function exright() {
  const fails = []; let nT = 0, nO = 0;
  if (MK.has('tpex')) for (let y = +FROM.slice(0, 4); y <= +TO.slice(0, 4) && !overtime(); y++) {
    const a = `${y}-01-01` < FROM ? FROM : `${y}-01-01`, b = `${y}-12-31` > TO ? TO : `${y}-12-31`;
    try { const { j } = await L.getJSON(L.tpexURL('bulletin/exDailyQ', { startDate: L.slash(a), endDate: L.slash(b) }), { log }); const r = L.parseExRight(j, 'TPEx'); nO += r.length; mergeJSONL('exright_tpex.jsonl', r, x => x.d + '|' + x.code); log('上櫃除權息', y, r.length, '筆'); }
    catch (e) { fails.push(`tpex ${y}: ${e.message}`); }
  }
  if (MK.has('twse')) for (const ym of L.months(FROM.slice(0, 7), TO.slice(0, 7))) {
    if (overtime()) { fails.push(`twse ${ym}～: 超過時間預算`); break; }
    const a = `${ym}-01` < FROM ? FROM : `${ym}-01`; const e_ = L.addDays(L.months(ym, ym)[0] + '-01', 31).slice(0, 7) + '-01'; let b = L.addDays(e_, -1); if (b > TO) b = TO;
    try { const { j } = await L.getJSON(L.twseURL('exRight/TWT49U', { startDate: L.ymd8(a), endDate: L.ymd8(b) }), { log }); const r = L.twseOK(j) ? L.parseExRight(j, 'TWSE') : []; nT += r.length; mergeJSONL('exright_twse.jsonl', r, x => x.d + '|' + x.code); log('上市除權息', ym, r.length, '筆'); }
    catch (e) { fails.push(`twse ${ym}: ${e.message}`); }
  }
  done('exright', { tpex: nO, twse: nT, fails });
}

// ======================================================================
// corp：減資、變更面額、ETF 分割／反分割 恢復買賣參考價（上市＋上櫃）
// ======================================================================
const CORP = [
  { mk: 'twse', type: '減資', path: 'reducation/TWTAUU', since: '2011-01-01' },
  { mk: 'twse', type: '變更面額', path: 'change/TWTB8U', since: '2019-01-01' },
  { mk: 'twse', type: 'ETF分割或反分割', path: 'split/TWTCAU', since: '2024-01-01' },
  { mk: 'tpex', type: '減資', path: 'bulletin/revivt', since: '2013-01-01' },
  { mk: 'tpex', type: '變更面額', path: 'bulletin/pvChgRslt', since: '2019-09-09' },
  { mk: 'tpex', type: 'ETF分割', path: 'bulletin/etfSplitRslt', since: '2021-06-01' },
  { mk: 'tpex', type: 'ETF反分割', path: 'bulletin/etfRvsRslt', since: '2021-06-01' },
];
async function corp() {
  const fails = [], cnt = {};
  for (const c of CORP) {
    if (!MK.has(c.mk)) continue;
    for (let y = +FROM.slice(0, 4); y <= +TO.slice(0, 4) && !overtime(); y++) {
      let a = `${y}-01-01`, b = `${y}-12-31`; if (a < FROM) a = FROM; if (a < c.since) a = c.since; if (b > TO) b = TO; if (a > b) continue;
      const mkt = c.mk === 'twse' ? 'TWSE' : 'TPEx';
      try {
        const url = c.mk === 'twse' ? L.twseURL(c.path, { startDate: L.ymd8(a), endDate: L.ymd8(b) }) : L.tpexURL(c.path, { startDate: L.slash(a), endDate: L.slash(b) });
        const { j } = await L.getJSON(url, { log }); const r = (c.mk === 'tpex' || L.twseOK(j)) ? L.parseResume(j, mkt, c.type) : [];
        cnt[`${mkt} ${c.type}`] = (cnt[`${mkt} ${c.type}`] || 0) + r.length; mergeJSONL('corp.jsonl', r, x => [x.mkt, x.type, x.d, x.code].join('|')); log(mkt, c.type, y, r.length, '筆');
      } catch (e) { fails.push(`${mkt} ${c.type} ${y}: ${e.message}`); }
    }
  }
  done('corp', { cnt, fails });
}

// ======================================================================
// raw：抓已知上櫃除權息日的原始回應（只留股票列，其餘欄位原樣），看 updater/sources.js tpex() 為什麼拿不到參考價
// ======================================================================
async function raw() {
  const fails = [], files = [];
  for (const s of TG.rawSamples) {
    const d = s.d;
    if (MK.has('tpex')) try { const { j } = await L.getJSON(L.tpexURL('afterTrading/dailyQuotes', { date: L.slash(d) }), { log });
      const k = JSON.parse(JSON.stringify(j)); let nAll = 0; (k.tables || []).forEach(t => { nAll += (t.data || []).length; t.data = (t.data || []).filter(r => L.keep(L.strip(r[0]))); });
      k._patch = { url: L.tpexURL('afterTrading/dailyQuotes', { date: L.slash(d) }), fetched: new Date().toISOString(), note: s.note, filtered: `只留 4 位數股票與 00 開頭 ETF（原始共 ${nAll} 列，含權證等）` };
      const f = `raw_sample_tpex_${L.ymd8(d)}.json`; fs.writeFileSync(P(f), JSON.stringify(k)); files.push(f); log('原始回應', f); } catch (e) { fails.push(`tpex ${d}: ${e.message}`); }
    if (MK.has('twse')) try { const { j } = await L.getJSON(L.twseURL('afterTrading/MI_INDEX', { date: L.ymd8(d), type: 'ALLBUT0999' }), { log });
      const k = JSON.parse(JSON.stringify(j)); (k.tables || []).forEach(t => { if (t.fields && L.norm(t.fields[0]) === '證券代號') t.data = (t.data || []).filter(r => L.keep(L.strip(r[0]))); });
      k._patch = { fetched: new Date().toISOString(), note: s.note }; const f = `raw_sample_twse_${L.ymd8(d)}.json`; fs.writeFileSync(P(f), JSON.stringify(k)); files.push(f); log('原始回應', f); } catch (e) { fails.push(`twse ${d}: ${e.message}`); }
  }
  done('raw', { files, fails });
}

(async () => {
  log('開始', PARTS.join(','), FROM, '～', TO, '市場', [...MK].join(','), '輸出', OUT);
  let C = null;
  for (const part of PARTS) {
    if (overtime()) { log('超過時間預算，停在', part, '之前'); break; }
    log('==== ', part);
    if (part === 'calendar') C = await calendar();
    else if (part === 'days') await days(C);
    else if (part === 'newstocks') await newstocks();
    else if (part === 'refcheck') await refcheck();
    else if (part === 'exright') await exright();
    else if (part === 'corp') await corp();
    else if (part === 'raw') await raw();
    else log('不認得的段落', part);
  }
  const fails = Object.entries(status).flatMap(([k, v]) => (v.fails || []).map(f => `${k}: ${f}`));
  log('完成，用時', Math.round((Date.now() - T0) / 60000), '分鐘；失敗', fails.length, '項'); fails.slice(0, 50).forEach(f => log('  ', f));
})().catch(e => { console.error(e); process.exit(1); });
