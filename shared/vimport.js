// 模擬投資「帶入真實持股」的成本換算（2026-12-18 使用者決定）：
//   帶入的真實持股，模擬成本＝帶入那天的價格（新帶入：帶入當下的最新成交價，記在 vt_orders 一筆 side=import、status=info 的紀錄；
//   舊的帶入沒有記：用帶入那天的收盤價，09:00 前帶入用前一個交易日收盤）。
//   起始資金＝帶入時的現金＋持股以帶入價計的市值；大盤比較從帶入那天起算。
//   已經賣掉的帶入持股，已實現損益照新成本重算（交易紀錄裡存的 pnl 是用真實成本算的，讀取時換算，不改資料庫）。
//   使用者的真實成本另外保留當參考（real_cost、pnl_real），不算進模擬成績。
// vt_positions 裡帶入的持股（signal='real'）成本一律存「真實成本」，fill() 照舊用它算 pnl；讀取時一律經過這裡換算成模擬成本。
//
// 2026-12-21 使用者決定：全部改回用真實成本（MODE='real'）。帶入前的損益也算進模擬成績；
//   交易紀錄、持股卡片、已實現／未實現、起始資金（＝帶入時現金＋真實成本合計，就是資料庫存的值）、各期紀錄、學員成績、導師病歷卡都照資料庫存的真實成本，
//   這裡只整理「帶入了哪幾檔、真實均價多少」給畫面列帶入紀錄，大盤比較從帶入那天起算。
//   上面「帶入那天價格當成本」的換算（MODE='price'）程式保留，日後要切回把 MODE 改成 'price' 即可。
import { MARGIN } from './vtrade.js';

export const MODE = 'real'; // 'real'＝用券商真實成本（目前）；'price'＝帶入那天的價格當模擬成本（2026-12-18～12-21 用過）

const tpe = iso => { const t = new Date(Date.parse(iso) + 8 * 3600e3).toISOString(); return { date: t.slice(0, 10), hm: t.slice(11, 16) }; };
// 帶入的那一天：09:00 前帶入的，模擬成本看前一個交易日收盤（day 當天不算）
export const importDay = iso => { const t = tpe(iso || new Date().toISOString()); return { d: t.date, early: t.hm < '09:00' }; };
// 從日 K 取帶入那天的價格：day 當天（或之前最近一個交易日）的收盤；early＝只看 day 之前
export function closeOn(bars, day) {
  let r = null; for (const b of bars || []) { if (!(b.c > 0)) continue; if (day.early ? b.d < day.d : b.d <= day.d) { if (!r || b.d > r.d) r = b; } }
  return r ? { px: +r.c, d: r.d } : null;
}
const isMark = o => o.status === 'info' && o.side === 'import';
const tkey = o => String(o.filled_at || o.created_at || '');
const sortT = A => A.slice().sort((a, b) => tkey(a) < tkey(b) ? -1 : tkey(a) > tkey(b) ? 1 : (+a.id || 0) - (+b.id || 0));

// 找出這個帳戶有沒有帶入的真實持股，每檔帶入幾股（只看做多：買、賣）
//   帶入股數＝賣出合計 − 買進合計 ＋ 現在持有（買賣都要經過 fill()，不帶入的話賣出不可能超過買進）
export function detect(acct, positions, orders) {
  const P = (positions || []).filter(p => p.account_id == null || p.account_id === acct.id);
  const O = (orders || []).filter(o => o.account_id == null || o.account_id === acct.id);
  const marks = O.filter(isMark), F = O.filter(o => o.status === 'filled');
  const codes = new Set([...P.filter(p => p.signal === 'real').map(p => p.code), ...F.filter(o => o.side === 'sell').map(o => o.code), ...marks.map(o => o.code)]);
  const items = [];
  for (const code of codes) {
    const pos = P.find(p => p.code === code); const held = pos && +pos.shares > 0 ? +pos.shares : 0;
    const bought = F.filter(o => o.code === code && o.side === 'buy').reduce((a, o) => a + +o.shares, 0);
    const sold = F.filter(o => o.code === code && o.side === 'sell').reduce((a, o) => a + +o.shares, 0);
    const mk = marks.find(o => o.code === code);
    const S0 = mk ? +mk.shares : sold - bought + held; if (!(S0 > 0)) continue;
    items.push({ code, name: (mk && mk.name) || (pos && pos.name) || (F.find(o => o.code === code) || {}).name || code, shares: S0, px: mk && +mk.price > 0 ? +mk.price : null, pxFrom: mk ? 'mark' : null });
  }
  if (!items.length) return null;
  return { day: importDay(acct.started_at), items, marked: marks.length > 0 };
}

// 每筆成交對現金的影響（和 shared/vtrade.js fill() 一樣的算法；用來倒推帶入那時的現金）
export function cashFlow(o) {
  const amt = +o.price * +o.shares, f = +o.fee || 0, t = +o.tax || 0;
  if (o.side === 'buy') return -(amt + f);
  if (o.side === 'sell') return amt - f - t;
  if (o.side === 'short') return -(amt - f - t) * MARGIN; // 保證金＝賣出淨得 × 九成（order.fee 已含借券費）
  if (o.side === 'cover') { const Np = +o.pnl + amt + f; return Np * MARGIN + Np - amt - f; }
  return 0;
}

// 換算：px0 = { code: 帶入價 }（detect 的 px 優先），ix0 = 帶入那天的加權
//   回傳 { account, positions, orders, info }；orders 只換算 pnl（原本的存在 pnl_real），帶入紀錄（status=info）拿掉
export function apply(acct, positions, orders, det, px0 = {}, ix0 = null, mode = MODE) {
  const P = (positions || []).map(p => ({ ...p })), O = (orders || []).map(o => ({ ...o }));
  const out = { account: { ...acct }, positions: P.filter(p => p.account_id == null || p.account_id === acct.id), orders: O.filter(o => !isMark(o) && (o.account_id == null || o.account_id === acct.id)), info: null };
  if (!det) return out;
  const F = sortT(out.orders.filter(o => o.status === 'filled'));
  const cash0 = +acct.cash - F.reduce((a, o) => a + cashFlow(o), 0);
  if (mode === 'real') return applyReal(acct, out, det, F, cash0, ix0);
  const items = [], miss = [];
  for (const it of det.items) {
    const px = it.px || px0[it.code]; if (!(px > 0)) { miss.push(it.code); continue; }
    const OF = F.filter(o => o.code === it.code && (o.side === 'buy' || o.side === 'sell'));
    const pos = out.positions.find(p => p.code === it.code);
    // 真實成本（參考）：第一次賣出時用存的 pnl 倒推；都沒賣就是持股的成本扣掉之後模擬買進的部分
    let sh = it.shares, buys = 0, real0 = null, realPnl = 0;
    for (const o of OF) { if (o.side === 'buy') { buys += +o.price * +o.shares + (+o.fee || 0); sh += +o.shares; continue; }
      if (real0 == null) { const part = +o.price * +o.shares - (+o.fee || 0) - (+o.tax || 0) - +o.pnl; real0 = part * sh / +o.shares - buys; }
      sh -= +o.shares; }
    if (real0 == null && pos && +pos.shares > 0) real0 = +pos.cost - buys;
    // 模擬成本：帶入股數 × 帶入價，照時間重算每一筆賣出的損益
    let s = { sh: it.shares, cost: it.shares * px };
    for (const o of OF) {
      if (o.side === 'buy') { s.sh += +o.shares; s.cost += +o.price * +o.shares + (+o.fee || 0); continue; }
      const part = s.sh > 0 ? s.cost * +o.shares / s.sh : 0; const pnl = +o.price * +o.shares - (+o.fee || 0) - (+o.tax || 0) - part;
      s.cost -= part; s.sh -= +o.shares; o.pnl_real = o.pnl; o.pnl = Math.round(pnl); o.imported = true; realPnl += +o.pnl_real;
    }
    if (pos && +pos.shares > 0) { pos.real_cost = +pos.cost; pos.real_first_buy = pos.first_buy; pos.cost = Math.round(s.cost); pos.import_px = px; pos.first_buy = det.day.d; }
    items.push({ code: it.code, name: it.name, shares: it.shares, px, value: it.shares * px, realCost: real0 != null ? Math.round(real0) : null, realPnl: Math.round(realPnl), held: pos && +pos.shares > 0 ? +pos.shares : 0, pxFrom: it.pxFrom || 'close' });
  }
  if (miss.length) { out.info = { day: det.day.d, error: `查不到 ${miss.join('、')} 帶入那天的價格，起始資金和損益先照原本的算法` }; return out; }
  const value0 = items.reduce((a, x) => a + x.value, 0), realCost = items.every(x => x.realCost != null) ? items.reduce((a, x) => a + x.realCost, 0) : null;
  out.account.start_cash_real = +acct.start_cash; out.account.start_ix_real = acct.start_ix;
  out.account.start_cash = Math.round(cash0 + value0);
  if (ix0 > 0) out.account.start_ix = ix0;
  out.info = { day: det.day.d, early: det.day.early, cash0: Math.round(cash0), value0: Math.round(value0), realCost: realCost != null ? Math.round(realCost) : null, items,
    realPnl: items.reduce((a, x) => a + x.realPnl, 0), simPnl: F.filter(o => o.imported).reduce((a, o) => a + +o.pnl, 0) };
  out.account.import = out.info;
  return out;
}

// 每檔帶入的真實成本：第一次賣出時用存的 pnl（fill() 用真實成本算的）倒推；都沒賣就是持股的成本扣掉之後模擬買進的部分
function realCostOf(it, F, pos) {
  const OF = F.filter(o => o.code === it.code && (o.side === 'buy' || o.side === 'sell'));
  let sh = it.shares, buys = 0, real0 = null;
  for (const o of OF) { if (o.side === 'buy') { buys += +o.price * +o.shares + (+o.fee || 0); sh += +o.shares; continue; }
    if (real0 == null) { const part = +o.price * +o.shares - (+o.fee || 0) - (+o.tax || 0) - +o.pnl; real0 = part * sh / +o.shares - buys; }
    sh -= +o.shares; }
  if (real0 == null && pos && +pos.shares > 0) real0 = +pos.cost - buys;
  return real0;
}
// MODE='real'：成本、損益、起始資金都照資料庫（真實成本），不換算；只列出帶入的每檔（股數、真實成本、真實均價），大盤起點用帶入那天
function applyReal(acct, out, det, F, cash0, ix0) {
  const items = det.items.map(it => { const pos = out.positions.find(p => p.code === it.code); const rc = realCostOf(it, F, pos);
    return { code: it.code, name: it.name, shares: it.shares, realCost: rc != null ? Math.round(rc) : null, px: rc != null ? rc / it.shares : null, held: pos && +pos.shares > 0 ? +pos.shares : 0 }; });
  const realCost = items.every(x => x.realCost != null) ? items.reduce((a, x) => a + x.realCost, 0) : null;
  if (ix0 > 0) out.account.start_ix = ix0;
  out.info = { mode: 'real', day: det.day.d, early: det.day.early, cash0: Math.round(cash0), realCost, items };
  out.account.import = out.info;
  return out;
}

// 伺服器端：一次換算好幾個帳戶（讀 vt_positions、vt_orders；舊的帶入沒有記價格 → 讀 Yahoo 日 K 收盤、加權讀 index_daily）
//   回傳 Map(account_id → apply() 的結果)
export async function loadImports(D, Y, accts, mode = MODE) {
  const res = new Map(); if (!accts.length) return res; const ids = accts.map(a => a.id).join(',');
  // Supabase 一次最多回 1000 筆：分頁讀完（倒推現金需要每一筆成交）
  const all = async q => { const out = []; for (let k = 0; k < 50; k++) { const r = await D.get(`${q}&limit=1000&offset=${k * 1000}`); out.push(...r); if (r.length < 1000) break; } return out; };
  const [P, O] = await Promise.all([
    all(`vt_positions?select=account_id,code,name,shares,cost,first_buy,signal&account_id=in.(${ids})&order=account_id,code`),
    all(`vt_orders?select=id,account_id,code,name,side,shares,price,fee,tax,pnl,status,filled_at,created_at&account_id=in.(${ids})&status=in.(filled,info)&order=id`),
  ]);
  const dets = accts.map(a => [a, detect(a, P.filter(p => p.account_id === a.id), O.filter(o => o.account_id === a.id))]);
  const need = mode === 'real' ? [] : dets.filter(([, d]) => d && d.items.some(x => !x.px)); // 用真實成本不需要帶入那天的價格
  const px = {}, ixOf = {};
  if (need.length) {
    const codes = [...new Set(need.flatMap(([, d]) => d.items.filter(x => !x.px).map(x => x.code)))];
    try { const Q = await Y.quotes(codes, { keep: 3600 }); const syms = codes.map(c => Q[c] && Q[c].symbol).filter(Boolean); const B = syms.length ? await Y.charts(syms, 'd') : {};
      for (const [a, d] of need) for (const x of d.items) if (!x.px) { const r = closeOn(B[x.code], d.day); if (r) (px[a.id] || (px[a.id] = {}))[x.code] = r.px; } } catch (e) { }
  }
  await Promise.all(dets.filter(([, d]) => d).map(async ([a, d]) => {
    if (d.marked) return; // 新的帶入：開期時已記下當下的加權（start_ix 存的就是帶入當下）
    const to = d.day.early ? new Date(Date.parse(d.day.d + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10) : d.day.d;
    const ix = await D.get(`index_daily?select=d,c&d=lte.${to}&order=d.desc&limit=1`).catch(() => []); if (ix[0]) ixOf[a.id] = +ix[0].c; }));
  for (const [a, d] of dets) res.set(a.id, apply(a, P.filter(p => p.account_id === a.id), O.filter(o => o.account_id === a.id), d, px[a.id] || {}, ixOf[a.id] || null, mode));
  return res;
}
