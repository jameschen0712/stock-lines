// 自動更新的檢查：新抓的一期和前一期、和舊檔比，沒過就不覆蓋。每個函式回傳 { bad:[原因], info:[說明], early }（純函式）
//   early＝只是還沒報齊（之後的排程日會再試），不算程式或網站出錯
import { prevYM } from './plan.mjs';
const N = (rows, f) => rows.filter(f).length, pc = v => (v * 100).toFixed(1) + '%';
const has = v => v != null && v !== '';
const uniq = (rows, key) => new Set(rows.map(key)).size === rows.length;

// 其他期別一列都不能少、內容不能變
function others(oldR, newR, isTarget, key, bad) {
  const m = new Map(newR.filter(r => !isTarget(r)).map(r => [key(r), JSON.stringify(r)])); let lost = 0, diff = 0;
  for (const r of oldR) if (!isTarget(r)) { const s = m.get(key(r)); if (s == null) lost++; else if (s !== JSON.stringify(r)) diff++; }
  if (lost || diff) bad.push(`這次沒有要動的期別變了：少 ${lost} 列、不同 ${diff} 列`);
}
export function revenue(oldR, newR, ym, prevR, failed = []) {
  const bad = [], info = []; let early = false; const pm = prevYM(ym), T = newR.filter(r => r.ym === ym), P = prevR.filter(r => r.ym === pm);
  if (failed.length) bad.push('抓取失敗：' + failed.join('、'));
  others(oldR, newR, r => r.ym === ym, r => r.code + r.ym, bad);
  if (!uniq(T, r => r.code)) bad.push('同一家公司重複');
  for (const [mk, nm] of [['L', '上市'], ['O', '上櫃']]) { const n = N(T, r => r.mkt === mk && has(r.rev)), p = N(P, r => r.mkt === mk && has(r.rev)); info.push(`${nm} ${n} 檔（上個月 ${p}）`);
    if (!p) bad.push(`沒有上個月（${pm}）的${nm}資料可以比`); else if (n < p * 0.95) { bad.push(`${nm}只有 ${n} 檔，不到上個月 ${p} 檔的 95%`); if (n) early = true; } }
  const M = new Map(P.map(r => [r.code, r.rev])); let c = 0, ok = 0;
  for (const r of T) { const v = M.get(r.code); if (v == null || r.rev_pm == null) continue; c++; if (Math.abs(v - r.rev_pm) <= Math.max(1, Math.abs(v) * 0.001)) ok++; }
  info.push(`表內「上月營收」和我們上個月存的一致 ${ok}/${c}`); if (!c || ok / c < 0.9) { bad.push('「上月營收」和上個月的資料對不起來（可能抓錯月份或單位）'); early = false; }
  return { bad, info, early };
}
export function valuation(oldR, newR, ym, prevR, failed = []) {
  const bad = [], info = [], pm = prevYM(ym), inM = m => r => r.d.slice(0, 7) === m, T = newR.filter(inM(ym)), P = prevR.filter(inM(pm));
  if (failed.length) bad.push('抓取失敗：' + failed.join('、'));
  others(oldR, newR, inM(ym), r => r.d + r.code, bad);
  if (!uniq(T, r => r.d + r.code)) bad.push('同一檔重複');
  const ds = {};
  for (const [mk, nm] of [['L', '上市'], ['O', '上櫃']]) { const a = T.filter(r => r.mkt === mk), b = P.filter(r => r.mkt === mk), days = [...new Set(a.map(r => r.d))]; ds[mk] = days.join();
    info.push(`${nm} ${days.join('、') || '沒有'} ${a.length} 檔（上個月底 ${b.length}）`);
    if (days.length !== 1) { bad.push(`${nm}這個月應該剛好一天，實際 ${days.length} 天`); continue; }
    if (+days[0].slice(8) < 17) bad.push(`${nm}日期 ${days[0]} 不像月底`); // 春節最早的封關日大約在 17 日之後
    if (!b.length) bad.push(`沒有上個月（${pm}）的${nm}資料可以比`); else if (a.length < b.length * 0.95) bad.push(`${nm}只有 ${a.length} 檔，不到上個月的 95%`);
    for (const k of ['pe', 'pb']) { const x = N(a, r => has(r[k])) / a.length, y = b.length ? N(b, r => has(r[k])) / b.length : 0; if (x < y - 0.1) bad.push(`${nm} ${k} 有值的比例 ${pc(x)}，上個月 ${pc(y)}`); } }
  if (ds.L !== ds.O) bad.push(`上市和上櫃的月底日期不同：${ds.L}／${ds.O}`);
  return { bad, info };
}
export function financials(oldR, newR, key, prevR, failed = []) {
  const [y, q] = key.split('Q'), bad = [], info = []; let early = false, base = true;
  const inQ = r => String(r.y) === y && String(r.q) === q, T = newR.filter(inQ), O = oldR.filter(inQ);
  if (failed.length) bad.push('抓取失敗：' + failed.join('、'));
  others(oldR, newR, inQ, r => r.code + r.q, bad);
  if (!uniq(T, r => r.code)) bad.push('同一家公司重複');
  if (T.length < O.length) bad.push(`比舊檔少：${O.length} → ${T.length}`);
  for (const [mk, nm] of [['L', '上市'], ['O', '上櫃']]) { const n = N(T, r => r.mkt === mk), p = N(prevR, r => r.mkt === mk); info.push(`${nm} ${n} 家（上一季 ${p}）`);
    if (!p) bad.push(`沒有上一季的${nm}資料可以比`); else if (n < p * 0.85) { bad.push(`${nm}只有 ${n} 家，不到上一季 ${p} 家的 85%`); if (n) early = true; } }
  for (const k of ['eps', 'net', 'assets', 'liab', 'equity']) { const x = N(T, r => has(r[k])) / (T.length || 1), z = N(prevR, r => has(r[k])) / (prevR.length || 1); if (x < z - 0.05) { bad.push(`${k} 有值的比例 ${pc(x)}，上一季 ${pc(z)}`); base = false; } }
  return { bad, info, early: early && base && !failed.length };
}
export function dividends(oldR, newR, y, since, today, failed = []) {
  const bad = [], info = [], w = r => r.exd.slice(0, 7) >= since;
  if (failed.length) bad.push('抓取失敗：' + failed.slice(0, 5).join('、') + (failed.length > 5 ? `…共 ${failed.length} 項` : ''));
  others(oldR, newR, w, r => r.code + r.exd, bad);
  if (!uniq(newR, r => r.code + r.exd)) bad.push('同一檔同一天重複');
  const a = newR.filter(w), b = oldR.filter(w); info.push(`${since} 起 ${a.length} 筆（原本 ${b.length}），整年 ${newR.length} 筆`);
  if (a.length < b.length * 0.95) bad.push(`${since} 起只有 ${a.length} 筆，比原本 ${b.length} 筆少`);
  const out = a.filter(r => r.exd.slice(0, 4) !== y || r.exd >= today); if (out.length) bad.push(`${out.length} 筆日期不在 ${y} 年或在今天以後`);
  const nc = N(a, r => !has(r.cash)); if (nc > Math.max(2, a.length * 0.02)) bad.push(`現金股利不明 ${nc} 筆`); else info.push(`現金股利不明 ${nc} 筆`);
  return { bad, info };
}
// 產業鏈：和上一版比（解析本身的檢查在 tools/groups/check.mjs）
export function groups(oldB, newB, oldC, newC, fail = []) {
  const bad = [], info = [], cos = b => Object.keys(b.by).length, tags = b => Object.values(b.by).reduce((s, x) => s + x.g.length, 0);
  for (const [nm, o, n, r] of [['產業鏈', oldC.chains.length, newC.chains.length, 0.95], ['公司', cos(oldB), cos(newB), 0.95], ['標籤', tags(oldB), tags(newB), 0.9]]) { info.push(`${nm} ${o} → ${n}`); if (n < o * r) bad.push(`${nm}從 ${o} 掉到 ${n}（低於 ${r * 100}%）`); }
  if (fail.length > 3) bad.push(`${fail.length} 條產業鏈抓不到：${fail.slice(0, 5).join('、')}`); else if (fail.length) info.push(`${fail.length} 條沒抓到、沿用上次的頁面：${fail.join('、')}`);
  return { bad, info };
}
