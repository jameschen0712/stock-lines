// K 線圖的族群標籤＋同族群名單（chart.html：單獨開、別頁的 K 線圖視窗〔StockViewer 的 iframe〕都有）
//   標籤：股票名稱旁多個小標籤——產業鏈子產業（例「矽晶圓」「IC/晶圓製造」，櫃買中心產業價值鏈資訊平台，資料 web/data/groups/chain.json，
//     tools/groups/ ＋ .github/workflows/groups.yml 產生；K 線圖打開時才讀一次），最多顯示 3 個，其餘收進「＋N」；官方產業別（例「半導體」）放最後或收進展開
//     產業鏈資料還沒有（檔案不存在）時只顯示官方產業別。點一下在原畫面展開同族群名單（不換頁；手機是底部抽屜）
//   名單每列：☆ 加入自選股（web/watchadd.js）、現價、今日漲跌、多空狀態（K 棒狀態）、日／週星星、買賣點標籤（web/brkpts.js 同一套判斷）、高檔買點（web/highbuy.js）
//     可依成交值／漲跌／強度排序；點一列直接換到那檔（換 #代號，不重載），之後上一檔／下一檔照族群順序（在 K 線圖視窗裡由外層 viewer.js 換順序，面板上有「回到原名單順序」）
//   資料：daily_plan_public 的 scan（雷達名單，產業別欄和雷達同一份）、strat.mkt、strat.near（只讀一次）＋ /api/livescan（全市場即時價，伺服器已快取；只有打開名單時才讀，盤中每分鐘更新）
//     不逐檔打 /api/lines。官方產業別的名單＝雷達範圍（成交值夠的上市櫃普通股）；產業鏈名單是平台列的全部上市櫃公司，
//     不在雷達範圍（成交值小）的只列名稱代號、標「成交量小，不在雷達範圍」，點了一樣換 K 線圖
//   族群資料結構預留「一檔可以屬於多個族群、族群來源可以不同」（之後加概念股）：族群 id＝「來源:代碼」，例如 ind:24；SRC 每個來源給 of(代號)→[代碼…]、members(代碼)→[代號…]、name(代碼)
//   買賣點標籤（和雷達「選股篩選」名單同一套，見 web/radar.js 的 bsBuild；這裡不問 /api/brkbatch，所以今天剛突破、K 線圖上早就買了的那種，要等收盤更新後才會改成「還沒賣」）：
//     上一個收盤的新買點（brkNew）→「今天開盤買」；還在持有期間（brkHold，舊資料退回 brkHeld）→「買點 M/D，還沒賣（現價比買進價 ±x%）」＋盤中低於賣點臨界價提醒；
//     還差一點的基準表（brkAll）× 即時價 →「盤中買點，看收盤」；大盤濾網沒過時旁邊加小字
(function (G) {
  if (G.GroupPanel) return;
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  const sd = d => String(d || '').slice(5).replace('-', '/').replace(/^0/, '').replace(/\/0/, '/');
  const ST = [['多頭強', '#ef4444'], ['多頭整理', '#22d3ee'], ['空頭反彈', '#e040fb'], ['空頭', '#22c55e']];
  // 官方產業別代碼（證交所／櫃買中心；和 web/radar.js 的 IND 同一份）
  const IND = { '01': '水泥', '02': '食品', '03': '塑膠', '04': '紡織纖維', '05': '電機機械', '06': '電器電纜', '08': '玻璃陶瓷', '09': '造紙', '10': '鋼鐵', '11': '橡膠', '12': '汽車', '14': '建材營造', '15': '航運', '16': '觀光餐旅', '17': '金融保險', '18': '貿易百貨', '19': '綜合', '20': '其他', '21': '化學', '22': '生技醫療', '23': '油電燃氣', '24': '半導體', '25': '電腦及週邊', '26': '光電', '27': '通信網路', '28': '電子零組件', '29': '電子通路', '30': '資訊服務', '31': '其他電子', '32': '文化創意', '33': '農業科技', '34': '電子商務', '35': '綠能環保', '36': '數位雲端', '37': '運動休閒', '38': '居家生活' };
  // scan 欄位（見 updater/plan.js buildScan；和 web/radar.js 的 K 相同）
  const K = { code: 0, name: 1, tw: 2, ind: 3, close: 4, chg: 5, st: 6, run: 8, rk60: 14, val: 15, star: 27 };
  const SBIT = [[1, '日趨勢'], [2, '日資金'], [4, '日動能'], [8, '週趨勢'], [16, '週資金'], [32, '週動能']];
  const tnow = () => { const t = new Date(Date.now() + 8 * 3600e3); return { hm: t.toISOString().slice(11, 16), wd: t.getUTCDay(), date: t.toISOString().slice(0, 10) }; };
  const mOpen = () => { const t = tnow(); return t.wd >= 1 && t.wd <= 5 && t.hm >= '08:55' && t.hm <= '13:35'; };
  const LS = { get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  const EMBED = (() => { try { return document.documentElement.classList.contains('embed') && G.parent !== G; } catch (e) { return false; } })();

  let SB = null, P = null, PL = null, BYC = new Map(), LIVE = null, LIVEAT = 0, LIVEBUSY = false, LIVET = null;
  let CODE = null, NAME = '', OPEN = false, GID = null, SORT = LS.get('gpSort', 'val');
  let EXP = false; // 「＋N」展開了沒（換股就收起）
  let CH = null, CHL = null; // 產業鏈資料：{ ch:[[代碼,名稱]], subs:[{chain,name,pos,parent,key,codes}], by: Map(代號→[子產業索引]), nm: Map(代號→名稱), otc: Set }
  let NAV = null; // 族群順序：{ gid, items: [{code,name}] }（在 K 線圖視窗裡：外層 viewer 確認換好順序後才有）

  // ---------- 族群來源（之後加概念股：在 SRC 加一個來源即可，id＝來源:代碼）----------
  const POS = ['上游', '中游', '下游'];
  // 標籤順序：最大的細項 → 它的上層節點 → 其他節點（範圍小的在前）→ 其他細項（範圍大的在前）；同名只留一個
  const chOf = c => { if (!CH) return []; const all = CH.by.get(c) || [], sz = i => CH.subs[i].codes.length;
    const lv = all.filter(i => CH.subs[i].parent >= 0).sort((a, b) => sz(b) - sz(a) || a - b), nd = all.filter(i => CH.subs[i].parent < 0).sort((a, b) => sz(a) - sz(b) || a - b);
    const L = lv.length ? [lv[0], ...nd.filter(i => i === CH.subs[lv[0]].parent), ...nd.filter(i => i !== CH.subs[lv[0]].parent), ...lv.slice(1)] : nd;
    const seen = new Set(), out = []; for (const i of L) { const n = CH.subs[i].name; if (seen.has(n)) continue; seen.add(n); out.push(String(i)); } return out; };
  const chInfo = k => { const s = CH && CH.subs[+k]; if (!s) return ''; const par = s.parent >= 0 ? CH.subs[s.parent].name : ''; return `${s.chain}產業鏈｜${POS[s.pos] || ''}${par ? `｜${par} › ${s.name}` : ''}`; };
  const SRC = {
    ch: { label: '產業鏈', of: chOf, name: k => (CH && CH.subs[+k] ? CH.subs[+k].name : k), info: chInfo, members: k => (CH && CH.subs[+k] ? CH.subs[+k].codes : []) },
    ind: { label: '官方產業別', info: () => '官方產業別（證交所／櫃買中心）', of: c => { const r = BYC.get(c); return r && r[K.ind] ? [String(r[K.ind])] : []; }, name: k => IND[k] || `產業 ${k}`,
      members: k => P ? P.scan.filter(r => String(r[K.ind] || '') === k).map(r => r[K.code]) : [] },
  };
  const gidOf = (src, k) => src + ':' + k, parse = id => { const i = String(id).indexOf(':'); return { src: id.slice(0, i), key: id.slice(i + 1) }; };
  function groupsOf(code) { const out = []; for (const s in SRC) for (const k of SRC[s].of(code)) { const name = SRC[s].name(k); if (out.some(g => g.name === name)) continue; /* 產業鏈和官方產業別同名（例：都是「其他」）只留一個 */ out.push({ id: gidOf(s, k), src: s, key: k, name }); } return out; }
  function members(id) { const { src, key } = parse(id); return SRC[src] ? SRC[src].members(key) : []; }
  const gname = id => { const { src, key } = parse(id); return SRC[src] ? SRC[src].name(key) : id; };
  const ginfo = id => { const { src, key } = parse(id); return SRC[src] && SRC[src].info ? SRC[src].info(key) : ''; };
  const nameOf = c => { const r = BYC.get(c); return r ? r[K.name] : CH && CH.nm.get(c) || c; };

  // ---------- 資料 ----------
  function load() {
    if (PL) return PL; if (!SB) return Promise.resolve(null);
    PL = (async () => { try {
      const { data, error } = await SB.from('daily_plan_public').select('d,scan:data->scan,mkt:data->strat->mkt,near:data->strat->near').order('d', { ascending: false }).limit(1);
      if (error) throw error; const p = data && data[0]; if (!p || !Array.isArray(p.scan)) return null;
      P = { d: p.d, scan: p.scan, mkt: p.mkt || null, near: p.near || null }; BYC = new Map(P.scan.map(r => [r[K.code], r])); return P;
    } catch (e) { PL = null; return null; } })();
    return PL;
  }
  // 產業鏈資料（web/data/groups/chain.json，格式見 tools/groups/lib.mjs build）：只讀一次；沒有這個檔就只用官方產業別
  function loadChain() {
    if (CHL) return CHL;
    CHL = (async () => { try { const r = await fetch('data/groups/chain.json'); if (!r.ok) return null; const j = await r.json(); if (!j || j.v !== 1 || !Array.isArray(j.s)) return null;
      const subs = j.s.map(x => ({ chain: (j.ch[x[0]] || [])[1] || '', name: x[1], pos: x[2], parent: x[3], key: x[4], codes: x[5] ? String(x[5]).split(',') : [] })), by = new Map();
      subs.forEach((s, i) => { for (const c of s.codes) { const a = by.get(c); if (a) a.push(i); else by.set(c, [i]); } });
      const nm = new Map(String(j.nm || '').split('|').filter(Boolean).map(x => [x.slice(0, 4), x.slice(4)]));
      CH = { d: j.d, ch: j.ch, subs, by, nm, otc: new Set(String(j.otc || '').split(',').filter(Boolean)) }; return CH;
    } catch (e) { return null; } })();
    return CHL;
  }
  const liveOn = () => !!(P && LIVE && LIVE.q && LIVE.md && LIVE.md === tnow().date && LIVE.md > P.d && !LIVE.done);
  const lq = c => liveOn() ? LIVE.q[c] || null : null;
  const pxOf = r => { const z = lq(r[K.code]); return z && z[0] ? z[0] : r[K.close]; };
  const chgOf = r => { const z = lq(r[K.code]); return z && z[0] && z[6] ? z[0] / z[6] - 1 : z ? null : r[K.chg]; };
  const starV = r => { const z = lq(r[K.code]); if (z && Number.isInteger(z[5])) return z[5]; const v = r.length > K.star ? r[K.star] : null; return Number.isInteger(v) ? v : null; };
  const lsNeed = () => { const t = tnow(); return !!P && t.wd >= 1 && t.wd <= 5 && t.hm >= '09:00' && P.d < t.date; };
  async function liveFetch(force) {
    if (LIVEBUSY || !OPEN || !lsNeed() || document.hidden || !G.authFetch) return; if (!force && LIVE && Date.now() - LIVEAT < 55e3) return;
    if (LIVE && LIVE.after && !LIVE.stale && tnow().hm >= '13:36') return;
    LIVEBUSY = true; try { const r = await G.authFetch(SB, '/api/livescan'); const j = r.ok ? await r.json() : null; if (j && j.q && (Object.keys(j.q).length || !LIVE)) { LIVE = j; LIVEAT = Date.now(); if (OPEN) render(); } }
    catch (e) { } finally { LIVEBUSY = false; } }
  function liveStart() { liveFetch(true); if (!LIVET) LIVET = setInterval(() => { if (OPEN && tnow().hm < '13:36') liveFetch(); }, 60000); }

  // ---------- 買賣點標籤（和雷達選股篩選名單同一套；見檔頭）----------
  function bsOf(r) {
    const BP = G.BrkPts; if (!BP || !P || !P.near) return ''; const c = r[K.code], D = P.d, NEAR = P.near, MK = P.mkt;
    const t = tnow(), open = mOpen(), lv = liveOn(), p = pxOf(r);
    const bToday = t.date > D && t.wd >= 1 && t.wd <= 5 && !(LIVE && LIVE.md && t.hm >= '09:05' && LIVE.md < t.date);
    const f = BP.mkState(MK, MK && MK.close); const bad = f && !f.ok ? ' <span class="dnc small rbsf">大盤濾網沒過</span>' : '';
    const hc = h => { const x = BP.hiChip(h); return x ? ' ' + x : ''; };
    const z0 = (BP.brkNew(NEAR, D) || []).find(z => z[0] === c);
    if (z0) return `<b class="upc">${bToday ? '今天開盤買' : '下個交易日開盤買'}</b><span class="muted small">（${sd(D)} 收盤買點）</span>${hc(BP.hiNew(z0))}${bad}`;
    const y = (BP.holdAll(NEAR) || []).find(y => y[0] === c);
    if (y) { const d = y[2] ? p / y[2] - 1 : null, thr = y[3];
      let s = `<span class="rbsh">買點 ${sd(BP.ymd6(y[1]))}，還沒賣</span>${d != null ? `<span class="rbsh">（現價比買進價 <b class="${cls(d)}">${pct(d, 1)}</b>）</span>` : ''}${hc(y[4] || null)}`;
      if (lv && Number.isFinite(thr) && thr > 0 && p < thr) s += ` <span class="dnc small">${open ? '盤中' : '今天收盤'}低於 ${fmt(thr)}，${open ? '收盤還在下面就出現賣點' : '每日更新後確認賣點'}</span>`;
      return s; }
    if (lv) { const z = BP.cands(NEAR).find(z => z[0] === c); if (z) { const { ok } = BP.candOk(z, p, z[4] != null ? z[4] : undefined, undefined);
      if (ok) { const hh = hc(BP.hiLive(z, p)), fl = BP.mkState(MK, MK && MK.close), bl = fl && !fl.ok ? ' <span class="dnc small rbsf">大盤濾網沒過</span>' : '';
        return open ? `<b class="rbsl">盤中買點</b><span class="rbsl">，看收盤</span>${hh}${bl}` : `<b class="upc">今天收盤買點</b><span class="upc">，下個交易日開盤買</span>${hh}${bl}`; } } }
    return ''; }
  // 日／週星星（和雷達、自選股同一套位元）
  function starHtml(r) { const v = starV(r); if (v == null) return '';
    const one = (lab, bits) => `<span class="wstars"><small class="muted">${lab}</small>${bits.map(([b, n]) => `<i class="${v & b ? 'sup' : 'sdn'}" title="${n}${v & b ? '翻多' : '翻空'}">★</i>`).join('')}</span>`;
    const day = v & 256 ? '<span class="wstars muted" title="讀不到今天的參考價，日三線先不算"><small>日</small>—</span>' : one('日', SBIT.slice(0, 3));
    const wk = v & 64 ? '<span class="wstars muted" title="上市太短，週 K 三條線算不出來"><small>週</small>新股</span>' : one('週', SBIT.slice(3));
    return `<span class="rstar">${day}${wk}</span>`; }

  // ---------- 標籤（股票名稱旁）----------
  const MAXTAG = 3;
  function tagsHtml() {
    if (!CODE || (!P && !CH)) return ''; const gs = groupsOf(CODE); if (!gs.length) return '';
    const nav = NAV && NAV.items.length ? (() => { const i = NAV.items.findIndex(x => x.code === CODE); return i < 0 ? '' : EMBED
      ? `<span class="gpnav muted small">族群順序 ${i + 1}/${NAV.items.length}<button class="ghost small" data-gprestore>回到原名單順序</button></span>`
      : `<span class="gpnav"><button class="ghost small" data-gpstep="-1" title="族群裡的上一檔">◀</button><span class="muted small">${i + 1}/${NAV.items.length}</span><button class="ghost small" data-gpstep="1" title="族群裡的下一檔">▶</button><button class="ghost small" data-gprestore title="不照族群順序">✕</button></span>`; })() : '';
    const one = g => `<button class="gptag ${g.src === 'ind' ? 'gpind' : ''} ${OPEN && GID === g.id ? 'on' : ''}" data-gp="${esc(g.id)}" title="${esc(ginfo(g.id))}：點一下看同族群的其他股票">${esc(g.name)} <span aria-hidden="true">${OPEN && GID === g.id ? '▾' : '›'}</span></button>`;
    // 產業鏈標籤最多顯示 3 個，其餘＋官方產業別收進「＋N」；產業鏈標籤不到 3 個時官方產業別直接放最後
    const ch = gs.filter(g => g.src !== 'ind'), ind = gs.filter(g => g.src === 'ind');
    let vis = ch.slice(0, MAXTAG), rest = ch.slice(MAXTAG).concat(ind);
    if (ch.length < MAXTAG) { vis = ch.concat(ind); rest = []; }
    const act = OPEN && rest.some(g => g.id === GID); // 打開的是收起來的那個：也要看得到
    const shown = EXP || act ? vis.concat(rest) : vis;
    const more = rest.length ? (EXP ? `<button class="gptag gpmore" data-gpmore title="收起">收起</button>` : act ? '' : `<button class="gptag gpmore" data-gpmore title="${esc(rest.map(g => g.name).join('、'))}">＋${rest.length}</button>`) : '';
    return shown.map(one).join('') + more + nav; }
  function paintTags() { const el = document.getElementById('gptags'); if (el) el.innerHTML = tagsHtml(); }

  // ---------- 名單 ----------
  const SORTS = [['val', '成交值'], ['chg', '漲跌'], ['rk', '強度']];
  // 族群名單：雷達範圍裡的照排序，不在雷達範圍（成交值小、沒有即時資料）的放最後、照代號
  function itemsOf(id) { const all = members(id), inR = [], out = [];
    for (const c of all) { const r = BYC.get(c); if (r) inR.push(r); else out.push(c); }
    const by = { val: (a, b) => b[K.val] - a[K.val], chg: (a, b) => (chgOf(b) ?? -9) - (chgOf(a) ?? -9), rk: (a, b) => (a[K.rk60] ?? 9) - (b[K.rk60] ?? 9) }[SORT] || (() => 0);
    return inR.sort(by).map(r => ({ c: r[K.code], r })).concat(out.sort().map(c => ({ c, r: null }))); }
  const rowsOf = id => itemsOf(id).filter(x => x.r).map(x => x.r);
  const mobile = () => G.matchMedia && G.matchMedia('(max-width:640px)').matches;
  function box() { let el = document.getElementById('gpanel'); if (el) return el;
    el = document.createElement('section'); el.id = 'gpanel'; el.className = 'gpanel hidden'; el.setAttribute('aria-label', '同族群名單');
    const t = $('#title'); if (t) t.after(el); else document.body.appendChild(el);
    const bk = document.createElement('div'); bk.id = 'gpback'; bk.className = 'gpback hidden'; bk.onclick = () => close(); document.body.appendChild(bk);
    el.addEventListener('click', onClick); return el; }
  function render() {
    const el = box(); if (!OPEN || !GID || !P) { el.classList.add('hidden'); $('#gpback').classList.add('hidden'); return; }
    const IT = itemsOf(GID), L = IT.filter(x => x.r).map(x => x.r), lv = liveOn(), N = L.length, NO = IT.length - N, up = L.filter(r => r[K.st] <= 1).length;
    const inNav = NAV && NAV.gid === GID, isCh = parse(GID).src !== 'ind';
    const others = CODE ? groupsOf(CODE) : [], sw = others.length > 1 || (others.length && !others.some(g => g.id === GID))
      ? `<div class="gpsw" role="tablist" aria-label="${esc(nameOf(CODE))} 的其他族群"><span class="muted small">${esc(nameOf(CODE))} 的族群：</span>${others.map(g => `<button class="ghost small ${g.id === GID ? 'on' : ''}" data-gpsw="${esc(g.id)}" title="${esc(ginfo(g.id))}">${esc(g.name)}</button>`).join('')}</div>` : '';
    el.innerHTML = `${sw}<div class="gphead"><b>${esc(gname(GID))}</b><span class="muted small">${esc(ginfo(GID))}</span><span class="muted small">${N} 檔${NO ? `＋成交量小 ${NO} 檔` : ''}｜多頭 ${N ? Math.round(up / N * 100) : 0}%｜${lv ? `即時價 ${esc(LIVE.qHm || '')}` : `${sd(P.d)} 收盤`}</span>
        <span class="gpsort">${SORTS.map(([k, n]) => `<button class="ghost small ${SORT === k ? 'on' : ''}" data-gpsort="${k}">${n}</button>`).join('')}</span>
        ${inNav && EMBED ? '<button class="ghost small" data-gprestore>回到原名單順序</button>' : ''}<button class="ghost small gpx" data-gpclose title="收起">✕</button></div>
      <p class="muted small gpnote">點一列換到那檔，上一檔／下一檔會照這個族群的順序${EMBED ? '（「回到原名單順序」換回原本的名單）' : ''}。${isCh ? `分類來自櫃買中心產業價值鏈資訊平台${CH && CH.d ? `（${sd(CH.d)} 更新）` : ''}；成交值小、不在雷達範圍的只列名稱代號。` : '範圍是雷達的股票（成交值夠的上市櫃普通股）。'}</p>
      <div class="gplist">${IT.map(({ c, r }) => { if (!r) { const nm = nameOf(c);
          return `<div class="gprow gpout ${c === CODE ? 'on' : ''}" data-gpcode="${esc(c)}" role="button" tabindex="0">
          <span class="gpnm">${G.WatchAdd ? WatchAdd.rowStar(c, nm) : ''}<b>${esc(nm)}</b> <span class="cd">${esc(c)}</span>${CH && CH.otc.has(c) ? '<span class="muted small">・上櫃</span>' : ''}</span>
          <span class="gpoutnote muted small">成交量小，不在雷達範圍<a class="gpkl" href="chart.html#${esc(c)}" data-gpcode-link="${esc(c)}">看 K 線 ›</a></span></div>`; }
        const s = ST[r[K.st]] || ['—', '#64748b'], ch = chgOf(r), rk = r[K.rk60], bs = bsOf(r);
        return `<div class="gprow ${c === CODE ? 'on' : ''}" data-gpcode="${esc(c)}" role="button" tabindex="0">
          <span class="gpnm">${G.WatchAdd ? WatchAdd.rowStar(c, r[K.name]) : ''}<b>${esc(r[K.name])}</b> <span class="cd">${esc(c)}</span>${r[K.tw] ? '' : '<span class="muted small">・上櫃</span>'}${starHtml(r)}${bs ? `<span class="rbs">${bs}</span>` : ''}</span>
          <span><span class="tag" style="background:${s[1]}">${s[0]}</span></span>
          <span class="rn">${fmt(pxOf(r))}</span><span class="rn ${cls(ch)}">${pct(ch, 2)}</span>
          <span class="rn gpk">${rk != null ? `前 ${Math.max(1, Math.round(rk * 100))}%` : '—'}</span><span class="rn gpk">${r[K.val] >= 100 ? fmt(r[K.val] / 100, 1) + ' 億' : r[K.val] + ' 百萬'}</span></div>`; }).join('') || '<p class="muted">這個族群沒有上市櫃股票。</p>'}</div>`;
    el.classList.remove('hidden'); $('#gpback').classList.toggle('hidden', !mobile()); document.body.classList.toggle('gpopen', mobile());
    if (G.WatchAdd) WatchAdd.paint(el);
    // 目前這一檔不在看得到的範圍：名單自己捲過去（只捲名單，不捲整頁）
    const on = el.querySelector('.gprow.on'), l = el.querySelector('.gplist'); if (on && l) { const y = on.getBoundingClientRect().top - l.getBoundingClientRect().top + l.scrollTop;
      if (y < l.scrollTop || y > l.scrollTop + l.clientHeight - on.offsetHeight) l.scrollTop = Math.max(0, y - 40); } }
  function close() { OPEN = false; const el = document.getElementById('gpanel'); if (el) el.classList.add('hidden'); const bk = document.getElementById('gpback'); if (bk) bk.classList.add('hidden'); document.body.classList.remove('gpopen'); paintTags(); }
  function openGroup(id, keep) { if (OPEN && GID === id && !keep) { close(); return; } GID = id; OPEN = true; paintTags(); render(); liveStart(); }

  // ---------- 換股、族群順序 ----------
  function go(code) {
    const items = itemsOf(GID).map(x => ({ code: x.c, name: x.r ? x.r[K.name] : nameOf(x.c) }));
    if (EMBED) { try { G.parent.postMessage({ __gp: 'set', code, items, gid: GID, label: gname(GID) }, location.origin); } catch (e) { location.hash = code; } } // 外層 viewer 換順序並換股票
    else { NAV = { gid: GID, items }; if (code !== CODE) location.hash = code; else paintTags(); }
    if (mobile()) close(); else render(); }
  function step(d) { if (!NAV) return; const L = NAV.items, i = L.findIndex(x => x.code === CODE); if (!L.length) return; const n = L[((i < 0 ? 0 : i) + d + L.length) % L.length]; location.hash = n.code; }
  function restore() { if (EMBED) { try { G.parent.postMessage({ __gp: 'restore' }, location.origin); } catch (e) { } } else { NAV = null; paintTags(); if (OPEN) render(); } }
  function onClick(e) {
    const t = e.target; if (!t.closest) return;
    const so = t.closest('[data-gpsort]'); if (so) { SORT = so.dataset.gpsort; LS.set('gpSort', SORT); render(); return; }
    if (t.closest('[data-gpclose]')) { close(); return; }
    if (t.closest('[data-gprestore]')) { restore(); return; }
    const sw = t.closest('[data-gpsw]'); if (sw) { openGroup(sw.dataset.gpsw, true); return; }
    const kl = t.closest('[data-gpcode-link]'); if (kl) { e.preventDefault(); go(kl.dataset.gpcodeLink); return; }
    if (t.closest('[data-wa], .hbw, [data-hbtip], a, input, select')) return; // ☆、高檔說明：各自處理，不換股
    const row = t.closest('[data-gpcode]'); if (row) go(row.dataset.gpcode); }
  document.addEventListener('click', e => { const t = e.target; if (!t || !t.closest) return; if (t.closest('#gpanel')) return;
    const g = t.closest('[data-gp]'); if (g) { e.preventDefault(); openGroup(g.dataset.gp); return; }
    if (t.closest('#gptags [data-gpmore]')) { e.preventDefault(); EXP = !EXP; paintTags(); return; }
    const s = t.closest('[data-gpstep]'); if (s) { e.preventDefault(); step(+s.dataset.gpstep); return; }
    if (t.closest('#gptags [data-gprestore]')) { e.preventDefault(); restore(); } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && OPEN && mobile()) close();
    if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.matches && e.target.matches('.gprow[data-gpcode]')) { e.preventDefault(); go(e.target.dataset.gpcode); } });
  // 外層 viewer：族群順序換好了／回到原名單順序了／重新打開視窗（換了名單）
  G.addEventListener('message', e => { if (e.origin !== location.origin || !e.data || e.data.__gp !== 'mode') return;
    NAV = e.data.on && Array.isArray(e.data.items) ? { gid: e.data.gid, items: e.data.items } : null; paintTags(); if (OPEN) render(); });
  G.addEventListener('resize', () => { if (OPEN) { $('#gpback') && $('#gpback').classList.toggle('hidden', !mobile()); document.body.classList.toggle('gpopen', mobile()); } }, { passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && OPEN) liveFetch(); });

  // K 線圖換到某一檔、標題畫好之後呼叫：標籤放進 #gptags（標題裡的空位），名單打開著就跟著標出目前這一檔
  function mount(code, name) {
    if (code !== CODE) EXP = false; CODE = code; NAME = name || ''; paintTags();
    if (NAV && !NAV.items.some(x => x.code === code) && !EMBED) NAV = null; // 單獨開：搜尋換到族群外的股票就不再照族群順序
    const after = () => { if (CODE !== code) return; paintTags();
      if (OPEN && P) { const gs = groupsOf(code); if (!(NAV && NAV.gid === GID) && gs.length && !gs.some(g => g.id === GID)) GID = gs[0].id; render(); } };
    loadChain().then(after); load().then(p => { if (p) after(); }); }
  function init(sb) { if (sb) SB = sb; style(); }
  const slot = () => '<span id="gptags" class="gptags"></span>';
  function style() { if (document.getElementById('gpstyle')) return; const s = document.createElement('style'); s.id = 'gpstyle'; s.textContent = `
.gptags{display:inline-flex;flex-wrap:wrap;gap:6px;align-items:center}.gptags:empty{display:none}
.gptag{background:#13212f;border:1px solid #2a3a4d;color:#93c5fd;border-radius:99px;padding:1px 10px;font-size:13px;line-height:1.6;cursor:pointer;white-space:nowrap;max-width:14em;overflow:hidden;text-overflow:ellipsis}.gptag:hover,.gptag.on{border-color:#60a5fa;background:#172a40}
.gptag.gpind{color:#cbd5e1;border-style:dashed}.gptag.gpmore{color:#94a3b8;padding:1px 8px}
.gpsw{display:flex;gap:4px;flex-wrap:nowrap;overflow-x:auto;align-items:center;margin:0 0 6px;padding-bottom:2px;scrollbar-width:thin}.gpsw button{white-space:nowrap;flex:none}.gpsw .on{border-color:#60a5fa;color:#93c5fd;background:#172a40}.gpsw>span{flex:none}
.gprow.gpout{grid-template-columns:minmax(0,2.6fr) minmax(0,3.3fr)}.gpoutnote{display:flex;gap:10px;justify-content:flex-end;align-items:center;flex-wrap:wrap}.gpoutnote a{color:#93c5fd;white-space:nowrap}
.gpnav{display:inline-flex;gap:4px;align-items:center}.gpnav button{padding:1px 8px}
.gpanel{margin:6px 14px 4px;border:1px solid #22324a;border-radius:10px;background:#0f1824;padding:8px 10px}.gpanel.hidden,.gpback.hidden{display:none}
.gphead{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center}.gphead .gpsort{display:inline-flex;gap:4px;margin-left:auto}.gphead .gpsort .on{border-color:#60a5fa;color:#93c5fd}.gphead .gpx{padding:1px 8px}
.gpnote{margin:4px 0 6px}
.gplist{max-height:340px;overflow:auto;overscroll-behavior:contain}
.gprow{display:grid;grid-template-columns:minmax(0,2.6fr) minmax(0,.9fr) repeat(4,minmax(0,.8fr));gap:6px;align-items:center;padding:7px 4px;border-bottom:1px solid #1c2a3b;cursor:pointer;font-variant-numeric:tabular-nums}
.gprow:hover,.gprow.on{background:#13212f}.gprow.on{box-shadow:inset 3px 0 0 #60a5fa}.gprow .rn{text-align:right;white-space:nowrap}.gprow .cd{color:var(--muted)}
.gprow .rbs{display:block;margin-top:3px;font-size:12px;line-height:1.45;color:#cbd5e1}.gprow .rbs>*{white-space:nowrap}.gprow .rbsl{color:#fb923c}.gprow .rbsw{color:#f59e0b}
.gprow .rstar{margin-top:2px}
@media (max-width:640px){
  .gpanel{position:fixed;left:0;right:0;bottom:0;margin:0;z-index:250;border-radius:14px 14px 0 0;max-height:78vh;display:flex;flex-direction:column;padding:10px 10px max(10px,env(safe-area-inset-bottom));box-shadow:0 -10px 40px rgba(0,0,0,.6)}
  .gpanel::before{content:"";display:block;width:40px;height:4px;border-radius:2px;background:#334155;margin:-4px auto 6px}
  .gplist{max-height:none;flex:1;min-height:0}
  .gpback{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:240}
  .gprow{grid-template-columns:minmax(0,2fr) minmax(0,.9fr) minmax(0,.8fr) minmax(0,.8fr)}.gprow .rn.gpk{display:none}
  .gprow.gpout{grid-template-columns:minmax(0,1.6fr) minmax(0,1.9fr)}
  body.gpopen{overflow:hidden}
}`; document.head.appendChild(s); }
  G.GroupPanel = { init, mount, slot, load, loadChain, groupsOf, members, close, open: openGroup, SRC, IND, _state: () => ({ OPEN, GID, NAV, CODE, P: !!P }) };
})(window);
