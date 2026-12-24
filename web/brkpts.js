// 今日買點（突破新高）的判斷：雷達「今日買點」（radar.js）和模擬投資頁「今日買點」（paperbuy.js）共用這一份，兩邊結論一定相同。
//   這裡只有判斷、不畫畫面；資料都來自每日更新算好的 daily_plan 的 strat.near / strat.mkt（見 updater/brkheld.js、updater/plan.js），
//   和 /api/brkbatch（每檔 K 線圖的買賣點狀態機，和 K 線圖同一套）。
(function (G) {
  const HNEAR = 0.05, HDAYS = 20, HMAXUP = 0.1;
  // 「還差一點」的基準表：每列 [代號, 名稱, 突破價（前 20 天最高收盤）, 季線, 月線在季線上的價位（null＝要問 K 線）, 上一個收盤, 20 日均成交值, 上一個收盤 K 棒空頭反彈 1/0, 下一個收盤要到這個價（含）上方套牢才在 5% 以下（舊資料沒有）]
  const cands = NEAR => !NEAR ? [] : NEAR.brkAll || ((NEAR.brk && NEAR.brk.list) || []).map(z => [z[0], z[1], z[2], z[3], null, z[4], z[5], 0, z[6]]);
  // 上一個收盤才出現的新買點：每列 [代號, 名稱, 收盤（原始價）, 20 日均成交值, 新股 1/0, 收漲停 1/0, 週三線 1/0/−1, 收盤離季線（比例，高檔買點用）]；舊資料沒有 brkNew 就是 null
  const brkNew = (NEAR, D) => NEAR && NEAR.brkNew && NEAR.brkNew.d === D && Array.isArray(NEAR.brkNew.list) ? NEAR.brkNew.list : null;
  // 買點已過、還沒出現賣點：每列 [代號, 名稱, 買點日, 買進價, 上一個收盤, 20 日均成交值, 新股 1/0, 收盤低於這個價就出現賣點, 買點後第幾個交易日, 收盤 ≥ 月線 1/0, K 棒狀態 0–3, 買進後最高曾賺比例, 買點那天收盤離季線（比例，高檔買點用）]
  const heldList = NEAR => (NEAR && NEAR.brkHeld && Array.isArray(NEAR.brkHeld.list)) ? NEAR.brkHeld.list : null;
  // 還在持有期間的「全部」股票（不限離買進價多遠、成交值多少；雷達選股篩選「還在持有期間」、K 線圖族群名單用）：每列 [代號, 買點日 YYMMDD 整數, 買進價, 收盤低於這個價就出現賣點, 買點那天收盤離季線（< 0.3 記 0）]
  //   舊資料沒有這一份就退回 brkHeld（只有離買進價 ±12% 內、成交值 5,000 萬以上的），換成同樣的欄位
  const holdAll = NEAR => (NEAR && NEAR.brkHold && Array.isArray(NEAR.brkHold.list)) ? NEAR.brkHold.list : (heldList(NEAR) || []).map(z => [z[0], +String(z[2]).slice(2).replace(/-/g, ''), z[3], z[7], Number.isFinite(z[12]) && z[12] >= 0.3 - 1e-9 ? z[12] : 0]);
  const ymd6 = x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
  // 現價 p 是不是今天的新買點：價格高過突破價、站上季線、月線在季線上（t2：月線在季線上的價位，undefined＝還在讀）、上方套牢 5% 以下，K 棒不是空頭反彈（stl：K 線圖的 K 棒狀態，2＝空頭反彈；讀不到就看名單的旗標）
  //   上方套牢：價格要到 z[8]（前一晚算好的門檻價）以上；舊資料沒有這一欄就不檢查
  const ovPass = (z, p) => !(Number.isFinite(z[8]) && p < z[8] - 1e-9);
  function candOk(z, p, t2, stl) { const hot = p > z[2] && p > z[3] && ovPass(z, p); const ok = hot && Number.isFinite(t2) && p > t2 && !(stl === 2) && !(stl == null && z[7] === 1); const pend = hot && t2 === undefined; return { ok, pend }; }
  // K 線圖的買賣點（brk.b／brk.s，伺服器用個股自己的 K 線算，含持有中的狀態機）：最後一個買點、最後一個賣點
  const lastBS = B => { const lb = Object.keys(B.b || {}).sort().pop() || null, ls = Object.keys(B.s || {}).sort().pop() || null; return { b: lb, s: ls, bp: lb && B.bp && Number.isFinite(B.bp[lb]) ? B.bp[lb] : null, r: B.st && B.st.hold && B.st.hold.d === lb ? B.st.hold.r : null, hi: lb && B.hi && Number.isFinite(B.hi[lb]) ? B.hi[lb] : null }; };
  // 高檔買點（只是提醒，見 web/highbuy.js）：買點那天收盤離季線多少（比例）。伺服器算好的欄位：brkNew 第 8 欄、brkHeld 第 13 欄、K 線圖 brk.hi（HOLD 的 hi）；
  //   盤中還沒收盤的新買點用基準表 brkAll 的第 4 欄（前 59 天收盤平均）和現價換算（HighBuy.live，和 K 線圖含今天那根的季線相同）
  const HB = () => G.HighBuy || null;
  const hiNew = z => z && Number.isFinite(z[7]) ? z[7] : null;
  const hiHeld = (z, b) => z && (b == null || b === z[2]) && Number.isFinite(z[12]) ? z[12] : null;
  const hiLive = (z, p) => HB() ? HB().live(p, z[3]) : null;
  const hiChip = (r, sep = '') => HB() ? HB().chip(r, sep) : '';
  // new：照規則今天會買｜hold：早就買了、還沒賣｜sold：今天剛出現賣點（今天不會再買）｜yday：上一個交易日收盤才出現買點，照規則是今天開盤買｜wait：買賣狀態還在讀（或讀不到）
  function holdState(H, ref, D) { if (H === undefined) return 'wait'; if (!H || !H.b) return 'new';
    if (H.s && H.s >= ref && H.s > H.b) return 'sold'; if (H.b < ref && !(H.s && H.s > H.b)) return H.b === D ? 'yday' : 'hold'; return 'new'; }
  // 大盤濾網：ix 是加權（盤中即時或收盤）。stop＝在 120 日線 3% 以下；up＝在季線上；ok＝照規則可以買；dip＝比季線低 10% 以上（急跌買進）
  function mkState(MK, ix) { if (!MK || !Number.isFinite(ix)) return null; const stop = ix < MK.ma120 * 0.97, up = ix > MK.ma60; return { ix, stop, up, ok: !stop && up, dip: ix < MK.ma60 * 0.9 }; }
  // 買點已過那一區：分類用的四欄
  const hasLate = z => z.length >= 12 && Number.isFinite(z[8]) && Number.isFinite(z[10]);
  // 不符合「和準時買差不多」的是哪幾條（空陣列＝四條都符合，①類）
  function lateWhy(z) { const w = [], k = z[8], st = z[10], mx = z[11];
    if (k > HDAYS) w.push(`買點後過了 ${k} 天`);
    if (!z[9]) w.push('收盤跌破月線');
    if (st !== 0) w.push(st === 1 ? 'K 棒多頭整理' : st === 2 ? 'K 棒空頭反彈' : st === 3 ? 'K 棒空頭' : z[6] ? '新股，資料不足以判斷' : 'K 棒資料不足');
    if (Number.isFinite(mx) && mx >= HMAXUP) w.push(`買點後漲過 ${Math.floor(mx * 100 + 1e-6)}% 又跌回`);
    return w; }
  // 買點已過的一列：用 K 線圖（H，有今天盤中那一根）再確認一次。對不上的回 null（不列）；現價離買進價超過 5% 也回 null
  //   late：這份名單有沒有分類用的四欄（整份名單一起看）
  function heldPick(z, p, H, D, late) { let b = z[2], bp = z[3], sold = null;
    if (H && H.b) { if (H.s && H.s > H.b) { if (H.b !== z[2] || H.s <= D) return null; sold = H.s; } else if (H.b !== z[2]) { if (!H.bp) return null; b = H.b; bp = H.bp; } else if (H.bp) bp = H.bp; }
    const d = p / bp - 1; if (!(Math.abs(d) <= HNEAR)) return null;
    const why = !late ? null : b !== z[2] || !hasLate(z) ? ['買點日和名單不同，下次收盤更新後才分類'] : lateWhy(z);
    const hi = b === z[2] && Number.isFinite(z[12]) ? z[12] : H && H.b === b && Number.isFinite(H.hi) ? H.hi : null; // 高檔買點：這個買點那天收盤離季線多少
    return { b, bp, d, sold, why, hi }; }
  G.BrkPts = { HNEAR, HDAYS, HMAXUP, cands, brkNew, heldList, holdAll, ymd6, candOk, ovPass, lastBS, holdState, mkState, hasLate, lateWhy, heldPick, hiNew, hiHeld, hiLive, hiChip };
})(window);
