// 櫃買中心「產業價值鏈資訊平台」(https://ic.tpex.org.tw) 產業鏈頁解析＋組成網站用的族群檔（不需要任何套件）
//   頁面結構（2026 年各家公開爬蟲的寫法對照，見 tools/groups/fetch.mjs 檔頭）：
//     產業鏈清單：introduce.php 頁上的 <select id="ic_option"><option value="D000">半導體</option>…
//     產業鏈頁 introduce.php?ic=D000：
//       上／中／下游標題：<div class="chain-title-panel">上游</div>（人工智慧頁是 運算資源／核心技術／應用與服務）
//       子產業（節點）：<div id="ic_link_D100" class="company-chain-panel …">IC設計<span>註解</span></div>
//       公司名單：<div id="companyList_D100" title="IC設計">…<b>本國上市公司</b>…<a href="company_basic.php?stk_code=2454" title="聯發科">…
//         節點底下還分細項時（例：IC設計 → ASIC、記憶體IC…），細項是 subchain-company-list，第一個 <b> 是細項名稱
//         同一份名單在 <noscript> 裡會再出現一次：兩份都讀、合併去重
//   細項屬於哪個節點：先看細項代碼出現在哪個節點的區塊裡（版面），找不到就用「名單是哪個節點的子集合」判斷（資料本身）
//   只收台灣掛牌的上市、上櫃（本國＋外國 KY）；興櫃、創櫃、知名外國企業不收
import zlib from 'node:zlib';

export const gz = s => zlib.gzipSync(Buffer.from(s, 'utf8'), { level: 9 });
export const gunz = b => zlib.gunzipSync(b).toString('utf8');
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
export const unesc = s => String(s).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m);
export const text = s => unesc(String(s).replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<[^>]*>/g, ' ')).replace(/[\s\u00a0\u3000]+/g, ' ').trim();
const attrs = tag => { const o = {}; for (const m of tag.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)) o[m[1].toLowerCase()] = unesc(m[3] ?? m[4] ?? m[5] ?? ''); return o; };
const SECTION = /^(本國|外國)?(上市|上櫃|興櫃|創櫃)(公司)?$|^知名外國(企業|公司)$|^(本國|外國)?(上市|上櫃|興櫃|創櫃)/;
const LISTED = /^(本國|外國)?(上市|上櫃)/;
const TIER = { 上游: 0, 中游: 1, 下游: 2, 運算資源: 0, 核心技術: 1, 應用與服務: 2 };
const TIER_BY_COUNT = { 1: [1], 2: [0, 2], 3: [0, 1, 2] };
export const POS = ['上游', '中游', '下游'];
// 名稱後面的括號註解拿掉（例「電阻器材料(氧化鋁陶瓷基板、導電漿墨)」→「電阻器材料」）；拿掉後沒東西就留原樣
export const short = s => { const t = String(s).replace(/\s*[(（][^()（）]*[)）]\s*$/, '').trim(); return t || String(s).trim(); };

// 產業鏈清單：[[代碼, 名稱]]（找不到下拉選單就回 []，由呼叫端用內建清單）
export function parseChainList(html) {
  const m = /<select[^>]*id\s*=\s*["']?ic_option["']?[^>]*>([\s\S]*?)<\/select>/i.exec(html); if (!m) return [];
  const out = [], seen = new Set();
  for (const o of m[1].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)) { const v = (attrs(o[1]).value || '').trim(), n = text(o[2]);
    if (/^\w{4}$/.test(v) && n && !seen.has(v)) { seen.add(v); out.push([v, n]); } }
  return out;
}
// 頁面標題裡的產業鏈名稱（備用）：<h3>半導體產業鏈簡介</h3> 或 <title>… > 半導體</title>
export function chainTitle(html) {
  const h = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(html); if (h) { const t = text(h[1]).replace(/產業鏈簡介|產業鏈|簡介/g, '').trim(); if (t) return t; }
  const t = /<title>([\s\S]*?)<\/title>/i.exec(html); if (t) { const s = text(t[1]).split(/>|＞|\||-/).map(x => x.trim()).filter(Boolean).pop(); return s || ''; }
  return '';
}

// 一個 <div id="companyList_X"> 的內容：從開始標籤到配對的 </div>（數 div 巢狀）
function divBody(html, start) {
  const re = /<div\b|<\/div\s*>/gi; re.lastIndex = html.indexOf('>', start) + 1; let depth = 1, m;
  while ((m = re.exec(html))) { depth += m[0][1] === '/' ? -1 : 1; if (!depth) return html.slice(html.indexOf('>', start) + 1, m.index); }
  return html.slice(html.indexOf('>', start) + 1);
}
// 名單裡的公司：依 <b>區段標題</b> 判斷上市／上櫃；第一個不是區段標題的 <b> 是細項名稱
function listCompanies(body) {
  const out = [], seen = new Set(); let sec = null, name = '', sawSec = false, sub = false;
  if (/subchain-company-list/i.test(body)) sub = true;
  for (const t of body.matchAll(/<b\b[^>]*>([\s\S]*?)<\/b>|<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    if (t[1] != null) { const h = text(t[1]).replace(/\s/g, ''); if (SECTION.test(h)) { sec = h; sawSec = true; } else if (!name && h && !/\d{4}/.test(h)) name = h; continue; }
    const a = attrs(t[2]), m = /stk_code=(\w+)/.exec(a.href || ''); if (!m) continue;
    const code = m[1]; if (!/^\d{4}$/.test(code) || seen.has(code)) continue;   // 6 碼（ETF、權證）、英數（外國）不收
    if (sec ? !LISTED.test(sec) : sawSec) continue;
    const nm = (a.title || text(t[3]).replace(/^\d{4,6}\s*/, '')).trim();
    seen.add(code); out.push({ code, name: nm, mkt: sec ? (/上櫃/.test(sec) ? 'O' : 'L') : '' });
  }
  return { list: out, name, sub, sawSec };
}

// 產業鏈頁 → { name, nodes: [{k, name, pos, parent, members:[{code,name,mkt}]}], warn: [] }
//   k＝平台的節點／細項代碼；parent＝細項所屬節點的 k（節點本身是 null）
export function parseChain(html, chainCode) {
  const warn = [];
  const firstList = html.search(/id\s*=\s*["']?companyList_/i);
  const panel = firstList >= 0 ? html.slice(0, firstList) : html;
  // 上中下游標題位置
  const titles = [...panel.matchAll(/class\s*=\s*["'][^"']*chain-title-panel[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi)].map(m => ({ at: m.index, t: text(m[1]).replace(/\s/g, '') }));
  const byCount = TIER_BY_COUNT[titles.length] || TIER_BY_COUNT[3];
  const tierAt = at => { let i = -1; for (let j = 0; j < titles.length; j++) if (titles[j].at < at) i = j; if (i < 0) return 1; return TIER[titles[i].t] ?? byCount[Math.min(i, byCount.length - 1)]; };
  // 節點
  const nodes = new Map();
  for (const m of panel.matchAll(/<(\w+)\b([^>]*\bid\s*=\s*["']?ic_link_(\w+)["']?[^>]*)>/gi)) {
    const k = m[3]; if (nodes.has(k)) continue; const body = m[1].toLowerCase() === 'div' ? divBody(panel, m.index) : panel.slice(m.index + m[0].length, panel.indexOf('</' + m[1], m.index));
    const name = short(text(body.split(/<div\b/i)[0].replace(/<span\b[\s\S]*?<\/span>/gi, '').replace(/<br\s*\/?>/gi, '')).replace(/\s/g, ''));
    nodes.set(k, { k, name, pos: tierAt(m.index), parent: null, at: m.index, end: m.index + m[0].length + body.length, members: [] });
  }
  // 名單（每個 companyList_X 可能出現兩次：一般＋noscript）
  //   節點底下分細項時（2026-12 真實版面，例 IC設計）：名單裡有 <div id="sc_link_D110">►&nbsp;LED驅動IC&nbsp;(13家)</div> 和 <table id="sc_company_D110">…公司…</table>
  const lists = new Map(), scs = new Map();
  for (const m of html.matchAll(/<div\b([^>]*\bid\s*=\s*["']?companyList_(\w+)["']?[^>]*)>/gi)) {
    const k = m[2], a = attrs(m[1]), body = divBody(html, m.index), r = listCompanies(body);
    for (const x of body.matchAll(/\bid\s*=\s*["']?sc_link_(\w+)["']?[^>]*>([\s\S]*?)<\/div>/gi)) { const sk = x[1], nm = short(text(x[2]).replace(/^[►▶>\s]+/, '').replace(/\s*[(（]\s*\d+\s*家\s*[)）]\s*$/, ''));
      const S = scs.get(sk) || { k: sk, parent: k, name: '', members: new Map() }; scs.set(sk, S); if (!S.name && nm) S.name = nm; }
    for (const x of body.matchAll(/<table\b[^>]*\bid\s*=\s*["']?sc_company_(\w+)["']?[^>]*>([\s\S]*?)<\/table>/gi)) { const sk = x[1];
      const S = scs.get(sk) || { k: sk, parent: k, name: '', members: new Map() }; scs.set(sk, S);
      for (const c of listCompanies(x[2]).list) if (!S.members.has(c.code)) S.members.set(c.code, c); }
    const L = lists.get(k) || { k, title: '', name: '', sub: false, members: new Map() }; lists.set(k, L);
    if (!L.title && a.title) L.title = a.title.trim(); if (!L.name && r.name) L.name = r.name; if (r.sub) L.sub = true;
    for (const c of r.list) if (!L.members.has(c.code)) L.members.set(c.code, c);
  }
  for (const S of scs.values()) { if (!S.name) continue; const par = nodes.get(S.parent);
    nodes.set(S.k, { k: S.k, name: S.name, pos: par ? par.pos : 1, parent: par ? S.parent : null, at: -1, members: [...S.members.values()], sc: true }); }
  if (!nodes.size && !lists.size) throw new Error(`${chainCode}：找不到任何子產業（版面可能變了）`);
  if (!nodes.size) warn.push('找不到 ic_link_ 節點，只用名單');
  for (const L of lists.values()) { const n = nodes.get(L.k); if (n) { n.members = [...L.members.values()]; continue; }
    // 細項：名稱＝div title → 第一個非區段標題的 <b>；沒有名稱就跳過
    const name = (L.title || L.name || '').replace(/\s/g, ''); if (!name) { warn.push(`名單 ${L.k} 沒有名稱，略過`); continue; }
    nodes.set(L.k, { k: L.k, name, pos: null, parent: undefined, at: -1, members: [...L.members.values()], sub: true }); }
  // 細項所屬節點：①代碼在面板裡哪個節點的區塊裡出現（例 onclick="…('D110')"）②名單是哪個節點的子集合（重疊 ≥ 80%，取最小的那個）
  const top = [...nodes.values()].filter(n => n.parent === null);
  for (const s of nodes.values()) { if (s.parent !== undefined) continue;
    let par = null; const re = new RegExp(`(?<=['"_=(,])${s.k}(?=['"&),])`, 'g'); let m;
    while (!par && (m = re.exec(panel))) { const own = top.filter(n => n.at <= m.index).sort((a, b) => b.at - a.at)[0]; if (own && own.k !== s.k) par = own; }
    if (!par && s.members.length) { const S = new Set(s.members.map(c => c.code)); let best = null;
      for (const n of top) { const N = new Set(n.members.map(c => c.code)); let hit = 0; for (const c of S) if (N.has(c)) hit++;
        if (hit / S.size >= 0.8 && N.size >= S.size && (!best || N.size < best.members.length)) best = n; }
      par = best; }
    s.parent = par ? par.k : null; s.pos = par ? par.pos : 1; if (!par) warn.push(`細項 ${s.k} ${s.name} 找不到所屬節點`); }
  // 節點沒有自己的名單、但有細項：節點名單＝細項聯集
  for (const n of top) if (!n.members.length) { const u = new Map(); for (const s of nodes.values()) if (s.parent === n.k) for (const c of s.members) if (!u.has(c.code)) u.set(c.code, c); n.members = [...u.values()]; }
  const out = [...nodes.values()].map(({ k, name, pos, parent, members }) => ({ k, name, pos, parent, members }));
  if (!out.some(n => n.members.length)) warn.push('所有子產業都沒有上市櫃公司（版面可能變了）');
  return { name: chainTitle(html), nodes: out, warn };
}

// 全部產業鏈 → 三份輸出
//   chains.json：[{ code, name, subs: [{ k, name, pos:'上游'…, parent, codes:[…] }] }]（研究、人看）
//   bycode.json：{ 代號: { name, mkt, g: [{ chain, sub, pos, parent? }] } }
//   web：網站用（web/data/groups/chain.json，越小越好）：
//     { v:1, d, src, ch:[[代碼,名稱]], s:[[產業鏈索引, 名稱, 位置 0上1中2下, 上層索引或 -1, 子產業代碼, "代號,代號,…"]], nm:"代號名稱|代號名稱|…", ky:"上櫃代號…" }
export function build(chains, d) {
  const C = [], by = {}, names = new Map(), mkt = new Map();
  for (const ch of chains) {
    const subs = ch.nodes.filter(n => n.members.length).map(n => ({ k: n.k, name: n.name, pos: POS[n.pos] || '中游', parent: n.parent || null, codes: n.members.map(c => c.code) }));
    for (const n of ch.nodes) for (const c of n.members) { if (c.name && !names.has(c.code)) names.set(c.code, c.name); if (c.mkt && !mkt.has(c.code)) mkt.set(c.code, c.mkt); }
    const nm = Object.fromEntries(ch.nodes.map(n => [n.k, n.name]));
    for (const s of subs) for (const c of s.codes) { (by[c] ||= { name: '', mkt: '', g: [] }).g.push({ chain: ch.name, sub: s.name, pos: s.pos, ...(s.parent ? { parent: nm[s.parent] || s.parent } : {}) }); }
    C.push({ code: ch.code, name: ch.name, subs });
  }
  for (const c in by) { by[c].name = names.get(c) || ''; by[c].mkt = mkt.get(c) || ''; }
  const sorted = Object.fromEntries(Object.keys(by).sort().map(c => [c, by[c]]));
  const s = [];
  C.forEach((ch, i) => { const base = s.length, idx = new Map(ch.subs.map((x, j) => [x.k, base + j]));
    for (const x of ch.subs) s.push([i, x.name, POS.indexOf(x.pos), x.parent && idx.has(x.parent) ? idx.get(x.parent) : -1, x.k, [...x.codes].sort().join(',')]); });
  const codes = Object.keys(sorted);
  const web = { v: 1, d, src: '櫃買中心產業價值鏈資訊平台 ic.tpex.org.tw', ch: C.map(x => [x.code, x.name]), s,
    nm: codes.map(c => c + (names.get(c) || '')).join('|'), otc: codes.filter(c => mkt.get(c) === 'O').join(',') };
  return { chains: { d, src: 'https://ic.tpex.org.tw', chains: C }, bycode: { d, src: 'https://ic.tpex.org.tw', by: sorted }, web };
}
