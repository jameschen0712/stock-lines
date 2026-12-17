// 「明天開盤的單」（shared/order.js）的本機測試：用假資料跑各種情況，印出 Telegram 文字，並核對幾個一定要成立的點。不連外。
//   node tools/test_order.mjs [計畫假資料.json]（沒給就用內建的小假資料）    DUMP=資料夾 可以把網站用的假 pulse 存成 JSON（給畫面測試用）
import fs from 'node:fs';
import { advise, candidates } from '../shared/mentor.js';
import { fromPulse, fromMentor, tgText, titleOf, nextOpen, FOOT } from '../shared/order.js';
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const D = '2026-12-15'; // 週二
const mkt = o => ({ above60: true, stop120: false, close: 28000, ma60: 27000, ma120: 26000, dipBuy: false, dipExit: true, dipLine: 24300, dipList: ['2330 台積電 1550', '2317 鴻海 230.5', '2454 聯發科 1430'].map(s => { const [code, name, close] = s.split(' '); return { code, name, close: +close }; }), ...o });
const NEW = [['3481', '群創', 17.05, 2513462025, 0, 0, 0], ['3363', '上詮', 457.5, 1662230315, 0, 1, 1], ['3006', '晶豪科', 118, 1442964011, 0, 1, 1], ['3563', '牧德', 512, 900000000, 1, 0, -1], ['3455', '由田', 96.3, 700000000, 0, 0, 1], ['6116', '彩晶', 8.9, 600000000, 0, 0, 0]];
const plan = (m = {}, list = NEW) => ({ d: D, strat: { brk: (m.above60 === false || m.stop120) ? [] : [{ code: '8299', name: '群聯', close: 1450, chg: 0.099, val20: 9e15, new: false }, ...(list || NEW).map(z => ({ code: z[0], name: z[1], close: z[2], chg: z[5] ? 0.099 : 0.03, val20: z[3], new: true }))].sort((x, y) => y.val20 - x.val20), /* 回測用的名單＝新買點＋更早就出現買點、今天又創新高的（群聯）；大盤濾網沒過時是空的 */ mkt: mkt(m), near: list ? { brkNew: { d: D, list } } : {} }, port: {} });
// 假日線：前面平盤、最後一路跌；cut＝月線跌破季線之後再過幾天（0＝最後一根才跌破）
function hist(base, cut) { const C = []; for (let i = 0; i < 260; i++) C.push(i < 200 ? base : base * (1 - (i - 199) * 0.012)); const s = (n, k) => { let t = 0; for (let j = k - n + 1; j <= k; j++) t += C[j]; return t / n; };
  let k = 200; while (!(s(20, k) < s(60, k))) k++; const n = k + cut + 1; const t0 = Date.parse('2026-01-01'); return C.slice(0, n).map((c, i) => ({ d: new Date(t0 + (i - n + 349) * 864e5).toISOString().slice(0, 10), o: c, h: c, l: c, c, v: 1000, ref: null })); }
const up = base => Array.from({ length: 220 }, (_, i) => { const c = +(base * (1 + i * 0.002)).toFixed(2); return { d: new Date(Date.parse('2026-01-01') + i * 864e5).toISOString().slice(0, 10), o: c, h: c, l: c, c, v: 1000, ref: null }; });
const POS = [{ id: 1, code: '2303', name: '聯電', shares: 3000, buy_price: 50, buy_date: '2026-06-01', rule: 'X', note: '導師（突破新高）' }, { id: 2, code: '2337', name: '旺宏', shares: 800, buy_price: 30, buy_date: '2026-06-01', rule: 'X' }, { id: 3, code: '2330', name: '台積電', shares: 50, buy_price: 1000, buy_date: '2026-03-01', rule: 'X' }];
const HIST = { 2303: hist(50, 0), 2337: hist(40, 4), 2330: up(1000) };
const eve = { date: D, hm: '17:40' };
const show = (t, V, now = eve) => { const s = tgText(V, now); console.log(`\n──────── ${t} ────────\n` + s.replace(/<a href="[^"]*">([^<]*)<\/a>/g, '[$1]').replace(/<\/?[bi]>/g, '')); return s; };
const tg = (t, pos, cash, p, now) => { const A = advise({ pos, cash, plan: p }, HIST); return { A, V: fromMentor(A, p), s: show(t, fromMentor(A, p), now) }; };

console.log('一、Telegram（worker 的 mentorPlan：shared/mentor.js advise → fromMentor → tgText）');
{ const r = tg('有賣有買（聯電這次收盤才出現賣點、旺宏更早就該賣）', POS, 600000, plan());
  ok(r.V.sells.length === 1 && r.V.sells[0].code === '2303' && r.V.late.length === 1 && r.V.late[0].code === '2337', '這次收盤才出現的賣點放「開盤賣」，更早就該賣的另外列');
  ok(r.V.stars.length === r.A.buys.length && r.V.stars.every((b, i) => b.code === r.A.buys[i].code), `★ 和 mentor.js 算出來要買的完全相同（${r.V.stars.length} 檔）`);
  ok(/明天（12\/16 週三）開盤的單/.test(r.s) && /今天收盤漲停/.test(r.s) && /約 7% 開盤就漲停買不到/.test(r.s) && /chart\.html#3481/.test(r.s), '標題、漲停標籤與小字、K 線圖連結'); }
{ const r = tg('只有買（沒有持股）', [], 1000000, plan()); ok(r.V.sells.length === 0 && r.V.stars.length === 7 && /沒有要賣的/.test(r.s), '沒有持股：沒有要賣的，7 檔符合條件的都買（含買點更早就出現的群聯）'); }
{ const r = tg('大盤濾網沒過（加權在季線下）', [POS[2]], 800000, plan({ above60: false })); ok(r.V.stars.length === 0 && r.V.nRef === 6 && /大盤濾網沒過（加權在季線下），照規則明天不買/.test(r.s), '不買，名單只供參考'); }
{ const r = tg('大盤跌破 120 日線 3%（stop120）', POS, 600000, plan({ above60: false, stop120: true })); ok(r.V.sells.length + r.V.late.length === 3 && /照規則持股全部賣出/.test(r.s) && r.V.stars.length === 0, '持股全部賣出、不買'); }
{ const r = tg('急跌買進', [], 900000, plan({ above60: false, dipBuy: true, dipExit: false })); ok(r.V.dip && r.V.dip.items.length === 3 && r.V.stars.length === 0, '大盤濾網沒過但急跌買進成立：列出成交值前幾大'); }
{ const r = tg('舊的計畫資料（還沒有新買點名單）', [], 1000000, plan({}, null)); ok(!r.V.exact && /還沒有週三線、新股/.test(r.s) && r.V.stars[0].lu === 1, '退回 strat.brk 並說明；漲停用漲幅 ≥ 9.5% 近似'); }
{ const r = tg('10 檔名額滿了', Array.from({ length: 10 }, (_, i) => ({ ...POS[2], id: 20 + i, code: String(9900 + i), name: '持股' + i })), 500000, plan()); ok(r.V.stars.length === 0 && /名額已經滿了/.test(r.s), '名額滿了不買'); }
tg('使用者自己下 /mentor：盤中', POS, 600000, plan(), { date: '2026-12-16', hm: '10:30' });

console.log('\n二、標題（三種時段＋其他）');
const T = (now, d = D, closed) => titleOf(d, nextOpen(d), now, closed);
for (const [now, d, want, closed] of [[{ date: D, hm: '17:40' }, D, '明天（12/16 週三）開盤的單'], [{ date: '2026-12-16', hm: '07:30' }, D, '今天（12/16 週三）開盤的單'], [{ date: '2026-12-16', hm: '10:30' }, D, '今天開盤的單（照 12/15 收盤算的）'],
  [{ date: '2026-12-16', hm: '15:00' }, D, '今天的收盤更新還沒完成，下面還是照 12/15 收盤算的'], [{ date: '2026-12-18', hm: '18:00' }, '2026-12-18', '下一個交易日（12/21 週一）開盤的單'], [{ date: '2026-12-19', hm: '11:00' }, '2026-12-18', '下一個交易日（12/21 週一）開盤的單'],
  [{ date: '2026-12-17', hm: '08:00' }, D, '收盤更新落後了，下面還是照 12/15 收盤算的'], [{ date: '2026-12-16', hm: '10:30' }, D, '下一個交易日開盤的單', true]]) { const t = T(now, d, closed); ok(t.title === want, `${now.date} ${now.hm}（計畫 ${d}${closed ? '、今天休市' : ''}）→ ${t.title}${t.note ? '｜' + t.note : ''}`); }

console.log('\n三、網站（/api/pulse：shared/doctor.js advise 的結果 → fromPulse）');
const card = (code, name, price, shares, o = {}) => ({ code, name, price, hold: { shares, value: price * shares, ...o } });
const CARDS = [card('2303', '聯電', 44.3, 3000), card('2337', '旺宏', 39.45, 800), card('2330', '台積電', 1550, 50), card('6770', '力積電', 39.55, 2000)];
const ADV = { items: [{ kind: 'brksell', code: '2303', name: '聯電', when: 'new', since: D, level: 'red', short: '今天收盤出現賣點（月線跌破季線），照規則明天開盤賣', title: '聯電 今天收盤出現賣點：月線跌破季線', action: '照「突破新高」的賣法：明天開盤賣出約 3 張。', why: '月線跌破季線代表這一段漲勢結束。', history: '', ifWrong: '如果賣了又漲，等它重新創 20 日新高、站上季線再買回來。' },
  { kind: 'brksell', sub: 'weak2', code: '2337', name: '旺宏', when: 'old', since: '2026-12-09', level: 'red', short: '12/9 收盤就出現賣點（賺過 30% 後 K 棒連 2 天多頭整理），照規則隔天開盤就該賣，到現在還沒賣', title: '旺宏 在 12/9 收盤就出現賣點', action: '要照規則補做的話，就是下一次開盤賣出約 800 股（零股）。', why: '賺過 30% 後，多頭轉弱就收手。', history: '', ifWrong: '' },
  { kind: 'brksell', code: '6770', name: '力積電', when: 'pending', pending: true, level: 'yellow', short: '盤中月線暫時跌破季線，收盤如果還在下面，明天開盤賣', title: '力積電 盤中月線暫時低於季線，還沒收盤', action: '今天先不用賣。', why: '賣點以收盤為準。', history: '', ifWrong: '' },
  { kind: 'conc', code: '2330', name: '台積電', level: 'yellow', short: '這檔占你持股 35%，偏集中', title: '台積電 占你持股 35%，偏集中', action: '不用因為這個賣。', why: '只是提醒。', history: '', ifWrong: '' }], strong: [], bull: true, note: '以上是照規則算出來的提示，不是針對你個人的投資建議。' };
const pulse = (o, extra = {}) => ({ at: '2026-12-15T09:40:00Z', marketOpen: false, market: {}, cards: o.cards.map(c => ({ levels: [], ind: {}, light: 'green', lightName: '正常', head: '照防守價續抱', chg: 0.01, sells: [], plan: [], factors: [], now: null, ...c, hold: { cost: c.price * 0.9, costV: c.price * 0.9 * c.hold.shares, pnl: c.price * 0.1 * c.hold.shares, pnlPct: 0.11, ...c.hold } })), portfolio: { value: o.cards.reduce((a, c) => a + c.hold.value, 0), pnl: 12345, pnlPct: 0.03, today: 2300, todayPct: 0.004, weights: o.cards.map(c => ({ code: c.code, name: c.name, w: 1 / o.cards.length })), notes: [], n: o.cards.length }, headline: { level: 'green', text: '今天持股沒有碰到關鍵價，不用動作。加權偏多（+0.42%）' }, advice: o.advice, errors: [], order: fromPulse(o), plan: o.plan ? { d: o.plan.d } : null, ...extra });
const S = { both: { plan: plan(), cards: CARDS, advice: ADV, funds: { capital: 1000000, cash: 600000 } },
  buyonly: { plan: plan(), cards: [], advice: { items: [], strong: [] }, funds: { capital: 1000000, cash: null } },
  nofunds: { plan: plan(), cards: [], advice: { items: [], strong: [] }, funds: null },
  below60: { plan: plan({ above60: false }), cards: [CARDS[2]], advice: { items: [{ kind: 'ok', level: 'green', short: '今天不用動', title: '持股目前沒有要處理的事', action: '照防守價操作即可。', why: '沒有出現照規則的賣點。' }], strong: [] }, funds: { capital: 1000000, cash: null } },
  stop120: { plan: plan({ above60: false, stop120: true }), cards: CARDS.slice(0, 3), advice: { items: [{ kind: 'mkstop', level: 'red', short: '大盤跌破 120 日線 3%，持股全部出場', title: '大盤跌破 120 日線（約 26,000）3%', action: '持股全部出場、先不買。', why: '大盤濾網。', history: '', ifWrong: '' }, ADV.items[0]], strong: [] }, funds: { capital: 1000000, cash: 300000 } },
  dip: { plan: plan({ above60: false, dipBuy: true, dipExit: false }), cards: [], advice: { items: [], strong: [] }, funds: { capital: 900000, cash: 900000 } },
  none: { plan: plan({}, []), cards: [CARDS[2]], advice: { items: [ADV.items[3]], strong: [] }, funds: { capital: 1000000, cash: null } } };
{ const O = fromPulse(S.both); ok(O.sells.map(x => x.code).join() === '2303' && O.late.map(x => x.code).join() === '2337' && !O.sells.some(x => x.code === '6770'), '已收盤確認的賣點才進單子：聯電進、旺宏（更早就該賣）另外提醒、力積電（盤中預告）不算');
  ok(O.per === Math.round((600000 + CARDS.reduce((a, c) => a + c.hold.value, 0)) / 10) && O.stars.length === 7 && O.stars.every(b => b.shares > 0), `每檔金額＝（現金＋持股）÷ 10＝${O.per}，★ ${O.stars.length} 檔都有股數`); show('網站版的同一張單（有賣有買）', O); }
{ const O = fromPulse(S.nofunds); ok(O.per == null && O.stars.length === 7 && O.stars.every(b => b.shares == null), '沒設定資金：照樣標 ★，不寫股數'); show('沒設定資金', O); }
{ const O = fromPulse(S.buyonly); ok(O.per === 100000 && O.stars[0].shares === Math.floor(100000 / (1450 * 1.001425)), `只有總資金：每檔 10 萬，群聯 ${O.stars[0].shares} 股`); }
{ const O = fromPulse(S.stop120); ok(O.sells.length === 3 && O.stars.length === 0 && O.nRef === 6, 'stop120：三檔持股全部進「開盤賣」，買的只供參考'); }
{ const O = fromPulse({ ...S.both, advice: { items: [{ ...ADV.items[0], since: '2026-12-16' }], strong: [] } }); ok(O.sells.length === 0 && O.pend.length === 1, '比計畫日還新的收盤才出現的賣點（收盤更新還沒跑完）：先提醒，不混進舊的單'); }
// 12/16 實際狀況：大盤濾網沒過、strat.brk 空的、brkNew 2 檔、持股 4 檔全部是「更早就該賣」（late）；stop120 兩種都試
const D2 = '2026-12-16', TWO = [['3661', '世芯', 3100, 6e9, 0, 0, 1], ['6752', '叡揚', 210, 4e8, 0, 0, 0]];
const LATE4 = [card('2327', '國巨', 610, 1000), card('2454', '聯發科', 1320, 100), card('3008', '大立光', 2450, 50), card('6488', '環球晶', 405, 200)];
const lateAdv = mk => ({ items: [...(mk ? [{ kind: 'mkstop', level: 'red', short: '大盤跌破 120 日線 3%，持股全部出場', title: '大盤跌破 120 日線 3%', action: '持股全部出場、先不買。', why: '大盤濾網。', history: '', ifWrong: '' }] : []), ...LATE4.map(c => ({ kind: 'brksell', code: c.code, name: c.name, when: 'old', since: '2026-12-08', level: 'red', short: '12/8 收盤就出現賣點，到現在還沒賣', title: c.name + ' 在 12/8 收盤就出現賣點', action: '', why: '', history: '', ifWrong: '' }))], strong: [], bull: false });
const p1216 = m => ({ ...plan({ above60: false, ...m }, TWO), d: D2, strat: { ...plan({ above60: false, ...m }, TWO).strat, near: { brkNew: { d: D2, list: TWO } } } });
S.late4 = { plan: p1216({}), cards: LATE4, advice: lateAdv(false), funds: null };
S.late4stop = { plan: p1216({ stop120: true }), cards: LATE4, advice: lateAdv(true), funds: null };
{ const O = fromPulse(S.late4); ok(O && O.sells.length === 0 && O.late.length === 4 && !O.mk.ok && !O.mk.stop120 && O.stars.length === 0 && O.nRef === 2 && O.refOnly.map(x => x.code).join() === '3661,6752', '12/16 情境（濾網沒過、4 檔都更早就該賣、brkNew 2 檔）：沒有要賣的＋另有 4 檔、不買、只供參考 2 檔'); show('12/16 情境', O, { date: D2, hm: '17:55' }); }
{ const O = fromPulse(S.late4stop); ok(O && O.sells.length === 4 && O.late.length === 0 && O.mk.stop120 && O.nRef === 2, '同上但 stop120：4 檔全部進開盤賣、只供參考 2 檔'); }
{ const rd = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8'), src = rd('../functions/api/pulse.js'), ord = rd('../shared/order.js'), pap = rd('../functions/api/paper.js');
  ok(/PLAN_SEL = 'd,[^']*strat:data->strat/.test(ord) && /daily_plan_public\?select=\$\{PLAN_SEL\}/.test(src) && !/'daily_plan\?/.test(src) && /orderErr = planErr/.test(ord) && /orderOf\(/.test(src), '/api/pulse 讀 daily_plan_public（使用者權杖讀不到 daily_plan 本表），讀不到時回傳 orderErr');
  ok(/daily_plan_public\?select=\$\{PLAN_SEL\}/.test(pap) && /orderOf\(\{ plan: planRow, r, funds: \{ cash: \+acct\.cash \}/.test(pap), '/api/paper?pulse=1 用同一份 daily_plan_public 和 orderOf，資金換成模擬現金'); }
// 模擬帳戶：同一個 fromPulse，資金只給現金（每檔＝（現金＋持股市值）÷ 10）
{ const O = fromPulse({ ...S.late4, plan: p1216({}), funds: { cash: 500000 } }); ok(O && O.cash === 500000 && O.per > 0 && O.equity >= 500000, `模擬帳戶的資金（只給現金）：每檔 ${O && O.per}、總資產 ${O && O.equity}`); }
ok(candidates(plan()).exact && FOOT.includes('先賣後買') && FOOT.includes('不要隔天追'), '底部小字是最新版');
if (process.env.DUMP) { fs.mkdirSync(process.env.DUMP, { recursive: true }); for (const [k, o] of Object.entries(S)) fs.writeFileSync(`${process.env.DUMP}/${k}.json`, JSON.stringify(pulse(o)));
  fs.writeFileSync(`${process.env.DUMP}/intraday.json`, JSON.stringify(pulse(S.both, { marketOpen: true, now: { date: '2026-12-16', hm: '10:30' } })));
  fs.writeFileSync(`${process.env.DUMP}/late4post.json`, JSON.stringify(pulse(S.late4, { marketOpen: true, at: '2026-12-16T09:55:00Z', now: { date: D2, hm: '17:55' } })));
  fs.writeFileSync(`${process.env.DUMP}/noplan.json`, JSON.stringify(pulse({ ...S.late4, plan: null }, { orderErr: '讀取最新計畫失敗：select 401 permission denied for table daily_plan' }))); }
console.log(fails ? `\n有 ${fails} 項沒過` : '\n全部通過'); process.exit(fails ? 1 : 0);
