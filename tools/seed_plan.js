// 一次性：把研究資料算好的計畫寫進 daily_plan（資料庫歷史還在回補時，讓網站先有資料可用）
// 用法：node tools/seed_plan.js tools/seed/plan_2026-12-10.json（GitHub Actions「寫入預先算好的計畫」）
const fs = require('fs'); const db = require('../updater/db');
(async () => {
  const plan = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const have = await db.select(`daily_plan?select=d&d=eq.${plan.d}`);
  if (have.length && !process.argv.includes('--force')) { console.log(plan.d, '已有計畫，不覆蓋'); return; }
  await db.upsert('daily_plan', [{ d: plan.d, data: { ...plan, seeded: 'research-panel' } }], 'd');
  console.log('寫入', plan.d, '買', plan.buys.length, '預備', plan.watch.length, '狀態', Object.keys(plan.state || {}).length);
})().catch(e => { console.error(e.message); process.exit(1); });
