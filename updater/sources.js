// 抓一個交易日的上市（證交所 MI_INDEX）與上櫃（櫃買中心 dailyQuotes）全部股票行情
// 回傳 { stocks:[{code,name,market}], prices:[{code,d,o,h,l,c,v,ref}], index:{d,c}|null }
const UA = { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } };
const num = x => { const s = String(x ?? '').replace(/,/g, '').replace(/<[^>]*>/g, '').trim(); const v = parseFloat(s); return Number.isFinite(v) ? v : NaN; };
// 只收普通股與 ETF：4 位數字代號，或 00 開頭的 ETF（例如 0050、00631L）
const keep = code => /^[1-9]\d{3}$/.test(code) || /^00\d{2,4}[A-Z]?$/.test(code);

async function getJSON(url, tries = 3) {
  for (let k = 0; k < tries; k++) {
    try { const r = await fetch(url, { ...UA, signal: AbortSignal.timeout(90000) }); const t = await r.text(); /* 90 秒沒抓完就重來，免得卡住整個更新 */ return JSON.parse(t); }
    catch (e) { if (k === tries - 1) throw new Error(`${url}: ${e.message}`); await new Promise(r => setTimeout(r, 5000 * (k + 1))); }
  }
}

// ymd: 'YYYY-MM-DD'
async function twse(ymd) {
  const j = await getJSON(`https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=${ymd.replace(/-/g, '')}&type=ALLBUT0999&response=json`);
  if (j.stat !== 'OK' || !j.tables) return null; // 非交易日
  const out = { stocks: [], prices: [], index: null };
  for (const t of j.tables) {
    if (!t.data || !t.fields) continue;
    if (t.fields[0] === '指數') {
      const r = t.data.find(r => String(r[0]).trim() === '發行量加權股價指數');
      if (r) out.index = { d: ymd, c: num(r[1]) };
    } else if (t.fields[0] === '證券代號') {
      for (const r of t.data) {
        const code = String(r[0]).trim(); if (!keep(code)) continue;
        const c = num(r[8]); if (!(c > 0)) continue; // 當天沒成交
        const sign = String(r[9]).replace(/<[^>]*>/g, '').trim(); // + - X 或空白
        const diff = num(r[10]);
        let ref = NaN;
        if (sign.includes('X')) ref = NaN; // 除權息日：漲跌欄只標 X，參考價另外查 TWT49U
        else if (Number.isFinite(diff)) ref = sign.includes('-') ? c + diff : c - diff; // 參考價 = 收盤 − 漲跌
        out.stocks.push({ code, name: String(r[1]).trim(), market: 'TWSE' });
        out.prices.push({ code, d: ymd, o: num(r[5]), h: num(r[6]), l: num(r[7]), c, v: Math.round(num(r[2])), ref: Number.isFinite(ref) ? +ref.toFixed(4) : null, x: sign.includes('X') });
      }
    }
  }
  // 除權息日的參考價：證交所除權息計算結果表
  if (out.prices.some(p => p.x)) {
    await new Promise(r => setTimeout(r, 1500));
    const ymd8 = ymd.replace(/-/g, '');
    // 只試一次：這個頁面常被證交所擋，擋到時改由 plan.js 用開盤缺口估計配息
    const t = await getJSON(`https://www.twse.com.tw/rwd/zh/exRight/TWT49U?startDate=${ymd8}&endDate=${ymd8}&response=json`, 1).catch(() => null);
    const refs = {};
    (t && t.data || []).forEach(r => { refs[String(r[1]).trim()] = num(r[4]); });
    out.prices.forEach(p => { if (p.x && refs[p.code] > 0) p.ref = refs[p.code]; });
  }
  out.prices.forEach(p => delete p.x);
  return out;
}

// 櫃買 dailyQuotes 的欄位位置（用欄位名稱找，空白不算）；找不到就用舊的固定位置
const normF = f => String(f ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, '');
function tpexCols(F) {
  const N = F.map(normF), at = (re, dft) => { const i = N.findIndex(f => re.test(f)); return i >= 0 ? i : dft; };
  return { code: at(/^代號$/, 0), name: at(/^名稱$/, 1), c: at(/^收盤$/, 2), ch: at(/^漲跌$/, 3), o: at(/^開盤$/, 4), h: at(/^最高$/, 5), l: at(/^最低$/, 6), v: at(/^成交股數/, 8), nref: at(/^次日參考價$/, -1) };
}
// 所有有「代號」欄的表（一般的「上櫃股票行情」和「管理股票」）
const tpexTables = j => (j && j.tables || []).filter(t => t && Array.isArray(t.fields) && Array.isArray(t.data) && t.fields.some(f => normF(f) === '代號'));
// 同一次執行裡抓過的日子留著（查「次日參考價」要看前一天，不必再抓一次）
const rawMemo = new Map();
async function tpexRaw(ymd) { if (rawMemo.has(ymd)) return rawMemo.get(ymd); const j = await getJSON(`https://www.tpex.org.tw/www/zh-tw/afterTrading/dailyQuotes?date=${ymd.replace(/-/g, '/')}&response=json`); rawMemo.set(ymd, j); return j; }
// 一天的「次日參考價」：{ 代號: 價格 }（沒有資料回 null）
function tpexNextRef(j) {
  const m = {}; let any = false;
  for (const t of tpexTables(j)) { const K = tpexCols(t.fields); if (K.nref < 0) continue;
    for (const r of t.data) { any = true; const code = String(r[K.code]).trim(), v = num(r[K.nref]); if (v > 0) m[code] = v; } }
  return any ? m : null;
}
// 櫃買除權息計算結果表（當天）：{ 代號: 除權息參考價 }
async function tpexExRef(ymd) {
  const s = ymd.replace(/-/g, '/');
  const j = await getJSON(`https://www.tpex.org.tw/www/zh-tw/bulletin/exDailyQ?startDate=${s}&endDate=${s}&response=json`, 1);
  const m = {};
  for (const t of (j && j.tables || [])) { if (!t || !t.fields || !t.data) continue; const N = t.fields.map(normF);
    const iC = N.findIndex(f => f === '代號' || f === '股票代號'), iR = N.findIndex(f => f === '除權息參考價'); if (iC < 0 || iR < 0) continue;
    for (const r of t.data) { const v = num(r[iR]); if (v > 0) m[String(r[iC]).trim()] = v; } }
  return m;
}

// 上櫃一天。參考價＝收盤 − 漲跌；除權息日（還有減資恢復買賣等）「漲跌」欄是文字（除息／除權／除權息），
// 這時改用前一個上櫃交易日公布的「次日參考價」，再沒有才查當天的除權息計算結果表。
// opts.raw / opts.prevRaw / opts.exRef：測試用（直接給回應，不連網）
async function tpex(ymd, opts = {}) {
  const j = opts.raw || await tpexRaw(ymd);
  const tabs = tpexTables(j);
  if (!tabs.length || !tabs.some(t => t.data.length)) return null;
  const out = { stocks: [], prices: [] }, need = [], seen = new Set();
  for (const t of tabs) { const K = tpexCols(t.fields);
    for (const r of t.data) {
      const code = String(r[K.code]).trim(); if (!keep(code)) continue;
      const c = num(r[K.c]); if (!(c > 0)) continue;
      const ch = num(r[K.ch]);
      const p = { code, d: ymd, o: num(r[K.o]), h: num(r[K.h]), l: num(r[K.l]), c, v: Math.round(num(r[K.v])), ref: Number.isFinite(ch) ? +(c - ch).toFixed(4) : null };
      if (seen.has(code)) continue; seen.add(code); // 兩張表重複的只留第一筆
      out.stocks.push({ code, name: String(r[K.name]).trim(), market: 'TPEx' });
      out.prices.push(p); if (p.ref == null) need.push(p);
    } }
  if (need.length) {
    // 前一個上櫃交易日（往前找最多 12 天）的次日參考價
    let prev = opts.prevRaw ? tpexNextRef(opts.prevRaw) : null;
    if (!prev && !opts.raw) for (let k = 1; k <= 12 && !prev; k++) {
      const pd = new Date(Date.parse(ymd + 'T00:00:00Z') - k * 864e5); if (pd.getUTCDay() === 0) continue;
      await new Promise(r => setTimeout(r, 1500));
      prev = tpexNextRef(await tpexRaw(pd.toISOString().slice(0, 10)).catch(() => null));
    }
    if (prev) need.forEach(p => { if (prev[p.code] > 0) p.ref = prev[p.code]; });
    const left = need.filter(p => p.ref == null);
    if (left.length) {
      const ex = opts.exRef || (opts.raw ? {} : await tpexExRef(ymd).catch(() => ({})));
      left.forEach(p => { if (ex[p.code] > 0) p.ref = ex[p.code]; });
    }
  }
  return out;
}

async function day(ymd) {
  const a = await twse(ymd);
  if (!a) return null; // 證交所說不是交易日就跳過
  await new Promise(r => setTimeout(r, 1500));
  const b = await tpex(ymd).catch(e => { console.warn('TPEx failed', ymd, e.message); return null; });
  const ok = p => p.o > 0 && p.h > 0 && p.l > 0;
  return { stocks: [...a.stocks, ...(b ? b.stocks : [])], prices: [...a.prices, ...(b ? b.prices : [])].filter(ok), index: a.index, tpexOk: !!b };
}

module.exports = { day, twse, tpex, getJSON };
