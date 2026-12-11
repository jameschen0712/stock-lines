// 模擬帳號（紙上交易）：每個交易日 13:00 照「導師建議」＋「今日操作」自動下單，用來驗證一個月後能不能賺錢。
// 純計算，不碰資料庫：worker/src/index.js 的 paperRun() 準備好資料呼叫 decide()，再把結果寫回 Supabase。
//
// 照做的規則（2026-12-11 使用者決定）：
//   1. 回測規則持股（A／B／P）：盤中最高價碰到停利價 → 以停利價成交；持有滿 20 個交易日 → 13:00 現價賣。
//   2. 導師「減碼」（單檔超過 30%）：在 20 日線之上 → 現價賣超出的股數；在 20 日線之下 → 掛在 20 日線等，20 個交易日內等不到就現價賣。
//   3. 導師「弱轉強換股」（大盤在季線上）：同上的賣法賣掉整檔，賣到的錢平均換到強勢股名單前 3 檔（沒持有的）。
//   4. 導師「先續抱，跌破防守價才處理」與每檔卡片的條件式計畫（自己買的 X 持股）：
//      現價跌破短線防守（近 20 天最低）→ 減碼一半；跌破最後防線（近 60 天最低）→ 全部賣。
//   5. 今日操作：開盤買進名單＋13:00 成立的尾盤預備訊號，每筆用總資金十分之一，回測規則持股最多 10 檔、已持有的不重買。
// 成交：13:00 現價（停利單用停利價、掛單用掛單價）；手續費 0.1425%（最低 20 元）、賣出加證交稅 0.3%。

export const FEE = 0.001425, TAX = 0.003, MIN_FEE = 20, CAP_SLOTS = 10, WAIT_DAYS = 20;
export const RULES = { A: { name: '強勢股急殺', tp: 0.05, maxDays: 20 }, B: { name: '超跌跳空', tp: 0.03, maxDays: 20 }, P: { name: '恐慌反轉日', tp: 0.05, maxDays: 20 }, X: { name: '自己買的' } };
const tick = p => p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5;
export const roundUp = p => { const t = tick(p); return +(Math.ceil(p / t - 1e-9) * t).toFixed(2); };
export const buyCost = amt => Math.max(MIN_FEE, Math.round(amt * FEE));
export const sellCost = amt => ({ fee: Math.max(MIN_FEE, Math.round(amt * FEE)), tax: Math.round(amt * TAX) });
const isRule = p => p.rule && p.rule !== 'X' && RULES[p.rule];
// 交易日數：買進日之後、到今天（含）
export const heldDays = (cal, buy, today) => cal.filter(d => d > buy && d <= today).length + (!cal.includes(today) && today > buy ? 1 : 0);

// 能買幾股：夠一張就買整張，不夠就買零股
export function sharesFor(money, price) {
  if (!(price > 0) || !(money > 0)) return 0;
  const n = Math.floor(money / (price * (1 + FEE)));
  return n >= 1000 ? Math.floor(n / 1000) * 1000 : n;
}

// in = { today, cal, cash, capital, pos:[positions], orders:[待成交掛單], Q:{code:{price,high,open,name}}, cards, advice, plan, hits:[{w,rule,p}], strongQ }
// out = { sells:[{code,name,shares,price,why,kind,orderId?}], newOrders:[...], cancel:[orderId], buys:[{code,name,shares,price,rule,why}] }
export function decide(I) {
  const out = { sells: [], newOrders: [], cancel: [], buys: [], notes: [] };
  const left = {}; // 每檔還剩多少股可賣（避免同一天重複賣）
  for (const p of I.pos) left[p.code] = (left[p.code] || 0) + +p.shares;
  const sell = (code, name, shares, price, why, kind, extra = {}) => {
    shares = Math.min(shares, left[code] || 0); if (shares <= 0 || !(price > 0)) return 0;
    left[code] -= shares; out.sells.push({ code, name, shares, price, why, kind, ...extra }); return shares;
  };

  // 1. 回測規則持股：停利、到期
  for (const p of I.pos.filter(isRule)) {
    const q = I.Q[p.code]; if (!q || !q.price) continue; const R = RULES[p.rule];
    const tp = p.tp ?? R.tp, target = roundUp(+p.buy_price * (1 + +tp));
    if (q.high >= target) { sell(p.code, p.name, +p.shares, q.open >= target ? q.open : target, `${R.name}碰到停利價 ${target}（+${tp * 100}%）`, 'tp', { posId: p.id }); continue; }
    const maxD = p.max_days ?? R.maxDays; const n = heldDays(I.cal, p.buy_date, I.today);
    if (maxD && n >= maxD) sell(p.code, p.name, +p.shares, q.price, `${R.name}持有滿 ${n} 個交易日，到期賣出`, 'due', { posId: p.id });
  }

  // 2. 之前掛的單：碰到掛單價就成交；等滿 20 個交易日就現價賣
  for (const o of I.orders) {
    const q = I.Q[o.code]; if (!q || !q.price) continue;
    const waited = heldDays(I.cal, o.created, I.today);
    if (q.high >= +o.limit_price) { const px = q.open >= +o.limit_price ? q.open : +o.limit_price; sell(o.code, o.name, +o.shares, px, `${o.reason}（掛單 ${o.limit_price} 成交）`, o.kind, { orderId: o.id, buyInto: o.buy_into }); out.cancel.push(o.id); }
    else if (waited >= WAIT_DAYS) { sell(o.code, o.name, +o.shares, q.price, `${o.reason}（等了 ${waited} 個交易日沒反彈到 ${o.limit_price}，照導師說的現價賣）`, o.kind, { orderId: o.id, buyInto: o.buy_into }); out.cancel.push(o.id); }
  }
  const pending = new Set(I.orders.filter(o => !out.cancel.includes(o.id)).map(o => o.code));

  // 3. 導師建議：減碼、換股
  const card = {}; for (const c of I.cards || []) if (!c.error) card[c.code] = c;
  const strong = ((I.advice && I.advice.strong) || []).slice(0, 3);
  for (const it of (I.advice && I.advice.items) || []) {
    if (!['trim', 'switch'].includes(it.kind) || pending.has(it.code) || !(left[it.code] > 0)) continue;
    const c = card[it.code]; if (!c) continue;
    const sh = it.kind === 'trim' ? Math.min(it.sh || 0, left[it.code]) : left[it.code]; if (sh <= 0) continue;
    const m20 = c.ind && c.ind.m20, below = Number.isFinite(m20) && c.price < m20;
    const why = it.kind === 'trim' ? `導師：${it.title}` : `導師：${it.title}，換到 ${strong.map(s => s.name).join('、') || '強勢股'}`;
    const buyInto = it.kind === 'switch' ? strong.map(s => ({ code: s.code, name: s.name })) : null;
    if (below) { out.newOrders.push({ code: it.code, name: it.name, shares: sh, limit_price: roundUp(m20), kind: it.kind, reason: why, buy_into: buyInto }); left[it.code] -= sh; pending.add(it.code); }
    else sell(it.code, it.name, sh, c.price, why, it.kind, { buyInto });
  }

  // 4. 自己買的（X）持股：跌破防守價
  for (const code of Object.keys(left)) {
    if (!(left[code] > 0) || pending.has(code)) continue;
    const ps = I.pos.filter(p => p.code === code); if (ps.some(isRule)) continue;
    const c = card[code]; if (!c || !c.price) continue;
    const lv = k => (c.levels || []).find(l => l.key === k);
    const lo60 = lv('lo60'), lo20 = lv('lo20');
    if (lo60 && c.price < lo60.price) sell(code, c.name, left[code], c.price, `跌破最後防線 ${lo60.price}（近 60 天最低）→ 導師：新一段下跌，比重降下來（全部賣）`, 'guard60');
    else if (lo20 && c.price < lo20.price && !(I.recentGuard || []).includes(code)) {
      const half = left[code] >= 2000 ? Math.floor(left[code] / 2000) * 1000 : Math.ceil(left[code] / 2);
      sell(code, c.name, half, c.price, `跌破短線防守 ${lo20.price}（近 20 天最低）→ 導師：先減碼控制損失（賣一半）`, 'guard20');
    }
  }

  // 5. 錢：賣掉的錢（扣成本）加回現金，換股的錢先留給換股
  let cash = I.cash; const switchMoney = [];
  for (const s of out.sells) { const amt = s.shares * s.price, c = sellCost(amt), net = amt - c.fee - c.tax; s.fee = c.fee; s.tax = c.tax;
    if (s.buyInto && s.buyInto.length) switchMoney.push({ net, into: s.buyInto, from: s.name }); else cash += net; }
  const holdCodes = new Set(Object.keys(left).filter(k => left[k] > 0 || pending.has(k)));
  const bought = new Set();
  const doBuy = (code, name, money, why, rule) => {
    const q = I.Q[code]; if (!q || !q.price || holdCodes.has(code) || bought.has(code)) return 0;
    const sh = sharesFor(money, q.price); if (!sh) return 0; const amt = sh * q.price, fee = buyCost(amt);
    out.buys.push({ code, name: name || q.name, shares: sh, price: q.price, fee, rule, why }); bought.add(code); return amt + fee;
  };
  for (const m of switchMoney) {
    const into = m.into.filter(s => !holdCodes.has(s.code) && !bought.has(s.code)); if (!into.length) { cash += m.net; continue; }
    let rest = m.net; for (const s of into) rest -= doBuy(s.code, s.name, m.net / into.length, `導師換股：賣掉 ${m.from} 換強勢股`, 'X');
    cash += rest;
  }

  // 6. 今日操作：開盤買進名單（今天的）＋ 13:00 尾盤預備訊號
  const slot = I.capital / CAP_SLOTS;
  let ruleN = new Set(I.pos.filter(p => isRule(p) && left[p.code] > 0).map(p => p.code)).size;
  const cands = [];
  if (I.plan && I.plan.d < I.today) {
    for (const b of I.plan.buys || []) cands.push({ code: b.code, name: b.name, rule: b.rule, why: `今日操作：${RULES[b.rule].name}（昨天收盤訊號，回測${b.rule === 'A' ? '勝率 95%' : b.rule === 'B' ? '勝率 97%' : ' 18 次全賺'}）` });
    for (const h of I.hits || []) cands.push({ code: h.w.code, name: h.w.name, rule: h.rule, why: `今日操作尾盤預備訊號：${RULES[h.rule].name}（13:00 成立，尾盤買未回測）` });
  }
  for (const c of cands) {
    if (ruleN >= CAP_SLOTS || cash < slot * 0.5) break;
    const spent = doBuy(c.code, c.name, Math.min(slot, cash), c.why, c.rule); if (spent) { cash -= spent; ruleN++; }
  }
  out.cash = cash;
  return out;
}
