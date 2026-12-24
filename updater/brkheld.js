// 雷達「買點已過、現價離買進價近」名單：照 K 線圖的買賣點規則，到今天收盤為止「買點之後、賣點之前」的股票。
// 一定要和 K 線圖（functions/api/lines.js 的 brkCalc）對得上，所以：
//   1. 用同一份狀態機（shared/brkstate.js）、同一份還原和三條線（shared/calc.js；比例還原，日曆、市場、外部事件表見 updater/adjctx.js，和 lines.js 相同）
//   2. 用同一份日線：2015 年起的完整歷史＝靜態檔 web/hist/<代號>.json（較舊的）＋資料庫（較新的）。
//      每日更新平常只讀最近 260 天，但狀態機要從頭一路算下來（很久以前買、一直沒賣的也要對），260 天不夠；
//      所以先用 260 天的資料把「不可能在名單裡」的股票排除（排除條件都是保證成立的，見 maybe），剩下的才補讀完整歷史。
// 比對測試：node tools/test_brkheld.mjs（拿真實歷史資料，和 lines.js 的回應逐檔比，0 不一致才算過）
const fs = require('fs'), path = require('path');
const BAND = 0.12, MIN_VALUE = 5e7, LATE_MAXUP = 0.1; // 上一個收盤離買進價 ±12% 以內才留（網頁再用即時價篩 ±5%）；20 日均成交值 5,000 萬以上
const r2 = v => Number.isFinite(v) ? Math.round(v * 100) / 100 : null; // 和 lines.js 相同
const ymd = x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
const norm = r => ({ d: r.d, o: +r.o || +r.c, h: +r.h || +r.c, l: +r.l || +r.c, c: +r.c, v: +r.v || 0, ref: r.ref == null ? null : +r.ref }); // 和 lines.js 讀進來的格式相同
const wkOf = d => { const t = new Date(d.slice(0, 10) + 'T00:00:00Z'); return new Date(t - ((t.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10); };
function readHist(code, dir) { try { const j = JSON.parse(fs.readFileSync(path.join(dir, `${code}.json`), 'utf8')); return j.d.map((d, i) => ({ d: ymd(d), o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: j.v[i], ref: j.r[i] })); } catch (e) { return null; } }
// 完整日線：靜態檔裡比資料庫第一天更早的＋資料庫（和 lines.js 接法相同，2015-01-01 起）
const fullRaw = (hist, db) => { const first = db.length ? db[0].d : '9999-99-99'; return (hist || []).filter(r => r.d < first && r.d >= '2015-01-01').concat(db).map(norm); };

function lib() { return { ...require('../shared/calc.js'), ...require('../shared/brkstate.js'), ...require('../shared/livestar.js') }; } // 這兩個是 ES 模組（網站伺服器也用），Node 22 可以直接 require

// 一檔的完整日線 → 到最後一根為止的持有狀態（沒在持有回 null）
//   d 買點日（訊號日）、bp 買進價（隔天開盤的原始價；買點就是最後一根、還沒有隔天時是 null）、nw 買點當時上市不到約 3 年、thr 明天收盤低於這個價月線就會跌破季線（賣點）
function heldOf(raw, L_ = lib(), opt = {}) { if (raw.length < 62) return null; const rows = L_.adjust(raw, opt), E = rows.length, C = rows.map(r => r.c), L = L_.compute(rows);
  const M = L_.brkMachine(rows, C, L.state, E); if (!M.holding) return null; const p = L_.brkPx(rows, C, E)(M.b0), d = rows[M.b0].d;
  let q = -1, key = ''; for (let i = 0; i <= M.b0; i++) { const k = wkOf(rows[i].d); if (k !== key) { key = k; q++; } } // 買點那一週是第幾週（和 lines.js 的 brk.nw 同一個算法）
  let s19 = 0, s59 = 0; for (let j = E - 19; j < E; j++) s19 += C[j]; for (let j = E - 59; j < E; j++) s59 += C[j]; const tr = (rows[E - 1].rc ?? C[E - 1]) / C[E - 1]; // 比例還原：還原價 × tr＝原始價
  const hr = L_.brkMa(C, 60, M.b0), hi = hr > 0 ? Math.round((C[M.b0] / hr - 1) * 1e4) / 1e4 : null; // 買點那天收盤離季線多少（比例；和 lines.js 的 brk.hi 同一個算法，高檔買點提醒用，見 shared/highbuy.js）
  return { d, hi, bp: p.nx ? r2(p.r) : null, nw: q < 150 && rows[0].d > '2015-02-01' ? 1 : 0, close: rows[E - 1].rc, thr: +((s59 - 3 * s19) / 2 * tr).toFixed(2), ...lateOf(rows, C, L.state, M.b0, E, L_), ...(p.nx ? {} : freshOf(rows, E, L_)) }; }

// 買點就是最後一根（今天收盤才出現、明天開盤買）的，多算兩樣給「明天開盤的單」用：
//   wk 週三線：本週到今天為止的週 K 三線是否都翻多（1／0；−1＝上市太短算不出來）——和 lines.js 的 brk.wnow（na／done）同一個算法
//   lu 今天是不是收在漲停：漲停價＝參考價 × 1.1 往下取到升降單位；參考價用當天的 ref（除權息日），沒有就用前一天收盤。
//      （資料庫沒有存交易所公布的漲停價，所以是自己算的；處置、新上市前五日無漲跌幅等特殊情況不會剛好一樣）
const tick = p => p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5;
const limitUp = base => { const x = base * 1.1, t = tick(x); return +(Math.floor(x / t + 1e-6) * t).toFixed(2); };
function freshOf(rows, E, L_) { let wk = -1; try { const W = L_.weekly(rows.slice(0, E)), LW = L_.compute(W), q = W.length - 1;
    if (Number.isFinite(LW.trend[q]) && Number.isFinite(LW.mom[q])) wk = q >= 0 && LW.trend[q] > 0 && LW.flow[q] > 0 && LW.mom[q] > 0 ? 1 : 0; } catch (e) { }
  const r = rows[E - 1], base = r.ref > 0 ? r.ref : rows[E - 2].rc; return { wk, lu: base > 0 && r.rc >= limitUp(base) - 1e-6 ? 1 : 0 }; }

// 「晚幾天才進場」的分類要用的四個數字（都以最後一根＝上一個收盤那天為準），定義和回測研究對齊：
//   k  買點後第幾個交易日：買點日隔天（照規則買進那天）算第 1 天，所以＝最後一根的位置 − 買點那根的位置
//   ab 最後收盤是不是 ≥ 月線（20 日均線；和 K 線圖同一份還原價）
//   st 最後一根 K 棒狀態：0 多頭強、1 多頭整理、2 空頭反彈、3 空頭；−1＝資料不足算不出來（上市太短）
//   mx 買進後最高曾賺：買進價＝買點隔天開盤，最高＝買進那天起到最後一根的最高收盤，含除權息的報酬（每天「還原收盤 ÷ 前一天還原收盤」連乘，比例還原下就是含息報酬）；
//      最低是 0（一路都在買進價以下）。≥ 0.1 就是「漲超過買進價 10%」；這時現價又在買進價 ±5% 內，就是漲過又跌回來。
function lateOf(rows, C, state, b0, E, L_) { const k = E - 1 - b0, m20 = L_.brkMa(C, 20, E - 1), st = state[E - 1];
  let mx = null; if (b0 + 1 < E && rows[b0 + 1].ro > 0 && rows[b0].rc > 0) { const ep = rows[b0 + 1].o / C[b0]; let t = 1, m = ep; // 都用「買點日收盤＝1」當單位（還原價相除）
    for (let i = b0 + 1; i < E; i++) { let x = C[i] / C[i - 1] - 1; if (!(Math.abs(x) < 0.6)) x = 0; t *= 1 + x; if (t > m) m = t; }
    const g = m / ep - 1; mx = Math.round(g * 1e4) / 1e4; if (g < LATE_MAXUP && mx >= LATE_MAXUP) mx = LATE_MAXUP - 1e-4; } // 四捨五入不可以把還沒到 10% 的變成 10%
  return { k, ab: Number.isFinite(m20) && C[E - 1] >= m20 ? 1 : 0, st: st == null ? -1 : st, mx }; }

// 多空星星（雷達「選股篩選」的多頭／空頭五星、六星）：日線三條線看最後一根（上一個收盤），週線三條線看「本週到最後一根為止」的週 K
//   完全照 K 線圖（functions/api/lines.js）回應裡的數字判斷，和自選股的「日 ★★★ 週 ★★★」同一套：
//     日：L.trend／flow／mom 最後一個值（r4 四捨五入到小數 4 位）> 0 算翻多
//     週：brk.wnow 的 t（toFixed 2）、f（toFixed 3）、m（toFixed 4）> 0 算翻多；wnow.na（上市太短，週線算不出來）＝新股
//   回傳一個整數：1 日趨勢、2 日資金、4 日動能、8 週趨勢、16 週資金、32 週動能（翻多的位元是 1）；64＝週線算不出來（這時週的三個位元都是 0）
function starsOf(raw, L_ = lib(), opt = {}) { return starsCarry(raw, L_, opt).s; }
// 同時算盤中即時星星要用的 carry（雷達選股篩選盤中跟著現價算日三線，見 shared/livestar.js）：
//   [...carryOf（昨天以前的部分）, 週星（上一個收完的週，舊版相容）, 週星（到最後一根為止，和 s 的週位元相同）, 週 carryOf（不含最後一週）, 最後一週的 [高, 低, 量], 週 carryOf（含最後一週：下一個交易日是新的一週時用）]
function starsCarry(raw, L_ = lib(), opt = {}) { const rows = L_.adjust(raw, opt), L = L_.compute(rows), k = rows.length - 1; const p = v => Number.isFinite(v) && Math.round(v * 1e4) / 1e4 > 0;
  let s = (p(L.trend[k]) ? 1 : 0) | (p(L.flow[k]) ? 2 : 0) | (p(L.mom[k]) ? 4 : 0);
  const W = L_.weekly(rows), LW = L_.compute(W), w0 = L_.weekBits(LW, W.length - 2), w1 = L_.weekBits(LW, W.length - 1);
  const cy = L_.carryOf(rows); const w = W[W.length - 1], rp = v => +v.toPrecision(9);
  return { s: s | w1, cy: cy ? [...cy, w0, w1, L_.carryOf(W.slice(0, -1)), [rp(w.h), rp(w.l), rp(w.v)], L_.carryOf(W)] : null }; }

// 只用最近這段日線（win）判斷「有沒有可能在名單裡」。回 false 的一定不在（不必補讀完整歷史）：
//   甲、最後一天月線已經在季線下 → 持有中的一定已經賣了
//   乙、這段期間最後一次「月線在季線下」之後（那天之後一定是空手重新開始），所有可能的買點（只看價格條件，比真正的買點寬）隔天開盤價都離最後收盤超過 12.5%
// 還原價是從最後一天往回乘，判斷都是同一段期間的價格互相比較（比例不變），所以和用完整歷史算出來的相同（這段期間的事件一樣時）。
function maybe(win, L_, opt = {}) { const n = win.length; if (n < 62) return true; const rows = L_.adjust(win, opt), C = rows.map(r => r.c), ma = L_.brkMa;
  if (ma(C, 20, n - 1) < ma(C, 60, n - 1)) return false;
  { const k = n - 1; let h = -Infinity; for (let q = k - 20; q < k; q++) h = Math.max(h, C[q]); if (C[k] > h && C[k] > ma(C, 60, k)) return true; } // 最後一根自己就可能是買點（今天收盤才出現的新買點，給「明天開盤的單」用）
  let s = -1; for (let i = n - 1; i >= 60; i--) if (ma(C, 20, i) < ma(C, 60, i)) { s = i; break; }
  if (s < 0) return true; // 整段都沒有空手的確定時點：買點可能在更早以前
  const last = rows[n - 1].rc; for (let k = s + 1; k < n - 1; k++) { let h = -Infinity; for (let q = k - 20; q < k; q++) h = Math.max(h, C[q]);
    if (C[k] > h && C[k] > ma(C, 60, k) && ma(C, 20, k) > ma(C, 60, k) && Math.abs(last / rows[k + 1].ro - 1) <= BAND + 0.005) return true; }
  return false; }

// plan：buildPlan 的結果（用它的 scan 當股票範圍：近 20 天每天有成交、日均成交值夠的上市櫃普通股）
// win：{代號: 最近這段的日線（照日期排序，未還原）}；loadOlder(codes)：補讀資料庫裡比這段更早的日線 → {代號: [...照日期排序]}；histDir：靜態歷史檔的資料夾
async function build({ plan, win, loadOlder, index = null, revDir, foreign, histDir = path.join(__dirname, '..', 'web', 'hist'), adjOpt = require('./adjctx').make([], histDir) }) { const L_ = lib(); const all = [];
  for (const r of plan.scan || []) { const code = r[0], w = (win[code] || []).map(norm); if (!w.length) continue; let held = false, val20 = 0;
    if (w[w.length - 1].d === plan.d && w.length >= 20) { val20 = w.slice(-20).reduce((a, x) => a + x.c * x.v, 0) / 20; held = val20 >= MIN_VALUE && maybe(w, L_, adjOpt(code, r[2] === 1 ? 'TWSE' : r[2] === 0 ? 'TPEx' : null)); }
    all.push({ code, name: r[1], w, val20, held, mk: r[2] === 1 ? 'TWSE' : r[2] === 0 ? 'TPEx' : null }); } // 雷達範圍內每一檔都補讀完整歷史（多空星星要用）；「買點已過」名單只算 held 的
  const list = [], fresh = [], hold = [], stars = {}, carry = {}, five = {};
  const F5 = require('./fivesig'), REV = index ? F5.loadRev(+plan.d.slice(0, 4), revDir) : {}, YM = index ? F5.revMonth(index.map(r => r.d), plan.d) : '';
  // 符合幾項（只當參考標示，見 updater/fivesig.js）：{代號: [成立的位元, 算不出來的位元]}，只算新買點和「買點已過」名單；算不出來不影響名單
  const five1 = (code, raw, opt) => { if (!index) return; try { const z = F5.five(L_.adjust(raw, opt), index, REV[code], YM, foreign ? foreign(code) : null); five[code] = [z.bits, z.na]; } catch (e) { } }; let nFull = 0, nOlderRows = 0;
  for (let i = 0; i < all.length; i += 40) { const part = all.slice(i, i + 40); const older = await loadOlder(part.map(x => x.code));
    for (const x of part) { const od = (older[x.code] || []).filter(r => r.d < x.w[0].d); nOlderRows += od.length; const raw = fullRaw(readHist(x.code, histDir), od.map(norm).concat(x.w));
      const opt = adjOpt(x.code, x.mk);
      try { const z = starsCarry(raw, L_, opt); stars[x.code] = z.s; if (z.cy) carry[x.code] = z.cy; } catch (e) { stars[x.code] = null; }
      let h; try { h = heldOf(raw, L_, opt); } catch (e) { h = null; if (x.held) throw e; } if (x.held) nFull++;
      if (h && h.bp != null) hold.push([x.code, +h.d.slice(2).replace(/-/g, ''), h.bp, h.thr, Number.isFinite(h.hi) && h.hi >= 0.3 - 1e-9 ? h.hi : 0]); // 完整的「還在持有期間」（不限離買進價多遠、成交值多少）
      if (!x.held) continue;
      if (h && h.bp == null && h.d === plan.d) five1(x.code, raw, opt); if (h && h.bp == null && h.d === plan.d) fresh.push([x.code, x.name, h.close, Math.round(x.val20), h.nw, h.lu, h.wk, h.hi]); // 今天收盤才出現的新買點（還沒有隔天開盤價）
      if (!h || h.bp == null || !(Math.abs(h.close / h.bp - 1) <= BAND)) continue;
      five1(x.code, raw, opt); list.push([x.code, x.name, h.d, h.bp, h.close, Math.round(x.val20), h.nw, h.thr, h.k, h.ab, h.st, h.mx, h.hi]); } }
  list.sort((a, b) => b[5] - a[5]); fresh.sort((a, b) => b[3] - a[3]);
  // 每列：[代號, 名稱, 買點日, 買進價（買點隔天開盤的原始價）, 上一個收盤（原始價）, 20 日均成交值, 買點當時是新股 1/0, 明天收盤低於這個價就出現賣點（月線跌破季線）]
  //   後面四欄是「晚幾天才進場」的分類用的（見 lateOf；網頁 web/radar.js 用這四欄分成兩類）：[…, 買點後第幾個交易日, 上一個收盤 ≥ 月線 1/0, K 棒狀態 0–3（−1 資料不足）, 買進後最高曾賺（比例）, 買點那天收盤離季線多少（比例；≥ 0.3 是高檔買點，見 shared/highbuy.js）]
  // fresh：今天收盤才出現買點的（K 線圖上最後一根標買點），照成交值大到小。每列：[代號, 名稱, 今天收盤（原始價）, 20 日均成交值, 新股 1/0, 今天收漲停 1/0, 週三線 1/0/−1, 今天收盤離季線多少（比例；≥ 0.3 是高檔買點）]
  //   只看個股自己的 K 線、不含大盤濾網（和 K 線圖一樣）；大盤濾網由用的地方另外判斷（shared/order.js）
  // stars：{代號: 多空星星整數（見 starsOf）}，由 signals.js 接到 scan 每列最後一欄（第 27 欄），用完就從這份拿掉
  // carry：{代號: [...]}，盤中即時星星用（見 starsCarry、shared/livestar.js），由 signals.js 放到 daily_plan.data.scarry，用完就從這份拿掉
  // hold：雷達範圍內「所有」還在持有期間（買點後、還沒出現賣點，買進價已知＝買點不是最後一根）的股票，不限離買進價 ±12%、不限成交值（雷達選股篩選「還在持有期間」用）。
  //   list 照舊只放 ±12%、成交值 5,000 萬以上的（「買點已過、離買進價 5% 以內」等功能用，行為不變）。為了資料小，欄位壓縮：
  //   每列 [代號, 買點日 YYMMDD 整數（例 251218）, 買進價（原始價）, 明天收盤低於這個價就出現賣點, 買點那天收盤離季線（比例；< 0.3 一律記 0，只有高檔買點才記）]，照代號排序
  // five：{代號: [成立的位元, 算不出來的位元]}，由 signals.js 放到 near.five，用完就從這份拿掉
  hold.sort((a, b) => a[0] < b[0] ? -1 : 1);
  return { d: plan.d, band: BAND, scanned: (plan.scan || []).length, checked: nFull, full: all.length, olderRows: nOlderRows, list, fresh, hold: { d: plan.d, v: 1, list: hold }, stars, carry, five }; }

module.exports = { build, starsOf, starsCarry, heldOf, lateOf, maybe, fullRaw, readHist, norm, BAND, MIN_VALUE };
