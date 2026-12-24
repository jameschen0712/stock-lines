// 「高檔買點」提醒的畫面檢查（本機假網站＋假資料，不連外）：
//   node tools/perf/highwarn.mjs <網站根目錄> [輸出資料夾=/tmp/highwarn]
//   假資料：上一個收盤的新買點 2 檔（離季線 +42%、+12%）、買點已過名單前 3 檔 +38%、K 線圖／brkbatch 的最後一個買點 +36%（隔一檔）
//   檢查：K 線圖買點方框多「｜高檔 +36%」、滑過有說明；雷達今日買點、選股篩選名單、自選股標籤有「高檔 +X%」、點一下跳說明（不打開 K 線圖）；
//         +12% 那檔沒有；375／1280 截圖；沒有 JS 錯誤
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { startMock, SESSION_INIT, WATCH, series, SITE, STATIC } from './mock.mjs';
const root = path.resolve(process.argv[2] || process.cwd()), OUT = process.argv[3] || '/tmp/highwarn';
fs.mkdirSync(OUT, { recursive: true });
STATIC.on = false; // 這支測試改的是伺服器回應（brk.hi），所以走「退回伺服器算」那條路
const m = await startMock({ root, net: { rtt: 2, bw: 1e9, lines: { cold: 5, hot: 2 }, sb: 2, sbBig: 2, stat: 1, api: 2 } });
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };

// ---------- 假資料 ----------
const P = m.plan, near = P.strat.near;
// 新買點那 2 檔挑假即時價比上一個收盤低的（mock.mjs livePx：代號 %7 < 3）：盤中跑的時候今天這根不會又變成新的突破買點、蓋掉「上一個收盤的新買點」
//   （假資料的走勢跟著執行日期變長，之前不挑的話有些日子的盤中會失敗）
const free = P.scan.map(r => r[0]).filter(c => !near.brkAll.some(z => z[0] === c) && !near.brkHeld.list.some(z => z[0] === c) && +c % 7 < 3);
const BN = [[free[0], '測試' + free[0], 120, 9e8, 0, 0, 1, 0.42], [free[1], '測試' + free[1], 80, 8e8, 0, 0, 0, 0.12]];
near.brkNew = { d: P.d, list: BN };
near.brkHeld.list.forEach((z, i) => { z[12] = i < 3 ? 0.38 : 0.1; });
const HI = 0.36, even = c => ((+c - 1101) / 4) % 2 === 0 && !BN.some(z => z[0] === c); // 假資料的代號是 1101、1105、1109…：隔一檔標高檔（新買點那 2 檔另外設定）
const addHi = B => { if (!B || !B.b) return; const lb = Object.keys(B.b).sort().pop(); if (lb) B.hi = { ...(B.hi || {}), [lb]: HI }; };

const b = await chromium.launch({ args: ['--ignore-certificate-errors'] });
for (const WD of [375, 1280]) {
  console.log(`${WD}px`);
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: WD, height: 820 }, isMobile: WD < 600, hasTouch: WD < 600 });
  await ctx.addInitScript(SESSION_INIT); await ctx.addInitScript(() => { try { localStorage.removeItem('radarF'); localStorage.setItem('radarTab', JSON.stringify('buy')); localStorage.setItem('tf', 'd'); } catch (e) { } });
  // 記下畫在 K 線圖上的字和位置（找買點方框用）
  await ctx.addInitScript(() => { const f = CanvasRenderingContext2D.prototype.fillText; window.__ft = [];
    CanvasRenderingContext2D.prototype.fillText = function (t, x, y, ...a) { try { const q = this.getTransform().transformPoint({ x, y }), r = devicePixelRatio || 1; window.__ft.push({ t: String(t), x: q.x / r, y: q.y / r, id: this.canvas.id }); if (window.__ft.length > 4000) window.__ft.splice(0, 2000); } catch (e) { } return f.call(this, t, x, y, ...a); }; });
  // K 線圖／brkbatch：偶數代號的最後一個買點標成高檔（伺服器算好的 brk.hi）
  //   網頁端包一層 fetch（假網站的伺服器在同一個程式裡，攔截請求會卡住），只改回應裡的 brk.hi
  //   上一個收盤的新買點那 2 檔：K 線圖上最後一個買點就是上一個收盤（和名單一致）
  //   自選股前 2 檔（WH）：K 線圖上 8 根前出現高檔買點、之後沒賣（持有中），自選股標「買點在 M/D，還沒賣」＋高檔
  await ctx.addInitScript(([HI, BNC, D, WH]) => { const f0 = window.fetch, even = c => ((+c - 1101) / 4) % 2 === 0 && !BNC.includes(c);
    const hold = (c, J) => { const B = J && J.brk, d = WH[c]; if (!B || !d) return;
      B.b = { ...Object.fromEntries(Object.keys(B.b || {}).filter(x => x < d).map(x => [x, 1])), [d]: 1 }; B.s = Object.fromEntries(Object.keys(B.s || {}).filter(x => x < d).map(x => [x, 1])); B.hi = { [d]: HI }; };
    const fix = (c, B) => { if (!B || !BNC.includes(c)) return; B.b = { ...(B.b || {}), [D]: 1 }; B.s = Object.fromEntries(Object.keys(B.s || {}).filter(d => d < D).map(d => [d, 1])); if (B.st) B.st.hold = { d: D, r: 0 }; if (c === BNC[0]) B.hi = { ...(B.hi || {}), [D]: 0.42 }; };
    const addHi = B => { if (!B || !B.b) return; const lb = Object.keys(B.b).sort().pop(); if (lb) B.hi = { ...(B.hi || {}), [lb]: HI }; };
    window.fetch = async (u, init) => { const res = await f0(u, init); const s = String(u && u.url || u); const m = s.match(/\/api\/(lines|brkbatch)\?(.*)$/); if (!m || !res.ok) return res;
      const J = await res.clone().json().catch(() => null); if (!J) return res; const q = new URLSearchParams(m[2]);
      if (m[1] === 'lines') { const c = q.get('code'); if (even(c)) addHi(J.brk); fix(c, J.brk); hold(c, J); } else for (const [c, x] of Object.entries(J.r || {})) if (x && x.brk) { if (even(c)) addHi(x.brk); fix(c, x.brk); hold(c, x); }
      return new Response(JSON.stringify(J), { status: res.status, headers: res.headers }); }; }, [HI, BN.map(z => z[0]), P.d, Object.fromEntries(WATCH.slice(1, 3).map(c => [c, series(c).at(-8).d]))]);
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push('pageerror ' + e.message)); p.on('console', c => { if (c.type() === 'error' && !/favicon|Failed to load resource/.test(c.text())) errs.push(c.text()); });

  // ---- 雷達：今日買點 ----
  await p.goto(`${SITE}/radar.html`); await p.waitForSelector('#brkNote .bwrap'); await p.waitForTimeout(3500);
  const sub = async c => p.$eval(`#brkNote .bwrap[data-bw="${c}"] .sub`, e => e.textContent).catch(() => '');
  const s0 = await sub(BN[0][0]), s1 = await sub(BN[1][0]);
  ok(/高檔 \+42%/.test(s0) && !/高檔/.test(s1), `今日買點：上一個收盤的新買點 ${BN[0][0]} 標「高檔 +42%」、+12% 的 ${BN[1][0]} 沒有（${s0.slice(0, 50)}）`);
  const nChip = await p.$$eval('#brkNote .hbw', a => a.length); ok(nChip >= 2, `今日買點那一區共 ${nChip} 個高檔標籤（含說明裡的 1 個）`);
  const howTxt = await p.$$eval('#brkNote details', L => L.map(e => e.textContent).join(' ')); ok(/高檔 \+X%＝高檔買點，買點那天收盤已高於季線 X%（30% 以上/.test(howTxt) && /約每 4–5 筆就有 1 筆賠超過 20%/.test(howTxt), '「怎麼看？」有高檔買點的說明');
  // 點標籤：跳說明，不打開 K 線圖
  const chipSel = `#brkNote .bwrap[data-bw="${BN[0][0]}"] .hbw`; await p.$eval(chipSel, e => e.scrollIntoView({ block: 'center' }));
  const openN = () => p.$$eval('.sv iframe, .bmini:not(.hidden)', a => a.length), n0 = await openN();
  if (WD < 600) await p.tap(chipSel); else await p.click(chipSel); await p.waitForTimeout(400);
  const pop = await p.$eval('#hbpop', e => e.textContent).catch(() => ''), opened = (await openN()) > n0;
  ok(/高檔買點：收盤已高於季線 42%（30% 以上）。2016–2026 回測/.test(pop) && !opened, `點「高檔 +42%」跳出說明、沒有打開 K 線圖`);
  await p.screenshot({ path: `${OUT}/radar_buy_pop_${WD}.png` });
  await p.mouse.click(5, 5); await p.waitForTimeout(200); ok(!(await p.$('#hbpop')), '點別的地方說明就關掉');
  await (await p.$('#brkNote')).screenshot({ path: `${OUT}/radar_buy_${WD}.png` });
  // ---- 雷達：選股篩選名單（買賣點標籤）----
  await p.click('#rtabs [data-tab=list]'); await p.waitForSelector('#rlist .rrow.tap'); await p.waitForTimeout(2500);
  await p.click('#fbox summary'); await p.selectOption('#cbs', 'new'); await p.waitForTimeout(800);
  const L1 = await p.$$eval('#rlist .rrow.tap', a => a.map(x => ({ c: x.dataset.code, t: (x.querySelector('.rbs') || {}).textContent || '' })));
  const r0 = L1.find(x => x.c === BN[0][0]), r1 = L1.find(x => x.c === BN[1][0]);
  ok(r0 && /開盤買[\s\S]*高檔 \+42%/.test(r0.t) && r1 && !/高檔/.test(r1.t), `名單「有新買點」：${BN[0][0]}「${r0 && r0.t}」、+12% 的沒有`);
  await p.selectOption('#cbs', 'hold'); await p.waitForTimeout(800);
  const L2 = await p.$$eval('#rlist .rrow.tap', a => a.map(x => ({ c: x.dataset.code, t: (x.querySelector('.rbs') || {}).textContent || '' })));
  const nH = L2.filter(x => /高檔 \+\d+%/.test(x.t)).length; ok(nH >= 1 && L2.filter(x => /高檔/.test(x.t)).every(x => /還沒賣/.test(x.t)), `名單「還在持有期間」：${nH} 檔有高檔標籤（例：${(L2.find(x => /高檔/.test(x.t)) || {}).t}）`);
  await p.evaluate(() => { const r = [...document.querySelectorAll('#rlist .rrow')].find(x => x.querySelector('.hbw')); if (r) r.scrollIntoView({ block: 'start' }); window.scrollBy(0, -60); }); await p.waitForTimeout(300);
  await p.screenshot({ path: `${OUT}/radar_list_${WD}.png` });

  // ---- K 線圖：買點方框 ----
  let code = null, ft = [];
  for (const c of WATCH.filter(even).slice(0, 12)) { await p.goto(`${SITE}/chart.html#` + c); await p.waitForTimeout(2500);
    ft = await p.evaluate(() => window.__ft.filter(x => x.id === 'cv' && /^買.*高檔 \+36%$/.test(x.t))); if (ft.length) { code = c; break; } }
  ok(!!code && ft.length >= 1, `K 線圖 ${code} 的買點方框：${ft.length ? ft.at(-1).t : '沒有'}`);
  await (await p.$('#cv')).screenshot({ path: `${OUT}/chart_${WD}.png` });
  if (ft.length && WD >= 600) { const box = await (await p.$('#cv')).boundingBox(), f = ft.at(-1); await p.mouse.move(box.x + f.x, box.y + f.y); await p.waitForTimeout(500);
    const tip = await p.$eval('.ctip', e => e.style.display !== 'none' ? e.textContent : '').catch(() => '');
    ok(/高檔買點：收盤已高於季線 36%（30% 以上）/.test(tip), `滑過買點方框：說明有高檔買點（${tip.slice(0, 40)}…）`); await p.screenshot({ path: `${OUT}/chart_tip_${WD}.png` }); }
  if (ft.length && WD < 600) { const box = await (await p.$('#cv')).boundingBox(), f = ft.at(-1); await p.touchscreen.tap(box.x + f.x, box.y + f.y); await p.waitForTimeout(600);
    const tip = await p.$eval('.ctip', e => e.style.display !== 'none' ? e.textContent : '').catch(() => '');
    ok(/高檔買點：收盤已高於季線 36%/.test(tip), `點買點方框：說明有高檔買點`); await p.screenshot({ path: `${OUT}/chart_tip_${WD}.png` }); }

  // ---- 自選股：買賣點標籤 ----
  await p.goto(`${SITE}/watch.html`); await p.waitForTimeout(4500);
  const W = await p.$$eval('.lrow[data-code]', a => a.map(x => ({ c: x.dataset.code, t: (x.querySelector('.lbs, .wbs') || {}).textContent || '' })));
  const wh = W.filter(x => /高檔 \+36%/.test(x.t)), WH = WATCH.slice(1, 3); const wHold = W.filter(x => WH.includes(x.c) && /還沒賣/.test(x.t)); ok(wHold.length >= 1 && wHold.every(x => /高檔 \+36%/.test(x.t)), `自選股：持有中、買點是高檔的標「高檔 +36%」（${wHold.map(x => x.c + '：' + x.t).join('；')}）`);
  ok(!W.some(x => /賣點/.test(x.t) && /高檔/.test(x.t)), '賣點標籤不加高檔（只有買點、持有中才有）');
  const bad = W.filter(x => /高檔/.test(x.t) && !WH.includes(x.c) && !even(x.c)); ok(!bad.length, `其他沒有標成高檔的股票不會出現高檔標籤${bad.length ? '：' + bad.map(x => x.c).join('、') : ''}`);
  await p.screenshot({ path: `${OUT}/watch_${WD}.png` });
  ok(!errs.length, `沒有 JS 錯誤${errs.length ? '：' + errs.slice(0, 3).join('｜') : ''}`);
  await ctx.close();
}
await b.close(); await m.close();
console.log(fails ? `\n有 ${fails} 項沒過` : `\n全部通過（截圖在 ${OUT}）`); process.exit(fails ? 1 : 0);
