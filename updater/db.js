// 寫入 Supabase（PostgREST）。需要環境變數 SUPABASE_URL 與 SUPABASE_SERVICE_KEY（放在 GitHub Secrets，不要放進網頁）
const URL_ = process.env.SUPABASE_URL, KEY = process.env.SUPABASE_SERVICE_KEY;
if (!URL_ || !KEY) { console.error('缺少 SUPABASE_URL 或 SUPABASE_SERVICE_KEY'); process.exit(1); }
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };

async function upsert(table, rows, onConflict) {
  for (let i = 0; i < rows.length; i += 1000) {
    const part = rows.slice(i, i + 1000);
    const r = await fetch(`${URL_}/rest/v1/${table}?on_conflict=${onConflict}`, { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(part) });
    if (!r.ok) throw new Error(`${table} upsert ${r.status}: ${await r.text()}`);
  }
}
async function select(path) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { headers: H });
  if (!r.ok) throw new Error(`select ${path} ${r.status}: ${await r.text()}`);
  return r.json();
}
async function saveDay(x) {
  // 名稱以最新一天為準；同一代號只留一筆
  const st = Object.values(Object.fromEntries(x.stocks.map(s => [s.code, s])));
  await upsert('stocks', st, 'code');
  await upsert('prices', x.prices, 'code,d');
  if (x.index && x.index.c > 0) await upsert('index_daily', [x.index], 'd');
}
async function del(path) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { method: 'DELETE', headers: { ...H, Prefer: 'return=minimal' } });
  if (!r.ok) throw new Error(`delete ${path} ${r.status}: ${await r.text()}`);
}
module.exports = { upsert, select, saveDay, del };
