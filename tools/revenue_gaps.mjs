// 月營收中間缺月：分類＋補抓（15 檔那份清單，data/revenue/check.txt「每檔中間缺月」）
//   node tools/revenue_gaps.mjs list                  只列出分類，不連網
//   node tools/revenue_gaps.mjs fetch [--raw 資料夾]   真的漏掉的去官方補抓（只在 GitHub Actions 跑：.github/workflows/revenue-gaps.yml）
// 分類依據（都在資料裡，不靠記憶）：缺月結束後第一筆的「上月營收」
//   ＝0（官方也沒有上個月的數字）→ 合理：那段期間沒有申報（停止公開發行、還沒上市櫃…），不用補
//   ＞0（官方有上個月的數字）    → 真的漏：公司有申報，是彙總表沒列到這家
// 補抓順序：①同一份彙總表的 HTML（本國、外國頁）②同一份的 CSV 下載 ③單一公司月營收查詢 t05st10_ifrs
//   從後面的月份往前補；要和下個月表內的「上月營收」、累計（或隔年表內的「去年當月營收」）對得上才寫入，對不上就只報告不寫。原始回應存 --raw 供查。
//   補進 YYYY.csv 的列 note 前面加「［補］」。之後若手動整年重抓（revenue.yml），這幾列會被蓋掉，再跑一次這支就好。
import fs from 'node:fs';
import path from 'node:path';
import { HOSTS, MKTS, htmlURL, csvReq, decode, parseHTML, parseCSV, isBlocked, pubDate, toCSV, fromCSV, strip, int, pct } from './revenue_lib.mjs';
import { prevYM } from './auto/plan.mjs';

export function loadAll(dir) { const R = new Map(); for (const f of fs.readdirSync(dir).filter(f => /^\d{4}\.csv$/.test(f)).sort()) for (const r of fromCSV(fs.readFileSync(path.join(dir, f), 'utf8'))) { if (!R.has(r.code)) R.set(r.code, new Map()); R.get(r.code).set(r.ym, r); } return R; }
// → [{ code, from, to, months, real, before, after }]
export function gaps(R) {
  const out = [];
  for (const [code, M] of R) { const k = [...M.keys()].sort(); let run = [];
    for (let ym = k[0]; ym <= k.at(-1); ym = prevYM(ym, -1)) { if (!M.has(ym)) { run.push(ym); continue; }
      if (run.length) { const after = M.get(ym); out.push({ code, from: run[0], to: run.at(-1), months: run, real: after.rev_pm > 0, before: M.get(prevYM(run[0])), after }); run = []; } } }
  return out.sort((a, b) => (a.code < b.code ? -1 : 1));
}
// 單一公司月營收頁：依列名找數字（本月、去年同期、本年累計、去年累計、兩個增減百分比、備註）
export function parseSingle(html) {
  const o = {}; const pcts = [];
  for (const m of String(html).matchAll(/<tr[\s>][\s\S]*?(?=<tr[\s>]|<\/table>|$)/gi)) { const c = [...m[0].matchAll(/<t([hd])\b[^>]*>([\s\S]*?)(?=<\/?t[hd]\b|<\/tr>|$)/gi)].map(x => strip(x[2])); if (c.length < 2) continue;
    const n = c[0].replace(/\s/g, ''), v = c[1];
    if (n === '本月') o.rev = int(v); else if (n === '去年同期') o.rev_ly = int(v); else if (n === '本年累計') o.cum = int(v); else if (n === '去年累計') o.cum_ly = int(v); else if (/^增減百分比/.test(n)) pcts.push(pct(v)); else if (/^備註/.test(n)) o.note = v === '-' ? '' : v; }
  if (o.rev == null) return null; o.yoy = pcts[0] ?? ''; o.cum_yoy = pcts[1] ?? ''; return o;
}
// 和前後月、隔年同月對帳 → 錯誤原因（空字串＝通過；至少要有一項對得上）
export function reconcile(x, ym, prev, next, nextY) {
  const near = (a, b) => Math.abs(a - b) <= Math.max(2, Math.abs(b) * 0.001); let hit = 0;
  if (next && next.rev_pm > 0) { if (!near(x.rev, next.rev_pm)) return `本月 ${x.rev} ≠ 下個月表內的上月營收 ${next.rev_pm}`; hit++; }
  if (x.cum != null && !ym.endsWith('-12') && next && next.cum != null) { if (!near(x.cum + next.rev, next.cum)) return `累計 ${x.cum}＋下個月 ${next.rev} ≠ 下個月累計 ${next.cum}`; hit++; }
  // 上個月累計、隔年表內的「去年當月營收」都可能事後重編（例 5475 2022-07 累計）：對得上才算數，對不上不判錯
  if (x.cum != null && prev && prev.cum != null && !ym.endsWith('-01') && near(prev.cum + x.rev, x.cum)) hit++;
  if (nextY && nextY.rev_ly > 0 && near(x.rev, nextY.rev_ly)) hit++;
  return hit ? '' : '前後月和隔年同月都沒有數字可以對';
}
export function report(R, names = {}) {
  const G = gaps(R), nm = c => c + (names[c] || ''), s = g => `${nm(g.code)} ${g.from}${g.months.length > 1 ? `～${g.to}` : ''}（${g.months.length} 個月）`;
  const real = G.filter(g => g.real), fine = G.filter(g => !g.real), n = a => a.reduce((t, g) => t + g.months.length, 0);
  return { G, real, text: `中間缺月 ${new Set(G.map(g => g.code)).size} 檔、${n(G)} 個月\n合理（缺月後第一筆官方「上月營收」＝0，那段沒有申報）${fine.length} 段、${n(fine)} 個月：\n${fine.map(g => '  ' + s(g)).join('\n')}\n真的漏掉（官方有上月營收）${real.length} 段、${n(real)} 個月：\n${real.map(g => `  ${s(g)}：下個月表內的上月營收 ${g.after.rev_pm} 千元`).join('\n')}` };
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const DIR = 'data/revenue', mode = process.argv[2] || 'list', ri = process.argv.indexOf('--raw'), RAW = ri > 0 ? process.argv[ri + 1] : 'gaps-raw';
  const names = {}; for (const f of fs.readdirSync(DIR).filter(f => /status\.json$/.test(f)).sort()) for (const [c, x] of Object.entries(JSON.parse(fs.readFileSync(path.join(DIR, f))).names || {})) names[c] = x.name;
  const R = loadAll(DIR), { real, text } = report(R, names); console.log(text); if (mode === 'list') process.exit(0);
  const lines = [text, '', '== 補抓結果'], GAP = +process.env.REV_GAP_MS || 5000, sleep = ms => new Promise(r => setTimeout(r, ms)), cache = new Map(); fs.mkdirSync(RAW, { recursive: true });
  const hit = async (url, body) => { const key = url + (body || ''); if (cache.has(key)) return cache.get(key); let t = '';
    for (let a = 1; a <= 3; a++) { await sleep(GAP + Math.random() * 2000); try { const r = await fetch(url, { method: body ? 'POST' : 'GET', body, signal: AbortSignal.timeout(60000), headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36', ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) } });
      const x = decode(new Uint8Array(await r.arrayBuffer())); if (r.status === 200 && !isBlocked(x)) { t = x; break; } console.log(`  ${url} 第 ${a} 次：${r.status === 200 ? '被擋' : 'HTTP ' + r.status}`); await sleep(isBlocked(x) ? 90000 * a : 10000 * a); } catch (e) { console.log(`  ${url} 第 ${a} 次：${e.message}`); await sleep(10000 * a); } }
    cache.set(key, t); return t; };
  let ok = 0, no = 0; const touched = new Set(), host = HOSTS[0], base = /^https?:/.test(host) ? host : 'https://' + host;
  for (const g of real) for (const ym of [...g.months].reverse()) {
    const [y, m] = ym.split('-').map(Number), roc = y - 1911, mkt = g.after.mkt, M = R.get(g.code), next = M.get(prevYM(ym, -1)), prev = M.get(prevYM(ym)), tried = []; let got = null;
    const save = (k, t) => fs.writeFileSync(path.join(RAW, `${g.code}_${ym}_${k}.html`), t || '');
    const srcs = []; for (const mk of Object.keys(MKTS).sort(a => (MKTS[a] === mkt ? -1 : 1))) { for (const kind of [0, 1]) srcs.push([`彙總表 ${mk}_${kind}`, htmlURL(host, mk, roc, m, kind), null, t => parseHTML(t).rows.find(r => r.code === g.code), true]); const q = csvReq(host, mk, roc, m); srcs.push([`CSV ${mk}`, q.url, q.body, t => parseCSV(t).rows.find(r => r.code === g.code), true]); }
    srcs.push(['單一公司', `${base}/mops/web/ajax_t05st10_ifrs`, `encodeURIComponent=1&step=1&firstin=1&off=1&queryName=co_id&inpuType=co_id&TYPEK=all&isnew=false&co_id=${g.code}&year=${roc}&month=${String(m).padStart(2, '0')}`, parseSingle, false]);
    for (const [nm, url, body, parse, bulk] of srcs) { const t = await hit(url, body), x = t ? parse(t) : null;
      if (!x || x.rev == null) { if (t && (!bulk || new RegExp(`(^|\\D)${g.code}(\\D|$)`).test(t))) save(nm.replace(/\s/g, '_'), t); tried.push(`${nm}：${!t ? '抓不到' : bulk && new RegExp(`(^|\\D)${g.code}(\\D|$)`).test(t) ? '頁面有這個代號但解析不到（解析要修，原始頁已存）' : '沒有這家'}`); continue; }
      const why = reconcile(x, ym, prev, next, M.get(prevYM(ym, -12))); if (why) { save(nm.replace(/\s/g, '_'), t); tried.push(`${nm}：對不上（${why}）`); continue; } got = { ...x, src: nm }; break; }
    if (got) { const r = { code: g.code, ym, mkt, rev: got.rev, rev_pm: got.rev_pm ?? prev?.rev ?? null, rev_ly: got.rev_ly ?? null, mom: got.mom ?? '', yoy: got.yoy ?? '', cum: got.cum ?? null, cum_ly: got.cum_ly ?? null, cum_yoy: got.cum_yoy ?? '', pub: pubDate(ym), note: `［補］${got.note || ''}` };
      M.set(ym, r); touched.add(ym.slice(0, 4)); ok++; lines.push(`✓ ${g.code}${names[g.code] || ''} ${ym} ${got.rev} 千元（${got.src}）`); } else { no++; lines.push(`✗ ${g.code}${names[g.code] || ''} ${ym} 沒補到：${tried.join('；')}`); }
    console.log(lines.at(-1)); }
  for (const M of R.values()) for (const [ym, r] of M) if (/^［補］/.test(r.note) && r.rev_pm == null && M.get(prevYM(ym))) r.rev_pm = M.get(prevYM(ym)).rev; // 單一公司頁沒有上月營收
  for (const y of touched) { const rows = [...R.values()].flatMap(M => [...M.values()]).filter(r => r.ym.startsWith(y)).sort((a, b) => (a.ym < b.ym ? -1 : a.ym > b.ym ? 1 : a.code < b.code ? -1 : 1)); fs.writeFileSync(path.join(DIR, `${y}.csv`), toCSV(rows)); }
  lines.push(`補到 ${ok} 個月、沒補到 ${no} 個月`); console.log(lines.at(-1)); fs.mkdirSync('data/check', { recursive: true }); fs.writeFileSync('data/check/revenue_gaps.txt', lines.join('\n') + '\n');
}
