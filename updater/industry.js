// 上市櫃產業別（證交所、櫃買中心公開資料）：{ 代號: 產業代碼 }，抓不到就回傳空物件（雷達顯示「未分類」）
const UA = { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', Accept: 'application/json' } };
const pick = (o, keys) => { for (const k of keys) if (o[k] != null && String(o[k]).trim()) return String(o[k]).trim(); return null; };
async function one(url, codeKeys, indKeys) {
  const r = await fetch(url, UA); const j = await r.json(); const out = {};
  for (const o of Array.isArray(j) ? j : []) { const c = pick(o, codeKeys), i = pick(o, indKeys); if (c && i) out[c] = i.padStart(2, '0'); }
  return out;
}
async function industry() {
  const [a, b] = await Promise.all([
    one('https://openapi.twse.com.tw/v1/opendata/t187ap03_L', ['公司代號', 'Code'], ['產業別', 'Industry']).catch(e => { console.log('上市產業別抓取失敗：', e.message); return {}; }),
    one('https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O', ['SecuritiesCompanyCode', '公司代號'], ['SecuritiesIndustryCode', '產業別']).catch(e => { console.log('上櫃產業別抓取失敗：', e.message); return {}; }),
  ]);
  return { ...b, ...a };
}
module.exports = { industry };
