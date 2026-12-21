// K 線圖「產業鏈」族群標籤（web/grouppanel.js 的 SRC.ch；資料 web/data/groups/chain.json）畫面檢查：本機假網站＋假產業鏈資料（瀏覽器端攔截）
//   node tools/perf/chainpanel.mjs <網站根目錄> [輸出資料夾=/tmp/chain]
//   1. 名稱旁多個小標籤：最多 3 個（細項優先、範圍小的優先），其餘＋官方產業別收進「＋N」，展開／收起
//   2. 點標籤開同族群名單；名單上方可切換同一檔的其他標籤（含官方產業別）；不在雷達範圍的列在最後、標「成交量小，不在雷達範圍」＋看 K 線
//   3. 點一列換股，族群順序包含不在雷達範圍的；產業鏈資料沒有這一檔 → 只顯示官方產業別；檔案不存在 → 只顯示官方產業別
//   375／1280 截圖；沒有 JS 錯誤
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { startMock, SESSION_INIT } from './mock.mjs';
const root = path.resolve(process.argv[2] || process.cwd()), OUT = process.argv[3] || '/tmp/chain';
fs.mkdirSync(OUT, { recursive: true });
const m = await startMock({ root, net: { rtt: 2, bw: 1e9, lines: { cold: 5, hot: 2 }, sb: 2, sbBig: 2, stat: 1, api: 2 } });
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };
const b = await chromium.launch({ args: ['--ignore-certificate-errors'] });
const SCAN = m.plan.scan, byC = new Map(SCAN.map(r => [r[0], r]));
const HOLD = new Map(m.plan.strat.near.brkHold.list.map(y => [y[0], y]));
const C0 = [...HOLD.values()].find(y => y[4] >= 0.3)[0];
// 假產業鏈資料（格式見 tools/groups/lib.mjs build）：C0 在 5 個子產業；9901～9903 不在雷達範圍
const others = SCAN.map(r => r[0]).filter(c => c !== C0);
const pick = (a, n) => others.slice(a, a + n);
const OUTS = ['9901', '9902'];
const S = [
  [0, 'IC/晶圓製造', 1, -1, 'D400', [C0, ...pick(0, 15), ...OUTS]],
  [0, 'IC設計', 0, -1, 'D300', [C0, ...pick(20, 6)]],
  [0, '矽晶圓', 1, 0, 'D410', [C0, ...pick(0, 4), '9901']],
  [0, 'ASIC', 0, 1, 'D310', [C0, ...pick(20, 2)]],
  [1, '運算資源', 0, -1, '5310', [C0, ...pick(40, 5)]],
  [1, '其他', 1, -1, '5320', ['9903', ...pick(60, 3)]],
].map(x => [...x.slice(0, 5), [...x[5]].sort().join(',')]);
const codesAll = [...new Set(S.flatMap(x => x[5].split(',')))].sort();
const CHAIN = { v: 1, d: m.plan.d, src: 'test', ch: [['D000', '半導體'], ['5300', '人工智慧']], s: S, nm: codesAll.map(c => c + (byC.has(c) ? byC.get(c)[1] : '小型' + c)).join('|'), otc: '9902' };
const IND = { '24': '半導體', '25': '電腦及週邊', '26': '光電', '27': '通信網路', '28': '電子零組件', '29': '電子通路', '30': '資訊服務', '31': '其他電子', '32': '文化創意', '33': '農業科技' };

async function page(WD, chain = true) {
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: WD, height: WD < 600 ? 760 : 900 }, isMobile: WD < 600, hasTouch: WD < 600 });
  await ctx.addInitScript(SESSION_INIT); await ctx.addInitScript(() => { try { localStorage.setItem('tf', 'd'); localStorage.removeItem('gpSort'); } catch (e) { } });
  await ctx.route(/127\.0\.0\.1:8444\/rest\/v1\/(watchlist|settings)/, r => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '[]' }));
  let hits = 0; await ctx.route(/\/data\/groups\/chain\.json/, r => { hits++; return chain ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(CHAIN) }) : r.fulfill({ status: 404, body: 'nf' }); });
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push('pageerror ' + e.message)); p.on('console', c => { if (c.type() === 'error' && !/favicon|Failed to load resource/.test(c.text())) errs.push(c.text()); });
  return { ctx, p, errs, hits: () => hits };
}
const titleOf = f => f.evaluate(() => { const t = document.querySelector('#title .cd'), l = document.querySelector('#loading'); return t && l && l.classList.contains('hidden') ? t.textContent : ''; }).catch(() => '');
const waitTitle = async (f, code, to = 15000) => { const end = Date.now() + to; while (Date.now() < end) { if ((await titleOf(f)).includes(code)) return true; await new Promise(r => setTimeout(r, 40)); } return false; };
const tags = p => p.$$eval('#gptags .gptag', a => a.map(x => ({ t: x.textContent.replace(/[›▾]/g, '').trim(), ind: x.classList.contains('gpind'), more: x.hasAttribute('data-gpmore'), title: x.title })));
const tapOn = async (WD, loc) => { if (WD < 600) await loc.tap(); else await loc.click(); };
const rowsOf = p => p.$$eval('#gpanel .gprow', a => a.map(x => ({ c: x.dataset.gpcode, out: x.classList.contains('gpout'), txt: x.textContent.replace(/\s+/g, ' '), on: x.classList.contains('on'), st: !!x.querySelector('.tag') })));

for (const WD of [1280, 375]) {
  console.log(`產業鏈標籤（${WD}px）`);
  const { ctx, p, errs, hits } = await page(WD);
  await p.goto('https://localhost:8443/chart.html#' + C0); ok(await waitTitle(p, C0), `打開 ${C0}`);
  await p.waitForFunction(() => document.querySelectorAll('#gptags .gptag').length >= 3 && GroupPanel._state().P, null, { timeout: 15000 }).catch(() => { });
  let T = await tags(p);
  ok(JSON.stringify(T.filter(x => !x.more).map(x => x.t)) === JSON.stringify(['矽晶圓', 'IC/晶圓製造', '運算資源']), `名稱旁 3 個產業鏈標籤（最大的細項→它的上層→其他節點）：${T.map(x => x.t).join('、')}`);
  ok(T.some(x => x.more && x.t === '＋3'), '其餘收進「＋3」（2 個產業鏈＋官方產業別）');
  ok(/半導體產業鏈｜中游｜IC\/晶圓製造 › 矽晶圓/.test(T.find(x => x.t === '矽晶圓').title), `標籤說明：${T.find(x => x.t === '矽晶圓').title}`);
  await p.screenshot({ path: `${OUT}/tags_${WD}.png`, clip: WD < 600 ? undefined : { x: 0, y: 0, width: WD, height: 260 } });
  await tapOn(WD, p.locator('#gptags [data-gpmore]')); T = await tags(p);
  const gname = IND[byC.get(C0)[3]];
  ok(T.filter(x => !x.more).length === 6 && T.filter(x => !x.more)[3].t === 'IC設計' && T.filter(x => !x.more)[4].t === 'ASIC' && T.filter(x => !x.more).at(-1).ind && T.filter(x => !x.more).at(-1).t === gname, `展開：6 個，官方產業別「${gname}」在最後（${T.map(x => x.t).join('、')}）`);
  await p.screenshot({ path: `${OUT}/tags_open_${WD}.png`, clip: WD < 600 ? undefined : { x: 0, y: 0, width: WD, height: 260 } });
  await tapOn(WD, p.locator('#gptags [data-gpmore]')); ok((await tags(p)).filter(x => !x.more).length === 3, '收起：回到 3 個');
  // 點「矽晶圓」
  await tapOn(WD, p.locator('#gptags .gptag', { hasText: '矽晶圓' })); await p.waitForSelector('#gpanel:not(.hidden) .gprow'); await p.waitForTimeout(500);
  let R = await rowsOf(p);
  ok(R.length === 6 && R.filter(r => !r.out).length === 5 && R.at(-1).out && R.at(-1).c === '9901', `矽晶圓名單 ${R.length} 檔：雷達範圍 5 檔＋不在範圍的 9901 放最後`);
  ok(/成交量小，不在雷達範圍/.test(R.at(-1).txt) && /看 K 線/.test(R.at(-1).txt) && !R.at(-1).st, `不在雷達範圍那列：${R.at(-1).txt.trim()}`);
  ok(R.filter(r => !r.out).every(r => r.st), '雷達範圍裡的列：有 K 棒狀態、現價、漲跌（同原本）'); ok(R.find(r => r.c === C0).on, '目前這一檔有標出來');
  const head = await p.textContent('#gpanel .gphead'); ok(/半導體產業鏈｜中游｜IC\/晶圓製造 › 矽晶圓/.test(head) && /5 檔＋成交量小 1 檔/.test(head), `名單標題：${head.replace(/\s+/g, ' ').slice(0, 80)}`);
  const sw = await p.$$eval('#gpanel [data-gpsw]', a => a.map(x => ({ t: x.textContent, on: x.classList.contains('on') })));
  ok(sw.length === 6 && sw.find(x => x.on).t === '矽晶圓' && sw[0].t === '矽晶圓' && sw.at(-1).t === gname, `名單上方可切換這一檔的 6 個族群：${sw.map(x => x.t).join('、')}`);
  await p.screenshot({ path: `${OUT}/panel_${WD}.png` });
  // 切換到「IC/晶圓製造」（收在「＋N」裡的那個）
  await tapOn(WD, p.locator('#gpanel [data-gpsw]', { hasText: 'IC/晶圓製造' })); await p.waitForTimeout(300); R = await rowsOf(p);
  ok(R.length === 18 && JSON.stringify(R.filter(r => r.out).map(r => r.c)) === JSON.stringify(OUTS) && R.slice(-2).every(r => r.out), `切換到 IC/晶圓製造：${R.length} 檔，不在雷達範圍的 ${OUTS.join('、')} 在最後`);
  ok(/上櫃/.test(R.find(r => r.c === '9902').txt), '不在雷達範圍的上櫃股也標「上櫃」');
  await tapOn(WD, p.locator('#gpanel [data-gpsw]', { hasText: 'ASIC' })); await p.waitForTimeout(300);
  T = await tags(p); ok(T.some(x => x.t === 'ASIC'), '打開的是收起來的那個（ASIC）：標籤列也看得到它');
  // 切到官方產業別
  await tapOn(WD, p.locator('#gpanel [data-gpsw]', { hasText: gname })); await p.waitForTimeout(300); R = await rowsOf(p);
  const want = SCAN.filter(r => r[3] === byC.get(C0)[3]).length; ok(R.length === want && R.every(r => !r.out), `切到官方產業別「${gname}」：${R.length} 檔（雷達範圍，同原本）`);
  // 回矽晶圓、點一列換股；族群順序含不在雷達範圍的
  await tapOn(WD, p.locator('#gpanel [data-gpsw]', { hasText: '矽晶圓' })); await p.waitForTimeout(300);
  const c2 = (await rowsOf(p)).find(r => !r.out && r.c !== C0).c; await p.evaluate(() => { window.__mark = 1; });
  const row = p.locator(`#gpanel .gprow[data-gpcode="${c2}"]`); await row.scrollIntoViewIfNeeded(); await tapOn(WD, row.locator('.cd'));
  ok(await waitTitle(p, c2), `點 ${c2}：K 線圖換過去`); ok(await p.evaluate(() => window.__mark === 1), '沒有重新載入頁面');
  const nav = await p.evaluate(() => GroupPanel._state().NAV); ok(nav && nav.items.length === 6 && nav.items.at(-1).code === '9901', `族群順序 ${nav && nav.items.length} 檔（含不在雷達範圍的 9901）`);
  T = await tags(p); ok(T.length >= 1, `${c2} 的標籤：${T.map(x => x.t).join('、')}`);
  // 不在雷達範圍那列的「看 K 線」
  if (WD < 600) { await tapOn(WD, p.locator('#gptags .gptag', { hasText: '矽晶圓' })); await p.waitForSelector('#gpanel:not(.hidden) .gprow'); }
  for (let k = 0; k < 4; k++) { try { const lk = p.locator('#gpanel [data-gpcode-link="9901"]'); await lk.scrollIntoViewIfNeeded({ timeout: 3000 }); await tapOn(WD, lk); break; } catch (e) { await p.waitForTimeout(300); } } // 盤中名單每分鐘重畫，元素可能剛好被換掉
  await p.waitForTimeout(400);
  ok(await p.evaluate(() => location.hash === '#9901' && window.__mark === 1), '點「看 K 線」：換到 9901（換 #代號，不重載）');
  // 產業鏈資料沒有這一檔 → 只有官方產業別
  const plain = SCAN.find(r => !codesAll.includes(r[0]))[0]; await p.evaluate(c => { location.hash = c; }, plain); await waitTitle(p, plain); await p.waitForTimeout(400);
  T = await tags(p); ok(T.filter(x => !x.more).length === 1 && T[0].ind && T[0].t === IND[byC.get(plain)[3]], `${plain}（產業鏈資料沒有）：只顯示官方產業別「${T.map(x => x.t).join('、')}」`);
  ok(hits() === 1, `產業鏈資料只讀 1 次（${hits()}）`);
  ok(!errs.length, '沒有 JS 錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' | ') : ''));
  await ctx.close();
}
{ console.log('產業鏈資料檔不存在');
  const { ctx, p, errs } = await page(1280, false); await p.goto('https://localhost:8443/chart.html#' + C0); await waitTitle(p, C0);
  await p.waitForSelector('#gptags [data-gp]', { timeout: 15000 }).catch(() => { }); const T = await tags(p);
  ok(T.length === 1 && T[0].ind, `只顯示官方產業別：${T.map(x => x.t).join('、')}`); ok(!errs.length, '沒有 JS 錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' | ') : ''));
  await ctx.close(); }
await b.close(); await m.close();
console.log(fails ? `\n${fails} 項沒通過` : '\n全部通過'); process.exit(fails ? 1 : 0);
