// 收盤更新後產生明天的操作計畫，寫入 Supabase daily_plan。
// 用法：node updater/signals.js（需要 SUPABASE_URL、SUPABASE_SERVICE_KEY）
const db = require('./db'); const { buildPlan } = require('./plan'); const adjctx = require('./adjctx');
const DAYS = 260; // 年線（240 日）交叉要用到
async function selectAll(path) { const out = []; for (let off = 0; ; off += 1000) { const r = await db.select(`${path}&offset=${off}&limit=1000`); out.push(...r); if (r.length < 1000) break; } return out; }
async function makePlan() {
  const index = (await db.select(`index_daily?select=d,c&order=d.desc&limit=${DAYS}`)).reverse().map(r => ({ d: r.d, c: +r.c }));
  if (index.length < 160) throw new Error('加權指數資料不足 160 天，先跑回補');
  const from = index[0].d;
  const stocks = (await selectAll('stocks?select=code,name,market&market=in.(TWSE,TPEx)&order=code')).filter(s => /^[1-9]\d{3}$/.test(s.code));
  try { const ind = await require('./industry').industry(); stocks.forEach(s => { s.ind = ind[s.code] || null; }); console.log('產業別', Object.keys(ind).length, '檔'); } catch (e) { console.log('產業別失敗：', e.message); }
  const rows = {}; const want = new Set(stocks.map(s => s.code)); const days = new Set(index.map(r => r.d)); const off = {}; // off：不在加權指數交易日清單裡的日線（極少），只給「買點已過」名單接回去用，才和 K 線圖讀到的日線一樣
  // 一次抓一段代號，避免單一查詢太大
  for (let i = 0; i < stocks.length; i += 40) {
    const codes = stocks.slice(i, i + 40).map(s => s.code).join(',');
    const part = await selectAll(`prices?select=code,d,o,h,l,c,v,ref&code=in.(${codes})&d=gte.${from}&order=code,d`);
    for (const r of part) { if (!want.has(r.code)) continue; if (!days.has(r.d)) { (off[r.code] = off[r.code] || []).push(r); continue; } (rows[r.code] = rows[r.code] || []).push({ d: r.d, o: +r.o, h: +r.h, l: +r.l, c: +r.c, v: +r.v, ref: r.ref == null ? null : +r.ref, x: r.ref == null }); }
  }
  // 0050（大盤急跌時用空手的錢買大盤）：也讀進來給模擬持股和導師用
  try { const E = await selectAll(`prices?select=code,d,o,h,l,c,v,ref&code=eq.0050&d=gte.${from}&order=d`); const L = E.filter(r => days.has(r.d)).map(r => ({ d: r.d, o: +r.o, h: +r.h, l: +r.l, c: +r.c, v: +r.v, ref: r.ref == null ? null : +r.ref }));
    if (L.length) rows['0050'] = L; console.log('0050', L.length, '天'); } catch (e) { console.log('0050 讀取失敗：', e.message); }
  for (const k in rows) if (rows[k].length) rows[k][0].x = false;
  // 籌碼：最近 5 個交易日的三大法人買賣超（張）
  // 雷達用：最近 25 個交易日每天的籌碼（外資、投信、自營、融資、融券），掛在 stocks 上
  // 外資持股比 13 週變化（買點分數用，見 updater/score3.js）；抓不到就當資料不足
  let foreign = null; try { foreign = await require('./score3').foreign13(index.map(r => r.d), require('./sources').getJSON); } catch (e) { console.log('外資持股讀取失敗：', e.message); }
  try { const d25 = index.slice(-25).map(r => r.d); const pos = new Map(d25.map((d, i) => [d, i])); const byCode = new Map(stocks.map(s => [s.code, s]));
    const CH = await selectAll(`chips?select=code,d,fi,it,dl,mb,sb&d=gte.${d25[0]}&order=code,d`);
    for (const r of CH) { const st = byCode.get(r.code), k = pos.get(r.d); if (!st || k == null) continue; st.ch = st.ch || Array.from({ length: d25.length }, () => null); st.ch[k] = [+r.fi || 0, +r.it || 0, +r.dl || 0, r.mb == null ? null : +r.mb, r.sb == null ? null : +r.sb]; }
  } catch (e) { console.log('雷達籌碼讀取失敗：', e.message); }
  const chips = {}; try { const d5 = index.slice(-5).map(r => r.d), last = d5.at(-1);
    const C = await selectAll(`chips?select=code,d,fi,it,dl&d=gte.${d5[0]}&order=code`);
    for (const r of C) { const x = chips[r.code] = chips[r.code] || [0, 0, 0, 0, 0, 0]; const v = [+r.fi || 0, +r.it || 0, +r.dl || 0]; for (let k = 0; k < 3; k++) { x[k + 3] += v[k]; if (r.d === last) x[k] = v[k]; } } } catch (e) { console.log('籌碼讀取失敗：', e.message); }
  // K 線還原（比例還原）：日曆＝靜態檔＋資料庫全部的加權指數交易日；外部事件表＝web/hist/ev（和網站 /api/lines 相同）
  const allDays = (await selectAll('index_daily?select=d&order=d')).map(r => r.d); const adjOpt = adjctx.make(allDays); const MK = Object.fromEntries(stocks.map(s => [s.code, s.market]));
  const plan = buildPlan(stocks, rows, index, chips, adjOpt);
  // 雷達「買點已過、現價離買進價近」：照 K 線圖的買賣點規則，到今天為止買點之後、賣點之前的股票（要完整歷史才對得上，見 updater/brkheld.js）
  try { const win = {}; for (const r of plan.scan || []) { const c = r[0]; win[c] = off[c] ? rows[c].concat(off[c]).sort((a, b) => a.d < b.d ? -1 : 1) : rows[c]; }
    const loadOlder = async codes => { const o = {}; for (const r of await selectAll(`prices?select=code,d,o,h,l,c,v,ref&code=in.(${codes.join(',')})&d=lt.${from}&order=code,d`)) (o[r.code] = o[r.code] || []).push(r); return o; };
    const H = await require('./brkheld').build({ plan, win, loadOlder, adjOpt, index, foreign }); const S3 = H.s3 || {}; delete H.s3; const fresh = H.fresh || []; delete H.fresh; const HOLD = H.hold || null; delete H.hold; /* 完整的「還在持有期間」名單（另一份，brkHeld 不變） */ const ST = H.stars || {}; delete H.stars; plan.scarry = { d: plan.d, v: 1, c: H.carry || {} }; delete H.carry; /* 盤中即時星星的 carry（只給伺服器 /api/livescan 用，見 shared/livestar.js） */ let nStar = 0; for (const r of plan.scan || []) { const v = ST[r[0]]; r[27] = Number.isInteger(v) ? v : null; if (r[27] != null) nStar++; } /* scan 第 27 欄：多空星星（見 updater/brkheld.js 的 starsOf） */ if (plan.strat && plan.strat.near) { plan.strat.near.brkHeld = H; plan.strat.near.brkNew = { d: plan.d, list: fresh }; if (HOLD) plan.strat.near.brkHold = HOLD; if (Object.keys(S3).length) plan.strat.near.s3 = { d: plan.d, v: 1, c: S3 }; /* 買點分數，只當參考（見 updater/score3.js） */ } // brkNew：今天收盤才出現的新買點（「明天開盤的單」用，見 shared/order.js）
    console.log('買點已過、還沒賣（離買進價 12% 內）', H.list.length, '檔｜補讀完整歷史', H.full, '檔（更早日線', H.olderRows, '列；買點狀態機', H.checked, '檔）｜多空星星', nStar, '檔｜今天的新買點', fresh.length, '檔｜還在持有期間（全部）', HOLD ? HOLD.list.length : 0, '檔'); } catch (e) { console.log('買點已過名單計算失敗：', e.message); }
  // 策略模擬持股：接續前一個交易日的計畫
  try { const prev = (await db.select(`daily_plan?select=d,data->port&d=lt.${plan.d}&order=d.desc&limit=1`))[0];
    plan.port = require('./portfolio').step(prev ? { d: prev.d, port: prev.port } : null, plan, rows, index, code => adjOpt(code, MK[code]));
    if (plan.strat && plan.strat.tri) delete plan.strat.tri.rk; /* 全部股票的名次只有算賣點用得到，不存進資料庫 */ } catch (e) { console.log('模擬持股計算失敗：', e.message); }
  return { plan, rows };
}
async function run() {
  const { plan, rows } = await makePlan();
  await db.upsert('daily_plan', [{ d: plan.d, data: plan }], 'd');
  try { console.log(require('./replay').appendDay(plan, rows)); } catch (e) { console.log('歷史練習資料沒更新：', e.message); }
  console.log('操作計畫', plan.d, '明天開盤買', plan.buys.length, '檔', plan.buys.map(b => b.rule + b.code).join(' '), '｜盤中預備', plan.watch.length, '檔｜恐慌計數', plan.market.panicCount);
}
module.exports = { run, makePlan };
if (require.main === module) run().catch(e => { console.error(e); process.exit(1); });
