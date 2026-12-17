// 模擬投資的下單與成交（伺服器端）：網站 /api/paper 和提醒 Worker 共用
// 成交價只由這裡決定：盤中用即時價；盤後下的單是預約單，下一個交易日用開盤價成交（等使用者下次打開頁面或每天收盤後補成交）。
// 手續費 0.1425%（最低 20 元）、賣出證交稅 0.3%。和真實持股（positions）完全分開，資料表是 vt_*。
import * as Y from './yahoo.js';

export const FEE = 0.001425, TAX = 0.003, MIN_FEE = 20;
export const fee = amt => Math.max(MIN_FEE, Math.round(amt * FEE));
export const tax = amt => Math.round(amt * TAX);
export const taipei = (ms = Date.now()) => { const t = new Date(ms + 8 * 3600e3).toISOString(); return { date: t.slice(0, 10), hm: t.slice(11, 16), dow: new Date(ms + 8 * 3600e3).getUTCDay() }; };
const nextWeekday = d => { let t = Date.parse(d + 'T00:00:00Z'); do { t += 864e5; } while ([0, 6].includes(new Date(t).getUTCDay())); return new Date(t).toISOString().slice(0, 10); };
const isWeekday = d => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w > 0 && w < 6; };

export function vdb(url, key) {
  key = String(key || "").replace(/[^\x21-\x7e]/g, ""); url = String(url || "").trim(); // 貼上時常帶到空白或換行，會讓 header 無效
  const H = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, base = `${url}/rest/v1/`;
  const ok = async (r, what) => { if (!r.ok) throw new Error(`${what} ${r.status} ${await r.text()}`); return r; };
  return {
    get: async p => (await ok(await fetch(base + p, { headers: H }), 'select')).json(),
    insert: async (t, rows) => (await ok(await fetch(base + t, { method: 'POST', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify(rows) }), 'insert')).json(),
    upsert: async (t, rows, on) => { await ok(await fetch(base + t + (on ? `?on_conflict=${on}` : ''), { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows) }), 'upsert'); },
    patch: async (p, body) => { await ok(await fetch(base + p, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify(body) }), 'patch'); },
    del: async p => { await ok(await fetch(base + p, { method: 'DELETE', headers: H }), 'delete'); },
  };
}

// 現在能不能盤中成交
export function marketOpen(q, now = taipei()) { return now.dow > 0 && now.dow < 6 && now.hm >= '09:00' && now.hm < '13:30' && q && q.traded && String(q.date).replace(/-/g, '') === now.date.replace(/-/g, ''); }

// 預約單哪一天開盤成交：09:00 前下的當天，其他是下一個平日（遇到休市就用之後第一個有交易的日子）
export function targetDay(createdAtIso) { const c = taipei(Date.parse(createdAtIso)); return isWeekday(c.date) && c.hm < '09:00' ? c.date : nextWeekday(c.date); }

// 漲跌停價：報價有給（Yahoo limitUpPrice／limitDownPrice）就用；沒有就照台股規則自己算（昨收 ±10%，漲停往下、跌停往上取到升降單位）
const tick = p => p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5;
export function limits(q) { const pv = q && q.prev; const u = pv * 1.1, d = pv * 0.9;
  return { up: (q && q.limitUp) || (pv ? +(Math.floor(u / tick(u) + 1e-9) * tick(u)).toFixed(2) : null), dn: (q && q.limitDown) || (pv ? +(Math.ceil(d / tick(d) - 1e-9) * tick(d)).toFixed(2) : null) }; }

// 放空：保證金九成、借券費 0.08%（賣出時收）；擔保維持率低於 130% 強制回補
export const MARGIN = 0.9, BORROW = 0.0008, KEEP = 1.3;
// 一個部位現在值多少（放空：保證金＋賣出淨得－現在買回要花的錢）
export const posValue = (p, px) => +p.shares >= 0 ? (px || +p.cost / +p.shares) * +p.shares : +p.cost * (1 + MARGIN) - (px || +p.cost / -p.shares) * -p.shares;
// 擔保維持率＝（保證金＋賣出淨得）÷ 現在市值
export const keepRatio = (p, px) => +p.shares < 0 && px ? +p.cost * (1 + MARGIN) / (px * -p.shares) : null;

// 成交一筆：更新現金、持股，回傳要寫回委託的欄位；做不到（錢不夠、股數不夠）回傳 { cancel: 原因 }
export async function fill(D, acct, o, price, when) {
  const sh = +o.shares; const amt = price * sh;
  const pos = (await D.get(`vt_positions?select=*&account_id=eq.${acct.id}&code=eq.${encodeURIComponent(o.code)}`))[0];
  if (o.side === 'buy') {
    if (pos && +pos.shares < 0) return { cancel: '這檔你正在放空，要先回補才能買進' };
    const f = fee(amt); if (+acct.cash < amt + f) return { cancel: `現金不夠（需要 ${Math.round(amt + f).toLocaleString()} 元，剩 ${Math.round(+acct.cash).toLocaleString()} 元）` };
    acct.cash = +acct.cash - amt - f;
    if (pos) await D.patch(`vt_positions?account_id=eq.${acct.id}&code=eq.${encodeURIComponent(o.code)}`, { shares: +pos.shares + sh, cost: +pos.cost + amt + f, name: o.name });
    else await D.insert('vt_positions', [{ account_id: acct.id, user_id: acct.user_id, code: o.code, name: o.name, shares: sh, cost: amt + f, first_buy: when.date, signal: o.signal }]);
    await D.patch(`vt_accounts?id=eq.${acct.id}`, { cash: acct.cash });
    return { status: 'filled', price, fee: f, tax: 0, filled_at: new Date().toISOString(), filled_d: when.date };
  }
  if (o.side === 'short') { // 融券賣出（放空）：先賣後買；保證金九成，用賣出淨得計算
    if (pos && +pos.shares > 0) return { cancel: '這檔你有買進的持股，要先賣掉才能放空' };
    const f = fee(amt), t = tax(amt), b = Math.round(amt * BORROW); const N = amt - f - t - b; const margin = N * MARGIN;
    if (+acct.cash < margin) return { cancel: `現金不夠付保證金（需要 ${Math.round(margin).toLocaleString()} 元，剩 ${Math.round(+acct.cash).toLocaleString()} 元）` };
    acct.cash = +acct.cash - margin;
    if (pos) await D.patch(`vt_positions?account_id=eq.${acct.id}&code=eq.${encodeURIComponent(o.code)}`, { shares: +pos.shares - sh, cost: +pos.cost + N, name: o.name });
    else await D.insert('vt_positions', [{ account_id: acct.id, user_id: acct.user_id, code: o.code, name: o.name, shares: -sh, cost: N, first_buy: when.date, signal: 'shortsell' }]);
    await D.patch(`vt_accounts?id=eq.${acct.id}`, { cash: acct.cash });
    return { status: 'filled', price, fee: f + b, tax: t, filled_at: new Date().toISOString(), filled_d: when.date };
  }
  if (o.side === 'cover') { // 融券買回（回補）
    if (!pos || +pos.shares >= 0 || -pos.shares < sh) return { cancel: `放空的股數不夠（現在放空 ${pos && +pos.shares < 0 ? -pos.shares : 0} 股）` };
    const f = fee(amt); const part = sh / -pos.shares; const Np = +pos.cost * part; const pnl = Np - amt - f;
    acct.cash = +acct.cash + Np * MARGIN + Np - amt - f;
    if (-pos.shares === sh) await D.del(`vt_positions?account_id=eq.${acct.id}&code=eq.${encodeURIComponent(o.code)}`);
    else await D.patch(`vt_positions?account_id=eq.${acct.id}&code=eq.${encodeURIComponent(o.code)}`, { shares: +pos.shares + sh, cost: +pos.cost - Np });
    await D.patch(`vt_accounts?id=eq.${acct.id}`, { cash: acct.cash });
    return { status: 'filled', price, fee: f, tax: 0, pnl: Math.round(pnl), filled_at: new Date().toISOString(), filled_d: when.date };
  }
  if (pos && +pos.shares < 0) return { cancel: '這檔是放空部位，要用「回補」' };
  if (!pos || +pos.shares < sh) return { cancel: `持股不夠（現有 ${pos ? pos.shares : 0} 股）` };
  const f = fee(amt), t = tax(amt); const costPart = +pos.cost * sh / +pos.shares; const pnl = amt - f - t - costPart;
  acct.cash = +acct.cash + amt - f - t;
  if (+pos.shares === sh) await D.del(`vt_positions?account_id=eq.${acct.id}&code=eq.${encodeURIComponent(o.code)}`);
  else await D.patch(`vt_positions?account_id=eq.${acct.id}&code=eq.${encodeURIComponent(o.code)}`, { shares: +pos.shares - sh, cost: +pos.cost - costPart });
  await D.patch(`vt_accounts?id=eq.${acct.id}`, { cash: acct.cash });
  return { status: 'filled', price, fee: f, tax: t, pnl: Math.round(pnl), filled_at: new Date().toISOString(), filled_d: when.date };
}

// 補成交：到了開盤的預約單，用那天的開盤價成交
export async function processPending(D, acct, now = taipei()) {
  const pend = await D.get(`vt_orders?select=*&account_id=eq.${acct.id}&status=eq.pending&order=created_at`);
  const due = pend.filter(o => { const t = targetDay(o.created_at); return t < now.date || (t === now.date && now.hm >= '09:00'); });
  if (!due.length) return 0;
  const Q = await Y.quotes([...new Set(due.map(o => o.code))]);
  const syms = [...new Set(due.map(o => Q[o.code] && Q[o.code].symbol).filter(Boolean))];
  const B = syms.length ? await Y.charts(syms, 'd') : {};
  let n = 0;
  for (const o of due) {
    const t = targetDay(o.created_at); const q = Q[o.code]; let px = null, d = null;
    const bars = B[o.code] || []; const bar = bars.find(b => b.d >= t);
    if (bar && bar.d < now.date) { px = bar.o; d = bar.d; }
    else if (q && q.traded && q.date === now.date && now.date >= t && q.open) { px = q.open; d = now.date; }
    if (px == null) continue; // 那天還沒開盤或沒有資料，下次再補
    const r = await fill(D, acct, o, px, { date: d });
    await D.patch(`vt_orders?id=eq.${o.id}`, r.cancel ? { status: 'cancelled', reason: r.cancel } : { ...r, reason: `預約單，${d} 開盤價成交` });
    n++;
  }
  return n;
}

// 下單當時是不是系統買點（給「照系統買點 vs 自己判斷」統計用）
export function signalOf(plans, code, liveTypes, now = taipei()) {
  const today = plans.find(p => p.d === now.date), last = plans.find(p => p.d < now.date) || plans[0];
  const types = new Set(liveTypes || []);
  for (const p of [today, last].filter(Boolean)) {
    if ((p.swing || []).some(s => s.code === code) && p === today) types.add('swing');
    if ((p.buys || []).some(b => b.code === code)) types.add('short');
    const s = (p.signals || []).find(x => x.code === code); if (s && p === today) s.types.forEach(t => types.add(t));
  }
  return types.has('swing') ? 'swing' : types.has('short') ? 'short' : types.size ? 'other' : 'none';
}

// 每天的總資產（一天一筆，重複寫只會更新）
export async function snapshot(D, acct, Q, now = taipei()) {
  const pos = await D.get(`vt_positions?select=code,shares,cost&account_id=eq.${acct.id}`);
  const value = pos.reduce((a, p) => a + posValue(p, Q[p.code] && Q[p.code].price), 0);
  const ix = Q.t00 && Q.t00.price;
  await D.upsert('vt_equity', [{ account_id: acct.id, user_id: acct.user_id, d: now.date, cash: Math.round(+acct.cash), value: Math.round(value), total: Math.round(+acct.cash + value), ix }], 'account_id,d');
  return { value, total: +acct.cash + value, ix };
}
