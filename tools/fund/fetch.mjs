// 抓「543 選股法」回測用的基本面歷史資料（上市＋上櫃普通股），每年一個 gzip CSV。
// 只在 GitHub Actions 跑：.github/workflows/fundamentals.yml（工作環境連不到公開資訊觀測站）
//
// 用法：
//   node tools/fund/fetch.mjs valuation  2014 2016 [--freq month|day] [--out data/fund] [--budget 320] [--force]
//   node tools/fund/fetch.mjs financials 2014 2026 [--out data/fund] [--force]
//   node tools/fund/fetch.mjs dividends  2014 2026 [--out data/fund]
//   自動排程（tools/auto/run.mjs）另外用：financials --q 3（只抓這一季，已有的也重抓、逐欄合併，晚報的公司補進來、舊值不會變空白）；
//     dividends --since 2026-11（只抓這個月起，之前的月份沿用舊檔）
//   node tools/fund/fetch.mjs probe 2024 [季，預設 1]          試每個來源，印出狀態與解析結果，公開資訊觀測站原始回應存 <out>/probe/*.html.gz
// 環境變數：FUND_GAP_MS 同一網站兩次請求至少間隔（預設 4000，另加 0～2 秒隨機）；FUND_BACKOFF_MS 重試等待基數（預設 10000）
//
// 可以重跑、可以分段：每次先讀 <out> 裡已有的年檔，已經有的日子／季別不重抓（--force 才重抓），抓完把整年寫回去。
// 超過 --budget 分鐘就停下來寫檔，<part>/YYYY.status.json 的 todo 會列出還沒抓的，再跑一次就會補。
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';

const argv = process.argv.slice(2);
const flag = (k, d) => { const i = argv.indexOf('--' + k); return i < 0 ? d : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true); };
const pos = argv.filter((x, i) => !x.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--') && ['freq', 'out', 'budget', 'q', 'since'].includes(argv[i - 1].slice(2))));
const [PART, A0, B0] = pos;
const OUT = flag('out', 'data/fund'); const FREQ = flag('freq', 'month'); const FORCE = !!flag('force', false);
const ONLYQ = +flag('q', 0), SINCE = String(flag('since', ''));
const BUDGET = (+flag('budget', 320)) * 60e3; const T0 = Date.now();
const overtime = () => Date.now() - T0 > BUDGET;
const GAP = +process.env.FUND_GAP_MS || 4000; const BK = +process.env.FUND_BACKOFF_MS || 10000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); // 台北時間
const log = (...a) => console.log(new Date(Date.now() + 8 * 3600e3).toISOString().slice(11, 19), ...a);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');

// ---------- 連線（每個網站各自節流、重試、被擋就等久一點） ----------
const lastAt = {}; let nReq = 0;
async function hit(url, { body, referer } = {}) {
  const host = new URL(url).host;
  const w = (lastAt[host] || 0) + GAP + Math.random() * 2000 - Date.now(); if (w > 0) await sleep(w);
  lastAt[host] = Date.now(); nReq++;
  try {
    const r = await fetch(url, {
      method: body ? 'POST' : 'GET', body, signal: AbortSignal.timeout(90000),
      headers: { 'User-Agent': UA, 'Accept-Language': 'zh-TW,zh;q=0.9', Accept: 'application/json,text/html,*/*', ...(referer ? { Referer: referer } : {}), ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
    });
    const buf = new Uint8Array(await r.arrayBuffer());
    return { status: r.status, text: L.decode(buf), bytes: buf.length };
  } catch (e) { return { status: 0, err: String(e.message || e) }; }
}
// JSON 端點：回 j；查無資料也回 j（由解析判斷）；多次失敗丟錯
async function getJSON(url, tries = 5) {
  let last = '';
  for (let a = 1; a <= tries; a++) {
    const r = await hit(url);
    if (r.status === 200 && r.text && !/^\s*</.test(r.text)) { try { return JSON.parse(r.text); } catch { last = '回應不是完整 JSON（可能被截斷）'; } }
    else last = r.err || (r.status === 200 ? (L.isBlocked(r.text) || /SECURITY|安全性/.test(r.text) ? '被擋' : 'HTML 回應（維護頁或被擋）') : `HTTP ${r.status}`);
    const wait = (/被擋/.test(last) ? 9 : 1) * BK * a;
    log(`  ！${url.replace(/^https:\/\/[^/]+/, '')} 第 ${a} 次失敗：${last}；${Math.round(wait / 1000)} 秒後重試`);
    if (a < tries) await sleep(wait);
  }
  throw new Error(last);
}

// ---------- 檔案 ----------
const P = (...x) => path.join(OUT, ...x);
function readYear(part, y) { const f = P(part, `${y}.csv.gz`); try { return L.fromCSV(L.gunz(fs.readFileSync(f))); } catch { return []; } }
function writeYear(part, y, rows, cols, status) {
  fs.mkdirSync(P(part), { recursive: true });
  if (rows.length) fs.writeFileSync(P(part, `${y}.csv.gz`), L.gz(L.toCSV(rows, cols)));
  fs.writeFileSync(P(part, `${y}.status.json`), JSON.stringify({ ...status, rows: rows.length, generated: new Date().toISOString() }, null, 1));
}
function saveRaw(name, text) { fs.mkdirSync(P('raw'), { recursive: true }); fs.writeFileSync(P('raw', name + '.gz'), L.gz(text)); }
function calendar() { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'data/patch/calendar.json'), 'utf8')); } catch { return { twse: {}, tpex: {} }; } }
const MKT = { twse: 'L', tpex: 'O' };

// ======================================================================
// valuation：本益比、股價淨值比、殖利率（month＝每月最後一個交易日；day＝每個交易日）
// ======================================================================
async function valuation(y) {
  const part = FREQ === 'day' ? 'valuation_daily' : 'valuation';
  const C = calendar(); const old = readYear(part, y);
  const have = new Map(); for (const r of old) { const k = r.d + '|' + r.mkt; have.set(k, (have.get(k) || 0) + 1); }
  const rows = new Map(old.map(r => [r.d + '|' + r.code, r]));
  const status = { part, year: y, freq: FREQ, source: { L: 'https://www.twse.com.tw/rwd/zh/afterTrading/BWIBBU_d', O: 'https://www.tpex.org.tw/www/zh-tw/afterTrading/peQryDate' }, dates: {}, failed: [], todo: [] };
  const months = []; for (let m = 1; m <= 12; m++) { const ym = `${y}-${L.pad(m)}`; if (L.monthEnd(ym) < today) months.push(ym); }
  for (const mk of ['twse', 'tpex']) {
    const cal = Object.keys(C[mk] || {}).sort(); const calLast = cal[cal.length - 1] || '';
    const calMonths = new Set(cal.map(d => d.slice(0, 7)).filter(m => L.monthEnd(m) < calLast)); // 日曆只到月中的那個月不能用（會把月中當成月底），改成從月底往前試
    for (const ym of months) {
      // 這個月要抓哪幾天（候選日依序試，抓到有資料就停：month 模式只要一天）
      let cands;
      if (calMonths.has(ym)) { const ds = cal.filter(d => d.startsWith(ym)); cands = FREQ === 'day' ? ds.map(d => [d]) : [[ds[ds.length - 1]]]; }
      else { // 官方日曆沒有這個月（2014 年）：從月底往前試平日
        const wd = []; for (let d = L.monthEnd(ym); d.startsWith(ym); d = L.addDays(d, -1)) if (L.dow(d) % 6 !== 0) wd.push(d);
        cands = FREQ === 'day' ? wd.reverse().map(d => [d]) : [wd.slice(0, 8)];
      }
      for (const list of cands) {
        if (list.some(d => (have.get(d + '|' + MKT[mk]) || 0) > 100) && !FORCE) { list.forEach(d => { if (have.get(d + '|' + MKT[mk])) status.dates[d + ' ' + MKT[mk]] = have.get(d + '|' + MKT[mk]); }); continue; }
        if (overtime()) { status.todo.push(`${list[0]} ${MKT[mk]}`); continue; }
        let got = false;
        for (const d of list) {
          try {
            const j = await getJSON(mk === 'twse' ? L.twseBwURL(d) : L.tpexPeURL(d));
            const p = L.parseValuation(j);
            if (p.empty) { if (FREQ === 'day') status.dates[d + ' ' + MKT[mk]] = 0; continue; } // 休市（或這天沒資料）→ 試前一天
            for (const r of p.rows) rows.set(d + '|' + r.code, { d, code: r.code, mkt: MKT[mk], pe: r.pe, pb: r.pb, yld: r.yld, close: r.close, div: r.div, divYear: r.divYear, fq: r.fq, avail: L.addDays(d, 1) });
            status.dates[d + ' ' + MKT[mk]] = p.rows.length; log(y, mk, d, p.rows.length, '檔'); got = true; break;
          } catch (e) { status.failed.push(`${d} ${MKT[mk]}: ${e.message}`); log(y, mk, d, '失敗', e.message); }
        }
        if (!got && FREQ === 'month') status.failed.push(`${list[0].slice(0, 7)} ${MKT[mk]}: 月底前 ${list.length} 天都沒有資料`);
      }
    }
  }
  const out = [...rows.values()].sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.code < b.code ? -1 : 1));
  writeYear(part, y, out, L.VAL_COLS, status);
  log(`== valuation ${y}：${out.length} 列，失敗 ${status.failed.length}，未完成 ${status.todo.length}，請求累計 ${nReq}`);
}

// ======================================================================
// financials：季報（綜合損益表 t163sb04＋資產負債表 t163sb05 彙總報表）
// ======================================================================
const HOSTS = [...L.MOPS_HOSTS]; const rawSaved = new Set();
async function mops(rpt, typek, y, q) {
  const errs = [];
  for (const h of [...HOSTS]) {
    const req = L.mopsReq(h, rpt, typek, y, q); let last = '';
    for (let a = 1; a <= 4; a++) {
      const r = await hit(req.url, { body: req.body, referer: req.referer });
      if (r.status === 200 && L.isBlocked(r.text)) { last = '被擋（查詢過於頻繁）'; log(`   ${rpt} ${typek} ${y}Q${q} 被擋，等 ${9 * a * BK / 1000} 秒`); await sleep(9 * a * BK); continue; }
      if (r.status === 200) {
        const p = L.parseMops(r.text, rpt);
        const tag = `${rpt}_${typek}_${y}Q${q}`;
        if (p.rows.length) {
          if (!rawSaved.has(rpt)) { saveRaw(tag + '.html', r.text); rawSaved.add(rpt); } // 每種報表存一份原始回應，格式變了好查
          const i = HOSTS.indexOf(h); HOSTS.splice(i, 1); HOSTS.unshift(h); // 成功的來源放前面
          return { ...p, host: h };
        }
        if (L.mopsEmpty(r.text)) return { rows: [], tables: [], empty: true, host: h };
        last = `200 但解析不到資料（${r.bytes} bytes）`; saveRaw('bad_' + tag + '_' + h.replace(/\W+/g, '_') + '.html', r.text);
        if (a >= 2) break;
      } else last = r.err || `HTTP ${r.status}`;
      await sleep(BK * 2 ** (a - 1));
    }
    errs.push(`${h}: ${last}`);
  }
  throw new Error(errs.join('；'));
}
async function financials(y) {
  const part = 'financials'; const old = readYear(part, y);
  const rows = new Map(old.map(r => [`${r.code}|${r.q}`, r]));
  const have = new Set(old.filter(r => r.eps !== '' || r.assets !== '').map(r => `${r.q}|${r.mkt}`));
  const status = { part, year: y, source: 'https://mopsov.twse.com.tw/mops/web/t163sb04、t163sb05（彙總報表；損益表為年初至該季累計，金額千元）', quarters: {}, failed: [], todo: [], tables: {} };
  for (let q = 1; q <= 4; q++) {
    if (L.availOf(y, q) > today) continue; // 法定截止日還沒過：資料不完整，不抓
    if (ONLYQ && q !== ONLYQ) { for (const m of ['L', 'O']) { const k = `${y}Q${q} ${m}`; if (have.has(`${q}|${m}`)) status.quarters[k] = 'already'; } continue; }
    for (const typek of ['sii', 'otc']) {
      const mkt = typek === 'sii' ? 'L' : 'O'; const key = `${y}Q${q} ${mkt}`;
      if (have.has(`${q}|${mkt}`) && !FORCE && !ONLYQ) { status.quarters[key] = 'already'; continue; }
      if (overtime()) { status.todo.push(key); continue; }
      try {
        const is = await mops('t163sb04', typek, y, q); const bs = await mops('t163sb05', typek, y, q);
        status.tables[key] = { is: is.tables.map(t => ({ fmt: t.fmt, n: t.n })), bs: bs.tables.map(t => ({ fmt: t.fmt, n: t.n })), host: is.host };
        if (!status.tables.headGen && is.tables.find(t => t.fmt === 'gen')) status.tables.headGen = is.tables.find(t => t.fmt === 'gen').head; // 記一份表頭，格式變了好查
        if (!status.tables.headBS && bs.tables.find(t => t.fmt === 'gen')) status.tables.headBS = bs.tables.find(t => t.fmt === 'gen').head;
        const M = new Map();
        for (const r of is.rows) M.set(r.code, { code: r.code, y, q, mkt, fmt: r.fmt, rev: r.rev, cost: r.cost, gross: r.gross, opInc: r.opInc, pretax: r.pretax, net: r.net, netParent: r.netParent, eps: r.eps });
        for (const r of bs.rows) { const o = M.get(r.code) || { code: r.code, y, q, mkt, fmt: '' }; Object.assign(o, { fmtBS: r.fmt, curAssets: r.curAssets, assets: r.assets, curLiab: r.curLiab, liab: r.liab, capital: r.capital, equityParent: r.equityParent, equity: r.equity, bvps: r.bvps }); M.set(r.code, o); }
        for (const o of M.values()) { o.deadline = L.deadline(y, q); o.avail = L.availOf(y, q); const k = `${o.code}|${q}`, prev = ONLYQ && rows.get(k);
          if (prev) for (const c of L.FIN_COLS) if (o[c] == null || o[c] === '') o[c] = prev[c]; // 只補一季：新的沒有值就留舊值
          rows.set(k, o); }
        status.quarters[key] = M.size; log(y, `Q${q}`, mkt, '損益表', is.rows.length, '資產負債表', bs.rows.length, '（', is.host, '）');
      } catch (e) { status.failed.push(`${key}: ${e.message}`); log(y, `Q${q}`, mkt, '失敗', e.message); }
    }
  }
  const out = [...rows.values()].sort((a, b) => (+a.q - +b.q) || (a.code < b.code ? -1 : 1));
  writeYear(part, y, out, L.FIN_COLS, status);
  log(`== financials ${y}：${out.length} 列，失敗 ${status.failed.length}，請求累計 ${nReq}`);
}

// ======================================================================
// dividends：除權息結果（上市 TWT49U 每月一次＋「權息」查明細；上櫃 exDailyQ 每年一次）
// ======================================================================
async function dividends(y) {
  const part = 'dividends'; const old = readYear(part, y);
  const oldMap = new Map(old.map(r => [r.code + '|' + r.exd, r]));
  const rows = new Map(); const status = { part, year: y, source: { L: 'https://www.twse.com.tw/rwd/zh/exRight/TWT49U（權息另查 TWT49UDetail）', O: 'https://www.tpex.org.tw/www/zh-tw/bulletin/exDailyQ' }, months: {}, failed: [], todo: [] };
  const end = `${y}-12-31` < today ? `${y}-12-31` : L.addDays(today, -1);
  const from = SINCE > `${y}-01` ? SINCE : `${y}-01`; // --since：之前的月份沿用舊檔
  for (const r of old) if (r.exd.slice(0, 7) < from) rows.set(r.code + '|' + r.exd, r);
  // 上櫃：一年一次；整年失敗（回應大、偶爾逾時）就改成一個月一次
  const addO = p => { for (const r of p) rows.set(r.code + '|' + r.exd, { code: r.code, mkt: 'O', exd: r.exd, kind: r.kind, cash: r.cash, stock: r.stock, value: r.value, src: 'exDailyQ', avail: r.exd }); return p.length; };
  try { status.months.O = addO(L.parseTpexEx(await getJSON(L.tpexExURL(`${from}-01`, end), 3))); log(y, '上櫃除權息', status.months.O, '筆'); }
  catch (e) {
    log(y, '上櫃整年查詢失敗，改逐月：', e.message);
    for (let m = 1; m <= 12; m++) {
      const a = `${y}-${L.pad(m)}-01`; if (a > end) break; if (a.slice(0, 7) < from) continue; let b = L.monthEnd(`${y}-${L.pad(m)}`); if (b > end) b = end;
      try { status.months[`${y}-${L.pad(m)} O`] = addO(L.parseTpexEx(await getJSON(L.tpexExURL(a, b)))); }
      catch (e2) { status.failed.push(`O ${y}-${L.pad(m)}: ${e2.message}`); old.filter(r => r.mkt === 'O' && r.exd.slice(5, 7) === L.pad(m)).forEach(r => rows.set(r.code + '|' + r.exd, r)); }
    }
  }
  // 上市：一個月一次
  for (let m = 1; m <= 12; m++) {
    const a = `${y}-${L.pad(m)}-01`; if (a > end) break; if (a.slice(0, 7) < from) continue; let b = L.monthEnd(`${y}-${L.pad(m)}`); if (b > end) b = end;
    try {
      const j = await getJSON(L.twse49uURL(a, b)); const p = L.parseTwse49U(j);
      for (const r of p) {
        const k = r.code + '|' + r.exd; const o = { code: r.code, mkt: 'L', exd: r.exd, kind: r.kind, cash: r.cash, stock: r.stock, value: r.value, src: 'TWT49U', avail: r.exd };
        if (r.needDetail) {
          const prev = oldMap.get(k);
          if (prev && prev.cash !== '' && !FORCE) Object.assign(o, { cash: prev.cash, stock: prev.stock, src: prev.src });
          else if (overtime()) status.todo.push(`明細 ${r.code} ${r.exd}`);
          else try { const d = L.parseTwse49UDetail(await getJSON(L.twse49uDetailURL(r.code, r.exd), 3)); if (d) Object.assign(o, { cash: d.cash, stock: d.stock, src: 'TWT49UDetail' }); else status.failed.push(`明細 ${r.code} ${r.exd}: 解析不到`); }
          catch (e) { status.failed.push(`明細 ${r.code} ${r.exd}: ${e.message}`); }
        }
        rows.set(k, o);
      }
      status.months[`${y}-${L.pad(m)} L`] = p.length; log(y, m, '月上市除權息', p.length, '筆（權息', p.filter(x => x.needDetail).length, '）');
    } catch (e) { status.failed.push(`L ${y}-${L.pad(m)}: ${e.message}`); old.filter(r => r.mkt === 'L' && r.exd.slice(5, 7) === L.pad(m)).forEach(r => rows.set(r.code + '|' + r.exd, r)); }
  }
  const out = [...rows.values()].sort((a, b) => (a.exd < b.exd ? -1 : a.exd > b.exd ? 1 : a.code < b.code ? -1 : 1));
  writeYear(part, y, out, L.DIV_COLS, status);
  log(`== dividends ${y}：${out.length} 筆，現金不明 ${out.filter(r => r.cash === null || r.cash === '').length}，失敗 ${status.failed.length}，請求累計 ${nReq}`);
}

// ======================================================================
// probe：每個來源試一次，印出狀態、解析結果與 2330（或第一檔），原始回應存 <out>/probe/
// ======================================================================
async function probe(y, q) {
  const dir = P('probe'); fs.mkdirSync(dir, { recursive: true });
  const ym = `${y}-${L.pad(q * 3)}`; const day = (() => { for (let x = L.monthEnd(ym); ; x = L.addDays(x, -1)) if (L.dow(x) % 6) return x; })();
  const show = (name, rows) => log(name, '解析', rows.length, '列', JSON.stringify(rows.find(r => r.code === '2330' || r.code === '5347') || rows[0] || null));
  for (const [name, url, parse] of [['證交所 BWIBBU_d ' + day, L.twseBwURL(day), j => L.parseValuation(j).rows], ['櫃買 peQryDate ' + day, L.tpexPeURL(day), j => L.parseValuation(j).rows], ['證交所 TWT49U ' + y + '-07', L.twse49uURL(`${y}-07-01`, `${y}-07-31`), L.parseTwse49U], ['櫃買 exDailyQ ' + y, L.tpexExURL(`${y}-01-01`, `${y}-12-31`), L.parseTpexEx]]) {
    const r = await hit(url); log(`\n[${name}] ${url}\n  HTTP ${r.status} ${r.bytes ?? ''} bytes ${r.err || ''}`);
    try { show(name, parse(JSON.parse(r.text))); } catch (e) { log('  解析失敗', e.message, (r.text || '').slice(0, 300)); }
  }
  for (const h of L.MOPS_HOSTS) for (const rpt of ['t163sb04', 't163sb05']) for (const typek of ['sii', 'otc']) {
    const req = L.mopsReq(h, rpt, typek, y, q); const r = await hit(req.url, { body: req.body, referer: req.referer });
    fs.writeFileSync(path.join(dir, `${rpt}_${typek}_${y}Q${q}_${h.replace(/\W+/g, '_')}.html.gz`), L.gz(r.text || r.err || ''));
    const p = r.text ? L.parseMops(r.text, rpt) : { rows: [], tables: [] };
    log(`\n[MOPS ${rpt} ${typek} ${y}Q${q}] ${req.url} ${req.body}\n  HTTP ${r.status} ${r.bytes ?? ''} bytes ${r.err || ''} 被擋=${L.isBlocked(r.text)} 查無=${L.mopsEmpty(r.text)} 表格 ${JSON.stringify(p.tables.map(t => [t.fmt, t.n]))}`);
    if (p.tables[0]) log('  表頭：', p.tables[0].head.join('｜'));
    if (p.rows.length) show('  ', p.rows); else if (r.text) log('  前 400 字：', r.text.replace(/\s+/g, ' ').slice(0, 400));
  }
}

const y0 = +A0, y1 = +(B0 || A0);
if (PART === 'probe') await probe(y0 || 2024, +(B0 || 1));
else if (['valuation', 'financials', 'dividends'].includes(PART) && y0 >= 2000 && y1 >= y0) {
  log('開始', PART, y0, '～', y1, PART === 'valuation' ? `freq=${FREQ}` : '', '輸出', OUT, FORCE ? '（--force 全部重抓）' : '');
  for (let y = y0; y <= y1; y++) { if (PART === 'valuation') await valuation(y); else if (PART === 'financials') await financials(y); else await dividends(y); }
  log('完成，用時', Math.round((Date.now() - T0) / 60000), '分鐘，請求', nReq, '次');
} else { console.log('用法：valuation|financials|dividends 起年 迄年 [--freq month|day] [--out data/fund] ｜ probe 年 [季]'); process.exit(1); }
