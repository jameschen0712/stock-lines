// 上櫃參考價測試（updater/sources.js 的 tpex()）：除權息日「漲跌」欄是文字時，改用前一交易日的「次日參考價」
// 用 data/patch/raw_sample_tpex_20250416/20250417.json（9962 有益 2025-04-17 除息，官方參考價 13.20），不連網。
// 用法：node tools/test_tpex_ref.js [舊版 sources.js 路徑]（給舊版就比對：非除權息股票結果要和舊版完全相同）
const assert = require('assert'), path = require('path');
const { tpex } = require('../updater/sources');
const raw = require('../data/patch/raw_sample_tpex_20250417.json'), prevRaw = require('../data/patch/raw_sample_tpex_20250416.json');
(async () => {
  const x = await tpex('2025-04-17', { raw, prevRaw, exRef: {} });
  const p = x.prices.find(p => p.code === '9962');
  assert.ok(p, '9962 要在名單裡'); assert.strictEqual(p.ref, 13.2, '9962 2025-04-17 參考價應為 13.20');
  const nul = x.prices.filter(p => p.ref == null);
  console.log('股票', x.prices.length, '參考價仍空白', nul.length, nul.slice(0, 5).map(p => p.code).join(','));
  // 前一天沒資料時改用除權息計算結果表
  const y = await tpex('2025-04-17', { raw, prevRaw: { tables: [] }, exRef: { 9962: 13.2 } });
  assert.strictEqual(y.prices.find(p => p.code === '9962').ref, 13.2);
  // 非除權息日（04-16 全部是數字）不需要前一天
  const z = await tpex('2025-04-16', { raw: prevRaw, prevRaw: { tables: [] }, exRef: {} });
  if (process.argv[2]) { // 和舊版比
    const old = require(path.resolve(process.argv[2]));
    for (const [d, j] of [['2025-04-17', raw], ['2025-04-16', prevRaw]]) {
      global.fetch = async () => ({ text: async () => JSON.stringify(j) });
      const o = await old.tpex(d), n = d === '2025-04-17' ? x : z;
      const N = new Map(n.prices.map(p => [p.code, p])); let same = 0, chg = [];
      for (const p of o.prices) { const q = N.get(p.code); assert.ok(q, d + ' 少了 ' + p.code);
        if (JSON.stringify(p) === JSON.stringify(q)) same++; else { assert.strictEqual(p.ref, null, d + ' ' + p.code + ' 原本有參考價卻變了'); chg.push(`${p.code} null→${q.ref}`); } }
      assert.strictEqual(o.prices.length, n.prices.length); assert.deepStrictEqual(o.stocks, n.stocks);
      console.log(d, '和舊版相同', same, '筆；只有原本參考價空白的變了：', chg.join(' ') || '無');
    }
  }
  console.log('OK');
})().catch(e => { console.error(e); process.exit(1); });
