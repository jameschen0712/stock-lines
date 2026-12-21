// Cloudflare Pages Function：/api/paper 模擬投資
//   GET              → 我的模擬帳戶（目前這一期）：現金、持股（含即時價與病歷卡）、委託、每日資產、各期成績
//   GET ?all=1       → 管理者：所有學員目前這一期的成績
//   POST {action:'open', start_cash}           → 開新的一期（舊的一期保留成紀錄）
//   POST {action:'order', code, side, shares, note, when} → 下單：盤中即時價成交；
//        平日 13:30 收盤後到下個交易日 09:00 前（含週末、假日）預設成為「開盤預約單」，下個交易日開盤價成交（shared/vtrade.js processPending）；
//        when:'now' → 不等開盤，現在用最新成交價成交。預約單的錢、要賣的股數先保留（reserveOf），避免超買、超賣。
//   POST {action:'cancel', id}                 → 取消預約單
// 需要 Cloudflare 環境變數 SUPABASE_SERVICE_KEY（由網站管理者自己填）。使用者只能讀自己的資料，寫入一律經過這裡。
import * as Y from '../../shared/yahoo.js';
import { getUser } from '../../shared/edgeauth.js';
import { vdb, taipei, marketOpen, fill, processPending, signalOf, snapshot, fee, tax, posValue, keepRatio, KEEP, limits, reserveOf, targetDay, MARGIN, BORROW } from '../../shared/vtrade.js';
import { checkup } from '../../shared/gather.js';
import stats from '../../web/data/stats.json';
import { PLAN_SEL } from '../../shared/order.js';
import { loadPlanHist, tagOf, withTag } from '../../shared/advice.js';
import '../../shared/livesig.js';
import { loadImports, MODE as IMPORT_MODE } from '../../shared/vimport.js';

const URL_ = 'https://diifvlgkysbikxqkvnxc.supabase.co';
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

async function ctx(request, env) {
  const u = await getUser(request, env); if (!u) return { err: json({ error: '請先登入' }, 401) };
  if (!env.SUPABASE_SERVICE_KEY) return { err: json({ error: '模擬投資還沒啟用：網站需要設定 SUPABASE_SERVICE_KEY。請聯絡管理者。' }, 503) };
  return { u, D: vdb(env.SUPABASE_URL || URL_, env.SUPABASE_SERVICE_KEY) };
}
const activeAcct = async (D, uid) => (await D.get(`vt_accounts?select=*&user_id=eq.${uid}&active=eq.true&order=season.desc&limit=1`))[0] || null;

export async function onRequestGet({ request, env, waitUntil }) {
  const ctxWait = waitUntil ? p => waitUntil(p) : null;
  const c = await ctx(request, env); if (c.err) return c.err; const { u, D } = c; const now = taipei();
  try {
    const url = new URL(request.url);
    if (url.searchParams.get('all')) {
      const adm = await D.get(`vt_admins?select=user_id&user_id=eq.${u.id}`); if (!adm.length) return json({ error: '只有管理者可以看' }, 403);
      const accts = await D.get('vt_accounts?select=*&order=started_at');
      const eq = accts.length ? await D.get(`vt_equity?select=account_id,d,total,ix&account_id=in.(${accts.map(a => a.id).join(',')})&order=d.desc`) : [];
      const ords = accts.length ? await D.get(`vt_orders?select=id,account_id,status,side,signal&account_id=in.(${accts.map(a => a.id).join(',')})&status=eq.filled`) : [];
      // 帶入真實持股的期別：大盤起點從帶入那天起算；成本照券商真實成本（shared/vimport.js MODE='real'，不換算；切回 'price' 才會換成帶入那天的價格）
      const [T, IM] = await Promise.all([Y.quotes(['t00'], { keep: 300 }), loadImports(D, Y, accts)]);
      return json({ rows: accts.map(a0 => { const R = IM.get(a0.id), a = R.account; const e = eq.find(x => x.account_id === a.id); const pnlOf = new Map(R.orders.map(o => [o.id, +o.pnl]));
        const O = ords.filter(o => o.account_id === a.id).map(o => ({ ...o, pnl: pnlOf.get(o.id) })); const sells = O.filter(o => o.side === 'sell');
        return { imported: R.info && !R.info.error ? { day: R.info.day, start_cash_real: a.start_cash_real } : undefined, id: a.id, active: a.active, ended_at: a.ended_at, email: a.email, season: a.season, start_cash: +a.start_cash, started_at: a.started_at, total: e ? +e.total : +a.cash, asOf: e ? e.d : null, ret: (e ? +e.total : +a.cash) / +a.start_cash - 1, ixRet: a.start_ix && T.t00 ? T.t00.price / +a.start_ix - 1 : null, trades: O.length, closed: sells.length, wins: sells.filter(o => +o.pnl > 0).length, sys: O.filter(o => o.side === 'buy' && (o.signal === 'swing' || o.signal === 'short')).length }; }) });
    }
    // ---- 歷史練習 ----
    const isAdm = async () => (await D.get(`vt_admins?select=user_id&user_id=eq.${u.id}`).catch(() => [])).length > 0;
    const RPCOLS = 'id,email,status,challenge_id,blind,mode,from_d,to_d,n,cash0,total,ret,ix_ret,mdd,sys_ret,trades,sells,wins,by_sig,created_at,updated_at';
    if (url.searchParams.get('replays')) {
      const admin = await isAdm(); const all = url.searchParams.get('replays') === 'all' && admin;
      const rows = await D.get(`vt_replays?select=${RPCOLS}${all ? '' : `&user_id=eq.${u.id}`}&order=updated_at.desc&limit=500`);
      return json({ rows, admin });
    }
    if (url.searchParams.get('replay')) { // 單筆（含每筆交易）：自己的或管理者
      const r = (await D.get(`vt_replays?select=${RPCOLS},user_id,orders,review&id=eq.${+url.searchParams.get('replay')}`))[0];
      if (!r || (r.user_id !== u.id && !(await isAdm()))) return json({ error: '找不到' }, 404);
      return json({ row: r });
    }
    if (url.searchParams.get('playing')) { // 進行中的練習（換裝置接著練）
      const r = (await D.get(`vt_replays?select=id,state,updated_at&user_id=eq.${u.id}&status=eq.playing&order=updated_at.desc&limit=1`))[0];
      return json({ row: r || null });
    }
    if (url.searchParams.get('challenges')) {
      const admin = await isAdm();
      const ch = await D.get(`vt_challenges?select=*${admin ? '' : '&active=eq.true'}&order=created_at.desc&limit=100`);
      const ids = ch.map(c => c.id); const done = ids.length ? await D.get(`vt_replays?select=id,user_id,email,challenge_id,ret,total,status&challenge_id=in.(${ids.join(',')})&status=eq.done`) : [];
      const out = ch.map(c => { const R = done.filter(r => r.challenge_id === c.id).sort((x, y) => +y.ret - +x.ret); const k = R.findIndex(r => r.user_id === u.id);
        return { ...c, players: R.length, myRank: k >= 0 ? k + 1 : null, myRet: k >= 0 ? +R[k].ret : null, board: admin ? R.map(r => ({ id: r.id, email: r.email, ret: +r.ret, total: +r.total })) : undefined }; });
      return json({ rows: out, admin });
    }
    // 速度：能平行的都平行；病歷卡（最慢）另外用 ?pulse=1 載入，頁面先出來
    const PLANSEL = 'd,market:data->market,buys:data->buys,watch:data->watch,rules:data->rules,strong:data->strong,swing:data->swing';
    const wantPulse = !!url.searchParams.get('pulse'); let planErr = null;
    const [acct, seasons, adm, planRow] = await Promise.all([
      activeAcct(D, u.id),
      wantPulse ? [] : D.get(`vt_accounts?select=id,season,start_cash,start_ix,cash,started_at,ended_at,active&user_id=eq.${u.id}&order=season`),
      wantPulse ? [] : D.get(`vt_admins?select=user_id&user_id=eq.${u.id}`).catch(() => []),
      // 模擬持股的導師建議（?pulse=1）和「今日」頁的 /api/pulse 讀同一份計畫（伺服器金鑰沒有 view 的權限，直接讀 daily_plan 本表；要 strat：大盤濾網、急跌買進、突破新高名單）
      wantPulse ? D.get(`daily_plan?select=${PLAN_SEL},watch:data->watch&order=d.desc&limit=1`).then(r => r[0] || null).catch(e => { planErr = '讀取最新計畫失敗：' + String(e && e.message || e).slice(0, 300); return null; })
        : D.get(`daily_plan?select=${PLANSEL}&order=d.desc&limit=1`).then(r => r[0]).catch(() => null),
    ]);
    if (wantPulse) {
      if (!acct) return json({ pulse: null });
      const [pos0, buys, IM] = await Promise.all([D.get(`vt_positions?select=*&account_id=eq.${acct.id}`), D.get(`vt_orders?select=code,note,filled_d&account_id=eq.${acct.id}&side=eq.buy&status=eq.filled&order=created_at.desc&limit=500`).catch(() => []), loadImports(D, Y, [acct]).catch(() => null)]);
      // 帶入的真實持股：MODE='real' 時成本、買進日照真實（imp 是空的）；MODE='price' 才換成帶入那天（和模擬持股卡片同一個口徑）
      const adj = IM && IM.get(acct.id); const imp = adj && adj.info && !adj.info.error ? new Map(adj.positions.filter(p => p.import_px).map(p => [p.code, p])) : new Map();
      const pos = pos0.filter(p => +p.shares > 0).map(p => imp.has(p.code) ? { ...p, cost: imp.get(p.code).cost, first_buy: imp.get(p.code).first_buy } : p); // 放空部位不做病歷卡
      // 和「今日」頁一樣用備註分辨：這檔從第一次買進以來每一筆都是照導師／開盤的單買的 → 照規則買的；照「急跌買進」買的 → 急跌部位；
      //   手動分類〔分類:急跌／突破／自己判斷〕寫在這檔每一筆買單的備註（setclass），以最新一筆為準
      const noteOf = p => { const B = buys.filter(o => o.code === p.code && (!p.first_buy || !o.filled_d || o.filled_d >= p.first_buy)); const man = B.map(o => tagOf(o.note)).find(Boolean);
        return [B.length && B.every(o => /導師|開盤的單/.test(o.note || '')) ? '導師' : '', B.some(o => /急跌/.test((o.note || '').replace(/〔分類:[^〕]*〕/g, ''))) ? '急跌' : '', man ? withTag('', man) : ''].filter(Boolean).join(' '); };
      try {
        const planHist = await loadPlanHist(D.get, pos.map(p => p.first_buy), now.date).catch(() => null); // 空手也讀：急跌買進只在觸發後第一天列成要買的單
        // 沒有持股也照算：大盤濾網、急跌買進、要買哪幾檔（用模擬現金；每檔＝（現金＋持股市值）÷ 10）。導師建議和「今日」頁同一份 shared/advice.js
        const r = await checkup(pos.map(p => ({ code: p.code, shares: +p.shares, buy_price: +p.cost / +p.shares, buy_date: p.first_buy, note: noteOf(p) })), [], { stats, plan: planRow, planHist, planErr: planErr || (planRow ? null : '找不到最新的收盤計畫（daily_plan 沒有資料）'), funds: { cash: +acct.cash }, chips: false, peers: false });
        return json({ pulse: r, acct: acct.id });
      } catch (e) { return json({ pulse: { error: e.message } }); }
    }
    // 各期結束時的資產：每一期最後一筆資產紀錄
    if (seasons.length) { const ids = seasons.filter(x => !x.active).map(x => x.id); if (ids.length) { const E = await D.get(`vt_equity?select=account_id,d,total&account_id=in.(${ids.join(',')})&order=d.desc`).catch(() => []); for (const x of seasons) { const e = E.find(y => y.account_id === x.id); if (e) { x.end_total = +e.total; x.end_d = e.d; } else if (!x.active) x.end_total = +x.cash; } } }
    if (!acct) return json({ account: null, seasons, now, admin: adm.length > 0 });
    // 帶入真實持股的期別：整理帶入紀錄、大盤起點用帶入那天（shared/vimport.js；MODE='real' 成本照資料庫的真實成本，'price' 才在讀取時換算）
    let IMP = loadImports(D, Y, seasons).catch(() => new Map());
    let [pos, orders, equity] = await Promise.all([
      D.get(`vt_positions?select=*&account_id=eq.${acct.id}&order=first_buy`),
      D.get(`vt_orders?select=*&account_id=eq.${acct.id}&order=created_at.desc&limit=200`),
      D.get(`vt_equity?select=d,cash,value,total,ix&account_id=eq.${acct.id}&order=d`),
    ]);
    // 到期的開盤預約單：用那天的開盤價成交（成交了就重讀現金、持股、委託）
    if (orders.some(o => o.status === 'pending') && await processPending(D, acct, now).catch(() => 0)) { const A1 = await activeAcct(D, u.id); acct.cash = A1.cash;
      [pos, orders] = await Promise.all([D.get(`vt_positions?select=*&account_id=eq.${acct.id}&order=first_buy`), D.get(`vt_orders?select=*&account_id=eq.${acct.id}&order=created_at.desc&limit=200`)]);
      IMP = loadImports(D, Y, seasons.map(x => x.id === acct.id ? { ...x, cash: A1.cash } : x)).catch(() => new Map()); }
    { const M = await IMP; for (const x of seasons) { const r = M.get(x.id); if (r && r.info && !r.info.error) { x.start_cash = r.account.start_cash; x.start_cash_real = r.account.start_cash_real; x.imported = r.info.day; } }
      const r = M.get(acct.id); if (r && r.info) { if (!r.info.error) { Object.assign(acct, { start_cash: r.account.start_cash, start_cash_real: r.account.start_cash_real, start_ix: r.account.start_ix, start_ix_real: r.account.start_ix_real }); }
        acct.import = r.info; const PA = new Map(r.positions.map(p => [p.code, p])), OA = new Map(r.orders.map(o => [o.id, o]));
        if (!r.info.error) { for (const p of pos) { const a = PA.get(p.code); if (a && a.import_px) Object.assign(p, { cost: a.cost, real_cost: a.real_cost, import_px: a.import_px, first_buy: a.first_buy, real_first_buy: a.real_first_buy }); }
          for (const o of orders) { const a = OA.get(o.id); if (a && a.imported) Object.assign(o, { pnl: a.pnl, pnl_real: a.pnl_real, imported: true }); } } } }
    for (let i = orders.length - 1; i >= 0; i--) if (orders[i].status === 'info') orders.splice(i, 1); // 帶入紀錄另外列（account.import）
    const plan = planRow;
    const today = plan ? { d: plan.d, bull: plan.market ? plan.market.close > plan.market.ma60 : null, swing: (plan.swing || []).slice(0, 12).map(x => ({ code: x.code, name: x.name, close: x.close, rules: x.rules, r20: x.r20 })), strong: (plan.strong || []).slice(0, 8).map(x => ({ code: x.code, name: x.name, close: x.close, r120: x.r120 })) } : null;
    const Q = await Y.quotes([...new Set(['t00', ...pos.map(p => p.code), ...(today ? today.swing.map(x => x.code) : [])])], { keep: 300 });
    // 放空部位擔保維持率不足 130%：強制回補
    for (const p of pos.filter(p => +p.shares < 0)) { const q = Q[p.code]; const k = keepRatio(p, q && q.price); if (k != null && k < KEEP) {
      const base = { account_id: acct.id, user_id: u.id, code: p.code, name: p.name, side: 'cover', shares: -p.shares, signal: null, note: null };
      const r = await fill(D, acct, base, q.price, now); if (!r.cancel) { await D.insert('vt_orders', [{ ...base, ...r, reason: `擔保維持率 ${Math.round(k * 100)}% 低於 130%，強制回補` }]); p._gone = 1; } } }
    if (pos.some(p => p._gone)) { pos.splice(0, pos.length, ...(await D.get(`vt_positions?select=*&account_id=eq.${acct.id}&order=first_buy`))); orders.unshift(...(await D.get(`vt_orders?select=*&account_id=eq.${acct.id}&reason=like.*強制回補*&order=created_at.desc&limit=5`)).filter(o => !orders.some(x => x.id === o.id))); }
    const value = pos.reduce((a, p) => a + posValue(p, Q[p.code] && Q[p.code].price), 0);
    const snap = { value, total: +acct.cash + value, ix: Q.t00 && Q.t00.price };
    const w = D.upsert('vt_equity', [{ account_id: acct.id, user_id: acct.user_id, d: now.date, cash: Math.round(+acct.cash), value: Math.round(value), total: Math.round(snap.total), ix: snap.ix }], 'account_id,d').catch(() => {});
    if (ctxWait) ctxWait(w); else await w;
    return json({ account: acct, seasons, now, positions: pos, quotes: Q, orders, equity: [...equity.filter(e => e.d !== now.date), { d: now.date, cash: Math.round(+acct.cash), value: Math.round(snap.value), total: Math.round(snap.total), ix: snap.ix }], pulse: null, today, admin: adm.length > 0, marketOpen: marketOpen(Q.t00, now),
      reserve: reserveOf(orders), nextOpen: targetDay(new Date().toISOString()) });
  } catch (e) { return json({ error: '讀取失敗：' + e.message }, 500); }
}

export async function onRequestPost({ request, env }) {
  const c = await ctx(request, env); if (c.err) return c.err; const { u, D } = c; const now = taipei();
  let b; try { b = await request.json(); } catch (e) { return json({ error: '格式不對' }, 400); }
  try {
    if (b.action === 'open') {
      const cash = Math.round(+b.start_cash); if (!(cash >= (b.import_real ? 0 : 10000) && cash <= 100000000)) return json({ error: '起始資金請在 1 萬到 1 億之間' }, 400);
      const old = await D.get(`vt_accounts?select=id,season&user_id=eq.${u.id}&order=season.desc&limit=1`);
      const cur = await activeAcct(D, u.id);
      if (cur) { try { const P0 = await D.get(`vt_positions?select=code,shares,cost&account_id=eq.${cur.id}`); const Q0 = await Y.quotes(['t00', ...P0.map(p => p.code)], { keep: 300 }); const v = P0.reduce((a, p) => a + ((Q0[p.code] && Q0[p.code].price) || +p.cost / +p.shares) * +p.shares, 0); await D.upsert('vt_equity', [{ account_id: cur.id, user_id: u.id, d: now.date, cash: Math.round(+cur.cash), value: Math.round(v), total: Math.round(+cur.cash + v), ix: Q0.t00 && Q0.t00.price }], 'account_id,d'); } catch (e) {} } // 結束前記下最後的資產
      if (old.length) { await D.patch(`vt_accounts?user_id=eq.${u.id}&active=eq.true`, { active: false, ended_at: new Date().toISOString() }); await D.patch(`vt_orders?user_id=eq.${u.id}&status=eq.pending`, { status: 'cancelled', reason: '開新的一期，舊的預約單取消' }); }
      // 帶入真實持股：把目前還沒賣的持股複製一份，成本用券商的真實成本（2026-12-21 使用者決定，帶入前的損益也算進模擬成績）
      //   vt_positions 存真實成本（signal='real'），另外每檔記一筆帶入紀錄（vt_orders side=import、status=info、price＝帶入當下價格，MODE='price' 時才拿來當成本）
      let held = [];
      if (b.import_real) {
        const R = await D.get(`positions?select=code,name,buy_date,buy_price,shares&user_id=eq.${u.id}&sell_date=is.null`);
        const g = {}; for (const r of R) { const k = r.code; const x = g[k] || (g[k] = { code: k, name: r.name, shares: 0, cost: 0, first_buy: r.buy_date }); x.shares += +r.shares; x.cost += +r.buy_price * +r.shares; if (r.buy_date < x.first_buy) x.first_buy = r.buy_date; }
        held = Object.values(g).filter(x => x.shares > 0);
      }
      const T = await Y.quotes(['t00', ...held.map(h => h.code)], { keep: 300 });
      for (const h of held) { const q = T[h.code] || {}; h.px = +q.price || +q.prev || 0; if (!(h.px > 0)) { if (IMPORT_MODE === 'price') return json({ error: `查不到 ${h.name || h.code} ${h.code} 現在的價格，沒辦法算帶入的成本，請稍後再試` }, 503); h.px = h.cost / h.shares; } }
      // 起始資金＝模擬現金＋持股的真實成本合計（MODE='price' 時是持股以帶入價計的市值）；大盤比較從現在（帶入當下）起算
      const value0 = IMPORT_MODE === 'price' ? held.reduce((a, h) => a + h.px * h.shares, 0) : held.reduce((a, h) => a + Math.round(h.cost), 0);
      const startIx = T.t00 ? T.t00.price : null;
      const [a] = await D.insert('vt_accounts', [{ user_id: u.id, email: u.email, season: old.length ? old[0].season + 1 : 1, start_cash: Math.round(cash + value0), cash, start_ix: startIx }]);
      if (held.length) {
        await D.insert('vt_positions', held.map(h => ({ account_id: a.id, user_id: u.id, code: h.code, name: (T[h.code] && T[h.code].name) || h.name, shares: h.shares, cost: Math.round(h.cost), first_buy: h.first_buy, signal: 'real' })));
        const at = new Date().toISOString();
        await D.insert('vt_orders', held.map(h => ({ account_id: a.id, user_id: u.id, code: h.code, name: (T[h.code] && T[h.code].name) || h.name, side: 'import', shares: h.shares, status: 'info', price: h.px, fee: 0, tax: 0, signal: 'real',
          reason: `帶入真實持股：成本用你在券商的真實成本 ${Math.round(h.cost)}（均價 ${+(h.cost / h.shares).toFixed(2)}）；帶入當下價格 ${+h.px.toFixed(2)}`, filled_at: at, filled_d: now.date })));
      }
      return json({ ok: true, account: a, imported: held.length });
    }
    const isAdm = async () => (await D.get(`vt_admins?select=user_id&user_id=eq.${u.id}`).catch(() => [])).length > 0;
    const num = v => Number.isFinite(+v) ? +v : null;
    if (b.action === 'replay_progress') { // 進行中：存進度
      const st = b.state || {}; const meta = { status: 'playing', mode: st.mode === 'basic' ? 'basic' : 'gm', blind: !!st.blind, challenge_id: st.challenge || null, from_d: st.days ? st.days[0] : null, to_d: st.days ? st.days[st.i] : null, n: st.days ? st.days.length : null, cash0: num(st.cash0), trades: st.orders ? st.orders.length : 0, state: st, updated_at: new Date().toISOString() };
      if (b.id) { await D.patch(`vt_replays?id=eq.${+b.id}&user_id=eq.${u.id}`, meta); return json({ ok: true, id: +b.id }); }
      const [row] = await D.insert('vt_replays', [{ user_id: u.id, email: u.email, ...meta }]); return json({ ok: true, id: row.id });
    }
    if (b.action === 'replay_abandon') { if (b.id) await D.del(`vt_replays?id=eq.${+b.id}&user_id=eq.${u.id}&status=eq.playing`); return json({ ok: true }); }
    if (b.action === 'replay_save') {
      const r = b.result || {};
      const rec = { status: 'done', mode: r.mode === 'basic' ? 'basic' : 'gm', blind: !!r.blind, challenge_id: r.challenge || null, from_d: r.from, to_d: r.to, n: num(r.n), cash0: num(r.cash0), total: num(r.total), ret: num(r.ret), ix_ret: num(r.ixRet), mdd: num(r.mdd), sys_ret: num(r.sysRet), trades: num(r.trades), sells: num(r.sells), wins: num(r.wins), by_sig: r.bySig || null, orders: Array.isArray(r.orders) ? r.orders.slice(0, 2000) : null, review: r.review || null, state: null, updated_at: new Date().toISOString() };
      if (b.id) { await D.patch(`vt_replays?id=eq.${+b.id}&user_id=eq.${u.id}`, rec); return json({ ok: true, id: +b.id }); }
      const [row] = await D.insert('vt_replays', [{ user_id: u.id, email: u.email, ...rec }]); return json({ ok: true, id: row && row.id });
    }
    if (b.action === 'replay_delete') { if (!await isAdm()) return json({ error: '只有管理者可以刪除' }, 403); await D.del(`vt_replays?id=eq.${+b.id}`); return json({ ok: true }); }
    if (b.action === 'challenge_create') {
      if (!await isAdm()) return json({ error: '只有管理者可以出題' }, 403);
      const c = { title: String(b.title || '').slice(0, 60) || '練習挑戰', from_d: b.from_d, n: Math.max(5, Math.min(250, +b.n || 20)), cash0: Math.max(10000, +b.cash0 || 100000), blind: !!b.blind, created_by: u.id };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(c.from_d || '')) return json({ error: '開始日期不對' }, 400);
      const [row] = await D.insert('vt_challenges', [c]); return json({ ok: true, row });
    }
    if (b.action === 'challenge_close') { if (!await isAdm()) return json({ error: '只有管理者可以' }, 403); await D.patch(`vt_challenges?id=eq.${+b.id}`, { active: !!b.active }); return json({ ok: true }); }
    if (b.action === 'challenge_delete') { if (!await isAdm()) return json({ error: '只有管理者可以' }, 403); await D.del(`vt_challenges?id=eq.${+b.id}`); return json({ ok: true }); }
    if (b.action === 'delete_season') {
      // 只有管理者可以刪：打錯的期別整期刪掉（交易、持股、資產紀錄一起刪），不列入統計
      const adm = await D.get(`vt_admins?select=user_id&user_id=eq.${u.id}`); if (!adm.length) return json({ error: '只有管理者可以刪除' }, 403);
      const id = +b.id; const a = (await D.get(`vt_accounts?select=id,user_id,season,active&id=eq.${id}`))[0]; if (!a) return json({ error: '找不到這一期' }, 404);
      await D.del(`vt_accounts?id=eq.${id}`);
      return json({ ok: true, deleted: a });
    }
    const acct = await activeAcct(D, u.id); if (!acct) return json({ error: '還沒有模擬帳戶，請先開始' }, 400);
    if (b.action === 'setclass') { // 手動改持股類別（突破／急跌／自己判斷／自動）：改寫這檔每一筆已成交買單的備註標籤（不改資料表結構）
      const code = String(b.code || '').trim().toUpperCase(), cls = ['brk', 'dip', 'own'].includes(b.cls) ? b.cls : null; if (!/^[0-9A-Z]{4,6}$/.test(code)) return json({ error: '代號不對' }, 400);
      const O = await D.get(`vt_orders?select=id,note&account_id=eq.${acct.id}&code=eq.${code}&side=eq.buy&status=eq.filled`); if (!O.length) return json({ error: '這檔沒有模擬買單（例如開新一期時從真實持股帶入的），沒有地方記類別；要存需要改資料表，先維持自動判斷' }, 400);
      for (const o of O) await D.patch(`vt_orders?id=eq.${o.id}`, { note: withTag(o.note, cls) }); return json({ ok: true, n: O.length });
    }
    if (b.action === 'cancel') {
      const o = (await D.get(`vt_orders?select=*&id=eq.${+b.id}&account_id=eq.${acct.id}`))[0]; if (!o || o.status !== 'pending') return json({ error: '這筆不能取消' }, 400);
      const got = await D.claim(`vt_orders?id=eq.${o.id}&status=eq.pending`, { status: 'cancelled', reason: '自己取消開盤預約單', filled_d: now.date });
      return got.length ? json({ ok: true }) : json({ error: '這筆已經開盤成交或取消了，請重新整理' }, 400);
    }
    if (b.action === 'order') {
      const code = String(b.code || '').trim().toUpperCase(); const side = ['sell', 'short', 'cover'].includes(b.side) ? b.side : 'buy'; const shares = Math.round(+b.shares);
      if (!/^[0-9A-Z]{4,6}$/.test(code) || !(shares >= 1 && shares <= 10000000)) return json({ error: '代號或股數不對' }, 400);
      await processPending(D, acct, now).catch(() => 0);
      const Q = await Y.quotes(['t00', code], { keep: 300 }); const q = Q[code]; if (!q || !q.name) return json({ error: `查不到 ${code}` }, 400);
      // 系統買點標記：今天收盤／盤中即時／昨天收盤的計畫
      const plans = (await D.get('daily_plan?select=d,data&order=d.desc&limit=2')).map(r => ({ d: r.d, ...r.data }));
      let liveTypes = [];
      const prev = plans.find(p => p.d < now.date);
      if (side === 'buy' && prev && prev.state && prev.state[code] && marketOpen(Q.t00, now) && globalThis.LiveSig) { const L = globalThis.LiveSig.liveSignals({ ...prev, state: { [code]: prev.state[code] } }, Q, now.hm, Q.t00.price); const x = L.list.find(y => y.code === code); if (x) liveTypes = x.types; }
      const signal = side === 'buy' ? signalOf(plans, code, liveTypes, now) : null;
      const base = { account_id: acct.id, user_id: u.id, code, name: q.name, side, shares, signal, note: (b.note || '').slice(0, 200) || null };
      const px = q.price || q.prev; if (!px) return json({ error: `${code} 目前沒有成交價` }, 400);
      const session = marketOpen(Q.t00, now); const open = marketOpen(q, now);
      // 收盤後到隔天開盤前：預設是開盤預約單（照規則隔天開盤成交）；選「現在成交」才用最新成交價馬上成交
      const later = !session && b.when !== 'now';
      // 預約單保留的錢和股數
      const [pend, pos] = await Promise.all([D.get(`vt_orders?select=code,side,shares,price,status&account_id=eq.${acct.id}&status=in.(pending,filling)`), D.get(`vt_positions?select=code,shares&account_id=eq.${acct.id}&code=eq.${code}`)]);
      const R = reserveOf(pend); const held = pos[0] ? +pos[0].shares : 0; const amt = px * shares;
      const avail = +acct.cash - R.out + (later ? R.in : 0); const money = v => Math.round(v).toLocaleString();
      const lack = need => json({ error: `可用現金不夠：需要約 ${money(need)} 元，現金 ${money(+acct.cash)} 元${R.out ? `，其中 ${money(R.out)} 元已保留給還沒成交的開盤預約單` : ''}${later && R.in ? `（已算進預約賣單預估收回 ${money(R.in)} 元）` : ''}` }, 400);
      if (side === 'buy' && amt + fee(amt) > avail) return lack(amt + fee(amt));
      if (side === 'short') { const N = amt - fee(amt) - tax(amt) - Math.round(amt * BORROW); if (N * MARGIN > avail) return lack(N * MARGIN); }
      if (side === 'sell' && R.sell[code] && held - R.sell[code] < shares) return json({ error: `持股不夠：現有 ${held} 股，其中 ${R.sell[code]} 股已經有開盤預約賣單` }, 400);
      if (side === 'cover' && R.cover[code] && -held - R.cover[code] < shares) return json({ error: `放空股數不夠：現在放空 ${Math.max(0, -held)} 股，其中 ${R.cover[code]} 股已經有開盤預約回補` }, 400);
      if (later) {
        if (side === 'sell' && held < shares) return json({ error: `持股不夠（現有 ${Math.max(0, held)} 股）` }, 400);
        if (side === 'cover' && -held < shares) return json({ error: `放空的股數不夠（現在放空 ${Math.max(0, -held)} 股）` }, 400);
        if (side === 'buy' && held < 0) return json({ error: '這檔你正在放空，要先回補才能買進' }, 400);
        if (side === 'short' && held > 0) return json({ error: '這檔你有買進的持股，要先賣掉才能放空' }, 400);
        const day = targetDay(new Date().toISOString());
        const [o] = await D.insert('vt_orders', [{ ...base, status: 'pending', price: px, reason: `開盤預約單：${day.slice(5).replace('-', '/')} 開盤價成交（遇到休市順延到下一個交易日）；參考價 ${px}（下單時的最新成交價）` }]);
        return json({ ok: true, order: o, filled: false, pending: true, day });
      }
      // 盤中：即時價馬上成交；收盤後選「現在成交」：最新成交價（最後一筆）馬上成交
      // 漲停買不到、跌停賣不掉（和真的一樣；收盤後以最後一筆成交價判斷）
      const LM = limits(q); // 報價沒給漲跌停價時，照昨收 ±10%、升降單位自己算
      if ((side === 'buy' || side === 'cover') && LM.up && px >= LM.up) return json({ error: `${q.name} 現在漲停（${LM.up}），買不到` }, 400);
      if ((side === 'sell' || side === 'short') && LM.dn && px <= LM.dn) return json({ error: `${q.name} 現在跌停（${LM.dn}），賣不掉` }, 400);
      const r = await fill(D, acct, base, px, now);
      if (r.cancel) return json({ error: r.cancel }, 400);
      const [o] = await D.insert('vt_orders', [{ ...base, ...r, reason: `${open ? '盤中' : '收盤後選「現在成交」：最新成交價'} ${q.hm || now.hm} 以 ${px} 成交` }]);
      return json({ ok: true, order: o, filled: true });
    }
    return json({ error: '不認得的動作' }, 400);
  } catch (e) { return json({ error: '失敗：' + e.message }, 500); }
}
