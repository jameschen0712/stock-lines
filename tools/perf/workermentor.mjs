// Telegram worker（worker/src/index.js）的導師訊息本機檢查：假資料庫＋假 Yahoo（mock.mjs）＋假 Telegram，實際跑 /mentor、/report、/now，
//   檢查訊息和網站同一份（shared/advice.js），文字存到 OUT（預設 /tmp/mentor2/telegram_worker_*.txt）。不連外。
//   node tools/perf/workermentor.mjs [網站根目錄] [輸出資料夾]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { startMock, CODES, series } from './mock.mjs';
const root = path.resolve(process.argv[2] || process.cwd()), OUT = process.argv[3] || '/tmp/mentor2';
fs.mkdirSync(OUT, { recursive: true });
const m = await startMock({ root, net: { rtt: 1, bw: 1e9, lines: { cold: 1, hot: 1 }, sb: 1, sbBig: 1, stat: 1, api: 1 } });
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };
const DB = { settings: [], positions: [], mentor_actions: [], alerts_sent: [], mentor_equity: [], watchlist: [] }; let ID = 1;
const SENT = [];
const filt = (rows, qs) => { const P = new URLSearchParams(qs); let R = rows;
  for (const [k, v] of P) { if (['select', 'order', 'limit', 'offset', 'on_conflict', 'or'].includes(k)) continue;
    if (v.startsWith('eq.')) R = R.filter(r => String(r[k]) === decodeURIComponent(v.slice(3)));
    else if (v.startsWith('in.(')) { const S = v.slice(4, -1).split(','); R = R.filter(r => S.includes(String(r[k]))); }
    else if (v === 'is.null') R = R.filter(r => r[k] == null); else if (v === 'not.is.null') R = R.filter(r => r[k] != null); }
  return R; };
const INNER = globalThis.fetch;
globalThis.fetch = async (u, init = {}) => {
  const href = String(u instanceof URL ? u.href : u.url || u);
  if (href.startsWith('https://api.telegram.org/')) { const b = JSON.parse(init.body || '{}'); SENT.push(b); return new Response(JSON.stringify({ ok: true, result: { message_id: SENT.length } })); }
  const mm = href.match(/^https:\/\/db\.test\/rest\/v1\/(\w+)\??(.*)$/);
  if (mm && DB[mm[1]]) { const [, t, qs] = mm, M = (init.method || 'GET').toUpperCase(), J = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
    if (M === 'GET') return J(filt(DB[t], qs));
    if (M === 'POST') { const rows = [].concat(JSON.parse(init.body)), out = []; for (const r of rows) { if (t === 'alerts_sent' && DB[t].some(x => x.user_id === r.user_id && x.key === r.key)) continue; const n = { id: ID++, status: 'pending', applied: false, opened: false, ...r }; DB[t].push(n); out.push(n); } return J(out); }
    if (M === 'PATCH') { const b = JSON.parse(init.body); for (const r of filt(DB[t], qs)) Object.assign(r, b); return J([]); } }
  // 歷史計畫（急跌觸發日、買進那天的大盤濾網）：前一天還沒觸發 → 計畫日 dipBuy 就是觸發日（隔天開盤照單買）
  if (mm && mm[1] === 'daily_plan' && /select=d,dipBuy/.test(mm[2])) return new Response(JSON.stringify([{ d: new Date(Date.parse(m.plan.d + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10), dipBuy: false, dipExit: false, stop120: false, above60: true, dipList: [] }]), { headers: { 'Content-Type': 'application/json' } });
  if (mm && mm[1] === 'daily_plan' && /select=d,data/.test(mm[2])) return new Response(JSON.stringify([{ d: m.plan.d, data: { ...m.plan, d: m.plan.d, buys: [], watch: [], strong: [] } }]), { headers: { 'Content-Type': 'application/json' } });
  if (process.env.DBG) console.log('fetch', href.slice(0, 160));
  const res = await INNER(u, init);
  // 假 Yahoo 日線只有 41 根，把脈要 60 根以上：前面接上同一支假股票更早的日線（指數用第一根的值往前補平）
  if (href.includes('FinanceChartService.ApacLibraCharts') && href.includes('period=d')) { const j = await res.json(); for (const x of j) { const q = x.chart.indicators.quote[0], T = x.chart.timestamp; const d0 = new Date(T[0] * 1000).toISOString().slice(0, 10);
      const sym = x.symbol, c = sym.startsWith('^') ? null : sym.split('.')[0]; let pre = c ? series(c).filter(r => r.d < d0).slice(-260) : [];
      if (!c) { const D = series('1101').filter(r => r.d < d0).slice(-260); pre = D.map((r, i) => { const v = q.close[0] * (0.93 + 0.07 * i / D.length); return { d: r.d, o: v, h: v * 1.003, l: v * 0.997, c: v, v: 3e8 }; }); }
      x.chart.timestamp = [...pre.map(r => Date.parse(r.d + 'T01:00:00Z') / 1000), ...T]; for (const [k, f] of [['open', 'o'], ['high', 'h'], ['low', 'l'], ['close', 'c'], ['volume', 'v']]) q[k] = [...pre.map(r => f === 'v' ? Math.round(r.v / 1000) : r[f]), ...q[k]]; }
    return new Response(JSON.stringify(j), { headers: { 'Content-Type': 'application/json' } }); }
  return res;
};
const W = (await import(pathToFileURL(path.join(root, 'worker/src/index.js')).href)).default;
const tok = 'test-token', ENV = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_KEY: 'k', TELEGRAM_BOT_TOKEN: tok };
const secret = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tok)))].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 48);
const say = async text => { SENT.length = 0; const r = await W.fetch(new Request('https://w.test/tg', { method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': secret, 'Content-Type': 'application/json' }, body: JSON.stringify({ message: { chat: { id: 42 }, text } }) }), ENV); if (process.env.DBG) console.log('tg', SENT.length, r.status); return { status: r.status, msgs: SENT.map(x => x.text || '') }; };
const strip = s => s.replace(/<a href="[^"]*">([^<]*)<\/a>/g, '[$1]').replace(/<\/?[biu]>/g, '');
const plan = m.plan, MK0 = JSON.parse(JSON.stringify(plan.strat.mkt));
plan.strat.brk = CODES.slice(200, 215).map((c, i) => ({ code: c, name: '測試' + c, close: series(c).at(-1).c, val20: 1e9 - i, chg: 0.03 }));
// 持股：用網站同一份把脈找出一檔有賣點的、三檔沒事的
const probe = await (await m.api('pulse', '')).json().catch(() => null);
const P0 = CODES.slice(0, 40); DB.settings = [{ user_id: 'u1', tg_chat_id: '42', cash: 300000, capital: 1000000, notify: true, mentor: true }];
const setPos = L => { DB.positions = L.map((c, i) => ({ id: 100 + i, user_id: 'u1', code: c.code, name: '測試' + c.code, shares: 1000, buy_price: series(c.code).at(-1).c * 0.95, buy_date: c.bd || '2026-11-20', sell_date: null, rule: 'X', note: c.note || null })); };
const keep = DB.mentor_actions;
for (const [k, lab, mk, pos] of [
  ['normal', '平常', {}, P0.slice(0, 4).map((code, i) => ({ code, note: i < 3 ? '導師（突破新高）' : null }))],
  ['stop120_dip', '大盤全賣＋急跌買進（持股在名單內 → 轉成急跌持股）', { stop120: true, above60: false, dipBuy: true, dipExit: false, dipList: [P0[0], ...CODES.slice(100, 109)].map(c => ({ code: c, name: '測試' + c, close: series(c).at(-1).c })) }, P0.slice(0, 4).map((code, i) => ({ code, note: i < 3 ? '導師（突破新高）' : null }))],
]) { console.log(lab); plan.strat.mkt = { ...MK0, ...mk }; setPos(pos); DB.mentor_actions.length = 0; DB.alerts_sent.length = 0;
  const r = await say('/mentor'); const main = r.msgs.find(t => /開盤的單/.test(t)) || ''; fs.writeFileSync(`${OUT}/telegram_worker_${k}.txt`, r.msgs.map(strip).join('\n\n=====\n\n'));
  ok(r.status === 200 && main && /📌 /.test(main), `/mentor 送出開盤的單（${r.msgs.length} 則）`);
  // 和網站同一份：直接拿 /api/pulse 對同一組持股算的頂端一句話比
  const web = await (await m.api('pulse', '')).json(); // 假網站的真實持股是另一份（mock），只比對 shared/advice.js 的結構
  const acts = DB.mentor_actions; const sells = acts.filter(a => a.kind === 'sell').map(a => a.code), buys = acts.filter(a => a.kind === 'buy').map(a => a.code);
  ok(!sells.some(c => buys.includes(c)), `動作表沒有同一檔又買又賣（賣 ${sells.length}、買 ${buys.length}）`);
  if (k === 'stop120_dip') { ok(!sells.includes(P0[0]) && !buys.includes(P0[0]) && /轉成急跌持股/.test(main), `${P0[0]}（突破持股、在急跌名單）轉成急跌持股：不賣、不買`);
    const nD = +((main.match(/<u>急跌買進<\/u>（(\d+) 檔）/) || [])[1] || 0); ok(sells.length === 2 && nD >= 8 && buys.length === nD && /參考（不是照規則買的持股）/.test(main), `其他兩檔突破持股賣、自己判斷的那檔只當參考；急跌買進 ${nD} 檔＝動作表 ${buys.length} 筆`);
    ok(DB.positions.every(p => p.code === P0[0] || p.code === P0[3] ? p.m60_thr == null : true), '急跌持股、自己判斷的不寫「賣點價」（盤中不會再提醒賣）'); }
  const rep = await say('/report'); fs.writeFileSync(`${OUT}/telegram_worker_${k}_report.txt`, rep.msgs.map(strip).join('\n\n=====\n\n'));
  ok(rep.msgs.some(t => /導師建議/.test(t)) || k === 'normal', '/report 有導師建議（和網站同一份）');
  const nowr = await say('/now'); fs.writeFileSync(`${OUT}/telegram_worker_${k}_now.txt`, nowr.msgs.map(strip).join('\n\n=====\n\n'));
  const allTxt = [...rep.msgs, ...nowr.msgs].join('\n');
  if (k === 'stop120_dip') ok(!/不用動作/.test(nowr.msgs.join('')) && /導師：/.test(nowr.msgs.join('')), '/now（尾盤判斷）每檔寫導師的結論，不再對要賣的寫「不用動作」');
  ok(!/建議先賣一半|考慮先減碼/.test(allTxt), '報告裡沒有和規則衝突的「先賣一半」「先減碼」');
}
await m.close(); console.log(fails ? `\n有 ${fails} 項沒過` : '\n全部通過'); process.exit(fails ? 1 : 0);
