// 基本面資料解析的離線測試：node tools/fund/test_parse.mjs
// fixtures/ 裡：
//   twse_*, tpex_* ＝ 2026-12-17 從工作環境直接向證交所／櫃買抓的「真實回應」，只刪掉大部分資料列（欄位、格式、數字都是原樣）。
//     下面寫死的預期值（例：2330 台積電 2014-01-02 本益比 14.66）就是那份真實回應裡的數字。
//   mops_*_2014Q1.html ＝ 公開資訊觀測站 mopsov 真實回應（Actions probe run 49973450569 存的 data/fund/probe/），只留幾檔的資料列；
//     預期值直接取自該 HTML（例：2330 2014Q1 累計 EPS 1.85、營收 148,215,172 千元）。
//   mops_*_synthetic.html ＝ 手寫合成樣本，數字是假的，只測重複表頭、括號、負數等邊角情況。
import fs from 'node:fs';
import assert from 'node:assert/strict';
import * as L from './lib.mjs';

const fx = f => fs.readFileSync(new URL('./fixtures/' + f, import.meta.url), 'utf8');
const js = f => JSON.parse(fx(f));
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };

t('證交所 BWIBBU_d 2014 舊格式（沒有收盤價）', () => {
  const { rows } = L.parseValuation(js('twse_bw_20140102.json'));
  const r = rows.find(x => x.code === '2330');
  assert.deepEqual([r.pe, r.yld, r.pb, r.close, r.divYear, r.fq], [14.66, 2.86, 3.37, null, null, '']);
  assert.ok(rows.every(x => /^[1-9]\d{3}$/.test(x.code)));
});
t('證交所 BWIBBU_d 2024 新格式（收盤價、股利年度、財報年/季；本益比「-」→ null）', () => {
  const { rows } = L.parseValuation(js('twse_bw_20240102.json'));
  const r = rows.find(x => x.code === '2330');
  assert.deepEqual([r.close, r.yld, r.divYear, r.pe, r.pb, r.fq], [593, 1.85, 2022, 17.17, 4.59, '2023Q3']);
  assert.equal(rows.find(x => x.code === '1213').pe, null); // 大飲：本益比「-」
});
t('證交所休市日 → empty', () => { assert.equal(L.parseValuation(js('twse_bw_holiday.json')).empty, true); });
t('櫃買 peQryDate（每股股利、N/A 本益比、名稱去空白）', () => {
  const { rows } = L.parseValuation(js('tpex_pe_20240102.json'));
  const w = rows.find(x => x.code === '5347');
  assert.deepEqual([w.name, w.pe, w.div, w.divYear, w.yld, w.pb], ['世界', 17.52, 4.5, 2023, 5.65, 2.97]);
  assert.equal(rows.find(x => x.code === '3105').pe, null); // 穩懋 N/A
  const o = L.parseValuation(js('tpex_pe_20140102.json')).rows.find(x => x.code === '5347');
  assert.deepEqual([o.pe, o.div, o.divYear, o.yld, o.pb], [14.73, 1.7575, 2013, 2.72, 2.45]);
  assert.equal(L.parseValuation(js('tpex_pe_holiday.json')).empty, true);
});
t('證交所 TWT49U：息＝現金，權息要查明細', () => {
  const a = L.parseTwse49U(js('twse_49u_201407.json')).find(x => x.code === '2330');
  assert.deepEqual([a.exd, a.kind, a.cash, a.stock, a.needDetail], ['2014-07-14', '息', 2.9999, 0, false]); // 官方表上 2.999912（實際配 3 元）
  const b = L.parseTwse49U(js('twse_49u_202406.json'));
  const g = b.find(x => x.code === '2548');
  assert.deepEqual([g.exd, g.kind, g.needDetail, g.cash], ['2024-06-21', '權息', true, null]);
  assert.equal(b.find(x => x.code === '3443').cash, 14); // 創意 1,455.00 有千分位
});
t('證交所 TWT49UDetail：每股現金、每千股配股', () => {
  assert.deepEqual(L.parseTwse49UDetail(js('twse_49ud_2548_20240621.json')), { cash: 7.5, stock: 100 });
  assert.deepEqual(L.parseTwse49UDetail(js('twse_49ud_1338_20140612.json')), { cash: 2.5, stock: 0 });
});
t('櫃買 exDailyQ（2014 與 2024 欄位不同，都用名稱對應）', () => {
  const a = L.parseTpexEx(js('tpex_ex_2014.json'));
  assert.deepEqual(a.find(x => x.code === '5347'), { code: '5347', name: '世界', exd: '2014-07-04', kind: '息', value: 1.76, cash: 1.7575, stock: 0 });
  assert.equal(a.find(x => x.code === '8418').kind, '權息');
  const b = L.parseTpexEx(js('tpex_ex_2024.json')).filter(x => x.code === '5347');
  assert.deepEqual(b.map(x => [x.exd, x.kind, x.cash]), [['2024-07-04', '息', 4.5], ['2024-10-01', '權', 0]]); // 10/01 是現金增資除權
});
t('公開資訊觀測站 綜合損益表（合成樣本）：欄名對應、重複表頭、全形括號、負數、金融業分開', () => {
  const p = L.parseMops(fx('mops_sb04_synthetic.html'), 't163sb04');
  assert.deepEqual(p.tables.map(x => [x.fmt, x.n]), [['gen', 2], ['bank', 1]]);
  const a = p.rows.find(r => r.code === '9901');
  assert.deepEqual([a.fmt, a.rev, a.cost, a.gross, a.opInc, a.pretax, a.net, a.netParent, a.eps], ['gen', 1000000, 600000, 400000, 250000, 260000, 208000, 200000, 2]);
  const b = p.rows.find(r => r.code === '9902'); assert.deepEqual([b.opInc, b.net, b.eps], [-4000, -5000, -0.25]);
  const c = p.rows.find(r => r.code === '9903'); assert.deepEqual([c.fmt, c.net, c.netParent, c.pretax, c.eps, c.gross], ['bank', 4600, 4600, 5500, 0.46, null]);
});
t('公開資訊觀測站 資產負債表（合成樣本）：資產總計／資產總額 兩種寫法', () => {
  const p = L.parseMops(fx('mops_sb05_synthetic.html'), 't163sb05');
  const a = p.rows.find(r => r.code === '9901');
  assert.deepEqual([a.fmt, a.assets, a.liab, a.equityParent, a.equity, a.capital, a.bvps, a.curAssets], ['gen', 2000000, 800000, 1150000, 1200000, 1000000, 11.5, 800000]);
  const c = p.rows.find(r => r.code === '9903'); assert.deepEqual([c.fmt, c.assets, c.liab, c.equity], ['fin', 900000, 820000, 80000]);
});
// 以下預期值都直接取自 fixtures/mops_*_2014Q1.html 本身（真實回應剪小，2014Q1 年初至該季累計，千元）
t('公開資訊觀測站 綜合損益表 真實 2014Q1 上市：一般／銀行／證券／保險／異業 六張表', () => {
  const p = L.parseMops(fx('mops_sb04_sii_2014Q1.html'), 't163sb04');
  assert.deepEqual(p.tables.map(x => x.fmt), ['bank', 'sec', 'gen', 'bank', 'ins', 'mix']);
  const a = p.rows.find(r => r.code === '2330');
  assert.deepEqual([a.fmt, a.rev, a.cost, a.gross, a.opInc, a.pretax, a.net, a.netParent, a.eps], ['gen', 148215172, 77836093, 70400096, 52522360, 53301842, 47845778, 47870745, 1.85]);
  const b = p.rows.find(r => r.code === '2317');
  assert.deepEqual([b.rev, b.gross, b.net, b.netParent, b.eps], [883479325, 53375905, 19829790, 19542763, 1.49]);
  const c = p.rows.find(r => r.code === '2801'); // 彰銀：表頭寫「淨利（損）歸屬於母公司業主」
  assert.deepEqual([c.fmt, c.gross, c.pretax, c.net, c.netParent, c.eps], ['bank', null, 3650902, 3100347, 3100347, 0.4]);
  assert.equal(p.rows.find(r => r.code === '2881').fmt, 'bank');
});
t('公開資訊觀測站 資產負債表 真實 2014Q1 上市', () => {
  const p = L.parseMops(fx('mops_sb05_sii_2014Q1.html'), 't163sb05');
  const a = p.rows.find(r => r.code === '2330');
  assert.deepEqual([a.fmt, a.curAssets, a.assets, a.curLiab, a.liab, a.capital, a.equityParent, a.equity, a.bvps], ['gen', 355890417, 1298739281, 174397164, 400741180, 259291239, 897773643, 897998101, 34.62]);
  const f = p.rows.find(r => r.code === '2881'); assert.deepEqual([f.fmt, f.assets, f.liab, f.equity], ['fin', 5014512842, 4659048007, 355464835]);
});
t('公開資訊觀測站 真實 2014Q1 上櫃（5347 世界）', () => {
  const a = L.parseMops(fx('mops_sb04_otc_2014Q1.html'), 't163sb04').rows.find(r => r.code === '5347');
  assert.deepEqual([a.fmt, a.rev, a.gross, a.net, a.netParent, a.eps], ['gen', 5507154, 2051731, 1342928, 1342928, 0.84]);
  const b = L.parseMops(fx('mops_sb05_otc_2014Q1.html'), 't163sb05').rows.find(r => r.code === '5347');
  assert.deepEqual([b.assets, b.liab, b.equityParent, b.equity, b.bvps], [30752748, 4623663, 26129085, 26129085, 16.13]);
});
t('沒有子公司的公司「歸屬母公司」欄是 --：ROE 改用本期淨利／權益總計', () => {
  const fin = [];
  for (let q = 1; q <= 4; q++) fin.push({ code: '9905', y: '2021', q: String(q), mkt: 'O', fmt: 'gen', rev: String(100 * q), gross: String(30 * q), net: String(5 * q), netParent: '', eps: String(0.5 * q), assets: '300', liab: '100', equityParent: '', equity: '200', avail: '' });
  const r = L.deriveMetrics(fin).find(x => x.q === '4');
  assert.equal(r.roe_ttm, 10); assert.equal(r.roa_ttm, 6.67); assert.equal(r.eps_ttm, 2);
});
t('被擋／查無資料偵測', () => {
  assert.ok(L.isBlocked('<html>FOR SECURITY REASONS, THIS PAGE CAN NOT BE ACCESSED!</html>'));
  assert.ok(L.isBlocked('查詢過於頻繁，請稍後再試'));
  assert.ok(L.mopsEmpty('<center>查詢無資料</center>'));
  assert.ok(!L.mopsEmpty(fx('mops_sb04_synthetic.html')));
});
t('季報可用日（法定截止日的隔天）', () => {
  assert.deepEqual([1, 2, 3, 4].map(q => L.deadline(2020, q)), ['2020-05-15', '2020-08-14', '2020-11-14', '2021-03-31']);
  assert.equal(L.availOf(2020, 4), '2021-04-01');
});
t('數字與日期', () => {
  assert.deepEqual(['1,234', '-12.5', '(1,000)', '-', 'N/A', '', '7.5 元／股', '100 股', '1.85'].map(L.num), [1234, -12.5, -1000, null, null, null, 7.5, 100, 1.85]);
  assert.deepEqual(['103年07月14日', '113/01/03', '20240102'].map(L.toISO), ['2014-07-14', '2024-01-03', '2024-01-02']);
  assert.equal(L.monthEnd('2024-02'), '2024-02-29');
});
t('CSV gzip 來回', () => {
  const rows = [{ code: '2330', name: 'a,"b"', v: null }, { code: '1101', name: '台泥', v: 1.5 }];
  const back = L.fromCSV(L.gunz(L.gz(L.toCSV(rows, ['code', 'name', 'v']))));
  assert.deepEqual(back, [{ code: '2330', name: 'a,"b"', v: '' }, { code: '1101', name: '台泥', v: '1.5' }]);
});
t('衍生指標：單季、TTM、ROE/ROA、毛利率、負債比（假資料手算）', () => {
  // 假公司 9901：每季單季營收 100、毛利 40、淨利 10（母公司 9）、EPS 1；權益 100→112、資產 200→224
  const fin = [];
  for (let y = 2020; y <= 2021; y++) for (let q = 1; q <= 4; q++) {
    const k = (y - 2020) * 4 + q; // 1..8
    fin.push({ code: '9901', y: String(y), q: String(q), mkt: 'L', fmt: 'gen', rev: String(100 * q), gross: String(40 * q), net: String(10 * q), netParent: String(9 * q), eps: String(q), assets: String(200 + 3 * k), liab: String(100), equityParent: String(100 + 1.5 * k), equity: String(100 + 1.5 * k), bvps: '10', avail: L.availOf(y, q) });
  }
  fin.push({ code: '9903', y: '2021', q: '4', fmt: 'bank', eps: '1' }); // 金融業不算
  const m = L.deriveMetrics(fin);
  assert.equal(m.filter(x => x.code === '9903').length, 0);
  const q3 = m.find(x => x.y === '2020' && x.q === '3'); assert.deepEqual([q3.eps_q, q3.eps_ttm, q3.n_ttm], [1, null, 3]); // 不滿四季沒有 TTM
  const r = m.find(x => x.y === '2021' && x.q === '4');
  assert.equal(r.eps_q, 1); assert.equal(r.eps_ttm, 4); assert.equal(r.eps_y, 4); assert.equal(r.gm_ttm, 40);
  // ROE＝36 ÷ 平均(112, 106)＝36/109＝33.03%；ROA＝40 ÷ 平均(224, 212)＝40/218＝18.35%；負債比＝100/224＝44.64%
  assert.equal(r.roe_ttm, 33.03); assert.equal(r.roa_ttm, 18.35); assert.equal(r.debt, 44.64); assert.equal(r.avail, '2022-04-01');
  const dy = L.dividendsByYear([{ code: '9901', mkt: 'L', exd: '2022-07-10', cash: '2' }, { code: '9901', mkt: 'L', exd: '2022-01-10', cash: '0.4' }], m);
  assert.deepEqual(dy.find(x => x.exYear === 2022), { code: '9901', mkt: 'L', exYear: 2022, cash: 2.4, stock: 0, n: 2, lastEx: '2022-07-10', epsPrevY: 4, payout: 60, avail: '2022-07-10' });
});
console.log(`全部通過（${n} 項）`);
