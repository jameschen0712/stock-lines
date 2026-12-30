// 買點、持股旁邊的提醒（只是提醒，不改買賣規則）：處置中、內部人大量申報在市場賣股 → web/data/warn.json
//   node tools/warn/build.mjs [--ins 資料夾]（--ins：改讀已下載的內部人申報 ins_sii_202612.gz，不連公開資訊觀測站）
//   研究（2016–2026）：處置中出現的突破買點，賠超過 20% 的約 26%（其他約 8%）；內部人申報在市場賣出、量 ≥ 20 日均量 5% 的，
//     之後 20 個交易日平均比同一天其他股票少 1.6～2.4 個百分點（兩段期間都是）；贈與、信託沒有這個現象，不列。做成買賣規則沒有比較好，所以只提醒。
//   不存申報人姓名，只存代號、日期、張數。某個來源抓不到就沿用上一版還沒過期的，並在 err 註明。
import fs from 'node:fs'; import zlib from 'node:zlib'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), OUT = path.join(ROOT, 'web/data/warn.json'), MINR = 0.05, KEEP = 20;
export const roc = s => { const m = /(\d{2,3})\/(\d\d)\/(\d\d)/.exec(s || ''); return m ? `${+m[1] + 1911}-${m[2]}-${m[3]}` : null; };
const isCode = c => /^[1-9]\d{3}$/.test(c), num = s => { const v = parseFloat(String(s || '').replace(/,/g, '')); return Number.isFinite(v) ? v : 0; };
export function parsePunish(j, kind, today) { const T = (j.tables || [j])[0]; if (!T || !Array.isArray(T.data)) throw new Error('處置股格式不同'); const o = {}, F = T.fields.map(String), ic = F.indexOf('證券代號'), ip = F.findIndex(f => /處置起.*時間/.test(f)); if (ic < 0 || ip < 0) throw new Error('處置股欄位不同');
  for (const r of T.data) { const c = String(r[ic]).trim(); if (!isCode(c)) continue; const p = String(r[ip]).split(/[～~]/), a = roc(p[0]), b = roc(p[1]); if (!a || !b || b < today) continue; if (!o[c] || b > o[c][1]) o[c] = [a, b]; } return o; }
export function parseIns(html) { const L = []; for (const t of html.split(/<tr/i).slice(1)) { const c = [...t.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(m => m[1].replace(/<[^>]+>|&nbsp;/g, '').replace(/\s+/g, ' ').trim()), q = c.findIndex(isCode); if (q < 1 || /^已於/.test(c[0])) continue; /* 已於…申報變更＝被後來的申報取代 */
    const d = roc(c[q - 1]), way = c[q + 4] || '', n = num(c[q + 5]); if (!d || !(n > 0) || /贈與|信託/.test(way) || !/一般交易|盤後|鉅額/.test(way)) continue; L.push({ c: c[q], d, n }); } return L; }
// vol(code)：20 日均量（股）；days：最近的交易日（舊→新）
export function pickIns(L, vol, days) { const from = days[Math.max(0, days.length - KEEP)], o = {}; for (const x of L) { if (x.d < from) continue; const v = vol(x.c); if (!(v > 0) || x.n / v < MINR) continue; const p = o[x.c] || (o[x.c] = [x.d, 0, 0]); if (x.d > p[0]) p[0] = x.d; p[1] += Math.round(x.n / 1000); p[2] += x.n / v; } for (const c in o) o[c][2] = Math.round(o[c][2] * 100); return o; }
// 注意股：最近 30 個交易日被公布的日子（連續 3～5 天、10 天 6 次、30 天 12 次可能被處置）→ {代號:[日期…新→舊]}
export function parseNotice(j, from) { const T = (j.tables || [j])[0]; if (!T || !Array.isArray(T.data)) throw new Error('注意股格式不同'); const F = (T.fields || []).map(String), ic = F.indexOf('證券代號'), id = F.findIndex(f => /^(日期|公告日期)$/.test(f)); if (ic < 0 || id < 0) { if (!T.data.length) return {}; throw new Error('注意股欄位不同'); } const o = {};
  for (const r of T.data) { const c = String(r[ic]).trim(), d = roc(String(r[id]).replace(/\./g, '/')); if (!isCode(c) || !d || d < from) continue; const L = o[c] || (o[c] = []); if (!L.includes(d)) L.push(d); } for (const c in o) o[c].sort().reverse(); return o; }
// 名單上出現過的日子＝交易日（每個交易日都有人被列，含權證；不會把颱風假、國定假日算進去）
export function noticeDays(j) { const T = (j.tables || [j])[0], id = (T.fields || []).findIndex(f => /^(日期|公告日期)$/.test(f)); return id < 0 ? [] : [...new Set(T.data.map(r => roc(String(r[id]).replace(/\./g, '/'))).filter(Boolean))].sort(); }
// 交易所公布的「累計次數可能達處置標準」名單 → {代號: '12/28～12/29 連續二次'}
export function parseNear(j) { const T = (j.tables || [j])[0]; if (!T || !Array.isArray(T.data)) throw new Error('可能處置名單格式不同'); const o = {}; for (const r of T.data) { const c = String(r[1]).trim(); if (isCode(c)) o[c] = String(r[3]).replace(/<[^>]+>/g, ' ').replace(/\d+年0?(\d+)月0?(\d+)日/g, '$1/$2').replace(/至/g, '～').replace(/\s+/g, ' ').trim().slice(0, 60); } return o; }
const sl = t => new Promise(r => setTimeout(r, t)), UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36' };
async function get(u, body) { let e; for (let k = 0; k < 6; k++) { try { const r = await fetch(u, { method: body ? 'POST' : 'GET', headers: body ? { ...UA, 'Content-Type': 'application/x-www-form-urlencoded' } : UA, body, signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error('HTTP ' + r.status); const t = await r.text(); await sl(2500); return t; } catch (x) { e = x; await sl(5000); } } throw e; }
async function main() { const now = new Date(Date.now() + 8 * 3600e3), today = now.toISOString().slice(0, 10), y = +today.slice(0, 4), old = (() => { try { return JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) { return null; } })(), err = [];
  const cal = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/hist/r/_ix.json'), 'utf8')).d.map(x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; }); const vc = {};
  // 交易日：_ix.json 每月才更新，後面的用平日補（只拿來算「最近 20 個交易日」，假日多算一兩天沒關係）
  for (let t = Date.parse(cal.at(-1)) + 864e5; t <= Date.parse(today); t += 864e5) if (new Date(t).getUTCDay() % 6) cal.push(new Date(t).toISOString().slice(0, 10));
  const vol = c => { if (c in vc) return vc[c]; let v = 0; try { const j = JSON.parse(fs.readFileSync(path.join(ROOT, `web/hist/r/${c}.json`), 'utf8')), a = j.v.slice(-20); v = a.length >= 10 ? a.reduce((s, x) => s + x, 0) / a.length : 0; } catch (e) { } return vc[c] = v; };
  let pun = null, ins = null; const s = new Date(Date.parse(today) - 60 * 864e5).toISOString().slice(0, 10), s8 = x => x.replace(/-/g, '');
  try { const a = parsePunish(JSON.parse(await get(`https://www.twse.com.tw/rwd/zh/announcement/punish?startDate=${s8(s)}&endDate=${s8(today)}&response=json`)), 'twse', today), b = parsePunish(JSON.parse(await get(`https://www.tpex.org.tw/www/zh-tw/bulletin/disposal?startDate=${s.replace(/-/g, '/')}&endDate=${today.replace(/-/g, '/')}&response=json`)), 'tpex', today); pun = { ...a, ...b }; } catch (e) { err.push('處置股：' + e.message); }
  let att = null, near = null; const sl8 = x => x.replace(/-/g, '/');
  let attd = null; const s50 = cal[Math.max(0, cal.length - 34)];
  try { const A = JSON.parse(await get(`https://www.twse.com.tw/rwd/zh/announcement/notice?querytype=1&stockNo=&selectType=&startDate=${s8(s50)}&endDate=${s8(today)}&sortKind=STKNO&response=json`)), B = JSON.parse(await get(`https://www.tpex.org.tw/www/zh-tw/bulletin/attention?startDate=${sl8(s50)}&endDate=${sl8(today)}&response=json`)); attd = [...new Set([...noticeDays(A), ...noticeDays(B)])].sort().slice(-30); if (attd.length < 20) throw new Error('只有 ' + attd.length + ' 天'); att = { ...parseNotice(A, attd[0]), ...parseNotice(B, attd[0]) };
    near = { ...parseNear(JSON.parse(await get('https://www.twse.com.tw/rwd/zh/announcement/notetrans?response=json'))), ...parseNear(JSON.parse(await get('https://www.tpex.org.tw/www/zh-tw/bulletin/warning?response=json'))) }; } catch (e) { console.error('注意股：' + e.message); }
  if (!att && old) { att = old.att; near = old.near; attd = old.attd; }
  try { const L = [], ms = [today, new Date(Date.UTC(y, +today.slice(5, 7) - 2, 1)).toISOString().slice(0, 10)], dir = process.argv.includes('--ins') ? process.argv[process.argv.indexOf('--ins') + 1] : null; let n = 0;
    for (const m of ms) for (const k of ['sii', 'otc']) { const h = dir ? zlib.gunzipSync(fs.readFileSync(path.join(dir, `ins_${k}_${s8(m).slice(0, 6)}.gz`))).toString() : await get('https://mopsov.twse.com.tw/mops/web/ajax_t56sb21', `encodeURIComponent=1&firstin=true&off=1&run=&step=1&TYPEK=${k}&year=${+m.slice(0, 4) - 1911}&smonth=${m.slice(5, 7)}&emonth=${m.slice(5, 7)}&sstep=1`); if (/申報日期/.test(h)) n++; L.push(...parseIns(h)); }
    if (n < 2) throw new Error('回應裡沒有申報表格'); ins = pickIns(L, vol, cal); } catch (e) { err.push('內部人：' + e.message); }
  if (!pun && old) pun = Object.fromEntries(Object.entries(old.pun || {}).filter(([, v]) => v[1] >= today)); if (!ins && old) ins = Object.fromEntries(Object.entries(old.ins || {}).filter(([, v]) => v[0] >= cal[Math.max(0, cal.length - KEEP)]));
  if (err.length === 2) { console.error(err.join('｜')); process.exit(1); }
  fs.writeFileSync(OUT, JSON.stringify({ v: 1, d: today, at: now.toISOString().slice(0, 16), pun: pun || {}, ins: ins || {}, ...(att ? { att, near: near || {}, attd } : {}), err })); console.log(today, '處置中', Object.keys(pun || {}).length, '檔｜內部人大量申報賣股', Object.keys(ins || {}).length, '檔', err.join('｜')); }
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e); process.exit(1); });
