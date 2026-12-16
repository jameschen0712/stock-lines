// 月營收（公開資訊觀測站「營業收入統計表」）的網址、解碼、解析與 CSV 輸出。
// 解析都是「文字進、陣列出」的純函式，可以用假回應離線測試（tools/test_revenue_parse.mjs）。
// 欄位用表頭名稱找位置，找不到才退回固定順序（2013 年 IFRS 之後的彙總表都是同一個 11 欄格式）。

export const pad = n => String(n).padStart(2, '0');

// ---------- 來源網址 ----------
// mkt：sii＝上市、otc＝上櫃；kind：0＝本國公司、1＝外國公司（KY）；rocY＝民國年
export const MKTS = { sii: 'L', otc: 'O' };
const base = host => (/^https?:\/\//.test(host) ? host : `https://${host}`);
export function htmlURL(host, mkt, rocY, m, kind) {
  return `${base(host)}/nas/t21/${mkt}/t21sc03_${rocY}_${m}_${kind}.html`;
}
// CSV 下載（同一份彙總表，本國＋外國在同一檔）：POST 表單
export function csvReq(host, mkt, rocY, m) {
  return {
    url: `${base(host)}/server-java/FileDownLoad`,
    body: `step=9&functionName=show_file2&filePath=/t21/${mkt}/&fileName=t21sc03_${rocY}_${m}.csv`,
  };
}
// 測試時可用 REV_HOSTS=http://127.0.0.1:8080 指向假伺服器
export const HOSTS = process.env.REV_HOSTS ? process.env.REV_HOSTS.split(',') : ['mopsov.twse.com.tw', 'mops.twse.com.tw'];

// ---------- 解碼 ----------
// 舊頁面多半是 Big5（meta charset=big5 / ms950），新頁面可能是 UTF-8
export function decode(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const head = new TextDecoder('latin1').decode(u8.subarray(0, 2048)).toLowerCase();
  let cs = (head.match(/charset\s*=\s*["']?([\w-]+)/) || [])[1] || '';
  if (/big5|ms950|cp950/.test(cs)) cs = 'big5';
  if (cs !== 'big5') {
    const t = new TextDecoder('utf-8').decode(u8);
    if (cs === 'utf-8' || !/�/.test(t)) return t;
  }
  return new TextDecoder('big5').decode(u8);
}

// ---------- 小工具 ----------
export const strip = x => String(x ?? '')
  .replace(/<br\s*\/?>/gi, '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;?/gi, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/[\s　]+/g, ' ').trim();
const nk = s => strip(s).replace(/\s+/g, '');
// 金額（千元）→ 整數；空白、「-」→ null
export function int(x) {
  const s = strip(x).replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(parseFloat(s));
}
// 百分比 → 保留官方字串（最多兩位小數）；空白、「-」→ ''
export function pct(x) {
  const s = strip(x).replace(/,/g, '').replace(/%$/, '');
  if (!/^[+-]?\d*\.?\d+$/.test(s)) return '';
  return String(Math.round(parseFloat(s) * 100) / 100);
}
export const isCode = c => /^\d{4}[0-9A-Z]{0,2}$/.test(c);

// 頁面是不是被擋（請求太頻繁、安全性阻擋）
export function isBlocked(text) {
  return /FOR SECURITY REASONS|THIS PAGE CAN NOT BE ACCESSED|查詢過於頻繁|請稍後再試|Too Many Requests|頁面無法執行/i.test(text || '');
}
// 頁面明確說沒有資料
export function isEmptyPage(text) {
  return /查無資料|查無所需資料|資料庫中查無|File not found|檔案不存在|404 Not Found/i.test(text || '');
}

// ---------- 解析 HTML 彙總表 ----------
// 每檔一列：代號、名稱、當月營收、上月營收、去年當月營收、上月比較增減%、去年同月增減%、當月累計營收、去年累計營收、前期比較增減%、備註
// 表頭順序不同時用名稱對應。產業別寫在每個小表上方「產業別：xxx」。
const HEAD_PATS = {
  rev: /^當月營收$/, rev_pm: /^上月營收$/, rev_ly: /^去年當月營收$/,
  mom: /^上月比較增減/, yoy: /^去年同月增減/,
  cum: /^當月累計營收$/, cum_ly: /^去年累計營收$/, cum_yoy: /^前期比較增減/, note: /^備註$/,
};
const DEFAULT_COLS = { code: 0, name: 1, rev: 2, rev_pm: 3, rev_ly: 4, mom: 5, yoy: 6, cum: 7, cum_ly: 8, cum_yoy: 9, note: 10 };

export function parseHTML(text) {
  const rows = [];
  let industry = '';
  let cols = { ...DEFAULT_COLS };
  let unit = '';
  const um = text.match(/單位[:：]\s*(新台幣)?\s*(仟元|千元|元)/);
  if (um) unit = um[2] === '元' ? '元' : '千元';
  const chunks = text.split(/<tr[\s>]/i).slice(1);
  for (const raw of chunks) {
    const ch = raw.split(/<\/tr>/i)[0];
    const ind = strip(ch).match(/產業別\s*[:：]\s*(\S+)/);
    if (ind && !/<td/i.test(ch)) { industry = ind[1]; continue; }
    const cells = [...ch.matchAll(/<(t[hd])\b[^>]*>([\s\S]*?)(?=<\/?t[hd]\b|$)/gi)].map(m => ({ tag: m[1].toLowerCase(), v: m[2] }));
    if (!cells.length) continue;
    // 表頭第二列：當月營收、上月營收…（第一列是代號、名稱、營業收入、累計營業收入、備註）
    const names = cells.map(c => nk(c.v));
    if (cells.every(c => c.tag === 'th') && names.some(n => HEAD_PATS.rev.test(n))) {
      // 一般是兩列表頭（第二列沒有「代號、名稱」兩格 → 位置 +2）；若同一列就有公司代號，位置照算
      const one = names.some(n => /公司代號/.test(n));
      const off = one ? 0 : 2;
      const c2 = { code: one ? names.findIndex(n => /公司代號/.test(n)) : 0, name: one ? names.findIndex(n => /公司名稱/.test(n)) : 1 };
      let ok = c2.name >= 0;
      for (const [k, p] of Object.entries(HEAD_PATS)) {
        const i = names.findIndex(n => p.test(n));
        if (k === 'note') { c2.note = i >= 0 ? i + off : 10; continue; }
        if (i < 0) { ok = false; break; }
        c2[k] = i + off;
      }
      if (ok) cols = c2;
      continue;
    }
    const code = nk(cells[0].v);
    if (!isCode(code) || cells.length < 10) continue;
    const g = k => (cols[k] != null && cols[k] < cells.length ? cells[cols[k]].v : '');
    const note = strip(g('note'));
    rows.push({
      code, name: strip(g('name')), industry,
      rev: int(g('rev')), rev_pm: int(g('rev_pm')), rev_ly: int(g('rev_ly')),
      mom: pct(g('mom')), yoy: pct(g('yoy')),
      cum: int(g('cum')), cum_ly: int(g('cum_ly')), cum_yoy: pct(g('cum_yoy')),
      note: note === '-' ? '' : note,
    });
  }
  return { rows, unit };
}

// ---------- 解析 CSV 彙總表 ----------
export function csvSplit(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur); return out;
}
export function parseCSV(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
  if (!lines.length) return { rows: [], printed: '' };
  const H = csvSplit(lines[0]).map(nk);
  const at = (...ps) => { for (const p of ps) { const i = H.findIndex(h => p.test(h)); if (i >= 0) return i; } return -1; };
  const C = {
    printed: at(/^出表日期$/), ym: at(/^資料年月$/), code: at(/^公司代號$/), name: at(/^公司名稱$/), industry: at(/^產業別$/),
    rev: at(/當月營收$/), rev_pm: at(/-上月營收$/, /^上月營收$/), rev_ly: at(/去年當月營收$/),
    mom: at(/上月比較增減/), yoy: at(/去年同月增減/),
    cum: at(/當月累計營收$/), cum_ly: at(/去年累計營收$/), cum_yoy: at(/前期比較增減/), note: at(/^備註$/),
  };
  if (C.code < 0 || C.rev < 0) return { rows: [], printed: '', bad: 'CSV 表頭找不到公司代號／當月營收：' + H.join('|') };
  const rows = []; let printed = '';
  for (const l of lines.slice(1)) {
    const f = csvSplit(l); const g = k => (C[k] >= 0 ? f[C[k]] ?? '' : '');
    const code = nk(g('code')); if (!isCode(code)) continue;
    if (!printed && C.printed >= 0) printed = strip(g('printed'));
    const note = strip(g('note'));
    rows.push({
      code, name: strip(g('name')), industry: strip(g('industry')), ymRaw: strip(g('ym')),
      rev: int(g('rev')), rev_pm: int(g('rev_pm')), rev_ly: int(g('rev_ly')),
      mom: pct(g('mom')), yoy: pct(g('yoy')),
      cum: int(g('cum')), cum_ly: int(g('cum_ly')), cum_yoy: pct(g('cum_yoy')),
      note: note === '-' ? '' : note,
    });
  }
  return { rows, printed };
}

// ---------- 公布日 ----------
// 證券交易法第 36 條：每月 10 日以前公告上月營收。官方彙總表沒有逐檔公布日，
// 一律用「次月 10 日」當作最晚可得日；研究時用「pub 之後的第一個交易日」才能用這筆資料。
export function pubDate(ym) {
  let [y, m] = ym.split('-').map(Number); m++; if (m > 12) { m = 1; y++; }
  return `${y}-${pad(m)}-10`;
}

// ---------- 輸出 CSV ----------
export const OUT_COLS = ['code', 'ym', 'mkt', 'rev', 'rev_pm', 'rev_ly', 'mom', 'yoy', 'cum', 'cum_ly', 'cum_yoy', 'pub', 'note'];
const q = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export function toCSV(rows) {
  return OUT_COLS.join(',') + '\n' + rows.map(r => OUT_COLS.map(k => q(r[k])).join(',')).join('\n') + (rows.length ? '\n' : '');
}
export function fromCSV(text) {
  const lines = text.split(/\r?\n/).filter(Boolean); if (!lines.length) return [];
  const H = csvSplit(lines[0]);
  const NUM = new Set(['rev', 'rev_pm', 'rev_ly', 'cum', 'cum_ly']);
  return lines.slice(1).map(l => { const f = csvSplit(l); const o = {}; H.forEach((h, i) => { const v = f[i] ?? ''; o[h] = NUM.has(h) ? (v === '' ? null : +v) : v; }); return o; });
}
