// 模擬投資的下單與成交（伺服器端）：網站 /api/paper 和提醒 Worker 共用
// 成交價只由這裡決定：盤中用即時價；平日 13:30 收盤後到下個交易日 09:00 前（含週末、假日）下的單，預設是「開盤預約單」，
//   下一個交易日用開盤價成交（開盤漲停買不到、跌停賣不掉 → 取消並記原因）；使用者也可以選「現在用最新成交價成交」。
//   預約單誰來成交：processPending 在 /api/paper 每次讀取、下單時處理到期的預約單（K 線圖、自選股的小下單視窗也會讀），
//   沒打開網站的人由提醒 Worker 每個交易日 17:40 的 vtDaily 補（用那天日線的開盤價，結果一樣）。同一筆用 status pending→filling 搶，不會成交兩次。
//   預約單的錢先保留：還沒成交的買單（參考價×股數＋手續費）、放空保證金從「可用現金」扣掉；預約賣單的股數也先保留（reserveOf）。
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
    // 有條件地改並回傳改到的列（搶預約單用：只有一個請求會拿到）
    claim: async (p, body) => { const r = await (await ok(await fetch(base + p, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify(body) }), 'claim')).json(); return Array.isArray(r) ? r : []; },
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

// 預約單保留的錢和股數（參考價＝下單時的最新成交價，記在 price 欄；成交時改成開盤價）
//   out：買單（金額＋手續費）、放空（保證金）要先扣的錢；in：賣單預估收回（已扣手續費、證交稅），開盤先賣後買，可以拿來買同一批的買單
//   sell／cover：每檔已經預約要賣／回補的股數
export function reserveOf(pend) {
  const R = { out: 0, in: 0, sell: {}, cover: {}, n: 0 };
  for (const o of pend || []) { if (!['pending', 'filling'].includes(o.status)) continue; const sh = +o.shares, px = +o.price || 0, amt = px * sh; R.n++;
    if (o.side === 'buy') R.out += amt + fee(amt);
    else if (o.side === 'short') R.out += (amt - fee(amt) - tax(amt) - Math.round(amt * BORROW)) * MARGIN;
    else if (o.side === 'sell') { R.in += amt - fee(amt) - tax(amt); R.sell[o.code] = (R.sell[o.code] || 0) + sh; }
    else if (o.side === 'cover') R.cover[o.code] = (R.cover[o.code] || 0) + sh; }
  R.out = Math.round(R.out); R.in = Math.round(R.in); return R;
}
// 現在算不算「開盤預約」時段：不是交易日的 09:00–13:30（用加權指數今天有沒有成交判斷休市）
export const afterHours = (t00, now = taipei()) => !marketOpen(t00, now);
// 預約單到期了沒（那天 09:00 之後）
export const isDue = (o, now = taipei()) => { const t = targetDay(o.created_at); return t < now.date || (t === now.date && now.hm >= '09:00'); };

// 開盤成交的判斷（純計算，測試用）：o 預約單、px 開盤價、prev 前一天收盤、cash 現在現金
//   回傳 { cancel } 或 { shares, cut }：漲停買不到／跌停賣不掉 → 取消；買單開盤價比下單時高、現金不夠 → 改成買得起的股數（整張的單維持整張）
export function openDecide(o, px, prev, cash) {
  const lm = limits({ prev }); const sh = +o.shares;
  if ((o.side === 'buy' || o.side === 'cover') && lm.up && px >= lm.up - 1e-9) return { cancel: `開盤漲停（${lm.up}），買不到，預約單取消` };
  if ((o.side === 'sell' || o.side === 'short') && lm.dn && px <= lm.dn + 1e-9) return { cancel: `開盤跌停（${lm.dn}），賣不掉，預約單取消` };
  if (o.side === 'buy') { const cost = n => px * n + fee(px * n); if (cost(sh) <= cash) return { shares: sh };
    const unit = sh >= 1000 && sh % 1000 === 0 ? 1000 : 1; let n = Math.floor(cash / (px * (1 + FEE)) / unit) * unit; while (n > 0 && cost(n) > cash) n -= unit;
    if (n < 1) return { cancel: `開盤價 ${px} 比下單時高，現金不夠（需要 ${Math.round(cost(sh)).toLocaleString()} 元，剩 ${Math.round(cash).toLocaleString()} 元），預約單取消` };
    return { shares: n, cut: `開盤價比下單時高，現金只夠買 ${n.toLocaleString()} 股（原本 ${sh.toLocaleString()} 股）` }; }
  return { shares: sh };
}

// 補成交：到了開盤的預約單，用那天的開盤價成交。先賣（賣出、回補）後買（買進、放空），同一類照下單順序。
//   src：報價來源（測試可以換成假的），要有 quotes(codes)、charts(symbols,'d')
export async function processPending(D, acct, now = taipei(), src = Y) {
  const pend = await D.get(`vt_orders?select=*&account_id=eq.${acct.id}&status=eq.pending&order=created_at`);
  const due = pend.filter(o => isDue(o, now));
  if (!due.length) return 0;
  const first = o => o.side === 'sell' || o.side === 'cover' ? 0 : 1;
  due.sort((a, b) => first(a) - first(b) || (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id - b.id));
  const Q = await src.quotes([...new Set(due.map(o => o.code))]);
  const syms = [...new Set(due.map(o => Q[o.code] && Q[o.code].symbol).filter(Boolean))];
  const B = syms.length ? await src.charts(syms, 'd') : {};
  // 開盤價：那天的日線（已經過了那天）或今天的報價（今天開盤後）；還沒有的下次再補
  const ready = [];
  for (const o of due) {
    const t = targetDay(o.created_at); const q = Q[o.code]; let px = null, d = null, prev = null;
    const bars = B[o.code] || []; const k = bars.findIndex(b => b.d >= t); const bar = k >= 0 ? bars[k] : null;
    if (bar && bar.d < now.date) { px = bar.o; d = bar.d; prev = k > 0 ? bars[k - 1].c : null; }
    else if (q && q.traded && q.date === now.date && now.date >= t && q.open) { px = q.open; d = now.date; prev = q.prev; }
    if (px != null) ready.push({ o, px, d, prev });
  }
  if (!ready.length) return 0;
  // 一次把這批搶下來（pending → filling）：同一時間只有一個請求在動這個帳戶的預約單，現金不會被兩邊同時改
  const got = new Set((await D.claim(`vt_orders?account_id=eq.${acct.id}&status=eq.pending&id=in.(${ready.map(x => x.o.id).join(',')})`, { status: 'filling' })).map(o => o.id));
  let n = 0; const left = new Set(got);
  try {
    for (const { o, px, d, prev } of ready) { if (!got.has(o.id)) continue;
      const A = (await D.get(`vt_accounts?select=cash&id=eq.${acct.id}`))[0]; if (A) acct.cash = +A.cash;
      const dec = openDecide(o, px, prev, +acct.cash);
      const r = dec.cancel ? dec : await fill(D, acct, { ...o, shares: dec.shares }, px, { date: d });
      await D.patch(`vt_orders?id=eq.${o.id}`, r.cancel ? { status: 'cancelled', reason: /預約單取消$/.test(r.cancel) ? r.cancel : `開盤預約單沒有成交：${r.cancel}`, filled_d: d }
        : { ...r, shares: dec.shares, reason: `開盤預約成交：${d} 開盤價 ${px}${dec.cut ? `（${dec.cut}）` : ''}` });
      left.delete(o.id); n++;
    }
  } finally { if (left.size) await D.patch(`vt_orders?id=in.(${[...left].join(',')})&status=eq.filling`, { status: 'pending' }).catch(() => {}); } // 中途出錯：沒處理到的放回去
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
