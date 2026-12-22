// 月營收缺月分類與補抓的離線測試（單一公司頁是手寫合成樣本，不是真實回應）：node tools/test_revenue_gaps.mjs
import assert from 'node:assert/strict';
import { gaps, loadAll, parseSingle, reconcile } from './revenue_gaps.mjs';
const mk = (code, rows) => [code, new Map(rows.map(([ym, rev, rev_pm, cum]) => [ym, { code, ym, rev, rev_pm, cum }]))];
const G = gaps(new Map([mk('1111', [['2020-01', 5, 4, 5], ['2020-03', 7, 6, 18]]), mk('2222', [['2020-01', 5, 4, 5], ['2020-05', 7, 0, 7]]), mk('3333', [['2020-01', 5, 4, 5], ['2020-02', 7, 5, 12]])]));
assert.deepEqual(G.map(g => [g.code, g.from, g.to, g.real]), [['1111', '2020-02', '2020-02', true], ['2222', '2020-02', '2020-04', false]]); console.log('ok 缺月分類');
const x = parseSingle("<table><tr><th>項目</th><th>營業收入淨額</th></tr><tr><th class='tblHead'>本月</th><td>  568,623</td></tr><tr><th>去年同期</th><td>120,000</td></tr><tr><th>增減金額</th><td>448,623</td></tr><tr><th>增減百分比</th><td>373.85</td></tr><tr><th>本年累計</th><td>2,300,491</td></tr><tr><th>去年累計</th><td>401,485</td></tr><tr><th>增減金額</th><td>1</td></tr><tr><th>增減百分比</th><td>472.99</td></tr><tr><th>備註/營收變化原因說明</th><td>-</td></tr></table>");
assert.deepEqual(x, { rev: 568623, rev_ly: 120000, cum: 2300491, cum_ly: 401485, note: '', yoy: '373.85', cum_yoy: '472.99' }); assert.equal(parseSingle('<html>查無資料</html>'), null); console.log('ok 單一公司頁（合成樣本）');
const next = { rev: 907532, rev_pm: 568623, cum: 3208023 }, prev = { cum: 1731868 };
assert.equal(reconcile(x, '2025-03', prev, next), ''); assert.match(reconcile({ ...x, rev: 1 }, '2025-03', prev, next), /上月營收/); assert.match(reconcile({ ...x, cum: 9 }, '2025-03', prev, next), /累計/); console.log('ok 和前後月對帳（2236 2025-03 前後月是真實數字）');
assert.match(reconcile(x, '2025-03', null, null), /沒有數字/); assert.equal(reconcile({ rev: 45517 }, '2024-12', null, { rev_pm: null }, { rev_ly: 45517 }), '');
const real = gaps(loadAll('data/revenue')).filter(g => g.real); console.log('ok 真實資料讀得到；目前真的漏掉的：', real.map(g => `${g.code}(${g.months.length})`).join(' ') || '（都補齊了）');
