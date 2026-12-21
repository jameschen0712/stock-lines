// 產業鏈族群資料：抓櫃買中心「產業價值鏈資訊平台」(https://ic.tpex.org.tw) 全部產業鏈頁，做成 K 線圖族群標籤用的資料
//   node tools/groups/fetch.mjs probe [--out data/groups]      先試：抓產業鏈清單、半導體／被動元件兩頁、一家公司的產業鏈頁，原樣存到 <out>/probe/，印出解析結果
//   node tools/groups/fetch.mjs fetch [--out data/groups] [--force] [--fresh 7] [--budget 40]
//        抓每一條產業鏈頁（一條一頁，約 48 頁），原樣 gzip 存 <out>/raw/<代碼>.html.gz；status.json 記每條抓到的日子
//        可續抓：status.json 裡 --fresh 天內抓過的略過（--force 全部重抓）；超過 --budget 分鐘就先停，下次再補
//   node tools/groups/fetch.mjs build [--out data/groups] [--web web/data/groups]
//        解析 raw/ → <out>/chains.json（產業鏈→子產業→公司）、<out>/bycode.json（代號→[{chain, sub, pos, parent}]）、<web>/chain.json（網站用）
//   不需要任何金鑰。節流：同一網站兩次請求最少間隔 GROUPS_GAP_MS（預設 3000）＋ 0～2 秒隨機；失敗重試 4 次、越等越久
//   憑證：平台的憑證鏈有時不完整（公開爬蟲多半關掉驗證），先用一般驗證，失敗才對這個網站改用不驗證（只讀公開網頁，log 會寫出來）
//   參考的公開爬蟲寫法（只參考版面，不用它們的資料）：taukou/stock_analysis sync/sources/tpex_chain.py、
//     wenchiehlee-investment/ic.tpex.org.tw GetSupplyChain.py、taiynlee/institutional-investors ic_chain.py
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import http from 'node:http';
import * as L from './lib.mjs';

const argv = process.argv.slice(2), pos = argv.filter(a => !a.startsWith('--'));
const flag = (k, d) => { const i = argv.indexOf('--' + k); if (i < 0) return d; const v = argv[i + 1]; return v == null || v.startsWith('--') ? true : v; };
const MODE = pos[0] || 'probe', OUT = flag('out', 'data/groups'), WEB = flag('web', 'web/data/groups'), FORCE = !!flag('force', false);
const FRESH = +flag('fresh', 7), BUDGET = +flag('budget', 40) * 60e3, T0 = Date.now();
const GAP = +process.env.GROUPS_GAP_MS || 3000, BK = +process.env.GROUPS_BACKOFF_MS || 8000;
const BASE = 'https://ic.tpex.org.tw';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const log = (...a) => console.log(new Date(Date.now() + 8 * 3600e3).toISOString().slice(11, 19), ...a);
const P = (...x) => path.join(OUT, ...x);
// 下拉選單讀不到時用的內建清單（平台 2026 年的 48 條產業鏈；只用來決定要抓哪些頁，名稱以頁面為準）
const DEFAULT = [['D000', '半導體'], ['C100', '製藥'], ['C200', '醫療器材'], ['C300', '食品生技'], ['C400', '再生醫療'], ['A300', '電動車輛產業'], ['A200', 'LED照明產業'], ['A100', '太陽能產業'], ['AB10', '汽電共生'], ['AB20', '風力發電'], ['E000', '能源元件'], ['AD10', '智慧電網'], ['5100', '區塊鏈'], ['5200', '金融科技'], ['5300', '人工智慧'], ['5400', '雲端運算'], ['5500', '資通訊安全'], ['5600', '大數據'], ['5700', '體驗科技'], ['5800', '運動科技'], ['4100', '太空衛星科技'], ['6000', '自動化'], ['B000', '休閒娛樂'], ['L000', '印刷電路板'], ['R300', '電子商務'], ['J000', '被動元件'], ['I000', '通信網路'], ['K000', '連接器'], ['F000', '電腦及週邊設備'], ['G000', '平面顯示器'], ['H000', '觸控面板'], ['1000', '水泥'], ['M000', '食品'], ['N000', '石化及塑橡膠'], ['O000', '紡織'], ['P000', '電機機械'], ['2000', '造紙'], ['Q000', '鋼鐵'], ['3000', '汽車'], ['R000', '軟體服務'], ['S000', '建材營造'], ['T000', '交通運輸及航運'], ['U000', '金融'], ['V000', '貿易百貨'], ['W000', '油電燃氣'], ['Y000', '文化創意業'], ['X000', '其他']];

// ---------- 連線 ----------
let lastAt = 0, insecure = false, nReq = 0;
function rawGet(url, rejectUnauthorized) {
  return new Promise(res => {
    if (!/^https?:/.test(url)) return res({ status: 0, err: '不是網址' });
    const req = (url.startsWith('http:') ? http : https).get(url, { ...(url.startsWith('https:') ? { rejectUnauthorized } : {}), timeout: 60000, headers: { 'User-Agent': UA, 'Accept-Language': 'zh-TW,zh;q=0.9', Accept: 'text/html,*/*', 'Accept-Encoding': 'gzip' } }, r => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) { r.resume(); return res({ status: r.statusCode, loc: new URL(r.headers.location, url).href }); }
      const ch = []; r.on('data', d => ch.push(d)); r.on('end', () => { let b = Buffer.concat(ch); try { if (/gzip/.test(r.headers['content-encoding'] || '')) b = Buffer.from(L.gunz(b)); } catch { }
        const cs = (/charset=([\w-]+)/i.exec(r.headers['content-type'] || '') || /<meta[^>]+charset=["']?([\w-]+)/i.exec(b.toString('latin1').slice(0, 4000)) || [])[1] || 'utf-8';
        let t; try { t = new TextDecoder(/big5/i.test(cs) ? 'big5' : 'utf-8').decode(b); } catch { t = b.toString('utf8'); }
        res({ status: r.statusCode, text: t, bytes: b.length }); }); r.on('error', e => res({ status: 0, err: String(e.message || e) })); });
    req.on('timeout', () => req.destroy(new Error('逾時'))); req.on('error', e => res({ status: 0, err: String(e.code || e.message || e) }));
  });
}
async function hit(url) {
  const w = lastAt + GAP + Math.random() * 2000 - Date.now(); if (w > 0) await sleep(w); lastAt = Date.now(); nReq++;
  let r = await rawGet(url, !insecure);
  if (r.status === 0 && /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|LEAF_SIGNATURE|certificate/i.test(r.err || '') && !insecure) {
    log(`  憑證驗證失敗（${r.err}）：這個網站改用不驗證憑證（只讀公開網頁）`); insecure = true; r = await rawGet(url, false); }
  for (let k = 0; k < 3 && r.loc; k++) r = await rawGet(r.loc, !insecure);
  return r;
}
async function getPage(url, ok, tries = 4) {
  let last = '';
  for (let a = 1; a <= tries; a++) {
    const r = await hit(url);
    if (r.status === 200 && r.text && ok(r.text)) return r.text;
    last = r.err || (r.status === 200 ? '頁面內容不對（維護頁或被擋）' : `HTTP ${r.status}`);
    const wait = BK * a * (r.status === 403 || r.status === 429 ? 4 : 1);
    log(`  ！${url.replace(BASE, '')} 第 ${a} 次失敗：${last}${a < tries ? `；${Math.round(wait / 1000)} 秒後重試` : ''}`);
    if (a < tries) await sleep(wait);
  }
  throw new Error(last);
}
const chainOk = t => /companyList_|ic_link_/.test(t);
const url = ic => `${BASE}/introduce.php?ic=${ic}`;

// ---------- 檔案 ----------
const readJ = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJ = (f, o, pretty) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o, null, pretty ? 1 : 0) + '\n'); };
const rawFile = c => P('raw', c + '.html.gz');
const summary = (c, R) => `${c} ${R.name || '?'}：${R.nodes.filter(n => !n.parent).length} 個節點、${R.nodes.filter(n => n.parent).length} 個細項、${new Set(R.nodes.flatMap(n => n.members.map(m => m.code))).size} 家上市櫃` +
  `\n    ${R.nodes.slice(0, 40).map(n => `${n.parent ? '  └' : L.POS[n.pos] + '｜'}${n.name}(${n.members.length})`).join('、')}${R.warn.length ? `\n    注意：${R.warn.slice(0, 8).join('；')}` : ''}`;

async function chainList() {
  try { const h = await getPage(url('D000'), chainOk); const l = L.parseChainList(h); if (l.length >= 20) { log(`產業鏈清單：網站下拉選單 ${l.length} 條`); return { list: l, d000: h }; }
    log(`下拉選單只讀到 ${l.length} 條，用內建清單`); return { list: DEFAULT, d000: h }; }
  catch (e) { log(`讀產業鏈清單失敗（${e.message}），用內建清單`); return { list: DEFAULT, d000: null }; }
}

async function probe() {
  fs.mkdirSync(P('probe'), { recursive: true }); const out = [];
  const { list, d000 } = await chainList(); out.push(`產業鏈 ${list.length} 條：${list.map(x => x.join(' ')).join('、')}`);
  if (d000) fs.writeFileSync(P('probe', 'D000.html'), d000);
  for (const c of ['J000', '5300']) { try { const h = await getPage(url(c), chainOk); fs.writeFileSync(P('probe', c + '.html'), h); } catch (e) { out.push(`${c} 抓不到：${e.message}`); } }
  // 細項可能在別的頁：列出 D000 頁上所有站內連結／AJAX 網址，並試抓幾個節點代碼當產業鏈頁（例 introduce.php?ic=D300）
  if (d000) { const links = [...new Set([...d000.matchAll(/(?:href|src|url|action)\s*[=:(]\s*["']([^"'#]+\.php[^"']*)["']|["']([\w\/]*\w+\.php\?[^"']*)["']/gi)].map(m => m[1] || m[2]))].filter(u => !/company_basic\.php/.test(u));
    out.push(`D000 頁上的 .php 連結 ${links.length} 個：${links.slice(0, 60).join('  ')}`);
    const nodes = [...new Set([...d000.matchAll(/ic_link_(\w+)/g)].map(m => m[1]))]; out.push(`D000 節點代碼：${nodes.join(' ')}`);
    for (const k of nodes.slice(0, 3)) { const r = await hit(url(k)); if (r.text) fs.writeFileSync(P('probe', `node_${k}.html`), r.text); out.push(`introduce.php?ic=${k}：HTTP ${r.status} ${r.bytes || 0} bytes、含 companyList ${r.text ? (r.text.match(/companyList_/g) || []).length : 0} 次、ic_link ${r.text ? (r.text.match(/ic_link_/g) || []).length : 0} 次`); }
    const other = links.filter(u => !/introduce\.php|company_chain\.php/.test(u) && (!/^https?:/.test(u) || u.includes('ic.tpex.org.tw'))).slice(0, 5);
    for (const [i, u] of other.entries()) { const r = await hit(new URL(u, BASE + '/').href); if (r.text) fs.writeFileSync(P('probe', `link_${i}.html`), r.text); out.push(`${u}：HTTP ${r.status} ${r.bytes || 0} bytes`); } }
  for (const s of ['6488', '2454']) { const r = await hit(`${BASE}/company_chain.php?stk_code=${s}`); if (r.text) fs.writeFileSync(P('probe', `company_chain_${s}.html`), r.text); out.push(`company_chain ${s}：HTTP ${r.status} ${r.bytes || 0} bytes ${r.err || ''}`); }
  for (const f of fs.readdirSync(P('probe')).filter(f => /^\w{4}\.html$/.test(f))) { const c = f.slice(0, 4);
    try { out.push(summary(c, L.parseChain(fs.readFileSync(P('probe', f), 'utf8'), c))); } catch (e) { out.push(`${c} 解析失敗：${e.message}`); } }
  out.push(`請求 ${nReq} 次${insecure ? '（憑證不驗證）' : ''}`);
  fs.writeFileSync(P('probe', 'summary.txt'), out.join('\n') + '\n'); console.log(out.join('\n'));
  if (!fs.readdirSync(P('probe')).some(f => /^\w{4}\.html$/.test(f))) { console.error('一頁產業鏈都沒抓到（網站連不到或被擋）'); process.exit(1); }
}

async function fetchAll() {
  const st = readJ(P('status.json'), { chains: {} }); st.chains ||= {};
  const { list, d000 } = await chainList(); st.list = list; const fail = [];
  for (const [c, nm] of list) {
    const s = st.chains[c]; const age = s && s.d ? (Date.parse(today) - Date.parse(s.d)) / 864e5 : 1e9;
    if (!FORCE && age < FRESH && fs.existsSync(rawFile(c))) { log(`${c} ${nm}：${s.d} 抓過，略過`); continue; }
    if (Date.now() - T0 > BUDGET) { log(`超過時間預算，${c} 之後下次再補`); fail.push(c + '（時間到）'); continue; }
    try { const h = c === 'D000' && d000 ? d000 : await getPage(url(c), chainOk); const R = L.parseChain(h, c);
      fs.mkdirSync(P('raw'), { recursive: true }); fs.writeFileSync(rawFile(c), L.gz(h));
      st.chains[c] = { d: today, name: R.name || nm, nodes: R.nodes.length, cos: new Set(R.nodes.flatMap(n => n.members.map(m => m.code))).size, warn: R.warn.slice(0, 10) };
      log(summary(c, R)); }
    catch (e) { fail.push(`${c} ${nm}（${e.message}）`); st.chains[c] = { ...(s || {}), err: e.message, errAt: today }; log(`${c} ${nm} 失敗：${e.message}`); }
    writeJ(P('status.json'), st, true); // 每條抓完就記，被中斷也不會白抓
  }
  st.fetched = today; st.req = nReq; st.insecure = insecure; st.fail = fail; writeJ(P('status.json'), st, true);
  log(`完成：請求 ${nReq} 次，失敗 ${fail.length} 條${fail.length ? '：' + fail.join('、') : ''}`);
  if (!fs.existsSync(P('raw')) || !fs.readdirSync(P('raw')).length) { console.error('一條產業鏈都沒抓到（網站連不到或被擋）'); process.exit(1); }
}

function buildAll() {
  const st = readJ(P('status.json'), { chains: {} }), list = st.list || DEFAULT, nameOf = new Map(list);
  const chains = [], bad = [];
  const codes = new Set([...(st.list || []).map(x => x[0]), ...(fs.existsSync(P('raw')) ? fs.readdirSync(P('raw')).filter(f => f.endsWith('.html.gz')).map(f => f.slice(0, -8)) : [])]);
  for (const c of codes) { if (!fs.existsSync(rawFile(c))) { bad.push(c + '（沒有抓到）'); continue; }
    try { const R = L.parseChain(L.gunz(fs.readFileSync(rawFile(c))), c); chains.push({ code: c, ...R, name: nameOf.get(c) || R.name || c }); }
    catch (e) { bad.push(`${c}（${e.message}）`); } }
  if (!chains.length) { console.error('沒有任何產業鏈可以組，不寫檔'); process.exit(1); }
  const d = Object.values(st.chains || {}).map(x => x.d).filter(Boolean).sort().pop() || today;
  const B = L.build(chains, d);
  writeJ(P('chains.json'), B.chains); writeJ(P('bycode.json'), B.bycode); writeJ(path.join(WEB, 'chain.json'), B.web);
  const sz = fs.statSync(path.join(WEB, 'chain.json')).size;
  log(`組好：${chains.length} 條產業鏈、${B.web.s.length} 個子產業、${Object.keys(B.bycode.by).length} 家公司；網站檔 ${(sz / 1024).toFixed(0)} KB（gzip ${(L.gz(fs.readFileSync(path.join(WEB, 'chain.json'), 'utf8')).length / 1024).toFixed(0)} KB）${bad.length ? `；沒組進去：${bad.join('、')}` : ''}`);
}

if (MODE === 'probe') await probe();
else if (MODE === 'fetch') await fetchAll();
else if (MODE === 'build') buildAll();
else { console.error('用法：fetch.mjs probe|fetch|build'); process.exit(2); }
