// 加權指數的開高低收＋成交金額（證交所 MI_5MINS_HIST 每月一張、FMTQIK 每月一張），寫進 index_daily 的 o,h,l,c,v
// 用法：node updater/indexohlc.js 2023-01  → 從那個月補到這個月（每月 2 次請求，很快）
const db = require('./db');
const UA = { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } };
const num = x => { const v = parseFloat(String(x ?? '').replace(/,/g, '')); return Number.isFinite(v) ? v : NaN; };
const ad = s => { const [y, m, d] = String(s).trim().split('/'); return `${+y + 1911}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`; }; // 民國 → 西元
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(url) { for (let k = 0; k < 3; k++) { try { const r = await fetch(url, { ...UA, signal: AbortSignal.timeout(20000) }); return await r.json(); } catch (e) { await sleep(4000 * (k + 1)); } } return null; }
async function month(ym) {
  const q = ym.replace('-', '') + '01';
  const a = await get(`https://www.twse.com.tw/rwd/zh/indicesReport/MI_5MINS_HIST?date=${q}&response=json`); await sleep(2500);
  const b = await get(`https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK?date=${q}&response=json`); await sleep(2500);
  const V = {}; for (const r of (b && b.data) || []) V[ad(r[0])] = Math.round(num(r[2]) / 1e6); // 成交金額（百萬元）
  const rows = []; for (const r of (a && a.data) || []) { const d = ad(r[0]); const o = num(r[1]), h = num(r[2]), l = num(r[3]), c = num(r[4]); if (c > 0) rows.push({ d, o, h, l, c, v: V[d] ?? null }); }
  if (rows.length) await db.upsert('index_daily', rows, 'd');
  return rows.length;
}
async function run(from) {
  const now = new Date(Date.now() + 8 * 3600e3); const end = now.toISOString().slice(0, 7);
  let [y, m] = (from || end).split('-').map(Number); let n = 0;
  while (`${y}-${String(m).padStart(2, '0')}` <= end) { const ym = `${y}-${String(m).padStart(2, '0')}`; const k = await month(ym); n += k; console.log('加權指數', ym, k, '天'); m++; if (m > 12) { m = 1; y++; } }
  return n;
}
module.exports = { run };
if (require.main === module) run(process.argv[2]).catch(e => { console.error(e); process.exit(1); });
