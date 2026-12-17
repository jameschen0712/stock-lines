// 「543 選股法」回測用的基本面資料：網址、解析（純函式，可離線測試）、日期規則、CSV 讀寫、衍生指標。
// 抓資料在 tools/fund/fetch.mjs（只在 GitHub Actions 跑），測試 tools/fund/test_parse.mjs，檢查 tools/fund/check.mjs。
// 欄位一律用「欄位名稱」找位置，不寫死第幾欄（證交所、櫃買、公開資訊觀測站都改過欄位順序）。
import zlib from 'node:zlib';
import { decode, isBlocked, isEmptyPage } from '../revenue_lib.mjs';
export { decode, isBlocked, isEmptyPage };

export const pad = n => String(n).padStart(2, '0');
export const strip = x => String(x ?? '')
  .replace(/<br\s*\/?>/gi, '').replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;?/gi, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/[\s　]+/g, ' ').trim();
// 欄位名稱正規化：去空白、全形／半形括號、斜線，方便比對
export const nk = s => strip(s).replace(/[\s()（）［］\[\]／/]/g, '');
// 「1,234.5」「-12」「(1,234)」→ 數字；「-」「N/A」「--」空白 → null
export function num(x) {
  let s = strip(x).replace(/,/g, '').replace(/[元股％%]|\/股|／股/g, '').trim();
  let neg = false; const m = s.match(/^\((.*)\)$/); if (m) { s = m[1]; neg = true; }
  if (!/^[+-]?\d*\.?\d+$/.test(s)) return null;
  const v = parseFloat(s); return neg ? -v : v;
}
export const r4 = v => (v == null || !Number.isFinite(v) ? null : Math.round(v * 1e4) / 1e4);
export const isStock = c => /^[1-9]\d{3}$/.test(c); // 只收 4 位數普通股（排除 ETF、權證、特別股）
// 民國／西元日期 → YYYY-MM-DD：113/01/02、113年01月02日、20240102、2024/01/02
export function toISO(s) {
  s = strip(s).replace(/[*＊]/g, ''); let m;
  if ((m = s.match(/^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})$/))) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  if ((m = s.match(/^(\d{2,3})[\/.年-](\d{1,2})[\/.月-](\d{1,2})日?$/))) return `${+m[1] + 1911}-${pad(m[2])}-${pad(m[3])}`;
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}
export const addDays = (d, k) => new Date(Date.parse(d + 'T00:00:00Z') + k * 864e5).toISOString().slice(0, 10);
export const dow = d => new Date(d + 'T00:00:00Z').getUTCDay();
export const monthEnd = ym => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const colOf = (F, ...pats) => { const N = F.map(nk); for (const p of pats) { const i = N.findIndex(f => (p instanceof RegExp ? p.test(f) : f === p)); if (i >= 0) return i; } return -1; };

// ======================================================================
// 季報可用日：法定公布截止日（一般公司，IFRS）。Q1 5/15、Q2 8/14、Q3 11/14、年報（Q4）隔年 3/31。
// avail＝截止日的下一天（截止日當天收盤後才確定全部公布，回測從 avail 這天起才能用）。
// 註：金融保險業截止日不同，但本資料集預設排除金融保險業。
// ======================================================================
export function deadline(y, q) {
  return q === 1 ? `${y}-05-15` : q === 2 ? `${y}-08-14` : q === 3 ? `${y}-11-14` : `${y + 1}-03-31`;
}
export const availOf = (y, q) => addDays(deadline(y, q), 1);

// ======================================================================
// 本益比、殖利率、股價淨值比（每日全市場）
// ======================================================================
const TWSE = 'https://www.twse.com.tw/rwd/zh';
const TPEX = 'https://www.tpex.org.tw/www/zh-tw';
export const twseBwURL = d => `${TWSE}/afterTrading/BWIBBU_d?date=${d.replace(/-/g, '')}&selectType=ALL&response=json`;
export const tpexPeURL = d => `${TPEX}/afterTrading/peQryDate?date=${d.replace(/-/g, '/')}&response=json`;
// 證交所舊版／新版 JSON → [{fields,data}]
export function tablesOf(j) {
  if (!j || typeof j !== 'object') return [];
  if (Array.isArray(j.tables)) return j.tables.filter(t => t && Array.isArray(t.fields) && Array.isArray(t.data));
  return Array.isArray(j.fields) && Array.isArray(j.data) ? [{ fields: j.fields, data: j.data }] : [];
}
// 回傳 { rows:[{code,name,pe,pb,yld,close,div,divYear,fq}], empty }
// 證交所 BWIBBU_d：2014 年版只有 本益比、殖利率、股價淨值比；新版多了 收盤價、股利年度、財報年/季。
// 櫃買 peQryDate：本益比、每股股利、股利年度、殖利率、股價淨值比（每股股利＝現金＋股票股利，見官方附註）。
export function parseValuation(j) {
  const rows = [];
  for (const t of tablesOf(j)) {
    const F = t.fields;
    const iC = colOf(F, '證券代號', '股票代號'); const iPE = colOf(F, '本益比'); if (iC < 0 || iPE < 0) continue;
    const iN = colOf(F, '證券名稱', '公司名稱', '股票名稱'), iPB = colOf(F, '股價淨值比'), iY = colOf(F, /^殖利率/),
      iClose = colOf(F, '收盤價'), iDiv = colOf(F, '每股股利'), iDY = colOf(F, '股利年度'), iFQ = colOf(F, /^財報年季$/);
    for (const r of t.data) {
      const code = strip(r[iC]); if (!isStock(code)) continue;
      const dy = iDY >= 0 ? num(r[iDY]) : null; const fq = iFQ >= 0 ? strip(r[iFQ]) : '';
      rows.push({
        code, name: iN >= 0 ? strip(r[iN]).replace(/[*＊]$/, '') : '',
        pe: num(r[iPE]), pb: iPB >= 0 ? num(r[iPB]) : null, yld: iY >= 0 ? num(r[iY]) : null,
        close: iClose >= 0 ? num(r[iClose]) : null, div: iDiv >= 0 ? r4(num(r[iDiv])) : null,
        divYear: dy == null ? null : (dy < 1911 ? dy + 1911 : dy),
        fq: /^\d{2,3}\/\d$/.test(fq) ? `${+fq.split('/')[0] + 1911}Q${fq.split('/')[1]}` : '',
      });
    }
  }
  return { rows, empty: rows.length === 0 };
}

// ======================================================================
// 股利（除權息結果）
// ======================================================================
export const twse49uURL = (a, b) => `${TWSE}/exRight/TWT49U?startDate=${a.replace(/-/g, '')}&endDate=${b.replace(/-/g, '')}&response=json`;
export const twse49uDetailURL = (code, d) => `${TWSE}/exRight/TWT49UDetail?STK_NO=${code}&T1=${d.replace(/-/g, '')}&response=json`;
export const tpexExURL = (a, b) => `${TPEX}/bulletin/exDailyQ?startDate=${a.replace(/-/g, '/')}&endDate=${b.replace(/-/g, '/')}&response=json`;
// 證交所 TWT49U → [{code,name,exd,kind,value,cash,stock,needDetail}]
// 「息」：權值+息值 就是現金股利（官方小數有誤差，例 2330 2014-07-14 現金 3 元，表上 2.999912 → 取 4 位小數 2.9999）
// 「權」：現金 0；「權息」：要再查 TWT49UDetail 拆現金與配股
export function parseTwse49U(j) {
  const out = [];
  for (const t of tablesOf(j)) {
    const F = t.fields; const iC = colOf(F, '股票代號'), iD = colOf(F, '資料日期'), iV = colOf(F, '權值+息值'), iK = colOf(F, '權息');
    if (iC < 0 || iD < 0 || iK < 0) continue; const iN = colOf(F, '股票名稱');
    for (const r of t.data) {
      const code = strip(r[iC]); if (!isStock(code)) continue;
      const kind = strip(r[iK]); const value = r4(num(r[iV]));
      const rec = { code, name: strip(r[iN]), exd: toISO(r[iD]), kind, value, cash: null, stock: null, needDetail: false };
      if (kind === '息') { rec.cash = value; rec.stock = 0; } else if (kind === '權') { rec.cash = 0; } else rec.needDetail = true;
      out.push(rec);
    }
  }
  return out;
}
// TWT49UDetail → { cash: 每股現金股利（元）, stock: 每千股無償配股（股） }
export function parseTwse49UDetail(j) {
  for (const t of tablesOf(j)) {
    const F = t.fields; const iCash = colOf(F, /除息$/), iS = colOf(F, /每千股無償配股$/);
    const r = t.data[0]; if (!r || iCash < 0) continue;
    return { cash: r4(num(r[iCash]) ?? 0), stock: iS >= 0 ? r4(num(r[iS])) : null };
  }
  return null;
}
// 櫃買 exDailyQ → [{code,name,exd,kind,value,cash,stock}]（現金股利、每仟股無償配股 直接有）
export function parseTpexEx(j) {
  const out = [];
  for (const t of tablesOf(j)) {
    const F = t.fields; const iC = colOf(F, '代號'), iD = colOf(F, '除權息日期'), iCash = colOf(F, '現金股利');
    if (iC < 0 || iD < 0 || iCash < 0) continue;
    const iN = colOf(F, '名稱'), iK = colOf(F, '權息'), iV = colOf(F, '權值+息值'), iS = colOf(F, '每仟股無償配股');
    for (const r of t.data) {
      const code = strip(r[iC]); if (!isStock(code)) continue;
      out.push({ code, name: strip(r[iN]).replace(/[*＊]$/, ''), exd: toISO(r[iD]), kind: strip(r[iK]).replace(/^除/, ''), value: r4(num(r[iV])), cash: r4(num(r[iCash]) ?? 0), stock: iS >= 0 ? r4(num(r[iS])) : null });
    }
  }
  return out;
}

// ======================================================================
// 季報（公開資訊觀測站 彙總報表）
//   t163sb04 綜合損益表、t163sb05 資產負債表；POST 表單，TYPEK=sii 上市／otc 上櫃，year＝民國年，season＝01～04
//   損益表是「年初到該季累計」（Q4＝全年）；資產負債表是季底時點數。金額單位：新台幣千元；每股盈餘、每股淨值單位：元。
// ======================================================================
// 只用 mopsov（舊版站）：probe 實測 mops.twse.com.tw 的 ajax 一律回 947 bytes 的阻擋頁，打了只會增加被封的風險
export const MOPS_HOSTS = process.env.FUND_MOPS_HOSTS ? process.env.FUND_MOPS_HOSTS.split(',') : ['mopsov.twse.com.tw'];
export function mopsReq(host, rpt, typek, y, q) {
  const base = /^https?:\/\//.test(host) ? host : `https://${host}`;
  return {
    url: `${base}/mops/web/ajax_${rpt}`,
    body: `encodeURIComponent=1&step=1&firstin=1&off=1&isQuery=Y&TYPEK=${typek}&year=${y - 1911}&season=${pad(q)}`,
    referer: `${base}/mops/web/${rpt}`,
  };
}
// 欄位：每個鍵依序試幾個名稱（正規化後比對，去掉空白與括號）
export const IS_COLS = {
  rev: [/^營業收入$/, /^營業收入合計$/, /^收入$/, /^收益$/, /^收入合計$/, /^收益合計$/],
  cost: [/^營業成本$/, /^營業成本合計$/],
  gross: [/^營業毛利毛損淨額$/, /^營業毛利毛損$/],
  opInc: [/^營業利益損失$/],
  pretax: [/^稅前淨利淨損$/, /^繼續營業單位稅前淨利淨損$/, /^繼續營業單位稅前損益$/, /^繼續營業單位稅前純益純損$/],
  net: [/^本期淨利淨損$/, /^本期稅後淨利淨損$/],
  netParent: [/^淨利淨損歸屬於母公司業主$/, /^淨利損歸屬於母公司業主$/],
  eps: [/^基本每股盈餘元$/, /^基本每股盈餘$/, /^每股盈餘$/],
};
export const BS_COLS = {
  curAssets: [/^流動資產$/],
  assets: [/^資產總計$/, /^資產總額$/, /^資產合計$/],
  curLiab: [/^流動負債$/],
  liab: [/^負債總計$/, /^負債總額$/, /^負債合計$/],
  capital: [/^股本$/],
  equityParent: [/^歸屬於母公司業主之權益合計$/, /^歸屬於母公司業主權益合計$/, /^歸屬於母公司業主之權益$/],
  equity: [/^權益總計$/, /^權益總額$/, /^權益合計$/],
  bvps: [/^每股參考淨值$/],
};
// 一張 HTML 裡所有表格 → [{ head:[欄名], rows:[[格子]] }]（表頭是含「公司代號」的那一列；中間重複的表頭列略過）
// 不靠 <table> 切（版面可能有巢狀表格）：整份文件逐列掃，遇到不同的表頭列就開新表
export function htmlTables(html) {
  const out = []; let cur = null;
  const s = String(html).replace(/<\/?(tbody|thead)[^>]*>/gi, '');
  for (const rm of s.matchAll(/<tr[\s>][\s\S]*?(?=<tr[\s>]|<\/table>|$)/gi)) {
    const cells = [...rm[0].matchAll(/<t[hd](?=[\s>])[^>]*>([\s\S]*?)(?=<t[hd][\s>]|<\/tr>|<\/table>|$)/gi)]
      .map(c => strip(c[1].replace(/<\/t[hd]>[\s\S]*$/i, '')));
    if (!cells.length) continue;
    if (cells.some(c => nk(c) === '公司代號')) {
      const sig = cells.map(nk).join('|');
      if (!cur || cur.sig !== sig) { cur = { sig, head: cells, rows: [] }; out.push(cur); }
      continue;
    }
    if (cur && cells.length >= cur.head.length - 1) cur.rows.push(cells);
  }
  return out.map(({ head, rows }) => ({ head, rows }));
}
// 一份彙總報表 → { rows:[{code,name,fmt,...欄位}], tables:[{fmt,n,head}] }
// fmt（依 2014Q1 真實回應的表頭）：損益表
//   有「營業毛利」→ gen（一般產業，上市約 770 家）
//   有「利息淨收益」→ bank（銀行、金控、票券）
//   有「收益」＋「支出及費用」→ sec（證券期貨）
//   有「營業收入」＋「營業成本」但沒有毛利 → ins（保險）
//   有「收入」＋「支出」→ mix（異業：新纖、中纖、龍邦、三商等少數一般公司，沒有毛利欄）
//   資產負債表有「流動資產」→ gen；否則 fin
export function parseMops(html, rpt) {
  const COLS = rpt === 't163sb04' ? IS_COLS : BS_COLS;
  const rows = [], tables = [];
  for (const t of htmlTables(html)) {
    const N = t.head.map(nk); const iC = N.indexOf('公司代號'); const iN = N.indexOf('公司名稱');
    if (iC < 0) continue;
    const idx = {}; for (const [k, pats] of Object.entries(COLS)) { idx[k] = -1; for (const p of pats) { const i = N.findIndex(f => p.test(f)); if (i >= 0) { idx[k] = i; break; } } }
    let fmt;
    if (rpt === 't163sb04') fmt = N.some(f => /^營業毛利/.test(f)) ? 'gen' : N.some(f => /利息淨收益/.test(f)) ? 'bank' : N.includes('收益') && N.includes('支出及費用') ? 'sec' : N.includes('營業收入') && N.includes('營業成本') ? 'ins' : N.includes('收入') && N.includes('支出') ? 'mix' : 'other';
    else fmt = N.includes('流動資產') ? 'gen' : 'fin';
    let n = 0;
    for (const r of t.rows) {
      const code = strip(r[iC]); if (!isStock(code)) continue;
      const o = { code, name: iN >= 0 ? strip(r[iN]) : '', fmt };
      for (const k of Object.keys(COLS)) o[k] = idx[k] >= 0 ? num(r[idx[k]]) : null;
      rows.push(o); n++;
    }
    tables.push({ fmt, n, head: t.head });
  }
  return { rows, tables };
}
export const mopsEmpty = html => isEmptyPage(html) || /查詢無資料|無符合|查無/.test(html || '');

// ======================================================================
// CSV（gzip）
// ======================================================================
export function toCSV(rows, cols) {
  const esc = v => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n') + '\n';
}
export function fromCSV(text) {
  const lines = String(text).split('\n').filter(Boolean); if (!lines.length) return [];
  const split = l => { const o = []; let cur = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === ',') { o.push(cur); cur = ''; } else cur += ch; } o.push(cur); return o; };
  const H = split(lines[0]);
  return lines.slice(1).map(l => { const v = split(l); const o = {}; H.forEach((h, i) => { o[h] = v[i] ?? ''; }); return o; });
}
export const gz = s => zlib.gzipSync(Buffer.from(s), { level: 9 });
export const gunz = b => zlib.gunzipSync(b).toString('utf8');

export const VAL_COLS = ['d', 'code', 'mkt', 'pe', 'pb', 'yld', 'close', 'div', 'divYear', 'fq', 'avail'];
export const FIN_COLS = ['code', 'y', 'q', 'mkt', 'fmt', 'fmtBS', 'rev', 'cost', 'gross', 'opInc', 'pretax', 'net', 'netParent', 'eps', 'curAssets', 'assets', 'curLiab', 'liab', 'capital', 'equityParent', 'equity', 'bvps', 'deadline', 'avail'];
export const DIV_COLS = ['code', 'mkt', 'exd', 'kind', 'cash', 'stock', 'value', 'src', 'avail'];
export const MET_COLS = ['code', 'y', 'q', 'mkt', 'avail', 'eps_q', 'eps_ttm', 'eps_y', 'ni_ttm', 'roe_ttm', 'roa_ttm', 'gm_ttm', 'debt', 'bvps', 'n_ttm'];
export const DIVY_COLS = ['code', 'mkt', 'exYear', 'cash', 'stock', 'n', 'lastEx', 'epsPrevY', 'payout', 'avail'];

// ======================================================================
// 衍生指標（季）：單季值＝本季累計－上季累計（Q1 就是累計）；TTM＝最近連續 4 季單季加總
//   roe_ttm＝近四季歸屬母公司淨利 ÷ 平均(本季底, 四季前季底)歸屬母公司權益 ×100
//   roa_ttm＝近四季本期淨利 ÷ 平均(本季底, 四季前季底)資產總計 ×100
//   gm_ttm ＝近四季營業毛利 ÷ 近四季營業收入 ×100；debt＝負債總計 ÷ 資產總計 ×100
//   eps_y  ＝只在 Q4 有：全年基本每股盈餘（官方累計數）
// 輸入 rows：fromCSV 讀進來的財報列（字串），只處理一般產業 fmt=gen 與異業 fmt=mix（mix 沒有毛利，gm_ttm 空）
// ======================================================================
export function deriveMetrics(finRows) {
  const by = new Map();
  for (const r of finRows) { if (r.fmt !== 'gen' && r.fmt !== 'mix') continue; const k = r.code; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  const N = v => (v === '' || v == null ? null : +v);
  const out = [];
  for (const [code, arr] of by) {
    arr.sort((a, b) => (+a.y - +b.y) || (+a.q - +b.q));
    const key = (y, q) => y * 4 + (q - 1);
    const M = new Map(arr.map(r => [key(+r.y, +r.q), r]));
    const single = (r, f) => { const y = +r.y, q = +r.q; const v = N(r[f]); if (v == null) return null; if (q === 1) return v; const p = M.get(key(y, q - 1)); const pv = p ? N(p[f]) : null; return pv == null ? null : v - pv; };
    const S = new Map(); for (const r of arr) { const s = {}; for (const f of ['rev', 'gross', 'net', 'netParent', 'eps']) s[f] = single(r, f); S.set(key(+r.y, +r.q), s); }
    for (const r of arr) {
      const k = key(+r.y, +r.q); const ks = [k, k - 1, k - 2, k - 3];
      const ttm = f => { let s = 0; for (const x of ks) { const v = S.get(x)?.[f]; if (v == null) return null; s += v; } return s; };
      const n_ttm = ks.filter(x => S.has(x)).length;
      const prev = M.get(k - 4);
      const avg = f => { const a = N(r[f]), b = prev ? N(prev[f]) : null; return a == null ? null : b == null ? a : (a + b) / 2; };
      const niP = ttm('netParent'), ni = ttm('net'), rev = ttm('rev'), gross = ttm('gross');
      const eqA = avg('equityParent') ?? avg('equity'), asA = avg('assets');
      const pct = (a, b) => (a == null || b == null || b <= 0 ? null : Math.round(a / b * 1e4) / 100);
      out.push({
        code, y: r.y, q: r.q, mkt: r.mkt, avail: r.avail,
        eps_q: r4(S.get(k).eps), eps_ttm: r4(ttm('eps')), eps_y: +r.q === 4 ? r4(N(r.eps)) : null,
        ni_ttm: niP ?? ni, roe_ttm: pct(niP ?? ni, eqA), roa_ttm: pct(ni, asA), gm_ttm: pct(gross, rev),
        debt: pct(N(r.liab), N(r.assets)), bvps: N(r.bvps), n_ttm,
      });
    }
  }
  return out.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : (+a.y - +b.y) || (+a.q - +b.q)));
}
// 每年現金股利（依除息日所在年份加總）與股利支付率＝該年現金股利 ÷ 前一年全年 EPS ×100
//   avail＝max(當年最後一次除息日, 前一年年報可用日)：回測在這天之後才知道整年配了多少
//   注意：季配息公司「除息年」和「盈餘所屬年」不完全對齊（例：Q4 盈餘的股利在隔年 Q3 除息），這是近似。
export function dividendsByYear(divRows, metRows) {
  const eps = new Map(); for (const m of metRows) if (m.eps_y != null && m.eps_y !== '') eps.set(`${m.code}|${m.y}`, +m.eps_y);
  const g = new Map();
  for (const d of divRows) {
    const y = +d.exd.slice(0, 4); const k = `${d.code}|${y}`;
    const o = g.get(k) || { code: d.code, mkt: d.mkt, exYear: y, cash: 0, stock: 0, n: 0, lastEx: '' };
    o.cash += +d.cash || 0; o.stock += +d.stock || 0; o.n++; if (d.exd > o.lastEx) o.lastEx = d.exd; g.set(k, o);
  }
  const out = [];
  for (const o of g.values()) {
    const e = eps.get(`${o.code}|${o.exYear - 1}`); const av = availOf(o.exYear - 1, 4);
    out.push({ ...o, cash: r4(o.cash), stock: r4(o.stock), epsPrevY: e ?? null, payout: e > 0 ? Math.round(o.cash / e * 1e4) / 100 : null, avail: o.lastEx > av ? o.lastEx : av });
  }
  return out.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : a.exYear - b.exYear));
}
