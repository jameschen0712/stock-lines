// 股脈 Telegram 提醒（Cloudflare Worker）
// - 排程：盤中每 2 分鐘檢查持股與大盤；每天 17:40 傳盤後報告
// - /tg：Telegram webhook（處理 /start 綁定代碼）
// - /setup：設定 webhook（設定好密鑰後開一次）
// 需要的設定：SUPABASE_URL（變數）、SUPABASE_SERVICE_KEY 與 TELEGRAM_BOT_TOKEN（密鑰，由使用者自己在 Cloudflare 填）
// 規則與網頁一致：A 強勢股急殺、B 超跌跳空、P 恐慌反轉日（停利、20 個交易日到期），自訂停損／目標／提醒價。

const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36', Accept: 'application/json' };
const SITE = 'https://stock-lines.pages.dev';

// ---------- 小工具 ----------
const tpe = () => { const t = new Date(Date.now() + 8 * 3600e3).toISOString(); return { date: t.slice(0, 10), hm: t.slice(11, 16), ymd: t.slice(0, 10).replace(/-/g, '') }; };
const fmt = v => Number.isFinite(+v) ? (+v).toLocaleString('zh-TW', { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2 }) : '—';
const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const tick = p => p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5;
const roundUp = p => { const t = tick(p); return +(Math.ceil(p / t - 1e-9) * t).toFixed(2); };
const sma = (a, n) => { const o = new Array(a.length).fill(NaN); let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) o[i] = s / n; } return o; };
const RULES = { A: { name: '強勢股急殺', tp: 0.05, maxDays: 20 }, B: { name: '超跌跳空', tp: 0.03, maxDays: 20 }, P: { name: '恐慌反轉日', tp: 0.05, maxDays: 20 }, X: { name: '自己買的' } };

function db(env) {
  const H = { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json' };
  const base = `${env.SUPABASE_URL}/rest/v1/`;
  return {
    get: async path => { const r = await fetch(base + path, { headers: H }); if (!r.ok) throw new Error(`select ${path} ${r.status} ${await r.text()}`); return r.json(); },
    patch: async (path, body) => { const r = await fetch(base + path, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`patch ${r.status} ${await r.text()}`); },
    insert: async (table, rows) => { const r = await fetch(base + table, { method: 'POST', headers: { ...H, Prefer: 'resolution=ignore-duplicates,return=representation' }, body: JSON.stringify(rows) }); if (!r.ok) throw new Error(`insert ${r.status} ${await r.text()}`); return r.json(); },
  };
}
async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.json();
}
const send = (env, chat, text) => tg(env, 'sendMessage', { chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true });

// Yahoo 奇摩股市批次報價（和網站的 /api/quotes 相同來源）
async function quotes(codes) {
  const SPECIAL = { t00: '^TWII', o00: '^TWOII' }, BACK = { '^TWII': 't00', '^TWOII': 'o00' }; const out = {};
  const raw = x => { if (x == null) return null; const v = parseFloat(typeof x === 'object' ? x.raw : x); return Number.isFinite(v) && v > 0 ? v : null; };
  for (let i = 0; i < codes.length; i += 50) {
    const syms = codes.slice(i, i + 50).map(c => SPECIAL[c] || `${c}.TW`);
    try {
      const r = await fetch(`https://tw.stock.yahoo.com/_td-stock/api/resource/StockServices.stockList;fields=avgPrice;symbols=${encodeURIComponent(syms.join(','))}`, { headers: UA });
      const j = await r.json(); if (!Array.isArray(j)) continue;
      for (const m of j) { const code = BACK[m.symbol] || m.systexId || String(m.symbol).split('.')[0]; const t = m.regularMarketTime ? new Date(Date.parse(m.regularMarketTime) + 8 * 3600e3).toISOString() : '';
        out[code] = { code, name: m.symbolName, price: raw(m.price), open: raw(m.regularMarketOpen), high: raw(m.regularMarketDayHigh), low: raw(m.regularMarketDayLow), prev: raw(m.regularMarketPreviousClose), ymd: t.slice(0, 10).replace(/-/g, '') }; }
    } catch (e) { /* 這一批失敗就略過 */ }
  }
  return out;
}

// ---------- 共用資料 ----------
async function loadUsers(D) {
  const users = await D.get('settings?select=user_id,tg_chat_id,capital,notify&tg_chat_id=not.is.null&notify=eq.true');
  const pos = users.length ? await D.get(`positions?select=*&sell_date=is.null&user_id=in.(${users.map(u => u.user_id).join(',')})`) : [];
  return users.map(u => ({ ...u, pos: pos.filter(p => p.user_id === u.user_id) }));
}
async function latestPlan(D) { const r = await D.get('daily_plan?select=d,data&order=d.desc&limit=1'); return r[0] ? r[0].data : null; }
async function calendar(D) { return (await D.get('index_daily?select=d&order=d.desc&limit=60')).map(r => r.d).reverse(); }
async function closes(D, code, n = 80) { return (await D.get(`prices?select=d,c,h,l,o,v,ref&code=eq.${encodeURIComponent(code)}&order=d.desc&limit=${n}`)).reverse().map(r => ({ d: r.d, o: +r.o, h: +r.h, l: +r.l, c: +r.c, v: +r.v, ref: r.ref == null ? null : +r.ref })); }
const heldDays = (cal, buy, today, trading) => cal.filter(d => d > buy && d <= today).length + (trading && !cal.includes(today) && today > buy ? 1 : 0);

// 盤中檢查預備名單（和網頁 evalWatch 相同邏輯）
function evalWatch(plan, Q) {
  const idx = Q.t00 && Q.t00.price; const hits = []; const panic = [];
  for (const w of plan.watch) {
    const q = Q[w.code]; if (!q || !q.price) continue; const p = q.price;
    if (!(p < w.pMom)) continue;
    const S25 = w.pMom * 25.1 / 0.9, mom = p / ((S25 + p) / 26) - 1, r20 = p / w.base20 - 1;
    if (r20 >= plan.r20cut && !w.todayA) hits.push({ w, rule: 'A', p, mom });
    if (idx && idx < plan.market.thrNext && q.low > w.prevHigh && !w.todayB) hits.push({ w, rule: 'B', p, mom });
    if (q.open && p / q.open - 1 > 0.04 && p > w.prevClose && !w.todayP) panic.push({ w, rule: 'P', p, mom });
  }
  return { hits, panic, panicCount: panic.length };
}

// ---------- 盤中檢查 ----------
async function intraday(env) {
  const D = db(env); const now = tpe(); if (now.hm < '09:00' || now.hm > '13:35') return 'not market hours';
  const users = await loadUsers(D); if (!users.length) return 'no linked users';
  const plan = await latestPlan(D); const cal = await calendar(D);
  const codes = ['t00', 'o00', ...new Set(users.flatMap(u => u.pos.map(p => p.code))), ...(plan && plan.d < now.date ? plan.watch.map(w => w.code) : [])];
  const Q = await quotes(codes);
  const t = Q.t00; if (!t || t.ymd !== now.ymd) return 'market closed today';
  const live = plan && plan.d < now.date ? evalWatch(plan, Q) : null;
  const ma60 = {}; for (const c of new Set(users.flatMap(u => u.pos.map(p => p.code)))) { try { const r = await closes(D, c, 61); if (r.length >= 60) ma60[c] = { ma: r.slice(-60).reduce((a, x) => a + x.c, 0) / 60, last: r.at(-1).c }; } catch (e) {} }
  let sent = 0;
  for (const u of users) {
    const items = []; // [key, text]
    const ixCh = t.prev ? t.price / t.prev - 1 : NaN;
    if (ixCh <= -0.03) items.push(['mkt-3', `📉 加權重挫 ${pct(ixCh, 2)}（${fmt(t.price)}）。`]);
    if (live && live.panicCount >= plan.panicN) items.push(['panic', `🚨 恐慌計數 ${live.panicCount} 檔，已達 ${plan.panicN} 檔門檻。收盤仍成立的話，明天開盤買成交值最大的 10 檔（回測 18 次全賺）。`]);
    if (live && now.hm >= '13:00') for (const h of live.hits) items.push([`watch-${h.rule}-${h.w.code}`, `👀 預備訊號（${RULES[h.rule].name}）：${esc(h.w.name)} ${h.w.code} 現價 ${fmt(h.p)}，比 26 日線低 ${(-h.mom * 100).toFixed(1)}%。若 13:25 前仍成立可尾盤買，停利 +${RULES[h.rule].tp * 100}%（尾盤買未回測）。`]);
    for (const p of u.pos) {
      const q = Q[p.code]; if (!q || !q.price || q.ymd !== now.ymd) continue; const nm = `${esc(p.name || q.name)} ${p.code}`; const R = RULES[p.rule] || RULES.X;
      if (p.stop_price && q.low <= +p.stop_price) items.push([`stop-${p.id}`, `🛑 ${nm} 跌破你設的停損價 ${fmt(p.stop_price)}（現價 ${fmt(q.price)}）。`]);
      if (p.target_price && q.high >= +p.target_price) items.push([`target-${p.id}`, `🎯 ${nm} 漲到你設的目標價 ${fmt(p.target_price)}（現價 ${fmt(q.price)}）。`]);
      if (p.alert_price && q.low <= +p.alert_price && q.high >= +p.alert_price) items.push([`alert-${p.id}`, `🔔 ${nm} 碰到你設的提醒價 ${fmt(p.alert_price)}（現價 ${fmt(q.price)}）。`]);
      const tp = p.tp ?? R.tp; if (tp) { const target = roundUp(+p.buy_price * (1 + +tp)); if (q.high >= target) items.push([`tp-${p.id}`, `✅ ${nm} 碰到停利價 ${fmt(target)}（${R.name}，+${tp * 100}%）：有掛單應已成交，沒掛的話現在賣。`]); }
      const maxD = p.max_days ?? R.maxDays; if (tp && maxD && now.hm >= '12:30') { const n = heldDays(cal, p.buy_date, now.date, true); if (n >= maxD) items.push([`due-${p.id}`, `⏰ ${nm} 已持有 ${n} 個交易日，今天 13:25 前要賣（${R.name} 最多 ${maxD} 天）。`]); }
      if (q.prev && q.price / q.prev - 1 <= -0.05) items.push([`drop5-${p.code}`, `⚠️ ${nm} 今天跌 ${pct(q.price / q.prev - 1)}（現價 ${fmt(q.price)}）。`]);
      const m = ma60[p.code]; if (m && m.last > m.ma && q.price < m.ma) items.push([`ma60-${p.code}`, `⚠️ ${nm} 跌破 60 日線（約 ${fmt(m.ma)}），現價 ${fmt(q.price)}。這是描述，不是回測過的賣出訊號。`]);
    }
    if (!items.length) continue;
    const fresh = await D.insert('alerts_sent', items.map(([key, msg]) => ({ user_id: u.user_id, key, d: now.date, msg })));
    const newKeys = new Set(fresh.map(r => r.key)); const msgs = items.filter(([k]) => newKeys.has(k)).map(([, m]) => m);
    if (msgs.length) { await send(env, u.tg_chat_id, `<b>股脈盤中提醒 ${now.hm}</b>\n\n${msgs.join('\n\n')}\n\n<a href="${SITE}">打開今日操作</a>`); sent++; }
  }
  return `sent ${sent}`;
}

// ---------- 盤後報告 ----------
async function daily(env, onlyUser) {
  const D = db(env); const now = tpe();
  let users = await loadUsers(D); if (onlyUser) users = users.filter(u => u.user_id === onlyUser);
  const plan = await latestPlan(D); const cal = await calendar(D);
  const traded = cal.at(-1) === now.date; if (!traded && !onlyUser) return 'no trading today (or data not updated yet)';
  const codes = ['t00', 'o00', ...new Set(users.flatMap(u => u.pos.map(p => p.code)))]; const Q = await quotes(codes);
  for (const u of users) {
    const L = [`<b>股脈盤後報告 ${now.date.slice(5).replace('-', '/')}</b>`];
    const t = Q.t00, o = Q.o00; const mk = plan && plan.market;
    L.push(`加權 ${fmt(t && t.price)}（${pct(t && t.prev ? t.price / t.prev - 1 : NaN, 2)}），櫃買 ${fmt(o && o.price)}（${pct(o && o.prev ? o.price / o.prev - 1 : NaN, 2)}）${mk ? `，${mk.below60 ? '在 60 日線下（空頭格局）' : '在 60 日線上'}` : ''}。`);
    if (plan && plan.d === now.date) {
      const buys = plan.buys; L.push('', `<b>明天開盤要買：</b>${buys.length ? '' : '沒有訊號，不用買。'}`);
      const seen = new Set(); for (const b of buys) { if (seen.has(b.code)) continue; seen.add(b.code); L.push(`・${esc(b.name)} ${b.code}（${RULES[b.rule].name}）昨收 ${fmt(b.close)}，停利 +${RULES[b.rule].tp * 100}%`); if (seen.size >= 10) break; }
      if (mk && mk.panic) L.push(`🚨 今天是恐慌反轉日（${mk.panicCount} 檔）。`);
    } else L.push('', '明天的買進名單還在計算，稍後打開網站看。');
    if (u.pos.length) {
      L.push('', '<b>持股：</b>');
      for (const p of u.pos) {
        const q = Q[p.code] || {}; const pr = q.price; const R = RULES[p.rule] || RULES.X; const tp = p.tp ?? R.tp; const maxD = p.max_days ?? R.maxDays;
        let note = ''; try { const r = await closes(D, p.code, 61); if (r.length >= 60) { const ma = r.slice(-60).reduce((a, x) => a + x.c, 0) / 60; note = pr > ma ? '站上 60 日線' : '在 60 日線下'; } } catch (e) {}
        const n = heldDays(cal, p.buy_date, now.date, false);
        const due = tp && maxD ? (n >= maxD - 1 ? `，⏰ 明天是第 ${n + 1} 天，收盤前要賣` : `，停利單 ${fmt(roundUp(+p.buy_price * (1 + +tp)))}`) : '';
        L.push(`・${esc(p.name || q.name)} ${p.code} ${fmt(pr)}（${pct(pr / +p.buy_price - 1)}）${note ? '，' + note : ''}${due}`);
      }
    }
    L.push('', `<a href="${SITE}">打開今日操作</a>｜這是照回測規則整理的提醒，不是投資建議。`);
    await send(env, u.tg_chat_id, L.join('\n'));
  }
  return `report sent to ${users.length}`;
}

// ---------- Telegram 綁定 ----------
async function webhook(env, request) {
  const secret = await hash(env.TELEGRAM_BOT_TOKEN);
  if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== secret) return new Response('forbidden', { status: 403 });
  const u = await request.json(); const m = u.message; if (!m || !m.text) return new Response('ok');
  const chat = String(m.chat.id); const D = db(env);
  const mt = m.text.trim().match(/^\/start\s+([A-Za-z0-9]{6,32})$/);
  if (mt) {
    const rows = await D.get(`settings?select=user_id&tg_link_code=eq.${mt[1]}`);
    if (rows.length) { await D.patch(`settings?user_id=eq.${rows[0].user_id}`, { tg_chat_id: chat, tg_link_code: null, notify: true }); await send(env, chat, '✅ 綁定成功！之後盤中有狀況、每天收盤後的報告都會傳到這裡。\n\n輸入 /report 可以馬上收到一份報告，/stop 暫停通知，/go 恢復。'); }
    else await send(env, chat, '綁定代碼不對或已經用過了。請回到股脈網站「今日操作」→「Telegram 提醒」重新產生。');
  } else if (/^\/stop/.test(m.text)) { await D.patch(`settings?tg_chat_id=eq.${chat}`, { notify: false }); await send(env, chat, '已暫停通知。輸入 /go 恢復。'); }
  else if (/^\/go/.test(m.text)) { await D.patch(`settings?tg_chat_id=eq.${chat}`, { notify: true }); await send(env, chat, '已恢復通知。'); }
  else if (/^\/report/.test(m.text)) { const rows = await D.get(`settings?select=user_id&tg_chat_id=eq.${chat}`); if (rows.length) await daily(env, rows[0].user_id); else await send(env, chat, '還沒綁定。請到股脈網站產生綁定代碼。'); }
  else await send(env, chat, '請到股脈網站「今日操作」→「Telegram 提醒」產生綁定代碼，再傳 /start 代碼 給我。');
  return new Response('ok');
}
async function hash(s) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s || '')); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 48); }

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/tg' && request.method === 'POST') return webhook(env, request);
    if (url.pathname === '/setup') {
      if (!env.TELEGRAM_BOT_TOKEN || !env.SUPABASE_SERVICE_KEY) return new Response('還沒設定 TELEGRAM_BOT_TOKEN 或 SUPABASE_SERVICE_KEY', { status: 500 });
      const me = await tg(env, 'getMe', {});
      const r = await tg(env, 'setWebhook', { url: `${url.origin}/tg`, secret_token: await hash(env.TELEGRAM_BOT_TOKEN), allowed_updates: ['message'] });
      return new Response(JSON.stringify({ bot: me.result && me.result.username, webhook: r }), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    }
    if (url.pathname === '/bot') { const me = await tg(env, 'getMe', {}); return new Response(JSON.stringify({ bot: me.result && me.result.username }), { headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } }); }
    return new Response('股脈提醒服務運作中', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  },
  async scheduled(event, env, ctx) {
    const now = tpe();
    if (event.cron.startsWith('40 9 ')) ctx.waitUntil(daily(env).then(r => console.log(r)));
    else ctx.waitUntil(intraday(env).then(r => console.log(r)).catch(e => console.error(e)));
    void now;
  },
};
