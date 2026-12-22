// 抓公開資訊觀測站「營業收入統計表」（月營收彙總表），上市＋上櫃、本國＋外國（KY），每年一個 CSV。
// 只在 GitHub Actions 跑（工作環境連不到官方網站）；工作流程：.github/workflows/revenue.yml
//
// 用法：
//   node tools/revenue_fetch.mjs probe 2024-01            試每一種來源網址，印出狀態與前幾列（不寫檔）
//   node tools/revenue_fetch.mjs fetch 2014 2016 [輸出資料夾，預設 data/revenue]
//   加 --months 2026-11,2026-10 --base data/revenue：只抓這幾個月，其他月份原樣沿用 base 的年檔（自動排程用，tools/auto/run.mjs）；
//     這幾個月 base 已有、這次沒抓到的公司也保留，不會越抓越少
// 環境變數：REV_GAP_MS 同一網站兩次請求最少間隔（預設 4000，另加 0～2 秒隨機）；REV_BACKOFF_MS 重試等待基數（預設 10000）
//
// 來源順序：HTML 彙總表（mopsov → mops）→ CSV 下載（mopsov → mops）；哪個成功就優先用哪個。
// 同一個月：本國公司頁 (_0) 一定要有；外國公司頁 (_1) 沒有就算了（早年部分月份沒有）。
import fs from 'node:fs';
import path from 'node:path';
import { HOSTS, MKTS, htmlURL, csvReq, decode, parseHTML, parseCSV, isBlocked, isEmptyPage, pubDate, toCSV, fromCSV, pad } from './revenue_lib.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const GAP = +process.env.REV_GAP_MS || 4000;
const BK = +process.env.REV_BACKOFF_MS || 10000; // 重試等待基數（被擋等 9 倍起跳）
const sleep = ms => new Promise(r => setTimeout(r, ms));
const lastAt = {};
let nReq = 0;

async function pace(host) {
  const wait = (lastAt[host] || 0) + GAP + Math.random() * 2000 - Date.now();
  if (wait > 0) await sleep(wait);
  lastAt[host] = Date.now();
}

// 一次請求 → { status, text } 或 { status: 0, err }
async function hit(url, body) {
  const host = new URL(url).host; await pace(host); nReq++;
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 60000);
  try {
    const r = await fetch(url, {
      method: body ? 'POST' : 'GET', signal: ac.signal,
      headers: { 'User-Agent': UA, 'Accept-Language': 'zh-TW,zh;q=0.9', ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      body,
    });
    const buf = new Uint8Array(await r.arrayBuffer());
    return { status: r.status, text: decode(buf), bytes: buf.length };
  } catch (e) { return { status: 0, err: String(e.message || e) }; }
  finally { clearTimeout(t); }
}

// 取一頁並解析，含重試。回傳 { ok, rows, absent, err }
async function page(kind, req, parse) {
  let lastErr = '';
  for (let a = 1; a <= 4; a++) {
    const r = await hit(req.url, req.body);
    if (r.status === 404) return { absent: true, err: '404' };
    if (r.status === 200 && isBlocked(r.text)) { lastErr = '被擋（請求太頻繁）'; console.log(`   ${kind} 被擋，等 ${9 * a * BK / 1000} 秒`); await sleep(9 * a * BK); continue; }
    if (r.status === 200) {
      const p = parse(r.text);
      if (p.rows.length) return { ok: true, rows: p.rows, unit: p.unit || '', printed: p.printed || '' };
      if (isEmptyPage(r.text)) return { absent: true, err: '查無資料' };
      lastErr = p.bad || `200 但解析不到資料（${r.bytes} bytes）`;
      if (a >= 2) return { absent: true, err: lastErr }; // 格式不對，多試沒用
    } else lastErr = r.err || `HTTP ${r.status}`;
    await sleep(BK * 2 ** (a - 1));
  }
  return { err: lastErr };
}

// 來源策略（成功的會移到最前面）
const STRATS = [
  ...HOSTS.map(h => ({ id: 'html@' + h, type: 'html', host: h })),
  ...HOSTS.map(h => ({ id: 'csv@' + h, type: 'csv', host: h })),
];

// 一個市場、一個月 → { rows, src } 或 { err }
async function marketMonth(mkt, y, m) {
  const rocY = y - 1911; const errs = [];
  for (const s of [...STRATS]) {
    let rows;
    if (s.type === 'html') {
      const r0 = await page('_0', { url: htmlURL(s.host, mkt, rocY, m, 0) }, parseHTML);
      if (!r0.ok) { errs.push(`${s.id}: ${r0.err}`); continue; }
      rows = r0.rows.map(r => ({ ...r, foreign: 0 }));
      if (r0.unit === '元') rows = rows.map(r => thousand(r));
      const r1 = await page('_1', { url: htmlURL(s.host, mkt, rocY, m, 1) }, parseHTML);
      if (r1.ok) rows.push(...(r1.unit === '元' ? r1.rows.map(thousand) : r1.rows).map(r => ({ ...r, foreign: 1 })));
      else if (!r1.absent) errs.push(`${s.id} 外國公司頁: ${r1.err}（只收到本國公司）`);
    } else {
      const r = await page('csv', csvReq(s.host, mkt, rocY, m), parseCSV);
      if (!r.ok) { errs.push(`${s.id}: ${r.err}`); continue; }
      const want = `${rocY}/${m}`;
      rows = r.rows.filter(x => !x.ymRaw || x.ymRaw.replace(/\/0?/, '/') === want);
    }
    // 成功：這個策略移到最前面
    const i = STRATS.indexOf(s); STRATS.splice(i, 1); STRATS.unshift(s);
    return { rows, src: s.id, warn: errs.filter(e => /外國公司頁/.test(e)) };
  }
  return { err: errs.join('；') };
}
function thousand(r) {
  const k = v => (v == null ? null : Math.round(v / 1000));
  return { ...r, rev: k(r.rev), rev_pm: k(r.rev_pm), rev_ly: k(r.rev_ly), cum: k(r.cum), cum_ly: k(r.cum_ly) };
}

// 台北時間今天
const todayTPE = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

async function fetchYears(y0, y1, outDir, only = null, base = null) {
  fs.mkdirSync(outDir, { recursive: true });
  const today = todayTPE();
  for (let y = y0; y <= y1; y++) {
    const t0 = Date.now();
    const status = { year: y, generated: new Date().toISOString(), months: {}, failed: [] };
    const byKey = new Map(); const names = {};
    const jobs = [];
    for (let m = 1; m <= 12; m++) {
      const ym = `${y}-${pad(m)}`;
      if (today <= pubDate(ym)) continue; // 公告期限還沒過：資料不完整，不抓
      if (only && !only.has(ym)) continue;
      for (const mk of Object.keys(MKTS)) jobs.push({ ym, m, mk });
    }
    const run = async j => {
      const r = await marketMonth(j.mk, y, j.m);
      const st = (status.months[j.ym] ||= {});
      if (r.err) { st[MKTS[j.mk]] = { rows: 0, err: r.err }; return false; }
      let dup = 0;
      for (const x of r.rows) {
        const k = x.code + '|' + j.ym;
        if (byKey.has(k)) { dup++; continue; }
        byKey.set(k, { code: x.code, ym: j.ym, mkt: MKTS[j.mk], rev: x.rev, rev_pm: x.rev_pm, rev_ly: x.rev_ly, mom: x.mom, yoy: x.yoy, cum: x.cum, cum_ly: x.cum_ly, cum_yoy: x.cum_yoy, pub: pubDate(j.ym), note: x.note });
        names[x.code] = { name: x.name, industry: x.industry || '', mkt: MKTS[j.mk], foreign: x.foreign || 0, ym: j.ym };
      }
      st[MKTS[j.mk]] = { rows: r.rows.length - dup, src: r.src, ...(dup ? { dup } : {}), ...(r.warn?.length ? { warn: r.warn } : {}) };
      console.log(`${j.ym} ${MKTS[j.mk]} ${r.rows.length - dup} 檔（${r.src}）${dup ? ` 重複 ${dup}` : ''}`);
      return true;
    };
    const fails = [];
    for (const j of jobs) if (!(await run(j))) { console.log(`${j.ym} ${MKTS[j.mk]} 失敗：${status.months[j.ym][MKTS[j.mk]].err}`); fails.push(j); }
    // 第二輪：補第一輪失敗的
    if (fails.length) {
      console.log(`第二輪：${fails.length} 個失敗的月份，等 ${6 * BK / 1000} 秒再試`); await sleep(6 * BK);
      for (const j of fails) if (!(await run(j))) status.failed.push(`${j.ym} ${MKTS[j.mk]}`);
    }
    if (only && base) { // 只補幾個月：其餘的從舊檔沿用
      const bf = path.join(base, `${y}.csv`), sf = path.join(base, `${y}.status.json`);
      if (fs.existsSync(bf)) for (const r of fromCSV(fs.readFileSync(bf, 'utf8'))) { const k = r.code + '|' + r.ym; if (!byKey.has(k)) byKey.set(k, r); }
      const os = fs.existsSync(sf) ? JSON.parse(fs.readFileSync(sf, 'utf8')) : {};
      status.months = Object.fromEntries(Object.entries({ ...(os.months || {}), ...status.months }).sort(([a], [b]) => (a < b ? -1 : 1)));
      status.failed.push(...(os.failed || []).filter(f => !only.has(f.slice(0, 7))));
      for (const [c, x] of Object.entries(os.names || {})) if (!names[c] || (x.ym || '') > names[c].ym) names[c] = x;
    }
    const rows = [...byKey.values()].sort((a, b) => (a.ym < b.ym ? -1 : a.ym > b.ym ? 1 : a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
    status.names = names;
    if (rows.length) fs.writeFileSync(path.join(outDir, `${y}.csv`), toCSV(rows));
    fs.writeFileSync(path.join(outDir, `${y}.status.json`), JSON.stringify(status));
    console.log(`== ${y}：${rows.length} 列，失敗 ${status.failed.length} 段，請求累計 ${nReq} 次，花 ${Math.round((Date.now() - t0) / 1000)} 秒`);
  }
}

async function probe(ym) {
  const [y, m] = ym.split('-').map(Number); const rocY = y - 1911;
  for (const mk of Object.keys(MKTS)) {
    for (const host of HOSTS) for (const kind of [0, 1]) {
      const url = htmlURL(host, mk, rocY, m, kind); const r = await hit(url);
      const p = r.text ? parseHTML(r.text) : { rows: [] };
      console.log(`\n[HTML] ${url}\n  HTTP ${r.status} ${r.bytes ?? ''} bytes ${r.err || ''} 被擋=${isBlocked(r.text)} 查無=${isEmptyPage(r.text)} 解析 ${p.rows.length} 檔 單位=${p.unit}`);
      if (p.rows.length) console.log('  ', JSON.stringify(p.rows.slice(0, 2)));
      else if (r.text) console.log('  前 300 字：', r.text.replace(/\s+/g, ' ').slice(0, 300));
    }
    for (const host of HOSTS) {
      const q = csvReq(host, mk, rocY, m); const r = await hit(q.url, q.body);
      const p = r.text ? parseCSV(r.text) : { rows: [] };
      console.log(`\n[CSV] ${q.url} ${q.body}\n  HTTP ${r.status} ${r.bytes ?? ''} bytes ${r.err || ''} 解析 ${p.rows.length} 檔 出表日期=${p.printed || ''} ${p.bad || ''}`);
      if (p.rows.length) console.log('  ', JSON.stringify(p.rows.slice(0, 2)));
      else if (r.text) console.log('  前 300 字：', r.text.replace(/\s+/g, ' ').slice(0, 300));
    }
  }
}

const av = process.argv.slice(2), optOf = k => { const i = av.indexOf(k); return i >= 0 ? av[i + 1] : null; };
const [cmd, a, b, c] = av.filter((x, i) => !x.startsWith('--') && !['--months', '--base'].includes(av[i - 1]));
const ONLY = optOf('--months') ? new Set(optOf('--months').split(',')) : null;
if (cmd === 'probe') await probe(a || '2024-01');
else if (cmd === 'fetch') await fetchYears(+a, +(b || a), c || 'data/revenue', ONLY, optOf('--base'));
else { console.log('用法：probe YYYY-MM ｜ fetch 起年 迄年 [輸出資料夾]'); process.exit(1); }
