// 「開盤的單」的本機測試（shared/order.js 的標題、Telegram 文字；買的名單和股數由 shared/advice.js mentor() 算）：用假資料跑各種情況，印出 Telegram 文字，並核對幾個一定要成立的點。不連外。
//   node tools/test_order.mjs        （每檔持股的判斷另見 tools/test_mentor_invariants.mjs）
import fs from 'node:fs';
import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(`
  import { readFile } from 'node:fs/promises';
  export async function load(url, ctx, next) { if (url.endsWith('.json')) return { format: 'module', shortCircuit: true, source: 'export default ' + await readFile(new URL(url), 'utf8') }; return next(url, ctx); }`));
const { candidates } = await import('../shared/mentor.js');
const { tgText, titleOf, nextOpen, FOOT } = await import('../shared/order.js');
const { mentor } = await import('../shared/advice.js');
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const D = '2026-12-15'; // 週二
const mkt = o => ({ above60: true, stop120: false, close: 28000, ma60: 27000, ma120: 26000, dipBuy: false, dipExit: true, dipLine: 24300, dipList: ['2330 台積電 1550', '2317 鴻海 230.5', '2454 聯發科 1430'].map(s => { const [code, name, close] = s.split(' '); return { code, name, close: +close }; }), ...o });
const NEW = [['3481', '群創', 17.05, 2513462025, 0, 0, 0], ['3363', '上詮', 457.5, 1662230315, 0, 1, 1], ['3006', '晶豪科', 118, 1442964011, 0, 1, 1], ['3563', '牧德', 512, 900000000, 1, 0, -1], ['3455', '由田', 96.3, 700000000, 0, 0, 1], ['6116', '彩晶', 8.9, 600000000, 0, 0, 0]];
const plan = (m = {}, list = NEW) => ({ d: D, strat: { brk: (m.above60 === false || m.stop120) ? [] : [{ code: '8299', name: '群聯', close: 1450, chg: 0.099, val20: 9e15, new: false }, ...(list || NEW).map(z => ({ code: z[0], name: z[1], close: z[2], chg: z[5] ? 0.099 : 0.03, val20: z[3], new: true }))].sort((x, y) => y.val20 - x.val20), /* 回測用的名單＝新買點＋更早就出現買點、今天又創新高的（群聯）；大盤濾網沒過時是空的 */ mkt: mkt(m), near: list ? { brkNew: { d: D, list } } : {} }, port: {} });
const eve = { date: D, hm: '17:40', dow: 2 };
const card = (code, name, price, shares, o = {}) => ({ code, name, price, sells: [], levels: [], ind: { sp: { unclosed: false, hasToday: true, lastD: D, today: D, dow: 2, hm: '17:40', on: { m2060: o.sell ? { i: 0, d: D, known: true, fresh: true } : null, weak2: null, weakma: null }, live: null }, brkEp: [] }, hold: { shares, value: price * shares, buy_date: '2026-11-01', note: '導師（突破新高）', byRule: true, peakPct: 0.1 } });
const TRIG = [{ d: '2026-12-14', dipBuy: false, dipExit: false, stop120: false, above60: false, dipList: [] }]; // 前一天還沒觸發 → 12/15 是急跌觸發日（隔天開盤是第一天）
const M = (cards, p, funds = { cash: 600000 }, now = eve) => mentor({ cards, plan: p, funds, now, planHist: TRIG });
const show = (t, m) => { const s = tgText(m); console.log(`\n──────── ${t} ────────\n` + s.replace(/<a href="[^"]*">([^<]*)<\/a>/g, '[$1]').replace(/<\/?[biu]>/g, '')); return s; };

console.log('一、Telegram（worker 的 mentorPlan：checkup → shared/advice.js mentor → tgText，和網站同一份）');
const CARDS = [card('2303', '聯電', 44.3, 3000, { sell: true }), card('2337', '旺宏', 39.45, 800), card('2330', '台積電', 1550, 50)];
{ const m = M(CARDS, plan()), s = show('有賣有買', m);
  ok(m.order.sells.map(x => x.code).join() === '2303' && m.order.stars.length === 7 && m.order.stars.every(b => b.shares > 0), '聯電賣；7 檔符合條件的都買（含買點更早就出現的群聯）');
  ok(m.order.per === Math.round((600000 + CARDS.reduce((a, c) => a + c.hold.value, 0)) / 10), `每檔金額＝（現金＋持股）÷ 10＝${m.order.per}`);
  ok(/明天（12\/16 週三）開盤的單/.test(s) && /今天收盤漲停/.test(s) && /約 7% 開盤就漲停買不到/.test(s) && /chart\.html#3481/.test(s) && /📌 明天開盤：賣 1 檔（聯電）、買 7 檔/.test(s), '標題、頂端一句話、漲停標籤與小字、K 線圖連結'); }
{ const m = M([], plan()), s = show('只有買（沒有持股）', m); ok(m.order.sells.length === 0 && m.order.stars.length === 7 && /沒有要賣的/.test(s), '沒有持股：沒有要賣的，7 檔都買'); }
{ const m = M([CARDS[2]], plan({ above60: false })), s = show('大盤濾網沒過（加權在季線下）', m); ok(m.order.stars.length === 0 && m.order.nRef === 6 && /大盤濾網沒過（加權在季線下），照規則明天不買/.test(s), '不買，名單只供參考'); }
{ const m = M(CARDS, plan({ above60: false, stop120: true })), s = show('大盤跌破 120 日線 3%（stop120）', m); ok(m.order.sells.length === 3 && /照規則突破持股全部賣出/.test(s) && m.order.stars.length === 0, '持股全部賣出、不買'); }
{ const m = M([], plan({ above60: false, dipBuy: true, dipExit: false }), { cash: 900000 }), s = show('急跌買進', m); ok(m.order.dip && m.order.dip.items.length === 3 && m.order.stars.length === 0 && /<u>急跌買進<\/u>（3 檔）/.test(s), '大盤濾網沒過但急跌買進成立：分區列出'); }
{ const m = M([], plan({}, null)), s = show('舊的計畫資料（還沒有新買點名單）', m); ok(!m.order.exact && /還沒有週三線、新股/.test(s) && m.order.stars[0].lu === 1, '退回 strat.brk 並說明；漲停用漲幅 ≥ 9.5% 近似'); }
{ const m = M(Array.from({ length: 10 }, (_, i) => card(String(9900 + i), '持股' + i, 100, 1000)), plan(), { cash: 500000 }), s = show('10 檔名額滿了', m); ok(m.order.stars.length === 0 && /名額已經滿了/.test(s), '名額滿了不買'); }
{ const m = M([], plan(), null); ok(m.order.per == null && m.order.stars.length === 7 && m.order.stars.every(b => b.shares == null), '沒設定資金：照樣標 ★，不寫股數'); }
{ const m = M([], plan(), { capital: 1000000, cash: null }); ok(m.order.per == null && m.order.equity == null && m.order.stars.every(b => b.shares == null) && !m.order.cashSet, '只有舊的總資金（capital）、沒填帳戶現金：不再用 capital 算股數（每檔金額、股數都不寫）'); }
{ const m = M([], plan(), { cash: 1000000 }); ok(m.order.per === 100000 && m.order.stars[0].shares === Math.floor(100000 / (1450 * 1.001425)), `帳戶現金 100 萬、空手：每檔 10 萬，群聯 ${m.order.stars[0].shares} 股`); }

console.log('\n二、標題（三種時段＋其他）');
const T = (now, d = D, closed) => titleOf(d, nextOpen(d), now, closed);
for (const [now, d, want, closed] of [[{ date: D, hm: '17:40' }, D, '明天（12/16 週三）開盤的單'], [{ date: '2026-12-16', hm: '07:30' }, D, '今天（12/16 週三）開盤的單'], [{ date: '2026-12-16', hm: '10:30' }, D, '今天開盤的單（照 12/15 收盤算的）'],
  [{ date: '2026-12-16', hm: '15:00' }, D, '今天的收盤更新還沒完成，下面還是照 12/15 收盤算的'], [{ date: '2026-12-18', hm: '18:00' }, '2026-12-18', '下一個交易日（12/21 週一）開盤的單'], [{ date: '2026-12-19', hm: '11:00' }, '2026-12-18', '下一個交易日（12/21 週一）開盤的單'],
  [{ date: '2026-12-17', hm: '08:00' }, D, '收盤更新落後了，下面還是照 12/15 收盤算的'], [{ date: '2026-12-16', hm: '10:30' }, D, '下一個交易日開盤的單', true]]) { const t = T(now, d, closed); ok(t.title === want, `${now.date} ${now.hm}（計畫 ${d}${closed ? '、今天休市' : ''}）→ ${t.title}${t.note ? '｜' + t.note : ''}`); }

{ const rd = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8'), src = rd('../functions/api/pulse.js'), ord = rd('../shared/order.js'), pap = rd('../functions/api/paper.js'), wk = rd('../worker/src/index.js');
  ok(/PLAN_SEL = 'd,[^']*strat:data->strat/.test(ord) && /daily_plan_public\?select=\$\{PLAN_SEL\}/.test(src) && !/get\('daily_plan\?/.test(src) && /checkup\(pos, extra, \{ stats, plan, planHist, planErr/.test(src), '/api/pulse 讀 daily_plan_public（使用者權杖），導師建議由 checkup（shared/advice.js）算，讀不到計畫時附原因');
  ok(/daily_plan\?select=\$\{PLAN_SEL\}/.test(pap) && /funds: \{ cash: \+acct\.cash \}/.test(pap), '/api/paper?pulse=1 用同一份計畫和 checkup，資金換成模擬現金');
  ok(!/shared\/mentor\.js'.*advise|fromMentor|fromPulse/.test(wk + src + pap) && /tgText\(/.test(wk), 'Telegram 不再用 mentor.js advise／fromMentor，網站不再用 fromPulse'); }
ok(candidates(plan()).exact && FOOT.includes('先賣後買') && FOOT.includes('不要隔天追'), '底部小字是最新版');
console.log(fails ? `\n有 ${fails} 項沒過` : '\n全部通過'); process.exit(fails ? 1 : 0);
