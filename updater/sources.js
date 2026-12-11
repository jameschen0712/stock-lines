// 抓一個交易日的上市（證交所 MI_INDEX）與上櫃（櫃買中心 dailyQuotes）全部股票行情
// 回傳 { stocks:[{code,name,market}], prices:[{code,d,o,h,l,c,v,ref}], index:{d,c}|null }
const UA = { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } };
const num = x => { const s = String(x ?? '').replace(/,/g, '').replace(/<[^>]*>/g, '').trim(); const v = parseFloat(s); return Number.isFinite(v) ? v : NaN; };
// 只收普通股與 ETF：4 位數字代號，或 00 開頭的 ETF（例如 0050、00631L）
const keep = code => /^[1-9]\d{3}$/.test(code) || /^00\d{2,4}[A-Z]?$/.test(code);

async function getJSON(url, tries = 3) {
  for (let k = 0; k < tries; k++) {
    try { const r = await fetch(url, UA); const t = await r.text(); return JSON.parse(t); }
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

async function tpex(ymd) {
  const j = await getJSON(`https://www.tpex.org.tw/www/zh-tw/afterTrading/dailyQuotes?date=${ymd.replace(/-/g, '/')}&response=json`);
  const t = j.tables && j.tables[0];
  if (!t || !t.data || !t.data.length) return null;
  const out = { stocks: [], prices: [] };
  for (const r of t.data) {
    const code = String(r[0]).trim(); if (!keep(code)) continue;
    const c = num(r[2]); if (!(c > 0)) continue;
    const ch = num(r[3]);
    out.stocks.push({ code, name: String(r[1]).trim(), market: 'TPEx' });
    out.prices.push({ code, d: ymd, o: num(r[4]), h: num(r[5]), l: num(r[6]), c, v: Math.round(num(r[8])), ref: Number.isFinite(ch) ? +(c - ch).toFixed(4) : null });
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

module.exports = { day, twse, tpex };
