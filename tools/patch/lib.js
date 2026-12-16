// 補資料用的共用工具：連線（間隔、重試、被擋偵測）、日期、數字、欄位名稱對應，以及各官方端點的解析
// 解析函式都是「JSON 進、陣列出」的純函式，可以用假回應離線測試（tools/patch/test_parse.js）。
// 欄位一律用「欄位名稱」找位置，不寫死第幾欄：證交所／櫃買中心這幾年改過好幾次欄位順序。
'use strict';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- 數字、日期 ----------
const strip = x => String(x ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;?/g, ' ').replace(/\s+/g, ' ').trim();
// 「1,234.5」「+0.17」「-0.43 」→ 數字；「---」「除息」「X0.00」以外的非數字 → NaN
const num = x => { const s = strip(x).replace(/,/g, ''); if (!/^[+-]?\d*\.?\d+$/.test(s)) return NaN; return parseFloat(s); };
// 「X0.00」「+1.50」→ { sign, v }；沒有數字 → v = NaN
const signed = x => { const s = strip(x).replace(/,/g, ''); const m = s.match(/^([+\-X ]*)\s*(\d*\.?\d+)$/i); if (!m) return { x: /X/i.test(s), v: NaN }; const neg = m[1].includes('-'); return { x: /X/i.test(m[1]), v: (neg ? -1 : 1) * parseFloat(m[2]) }; };
const r2 = v => (v === null || v === undefined || !Number.isFinite(+v)) ? null : Math.round(+v * 100) / 100;
const r4 = v => (v === null || v === undefined || !Number.isFinite(+v)) ? null : Math.round(+v * 10000) / 10000;
const pad = n => String(n).padStart(2, '0');
// 各種日期寫法 → 'YYYY-MM-DD'：113/07/01、113年07月01日、1130701、20240701、2024/07/01、114/12/10*（上市首日標記）
function toISO(s) {
  s = strip(s).replace(/[*＊]/g, '').trim();
  let m;
  if ((m = s.match(/^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})$/))) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  if ((m = s.match(/^(\d{2,3})[\/.年-](\d{1,2})[\/.月-](\d{1,2})日?$/))) return `${+m[1] + 1911}-${pad(m[2])}-${pad(m[3])}`;
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = s.match(/^(\d{2,3})(\d{2})(\d{2})$/))) return `${+m[1] + 1911}-${m[2]}-${m[3]}`;
  return null;
}
const ymd8 = d => d.replace(/-/g, '');
const slash = d => d.replace(/-/g, '/');
const dow = d => new Date(d + 'T00:00:00Z').getUTCDay();
const addDays = (d, k) => new Date(Date.parse(d + 'T00:00:00Z') + k * 864e5).toISOString().slice(0, 10);
function months(fromYM, toYM) { const out = []; let [y, m] = fromYM.split('-').map(Number); const [ty, tm] = toYM.split('-').map(Number); while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${pad(m)}`); m++; if (m > 12) { m = 1; y++; } } return out; }
// 只收普通股與 ETF（和 updater/sources.js 的 keep 相同）
const keep = code => /^[1-9]\d{3}$/.test(code) || /^00\d{2,4}[A-Z]?$/.test(code);

// ---------- 欄位名稱 ----------
const norm = f => strip(f).replace(/\s+/g, '');
// 依序試每個樣式，回傳第一個符合的欄位位置；都沒有 → -1
function col(fields, ...pats) { const F = fields.map(norm); for (const p of pats) { const i = F.findIndex(f => (p instanceof RegExp ? p.test(f) : f === p)); if (i >= 0) return i; } return -1; }
// 其餘（沒有整理成欄位的）原始欄位，去掉空白與 0，避免檔案太大
function extraOf(fields, r, used) { const o = {}; fields.forEach((f, i) => { if (used.includes(i)) return; const v = /<t[hd]/.test(String(r[i])) ? detailKV(r[i]) : strip(r[i]); if (typeof v === 'string' && (v === '' || /^[0.]+$/.test(v.replace(/,/g, '')) || /^<a/.test(String(r[i])))) return; o[norm(f)] = v; }); return o; }
// 證交所新版 rwd 回 { tables:[{fields,data,title}] }；舊版回 { fields1,data1,... }；統一成 tables
function tablesOf(j) {
  if (!j || typeof j !== 'object') return [];
  if (Array.isArray(j.tables)) return j.tables.filter(t => t && Array.isArray(t.fields) && Array.isArray(t.data));
  const out = []; if (Array.isArray(j.fields) && Array.isArray(j.data)) out.push({ title: j.title || '', fields: j.fields, data: j.data });
  for (const k of Object.keys(j)) { const m = k.match(/^fields(\d+)$/); if (m && Array.isArray(j['data' + m[1]])) out.push({ title: j['subtitle' + m[1]] || '', fields: j[k], data: j['data' + m[1]] }); }
  return out;
}
// 「詳細資料」欄是一小段 HTML 表格：<th>停止買賣日期:</th><td>104/01/16</td> … → { 停止買賣日期: '104/01/16', … }
function detailKV(html) {
  const o = {}; const s = String(html || '');
  const re = /<th[^>]*>([\s\S]*?)<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>/g; let m;
  while ((m = re.exec(s))) o[strip(m[1]).replace(/[:：]\s*$/, '')] = strip(m[2]);
  return o;
}
// 一列 → { 欄位名稱: 值 }（詳細資料轉成 kv、其他去 HTML）
function rowObj(fields, r) { const o = {}; fields.forEach((f, i) => { const k = norm(f); const v = r[i]; o[k] = /<t[hd]/.test(String(v)) ? detailKV(v) : strip(v); }); return o; }

// ---------- 連線 ----------
const last = {}; // 每個網站上次請求時間
let GAP = +process.env.PATCH_GAP_MS || 3500; // 同一網站兩次請求至少間隔（毫秒），另加 0～1.5 秒隨機
function setGap(ms) { GAP = ms; }
class Blocked extends Error {}
async function polite(host) { const t = Date.now() - (last[host] || 0); const w = GAP + Math.random() * 1500 - t; if (w > 0) await sleep(w); last[host] = Date.now(); }
// 回傳 { j, text }；HTML（被擋或維護頁）→ 等更久再試；全部失敗丟錯
async function getJSON(url, { method = 'GET', body = null, tries = 5, log = console.log } = {}) {
  const host = new URL(url).host; let lastErr;
  for (let k = 0; k < tries; k++) {
    await polite(host);
    try {
      const r = await fetch(url, { method, body, headers: { 'User-Agent': UA, 'Accept': 'application/json,text/plain,*/*', ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) }, signal: AbortSignal.timeout(60000) });
      const text = await r.text();
      if (r.status === 429 || r.status >= 500) throw new Error('HTTP ' + r.status);
      if (/SECURITY REASONS|安全性考量/.test(text)) throw new Blocked('被網站擋下（安全性考量頁）');
      if (/^\s*</.test(text)) throw new Error('HTML 回應（不是 JSON，多半是維護頁）');
      return { j: JSON.parse(text), text };
    } catch (e) {
      lastErr = e; const wait = (e instanceof Blocked ? 90000 : 8000) * (k + 1);
      log(`  ！${url.replace(/^https:\/\/[^/]+/, '')} 第 ${k + 1} 次失敗：${e.message}；${Math.round(wait / 1000)} 秒後重試`);
      if (k < tries - 1) await sleep(wait);
    }
  }
  throw new Error(`${url}: ${lastErr && lastErr.message}`);
}
const TWSE = 'https://www.twse.com.tw/rwd/zh';
const TPEX = 'https://www.tpex.org.tw/www/zh-tw';
const q = o => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
const twseURL = (path, o) => `${TWSE}/${path}?${q({ ...o, response: 'json' })}`;
const tpexURL = (path, o) => `${TPEX}/${path}?${q({ ...o, response: 'json' })}`;
// 證交所沒資料時 stat 是「很抱歉，沒有符合條件的資料!」之類，不算錯
const twseOK = j => j && (j.stat === 'OK' || j.stat === 'ok');

// ======================================================================
// 解析：每日全市場
// ======================================================================
// 證交所 MI_INDEX（type=ALLBUT0999）→ { prices:[{code,name,o,h,l,c,v,ref,x}], ix }
function parseTwseMiIndex(j) {
  const out = { prices: [], ix: null };
  for (const t of tablesOf(j)) {
    const F = t.fields;
    if (norm(F[0]) === '指數') {
      const ci = col(F, '收盤指數'); const r = t.data.find(r => strip(r[0]) === '發行量加權股價指數');
      if (r && ci >= 0) out.ix = num(r[ci]);
      continue;
    }
    const iCode = col(F, '證券代號'), iC = col(F, '收盤價'); if (iCode < 0 || iC < 0) continue;
    const iName = col(F, '證券名稱'), iV = col(F, '成交股數'), iO = col(F, '開盤價'), iH = col(F, '最高價'), iL = col(F, '最低價'), iS = col(F, /^漲跌\(\+\/-\)$/, /^漲跌$/), iD = col(F, '漲跌價差');
    for (const r of t.data) {
      const code = strip(r[iCode]); if (!keep(code)) continue;
      const c = num(r[iC]); if (!(c > 0)) continue;
      const sign = strip(r[iS]); const diff = num(r[iD]); const x = /X/i.test(sign);
      let ref = null; if (!x && Number.isFinite(diff)) ref = r4(sign.includes('-') ? c + diff : c - diff);
      out.prices.push({ code, name: strip(r[iName]), o: num(r[iO]), h: num(r[iH]), l: num(r[iL]), c, v: Math.round(num(r[iV])) || 0, ref, x });
    }
  }
  return out;
}
// 櫃買 dailyQuotes → [{code,name,o,h,l,c,v,ch,chText,nref,nup,ndn,mgmt}]
// 一般表「上櫃股票行情」與「管理股票」兩張表都收（updater/sources.js 只讀第一張）
function parseTpexQuotes(j) {
  const out = [];
  for (const t of tablesOf(j)) {
    const F = t.fields; const iCode = col(F, '代號'), iC = col(F, '收盤'); if (iCode < 0 || iC < 0) continue;
    const iName = col(F, '名稱'), iCh = col(F, '漲跌'), iO = col(F, '開盤'), iH = col(F, '最高'), iL = col(F, '最低'), iV = col(F, /^成交股數/), iNR = col(F, /^次日參考價/), iNU = col(F, /^次日漲停價/), iND = col(F, /^次日跌停價/);
    const mgmt = /管理/.test(t.title || '');
    for (const r of t.data) {
      const code = strip(r[iCode]); if (!keep(code)) continue;
      out.push({ code, name: strip(r[iName]), o: num(r[iO]), h: num(r[iH]), l: num(r[iL]), c: num(r[iC]), v: Math.round(num(r[iV])) || 0, ch: num(r[iCh]), chText: strip(r[iCh]), nref: iNR >= 0 ? num(r[iNR]) : NaN, nup: iNU >= 0 ? num(r[iNU]) : NaN, ndn: iND >= 0 ? num(r[iND]) : NaN, mgmt });
    }
  }
  return out;
}
// 組一天上櫃：today 當天、prev 前一個上櫃交易日（拿「次日參考價／次日漲停價／次日跌停價」）
// 參考價優先用前一天公布的次日參考價（除權息、減資恢復都正確）；沒有才用 收盤−漲跌
function tpexDay(today, prev) {
  const P = new Map((prev || []).map(r => [r.code, r]));
  const rows = []; const rs = { prevNext: 0, diff: 0, none: 0 };
  for (const r of today) {
    if (!(r.c > 0) || !(r.o > 0) || !(r.h > 0) || !(r.l > 0)) continue; // 沒成交
    const p = P.get(r.code); let ref = null, src = 'none';
    if (p && p.nref > 0) { ref = p.nref; src = 'prevNext'; }
    else if (Number.isFinite(r.ch)) { ref = r4(r.c - r.ch); src = 'diff'; }
    rs[src]++;
    rows.push({ ...r, ref, refSrc: src, up: p && p.nup > 0 && p.nup < 9999 ? p.nup : null, dn: p && p.ndn > 0.01 ? p.ndn : null });
  }
  return { rows, rs };
}

// ======================================================================
// 解析：日曆與指數
// ======================================================================
// 證交所 FMTQIK（每月）→ [{d, ix}]
function parseFmtqik(j) { const out = []; for (const t of tablesOf(j)) { const iD = col(t.fields, '日期'), iX = col(t.fields, /發行量加權股價指數/); if (iD < 0) continue; for (const r of t.data) { const d = toISO(r[iD]); if (d) out.push({ d, ix: iX >= 0 ? num(r[iX]) : null }); } } return out; }
// 證交所 MI_5MINS_HIST（每月加權開高低收）→ [{d,o,h,l,c}]
function parseMi5minsHist(j) { const out = []; for (const t of tablesOf(j)) { const F = t.fields; const iD = col(F, '日期'); if (iD < 0) continue; const iO = col(F, /開盤/), iH = col(F, /最高/), iL = col(F, /最低/), iC = col(F, /收盤/); for (const r of t.data) { const d = toISO(r[iD]); if (d) out.push({ d, o: num(r[iO]), h: num(r[iH]), l: num(r[iL]), c: num(r[iC]) }); } } return out; }
// 櫃買 indexInfo/inx（每月櫃買指數）→ [{d,o,h,l,c}]
function parseTpexInx(j) { const out = []; for (const t of tablesOf(j)) { const F = t.fields; const iD = col(F, '日期'); if (iD < 0) continue; const iO = col(F, /^開市/, /開盤/), iH = col(F, /最高/), iL = col(F, /最低/), iC = col(F, /^收市/, /收盤/); for (const r of t.data) { const d = toISO(r[iD]); if (d) out.push({ d, o: num(r[iO]), h: num(r[iH]), l: num(r[iL]), c: num(r[iC]) }); } } return out; }
// 開休市日期表：櫃買回 { data:{ html } }、證交所回 tables 或 data → [[名稱, 日期, 星期, 說明]]
function parseHoliday(j) {
  if (j && j.data && typeof j.data.html === 'string') {
    const rows = []; const html = j.data.html;
    for (const tr of html.match(/<tr[\s\S]*?<\/tr>/g) || []) { const c = (tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/g) || []).map(strip); if (c.length >= 3) rows.push(c); }
    return rows;
  }
  const ts = tablesOf(j); if (ts.length) return ts.flatMap(t => t.data.map(r => r.map(strip)));
  return [];
}
// 從開休市表的說明找「於 X月Y日（星期六）補行上班」
function makeupSaturdays(rows, year) {
  const out = new Set();
  for (const r of rows) for (const m of r.join(' ').matchAll(/(\d{1,2})月(\d{1,2})日\s*[（(]\s*(?:星期|週)?六\s*[)）]\s*補行上班/g)) out.add(`${year}-${pad(m[1])}-${pad(m[2])}`);
  return [...out].sort();
}

// ======================================================================
// 解析：個股月成交（新股前段、參考價核對）
// ======================================================================
// 證交所 STOCK_DAY → [{d,o,h,l,c,v,ref,x}]（成交股數＝股）
function parseTwseStockDay(j) {
  const out = []; for (const t of tablesOf(j)) { const F = t.fields; const iD = col(F, '日期'); if (iD < 0) continue;
    const iV = col(F, '成交股數'), iO = col(F, '開盤價'), iH = col(F, '最高價'), iL = col(F, '最低價'), iC = col(F, '收盤價'), iX = col(F, '漲跌價差');
    for (const r of t.data) { const d = toISO(r[iD]); if (!d) continue; const c = num(r[iC]); const s = signed(r[iX]);
      out.push({ d, o: num(r[iO]), h: num(r[iH]), l: num(r[iL]), c, v: Math.round(num(r[iV])) || 0, ref: (c > 0 && !s.x && Number.isFinite(s.v)) ? r4(c - s.v) : null, x: s.x, diffText: strip(r[iX]) }); } }
  return out;
}
// 櫃買 tradingStock → [{d,o,h,l,c,v,ref,first}]（成交張數 × 1000 ＝ 股，零股不含）
function parseTpexTradingStock(j) {
  const out = []; for (const t of tablesOf(j)) { const F = t.fields; const iD = col(F, '日期'); if (iD < 0) continue;
    const iV = col(F, /^成交張數/, /^成交股數/), iO = col(F, '開盤'), iH = col(F, '最高'), iL = col(F, '最低'), iC = col(F, '收盤'), iX = col(F, '漲跌');
    const lots = /張/.test(norm(F[iV] || ''));
    for (const r of t.data) { const d = toISO(r[iD]); if (!d) continue; const c = num(r[iC]); const ch = num(r[iX]);
      out.push({ d, o: num(r[iO]), h: num(r[iH]), l: num(r[iL]), c, v: Math.round(num(r[iV]) * (lots ? 1000 : 1)) || 0, ref: (c > 0 && Number.isFinite(ch)) ? r4(c - ch) : null, first: /[*＊]/.test(String(r[iD])), diffText: strip(r[iX]) }); } }
  return out;
}

// ======================================================================
// 解析：除權息計算結果表
// ======================================================================
// 證交所 TWT49U、櫃買 exDailyQ 欄位名稱不同，這裡統一成：
// { d, code, name, pc(除權息前收盤), ref(除權息參考價), base(開盤競價基準／開始交易基準價), refNoDiv(減除股利參考價), up, dn, kind(權/息/權息), value(權值+息值), cash, stockPer1000, raw }
function parseExRight(j, mkt) {
  const out = [];
  for (const t of tablesOf(j)) {
    const F = t.fields; const iD = col(F, /^資料日期$/, /^除權息日期$/, /日期$/), iCode = col(F, /^股票代號$/, /^代號$/), iRef = col(F, /^除權息參考價$/);
    if (iD < 0 || iCode < 0 || iRef < 0) continue;
    const iName = col(F, /^股票名稱$/, /^名稱$/), iPc = col(F, /^除權息前收盤價$/), iBase = col(F, /^開盤競價基準$/, /^開始交易基準價$/), iNoDiv = col(F, /^減除股利參考價$/), iUp = col(F, /^漲停價/), iDn = col(F, /^跌停價/), iKind = col(F, /^權\/息$/), iVal = col(F, /^權值\+息值$/), iCash = col(F, /^現金股利$/, /^息值$/), iStk = col(F, /^每仟股無償配股$/);
    for (const r of t.data) {
      const d = toISO(r[iD]); const code = strip(r[iCode]); if (!d || !code) continue;
      const g = i => (i >= 0 ? num(r[i]) : null); const fix = v => (v === null || !Number.isFinite(v) ? null : v);
      out.push({ mkt, d, code, name: iName >= 0 ? strip(r[iName]) : '', pc: fix(g(iPc)), ref: fix(g(iRef)), base: fix(g(iBase)), refNoDiv: fix(g(iNoDiv)), up: fix(g(iUp)), dn: fix(g(iDn)), kind: iKind >= 0 ? strip(r[iKind]) : '', value: fix(g(iVal)), cash: fix(g(iCash)), stockPer1000: fix(g(iStk)), raw: extraOf(F, r, [iD, iCode, iName, iPc, iRef, iBase, iNoDiv, iUp, iDn, iKind, iVal, iCash, iStk]) });
    }
  }
  return out;
}

// ======================================================================
// 解析：減資／變更面額／ETF 分割、反分割 恢復買賣參考價
// ======================================================================
// type：'減資' | '變更面額' | 'ETF分割' | 'ETF反分割' | 'ETF分割或反分割'
// → { mkt, type, d(恢復買賣日), code, name, pc(停止買賣前收盤), ref(恢復買賣參考價), base(開始交易基準價), up, dn, exRef(除權參考價), reason, detail{}, raw }
function parseResume(j, mkt, type) {
  const out = [];
  for (const t of tablesOf(j)) {
    const F = t.fields;
    const iD = col(F, /^恢復買賣日期$/, /^恢復交易日期$/, /恢復.*日期$/, /^日期$/), iCode = col(F, /^股票代號$/, /^證券代號$/, /^代號$/), iRef = col(F, /^恢復買賣參考價/, /^減資恢復買賣開始日參考價格$/, /^恢復買賣開始參考價$/, /^恢復交易參考價/, /^(?!除權).*參考價(格)?$/);
    if (iD < 0 || iCode < 0 || iRef < 0) continue;
    const iName = col(F, /^名稱$/, /^股票名稱$/, /^證券名稱$/), iPc = col(F, /收盤價/), iBase = col(F, /^開始交易基準價$/, /^開盤競價基準$/), iUp = col(F, /^漲停價/), iDn = col(F, /^跌停價/), iEx = col(F, /^除權參考價$/), iWhy = col(F, /原因$/), iDet = col(F, /^詳細資料$/);
    for (const r of t.data) {
      const d = toISO(r[iD]); const code = strip(r[iCode]).replace(/[*＊]/g, ''); if (!d || !code) continue;
      const g = i => { if (i < 0) return null; const v = num(r[i]); return Number.isFinite(v) ? v : null; };
      out.push({ mkt, type, d, code, name: iName >= 0 ? strip(r[iName]).replace(/[*＊]\s*$/, '') : '', pc: g(iPc), ref: g(iRef), base: g(iBase), up: g(iUp), dn: g(iDn), exRef: g(iEx), reason: iWhy >= 0 ? strip(r[iWhy]) : '', detail: iDet >= 0 ? detailKV(r[iDet]) : {}, raw: rowObj(F.filter((_, i) => i !== iDet), r.filter((_, i) => i !== iDet)) });
    }
  }
  return out;
}

module.exports = { sleep, strip, num, signed, r2, r4, toISO, ymd8, slash, dow, addDays, months, keep, col, norm, tablesOf, detailKV, rowObj, getJSON, setGap, Blocked, twseURL, tpexURL, twseOK,
  parseTwseMiIndex, parseTpexQuotes, tpexDay, parseFmtqik, parseMi5minsHist, parseTpexInx, parseHoliday, makeupSaturdays, parseTwseStockDay, parseTpexTradingStock, parseExRight, parseResume };
