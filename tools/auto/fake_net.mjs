// 測試用：假時間＋假官方網站（資料由目前 cwd 的 data/ 推出來），給 tools/auto/test_auto.mjs 用 node --import 預先載入，不連網
//   FAKE_TODAY=2027-01-11、FAKE_MODE=ok｜short（只回一半的公司）｜wrong（月營收回錯月份的數字）
import fs from 'node:fs';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { fromCSV } from '../revenue_lib.mjs';
import * as F from '../fund/lib.mjs';
const MODE = process.env.FAKE_MODE || 'ok', real = Date.now(), base = Date.parse(process.env.FAKE_TODAY + 'T11:41:00+08:00');
const n0 = Date.now.bind(Date); Date.now = () => base + (n0() - real); Math.random = () => 0;
const part = a => (MODE === 'short' ? a.filter((_, i) => i % 2) : a);
const rev = y => fromCSV(fs.readFileSync(`data/revenue/${y}.csv`, 'utf8')), fund = (p, y) => F.fromCSV(F.gunz(fs.readFileSync(`data/fund/${p}/${y}.csv.gz`)));
const maxOf = (rows, k) => rows.map(r => r[k]).sort().at(-1);
const td = a => `<tr>${a.map(x => `<td>${x ?? ''}</td>`).join('')}</tr>`;
export const reqs = [];
function answer(url, body) {
  let m;
  if ((m = /t21\/(sii|otc)\/t21sc03_(\d+)_(\d+)_(\d)\.html/.exec(url))) {
    if (m[4] === '1') return '<html>查無資料</html>';
    const y = +m[2] + 1911, mo = +m[3], mk = m[1] === 'sii' ? 'L' : 'O', ym = `${y}-${F.pad(mo)}`, t = y * 12 + mo - 2, py = Math.floor(t / 12), pm = `${py}-${F.pad(t % 12 + 1)}`;
    const P = part(rev(py).filter(r => r.ym === pm && r.mkt === mk)); if (!P.length) return '<html>查無資料</html>';
    return `<html>單位：千元<table><tr><th>產業別：測試</th></tr>${P.map(r => td([r.code, '公司' + r.code, 1000, MODE === 'wrong' ? 7 : r.rev, 900, 0, 0, 1000, 900, 0, ym === '2026-12' ? '測試' : '-'])).join('')}</table></html>`;
  }
  if ((m = /BWIBBU_d\?date=(\d{8})/.exec(url)) || (m = /peQryDate\?date=([\d/]+)/.exec(url))) {
    const L = /BWIBBU/.test(url), d = m[1].replace(/(\d{4})\/?(\d\d)\/?(\d\d)/, '$1-$2-$3'), y = d.slice(0, 4), F1 = L ? ['證券代號', '證券名稱', '本益比', '殖利率(%)', '股價淨值比'] : ['股票代號', '公司名稱', '本益比', '殖利率(%)', '股價淨值比'];
    if (/-(01-01|12-25)$/.test(d) || F.dow(d) % 6 === 0) return JSON.stringify(L ? { stat: '很抱歉，沒有符合條件的資料!' } : { tables: [{ fields: F1, data: [] }] });
    const all = fund('valuation', 2026), last = maxOf(all, 'd'), P = part(all.filter(r => r.d === last && r.mkt === (L ? 'L' : 'O'))), data = P.map(r => [r.code, 'x', r.pe || '-', r.yld, r.pb]);
    return JSON.stringify(L ? { stat: 'OK', fields: F1, data } : { tables: [{ fields: F1, data }] });
  }
  if ((m = /ajax_(t163sb0[45])/.exec(url))) {
    const q = new URLSearchParams(body), mk = q.get('TYPEK') === 'sii' ? 'L' : 'O', P = part(fund('financials', 2026).filter(r => r.q === '3' && r.mkt === mk));
    const [H, K] = m[1] === 't163sb04' ? [['公司代號', '公司名稱', '營業收入', '營業成本', '營業毛利（毛損）', '營業利益（損失）', '稅前淨利（淨損）', '本期淨利（淨損）', '淨利（淨損）歸屬於母公司業主', '基本每股盈餘（元）'], ['rev', 'cost', 'gross', 'opInc', 'pretax', 'net', 'netParent', 'eps']]
      : [['公司代號', '公司名稱', '流動資產', '資產總計', '流動負債', '負債總計', '股本', '歸屬於母公司業主之權益合計', '權益總計', '每股參考淨值'], ['curAssets', 'assets', 'curLiab', 'liab', 'capital', 'equityParent', 'equity', 'bvps']];
    return `<table><tr>${H.map(h => `<th>${h}</th>`).join('')}</tr>${P.map(r => td([r.code, 'x', ...K.map(k => r[k])])).join('')}</table>`;
  }
  if ((m = /TWT49U\?startDate=(\d{8})&endDate=(\d{8})/.exec(url))) return JSON.stringify({ stat: 'OK', fields: ['資料日期', '股票代號', '股票名稱', '權值+息值', '權/息'], data: part([1, 2].map(i => i)).flatMap(() => fund('dividends', 2026).filter(r => r.mkt === 'L' && r.exd.slice(0, 7) === '2026-12').map(r => [`115年12月${r.exd.slice(8)}日`, r.code, 'x', r.value, '息'])).filter((x, i, a) => a.findIndex(z => z[1] + z[0] === x[1] + x[0]) === i).slice(MODE === 'short' ? 8 : 0).concat(MODE === 'short' ? [] : [['115年12月30日', '2330', 'x', '6', '息']]) });
  if (/exDailyQ/.test(url)) return JSON.stringify({ tables: [{ fields: ['除權息日期', '代號', '名稱', '權值+息值', '權/息', '現金股利', '每仟股無償配股'], data: fund('dividends', 2026).filter(r => r.mkt === 'O' && r.exd >= '2026-12').map(r => [`115/12/${r.exd.slice(8)}`, r.code, 'x', r.value, '除' + r.kind, r.cash, r.stock]) }] });
  return null;
}
globalThis.fetch = async (url, o = {}) => { const t = answer(String(url), o.body); if (t == null) throw new Error('假網站沒有這個網址 ' + url); return new Response(t, { status: 200 }); };
https.get = (url, o, cb) => { const rq = new EventEmitter(); rq.destroy = () => { }; const c = (/ic=(\w{4})/.exec(url) || [])[1];
  setImmediate(() => { const rs = new EventEmitter(); rs.headers = { 'content-encoding': 'gzip' }; rs.resume = () => { }; rs.statusCode = 200; cb(rs);
    // short：半導體以外只回空的產業鏈（模擬網站改版、公司名單不見）
    let b = fs.readFileSync(`data/groups/raw/${c}.html.gz`); if (MODE === 'short' && c !== 'D000') b = Buffer.from(F.gz(F.gunz(b).replace(/stk_code=\d+/g, 'stk_code=')));
    setImmediate(() => { rs.emit('data', b); rs.emit('end'); }); }); return rq; };
