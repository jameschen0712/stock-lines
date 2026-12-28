// 籌碼：三大法人買賣超（張）＋融資融券餘額（張），上市（證交所）＋上櫃（櫃買中心），寫進 chips
// 用法：node updater/chips.js probe 2024-01-02   → 只印出各來源的欄位（檢查格式）
//       node updater/chips.js backfill 2023-07-01 → 從這天補到今天（跳過已有的日子）
//       node updater/chips.js daily               → 補最近 10 天
const sleep = ms => new Promise(r => setTimeout(r, ms));
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36', Accept: 'application/json' };
const num = x => { const v = parseFloat(String(x ?? '').replace(/[,\s]/g, '')); return Number.isFinite(v) ? v : 0; };
const lots = x => Math.round(num(x) / 1000);
const roc = d => { const [y, m, dd] = d.split('-'); return `${+y - 1911}/${m}/${dd}`; };
async function get(url) { for (let k = 0; k < 3; k++) { try { const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(25000) }); const t = await r.text(); try { return JSON.parse(t); } catch (e) { if (k === 2) return { _raw: t.slice(0, 200), _status: r.status }; } } catch (e) { if (k === 2) return { _err: e.message }; } await sleep(4000 * (k + 1)); } }
const fidx = (fields, ...names) => { for (const n of names) { const i = fields.findIndex(f => String(f).replace(/\s/g, '') === n); if (i >= 0) return i; } for (const n of names) { const i = fields.findIndex(f => String(f).replace(/\s/g, '').includes(n)); if (i >= 0) return i; } return -1; };
// 從回應裡找出「有某個欄位」的表格（證交所 tables[] 或櫃買 tables[]/aaData）
function tablesOf(j) { const T = []; if (!j || typeof j !== 'object') return T; if (Array.isArray(j.tables)) for (const t of j.tables) if (t && Array.isArray(t.data)) T.push({ fields: t.fields || [], data: t.data });
  if (Array.isArray(j.data)) T.push({ fields: j.fields || [], data: j.data }); if (Array.isArray(j.aaData)) T.push({ fields: j.fields || [], data: j.aaData }); return T; }

const SRC = {
  twseInst: d => `https://www.twse.com.tw/rwd/zh/fund/T86?date=${d.replace(/-/g, '')}&selectType=ALLBUT0999&response=json`,
  twseMargin: d => `https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date=${d.replace(/-/g, '')}&selectType=ALL&response=json`,
  tpexInst: d => `https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?type=Daily&sect=EW&date=${d.replace(/-/g, '/')}&response=json`,
  tpexInstOld: d => `https://www.tpex.org.tw/web/stock/3insti/daily_trade/3itrade_hedge_result.php?l=zh-tw&se=EW&t=D&d=${roc(d)}&o=json`,
  tpexMargin: d => `https://www.tpex.org.tw/www/zh-tw/margin/balance?date=${d.replace(/-/g, '/')}&response=json`,
  tpexMarginOld: d => `https://www.tpex.org.tw/web/stock/margin_trading/margin_balance/margin_bal_result.php?l=zh-tw&o=json&d=${roc(d)}`,
};

function parseInst(j) {
  const out = {};
  for (const t of tablesOf(j)) {
    const F = t.fields.map(String); let c = fidx(F, '證券代號', '代號');
    // 櫃買舊版沒有欄位名：固定欄位（代號、名稱、外資買、賣、超、外資自營買賣超…、投信…、自營商…、三大法人合計）
    if (c < 0 && t.data[0] && t.data[0].length >= 20) { for (const r of t.data) { const code = String(r[0]).trim(); if (/^\d{4}$/.test(code)) out[code] = { fi: lots(r[10] ?? r[4]), it: lots(r[13]), dl: lots(r[22] ?? r[16]) }; } continue; }
    if (c < 0) continue;
    // 櫃買：欄位名稱重複（沒有分組標題），用固定位置：外資合計超 10、投信超 13、自營商合計超 22
    if (fidx(F, '三大法人買賣超股數合計') === 23 && F.length === 24) { for (const r of t.data) { const code = String(r[c]).trim(); if (/^\d{4}$/.test(code)) out[code] = { fi: lots(r[10]), it: lots(r[13]), dl: lots(r[22]) }; } continue; }
    const fA = fidx(F, '外陸資買賣超股數(不含外資自營商)', '外資及陸資(不含外資自營商)-買賣超股數'), fB = fidx(F, '外資自營商買賣超股數', '外資自營商-買賣超股數'), fT = fidx(F, '外資及陸資-買賣超股數');
    const iT = fidx(F, '投信買賣超股數', '投信-買賣超股數'), iD = fidx(F, '自營商買賣超股數', '自營商-買賣超股數');
    for (const r of t.data) { const code = String(r[c]).trim(); if (!/^\d{4}$/.test(code)) continue;
      const fi = fT >= 0 ? lots(r[fT]) : lots(r[fA]) + (fB >= 0 ? lots(r[fB]) : 0);
      out[code] = { fi, it: iT >= 0 ? lots(r[iT]) : 0, dl: iD >= 0 ? lots(r[iD]) : 0 }; }
  }
  return out;
}
function parseMargin(j) {
  const out = {};
  for (const t of tablesOf(j)) {
    const F = t.fields.map(String); let c = fidx(F, '代號', '股票代號');
    if (c < 0 && !(t.data[0] && t.data[0].length >= 13)) continue; if (c < 0) c = 0;
    // 欄位順序：代號、名稱、融資（買進、賣出、現金償還、前日餘額、今日餘額…）、融券（買進/賣出、賣出/買進、現券償還、前日餘額、今日餘額…）
    const today = F.map((f, i) => f.replace(/\s/g, '') === '今日餘額' || f.replace(/\s/g, '').endsWith('今日餘額') ? i : -1).filter(i => i >= 0);
    const fM = today[0] ?? (F.indexOf('資餘額') >= 0 ? F.indexOf('資餘額') : 6), fS = today[1] ?? (F.indexOf('券餘額') >= 0 ? F.indexOf('券餘額') : 12);
    for (const r of t.data) { const code = String(r[c]).trim(); if (!/^\d{4}$/.test(code)) continue; out[code] = { mb: Math.round(num(r[fM])), sb: Math.round(num(r[fS])) }; }
  }
  return out;
}
async function day(d) {
  const A = await get(SRC.twseInst(d)); await sleep(2500);
  const B = await get(SRC.twseMargin(d)); await sleep(2500);
  let C = await get(SRC.tpexInst(d)); let ci = parseInst(C); if (!Object.keys(ci).length) { await sleep(1500); C = await get(SRC.tpexInstOld(d)); ci = parseInst(C); } await sleep(1500);
  let D = await get(SRC.tpexMargin(d)); let dm = parseMargin(D); if (!Object.keys(dm).length) { await sleep(1500); D = await get(SRC.tpexMarginOld(d)); dm = parseMargin(D); }
  const inst = { ...parseInst(A), ...ci }, mar = { ...parseMargin(B), ...dm };
  const codes = new Set([...Object.keys(inst), ...Object.keys(mar)]);
  const rows = [...codes].map(code => ({ code, d, fi: inst[code] ? inst[code].fi : null, it: inst[code] ? inst[code].it : null, dl: inst[code] ? inst[code].dl : null, mb: mar[code] ? mar[code].mb : null, sb: mar[code] ? mar[code].sb : null }));
  return { rows, n: { twseInst: Object.keys(parseInst(A)).length, twseMargin: Object.keys(parseMargin(B)).length, tpexInst: Object.keys(ci).length, tpexMargin: Object.keys(dm).length } };
}
async function probe(d) {
  for (const [k, f] of Object.entries(SRC)) { const j = await get(f(d)); const T = tablesOf(j);
    console.log('==', k, j && (j.stat || j._status || j._err || ''), 'tables', T.length);
    for (const t of T.slice(0, 4)) console.log('  fields:', JSON.stringify(t.fields).slice(0, 600), '\n  row0:', JSON.stringify(t.data[0]).slice(0, 400), 'rows', t.data.length);
    if (!T.length) console.log('  raw:', JSON.stringify(j).slice(0, 300)); await sleep(2000); }
  const x = await day(d); console.log('parsed', x.n, JSON.stringify(x.rows.find(r => r.code === '2330')), JSON.stringify(x.rows.find(r => r.code === '6488')));
}
async function run(mode, from, to, maxMin) { // maxMin：每日更新用，最新兩天一定抓，更早的（只是更正）超過這麼多分鐘就不抓
  const db = require('./db');
  const fmt = t => new Date(t).toISOString().slice(0, 10); const end = fmt(Date.now() + 8 * 3600e3);
  const start = mode === 'backfill' ? (from || '2023-07-01') : fmt(Date.parse(end) - 10 * 864e5);
  const days = []; for (let off = 0; ; off += 1000) { const r = await db.select(`index_daily?select=d&d=gte.${start}${to ? `&d=lte.${to}` : ''}&order=d&offset=${off}&limit=1000`); days.push(...r.map(x => x.d)); if (r.length < 1000) break; }
  const have = new Set(); if (mode === 'backfill') for (let off = 0; ; off += 1000) { const r = await db.select(`chips?select=d&code=eq.2330&order=d&offset=${off}&limit=1000`); r.forEach(x => have.add(x.d)); if (r.length < 1000) break; }
  let n = 0; const t0 = Date.now(); if (mode === 'daily') days.reverse(); // 最新的先抓
  for (const [i, d] of days.entries()) { if (have.has(d)) continue; if (maxMin && i >= 2 && Date.now() - t0 > maxMin * 60e3) { console.log('來源太慢，更早的', days.length - i, '天不重抓'); break; }
    try { const x = await day(d); if (x.rows.length) { await db.upsert('chips', x.rows, 'code,d'); n++; } console.log(d, JSON.stringify(x.n)); } catch (e) { console.error(d, '失敗', e.message); }
    await sleep(1500); }
  console.log('籌碼完成', n, '天');
}
module.exports = { run, day, parseInst, parseMargin };
if (require.main === module) { const [mode, arg] = process.argv.slice(2); (mode === 'probe' ? probe(arg || '2024-01-02') : run(mode, arg, process.argv[4])).catch(e => { console.error(e); process.exit(1); }); }
