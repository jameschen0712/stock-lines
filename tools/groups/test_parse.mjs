// 產業鏈頁解析的離線測試：node tools/groups/test_parse.mjs
//   fixtures/synthetic_D000.html 是手寫合成樣本（不是真實回應），照各家公開爬蟲描述的版面寫，測：
//   產業鏈清單、上中下游、細項（ASIC、矽晶圓）屬於哪個節點（版面／子集合兩種判斷）、上市／上櫃／KY 收、興櫃／外國企業／6 碼不收、noscript 那份合併
//   probe 抓回真實頁面後（data/groups/probe/），check.mjs 會再用真實資料檢查
import fs from 'node:fs';
import assert from 'node:assert/strict';
import * as L from './lib.mjs';
const fx = f => fs.readFileSync(new URL('./fixtures/' + f, import.meta.url), 'utf8');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };
const H = fx('synthetic_D000.html'), R = L.parseChain(H, 'D000'), N = k => R.nodes.find(x => x.k === k), codes = k => N(k).members.map(c => c.code).sort();
t('產業鏈清單', () => assert.deepEqual(L.parseChainList(H), [['D000', '半導體'], ['J000', '被動元件'], ['5300', '人工智慧']]));
t('產業鏈名稱', () => assert.equal(R.name, '半導體'));
t('節點名稱、上中下游', () => {
  assert.deepEqual([N('D100').name, N('D100').pos, N('D300').name, N('D300').pos, N('D400').pos, N('DB00').pos, N('DB00').name], ['IP設計/IC設計代工服務', 0, 'IC設計', 0, 1, 2, '生產製程及檢測設備']);
});
t('上市、上櫃、KY 都收；興櫃、知名外國企業、6 碼不收', () => {
  assert.deepEqual(codes('D100'), ['3443', '3661']); assert.deepEqual(codes('D300'), ['2454', '3035', '3529', '8299']); assert.deepEqual(codes('D500'), ['3131']);
  assert.equal(N('D300').members.find(c => c.code === '8299').mkt, 'O'); assert.equal(N('D300').members.find(c => c.code === '2454').name, '聯發科');
});
t('noscript 那份合併去重', () => assert.deepEqual(codes('D400'), ['2303', '2330', '5483', '6488']));
t('細項：版面裡出現在 IC設計 區塊 → 屬於 D300', () => { assert.deepEqual([N('D310').name, N('D310').parent, N('D310').pos], ['ASIC', 'D300', 0]); assert.equal(N('D320').parent, 'D300'); });
t('細項：版面沒出現 → 用名單子集合判斷（矽晶圓 ⊂ IC/晶圓製造）', () => { assert.deepEqual([N('D410').name, N('D410').parent, N('D410').pos], ['矽晶圓', 'D400', 1]); assert.deepEqual(codes('D410'), ['5483', '6488']); });
t('組成輸出：bycode 多個標籤、網站檔', () => {
  const B = L.build([{ code: 'D000', ...R }], '2026-12-21');
  assert.deepEqual(B.bycode.by['6488'].g.map(g => g.sub).sort(), ['IC/晶圓製造', '矽晶圓']);
  assert.equal(B.bycode.by['6488'].g.find(g => g.sub === '矽晶圓').parent, 'IC/晶圓製造');
  const W = B.web, si = W.s.findIndex(x => x[1] === '矽晶圓'); assert.ok(si >= 0); assert.equal(W.s[W.s[si][3]][1], 'IC/晶圓製造'); assert.equal(W.s[si][5], '5483,6488');
  assert.ok(W.nm.split('|').includes('6488環球晶')); assert.ok(W.otc.split(',').includes('8299'));
});
// 真實回應（2026-12-21 Actions probe run 50709272960 存的 data/groups/probe/，原樣 gzip）：預期值直接取自該 HTML
const real = c => L.parseChain(L.gunz(fs.readFileSync(new URL('./fixtures/real_' + c + '.html.gz', import.meta.url))), c);
t('真實 半導體頁：12 個節點＋細項（sc_link_／sc_company_）', () => {
  const R = real('D000'), N = k => R.nodes.find(x => x.k === k), cs = k => N(k).members.map(c => c.code);
  assert.equal(R.name, '半導體'); assert.equal(R.nodes.filter(n => !n.parent).length, 12); assert.equal(R.nodes.filter(n => n.parent).length, 18); assert.deepEqual(R.warn, []);
  assert.deepEqual([N('D100').name, N('D100').pos, N('D300').name, N('D300').pos, N('D900').pos], ['IC設計', 0, 'IC/晶圓製造', 1, 2]);
  assert.deepEqual([N('D310').name, N('D310').parent, N('D310').pos, N('D180').name, N('D180').parent], ['晶圓製造', 'D300', 1, '電源管理IC', 'D100']);
  assert.ok(cs('D310').includes('2330') && cs('D310').includes('6488')); assert.ok(cs('D180').includes('2454'));
  assert.deepEqual(cs('D110').slice(0, 4), ['2308', '3014', '4961', '6415']); // 本國上市 3 家＋外國上市 1 家（矽力*-KY）
  assert.equal(N('D120').members.find(c => c.code === '5468').mkt, 'O');
});
t('真實 被動元件頁：節點名稱括號註解拿掉', () => {
  const R = real('J000'), N = k => R.nodes.find(x => x.k === k);
  assert.deepEqual(R.nodes.map(n => n.name), ['電阻器材料', '電容器材料', '電感器材料', '濾波器、振盪器材料', '電阻器', '電容器', '電感器', '濾波器、振盪器']);
  assert.ok(N('J600').members.some(c => c.code === '2327'));
});
t('找不到任何子產業 → 丟錯', () => assert.throws(() => L.parseChain('<html>維護中</html>', 'X000')));
console.log(`全部 ${n} 項通過`);
