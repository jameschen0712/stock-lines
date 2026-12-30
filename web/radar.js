// 多空雷達：全市場多空狀態（每天收盤後由後端算好，放在 daily_plan.scan / breadth）
(function () {
  const A = window.APP; const $ = s => document.querySelector(s);
  document.querySelectorAll('.brand').forEach(e => e.textContent = A.name);
  const sb = window.supabase.createClient(A.supabaseUrl, A.supabaseAnonKey); window.__sb = sb; LinesAPI.local = true; // 日 K 在瀏覽器自己算（算不出來自動改問伺服器，見 linesapi.js）
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  const LS = { get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  const ST = [['多頭強', '#ef4444'], ['多頭整理', '#22d3ee'], ['空頭反彈', '#e040fb'], ['空頭', '#22c55e']];
  const IND = { '01': '水泥', '02': '食品', '03': '塑膠', '04': '紡織纖維', '05': '電機機械', '06': '電器電纜', '08': '玻璃陶瓷', '09': '造紙', '10': '鋼鐵', '11': '橡膠', '12': '汽車', '14': '建材營造', '15': '航運', '16': '觀光餐旅', '17': '金融保險', '18': '貿易百貨', '19': '綜合', '20': '其他', '21': '化學', '22': '生技醫療', '23': '油電燃氣', '24': '半導體', '25': '電腦及週邊', '26': '光電', '27': '通信網路', '28': '電子零組件', '29': '電子通路', '30': '資訊服務', '31': '其他電子', '32': '文化創意', '33': '農業科技', '34': '電子商務', '35': '綠能環保', '36': '數位雲端', '37': '運動休閒', '38': '居家生活' };
  const indName = c => c ? (IND[c] || `產業 ${c}`) : '未分類';

  async function boot() { const { data } = await sb.auth.getSession(); if (!data.session) { $('#login').classList.remove('hidden'); return; } $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); if (window.WatchAdd) WatchAdd.init(sb); if (window.BuyExtra) BuyExtra.init(); LinesAPI.warm(); start(); }
  $('#loginForm').addEventListener('submit', async e => { e.preventDefault(); const { error } = await sb.auth.signInWithPassword({ email: (v => v.includes('@') ? v : v + '@gumai.tw')($('#email').value.trim()), password: $('#password').value }); if (error) { $('#loginErr').textContent = '帳號或密碼不正確'; return; } boot(); });
  $('#logout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

  // scan 欄位（見 updater/plan.js buildScan）
  const K = { code: 0, name: 1, tw: 2, ind: 3, close: 4, chg: 5, st: 6, st1: 7, run: 8, tr: 9, mom: 10, flow: 11, r20: 12, r60: 13, rk60: 14, val: 15, a60: 16, hi: 17, sig: 18, inst: 19, fiR: 20, itR: 21, ty5: 22, mbc: 23, sbr: 24, sq: 25, brk: 26, star: 27 };
  let S = [], B = [], D = '', WL = new Set(), MK = null, NEAR = null, BQ = {}, BQAT = '', BT = null, BLOAD = false;
  // ---------- 今日買點（突破新高）：用即時價判斷 ----------
  const tnow = () => { const t = new Date(Date.now() + 8 * 3600e3); return { hm: t.toISOString().slice(11, 16), wd: t.getUTCDay(), date: t.toISOString().slice(0, 10) }; };
  const mOpen = () => { const t = tnow(); return t.wd >= 1 && t.wd <= 5 && t.hm >= '08:55' && t.hm <= '13:35'; };
  const BP = window.BrkPts; // 買點的判斷和模擬投資頁共用 web/brkpts.js
  // 每一列的小星星（加入自選股，web/watchadd.js）：點一下加到上次加的那一組；長按、右鍵、旁邊小箭頭選分頁
  const WAS = (c, n) => window.WatchAdd ? WatchAdd.rowStar(c, n) : '';
  window.addEventListener('watchadd:local', e => { if (e.detail && e.detail.on) WL.add(e.detail.code); });
  const bCands = () => BP.cands(NEAR);
  // 上一個收盤才出現的新買點（daily_plan 的 strat.near.brkNew，每日更新照 K 線圖同一套狀態機算好，見 updater/brkheld.js）：
  //   每列 [代號, 名稱, 收盤（原始價）, 20 日均成交值, 新股 1/0, 收漲停 1/0, 週三線 1/0/−1]。
  //   brkAll 是「還差一點」的基準表，排除了上一個收盤已經創新高的股票，所以這些股票要從這裡拿，不然雷達上哪一區都看不到。舊資料沒有 brkNew 就是 null
  const bNew = () => BP.brkNew(NEAR, D);
  const lp = code => { const q = BQ[code]; return q && q.price && q.date === tnow().date.replace(/-/g, '') ? q.price : null; };
  async function bQuotes() { const L = [...new Set(['t00', ...(bNew() || []).map(z => z[0]), ...bCands().map(z => z[0]), ...(heldList() || []).map(z => z[0])])]; const out = {}; BLOAD = true;
    const parts = []; for (let i = 0; i < L.length; i += 80) parts.push(L.slice(i, i + 80)); /* 各批同時問（以前一批一批等） */
    for (const q of await Promise.all(parts.map(async P => { try { const r = await authFetch(sb, '/api/quotes?codes=' + P.join(',')); return r.ok ? (await r.json()).quotes || {} : {}; } catch (e) { return {}; } }))) Object.assign(out, q);
    BQ = out; BQAT = tnow().hm; BLOAD = false; if (TAB === 'buy') renderBuy(); }
  function bStart() { if (BT) return; bQuotes(); BT = setInterval(() => { if (TAB === 'buy' && mOpen() && !document.hidden) bQuotes(); }, 60000); }
  // ---------- 買點已過、還沒出現賣點、現價離買進價 5% 以內 ----------
  // 名單由每日更新照 K 線圖同一套買賣點狀態機算好（daily_plan 的 strat.near.brkHeld，見 updater/brkheld.js）：
  //   每列 [代號, 名稱, 買點日, 買進價（買點隔天開盤的原始價）, 上一個收盤, 20 日均成交值, 買點當時是新股 1/0, 收盤低於這個價就出現賣點]，已先篩到上一個收盤離買進價 ±12% 內；這裡用即時價篩 ±5%
  //   後面四欄（新的每日更新才有）：[…, 買點後第幾個交易日（買點隔天算第 1 天）, 上一個收盤 ≥ 月線 1/0, 上一個收盤的 K 棒狀態 0–3（−1 資料不足）, 買進後最高曾賺比例]
  //   用來分成「① 歷史成績和準時買差不多」「② 歷史成績比較差」兩類（條件和回測研究相同，都看上一個收盤那天）；舊資料沒有這四欄就不分類、照原樣列
  let HALL = false, HSIDE = LS.get('radarHeldSide', 'all'), HORDER = [], HOPEN2 = false; const HTOP = 20;
  const heldList = () => BP.heldList(NEAR);
  const NEWTAG = '新股（大賠機率約老股 1.7 倍）';
  const hasLate = BP.hasLate; // 不符合「和準時買差不多」的是哪幾條：BP.lateWhy（空陣列＝四條都符合）
  // 套牢 幾 %、分數（只當參考；web/buyscore.js）
  const WN = c => window.Warn ? Warn.chips(c, '｜') : ''; // 處置中、內部人賣股（只是提醒，web/warnchip.js）
  const F5 = c => window.BuyScore ? BuyScore.chip(c, '｜') : '';
  // 歷史勝率那一格（web/pick3.js 的表，2021 年以後）：新買點照成交值，買點已過的照「現價比買進價高多少」
  const WST = () => Pick3.winState(BP, MK, D, lp('t00')), wcell = v => `<span class="rn wr"><b>${MK && v != null ? v + '%' : '—'}</b></span>`, WHD = '<span class="rn wr">歷史勝率</span>';
  function heldView(skip, vv, anyLive) {
    const title = '買點已過、現價離買進價 5% 以內';
    const src = heldList(), late = !!src && src.some(hasLate);
    const note = `<details class="why small muted"><summary>買點已經過了、還沒出現賣點的股票；晚幾天才進場沒有驗證過，不是買進建議。<span class="whyq">為什麼？</span></summary><p>這些股票照規則的買點已經過了、還沒出現賣點。規則是「買點隔天開盤買」；回測（2016–2026）比較過晚幾天才進場的成績，${late ? '分成下面兩類' : '分類會在下一次收盤更新後（約 17:00）出現'}。這些統計的樣本彼此重疊很多，只能看方向，1 個百分點以內的差別不要當真。這不是買進建議。買進價是買點隔天的實際開盤價，中間有除權息的沒有還原。</p></details>`;
    HORDER = []; if (!src) return `<h3>${title}</h3>${note}<p class="muted small">這份名單會在下一次收盤更新後（約 17:00）出現。</p>`;
    const A = []; for (const z of src) { const c = z[0]; if (skip.has(c)) continue; /* 上面幾區已經列的不重複 */ const p = lp(c) ?? z[4];
      /* 顯示出來的會再向 K 線圖確認一次（有今天盤中那一根）：今天出現賣點的標出來；對不上的不列。分類用的四欄是照名單上那個買點算的；買點日對不上（很少見）或這一列沒有四欄，就放第二類並說明 */
      const k = BP.heldPick(z, p, HOLD[c], D, late); if (!k) continue;
      A.push({ z, c, p, ...k }); }
    A.sort((x, y) => Math.abs(x.d) - Math.abs(y.d) || y.z[5] - x.z[5]); /* 離買進價最近的排前面 */
    const lo = A.filter(x => x.d < 0), hi = A.filter(x => x.d >= 0), F = HSIDE === 'lo' ? lo : HSIDE === 'hi' ? hi : A;
    const row = x => { const z = x.z, thr = z[7], thrOk = Number.isFinite(thr) && thr > 0;
      const tag = x.sold ? `<b style="color:#f59e0b">${sd(x.sold).slice(5)} 出現賣點${mOpen() ? '（盤中，收盤才確認）' : ''}</b>｜` : thrOk && x.p < thr ? `<span class="dnc">收盤如果還低於 ${fmt(thr)} 就出現賣點</span>｜` : thrOk && thr >= z[4] * 0.9 ? `收盤跌破 ${fmt(thr)} 會出現賣點｜` : '';
      return `<div class="brow w5 tap hrow" data-held="${esc(x.c)}"><span>${WAS(x.c, z[1])}<b>${esc(z[1])}</b> <span class="cd">${esc(x.c)}</span><span class="sub"><span class="nw">買點 ${sd(x.b)}</span>｜${BP.hiChip(x.hi, '｜')}${z[6] ? `<span class="dnc">${NEWTAG}</span>｜` : ''}${tag}<span class="nw">成交值 ${vv(z[5])}</span>${F5(x.c)}${WN(x.c)}</span></span><span class="rn">${fmt(x.p)}</span><span class="rn">${fmt(x.bp)}</span><span class="rn ${cls(x.d)}"><b>${pct(x.d, 1)}</b></span>${wcell(x.sold ? null : Pick3.heldRate(x.d, z[5], WST()))}${x.why && x.why.length ? `<span class="hwhys">${x.why.map(t => `<i class="hwhy">${esc(t)}</i>`).join('')}</span>` : ''}</div>`; };
    const seg = `<div class="hseg">${[['all', '全部', A.length], ['lo', '比買進價低', lo.length], ['hi', '比買進價高', hi.length]].map(([k, t, n]) => `<button class="ghost small ${HSIDE === k ? 'on' : ''}" data-hside="${k}">${t} ${n}</button>`).join('')}</div>`;
    const head = `<div class="brow w5 rhead muted small"><span>股票</span><span class="rn">${anyLive ? '現價' : '收盤'}</span><span class="rn">買進價</span><span class="rn">比買進價</span>${WHD}</div>`;
    const more = L => L.length > HTOP ? `<p class="center"><button class="ghost small" data-hall>${HALL ? `只顯示前 ${HTOP} 檔` : `顯示全部 ${L.length} 檔`}</button></p>` : '';
    const rowsOf = (L, none) => L.length ? head + (HALL ? L : L.slice(0, HTOP)).map(row).join('') + more(L) : `<p class="muted small">${none}</p>`;
    const dstr = esc(D.slice(5).replace('-', '/'));
    const foot = `<p class="muted small">名單是照 ${dstr} 收盤為止的 K 線算的（和 K 線圖上的買賣點同一套），只列日均成交值 5,000 萬以上的股票；離買進價最近的排前面。上面幾區已經列出的股票不重複列。${late ? `分成哪一類也是照 ${dstr} 收盤那天的狀態，盤中不會變。` : ''}</p>`;
    const h3 = `<h3>${title} <span class="count">${A.length} 檔</span></h3>${note}`;
    if (!late) { HORDER = F.map(x => ({ code: x.c, name: x.z[1] })); /* 舊資料：不分類，照原樣列 */
      return `${h3}${A.length ? seg : ''}${rowsOf(F, A.length ? '這一邊目前沒有。' : '目前沒有離買進價 5% 以內的股票。')}${foot}`; }
    const F1 = F.filter(x => !x.why.length), F2 = F.filter(x => x.why.length); HORDER = (HOPEN2 ? F1.concat(F2) : F1).map(x => ({ code: x.c, name: x.z[1] })); /* 上一檔／下一檔照畫面由上到下：①在前，②有展開才算 */
    if (!A.length) return `${h3}<p class="muted small">目前沒有離買進價 5% 以內的股票。</p>${foot}`;
    const side = HSIDE === 'lo' ? '比買進價低的' : HSIDE === 'hi' ? '比買進價高的' : '';
    return `${h3}${seg}<p class="muted small">現價在買進價上方 0～5% 的，歷史上比下方 0～5%（小套）好一點，小套不是撿便宜。</p>
      <h4 class="hsec">① 歷史成績和準時買差不多 <span class="count">${F1.length} 檔</span></h4>
      <p class="muted small">買點後 20 個交易日內、收盤還在月線上、K 棒多頭強、沒有漲過 10% 又跌回。歷史上這種情況隔天進場，每筆平均約 2.6%～3.7%、勝率約 38%，和買點隔天就買（3.4%～3.5%、37～40%）差不多。</p>
      ${rowsOf(F1, `${side || '這一類'}目前沒有。`)}
      <h4 class="hsec"><button class="hfold" data-hopen2 aria-expanded="${HOPEN2}"><span>② 歷史成績比較差 <span class="count">${F2.length} 檔</span></span><span class="hfa">${HOPEN2 ? '收起 ▲' : '點開看 ▼'}</span></button></h4>
      ${HOPEN2 ? `<p class="muted small">過了 20 天以上：每筆平均約 1.1%～2.2%、勝率 32～34%。收盤跌破月線或 K 棒轉成多頭整理：約 0.4%～1.8%、勝率 31～34%。漲過 10% 又跌回買進價附近：約 −0.8%～1.3%、勝率 30～32%，是最差的一類。每一列下面的標籤是它不符合 ① 的原因。</p>
      ${rowsOf(F2, `${side || '這一類'}目前沒有。`)}` : ''}
      ${foot}`;
  }
  function brkView() {
    const BN = bNew() || [], BNS = new Set(BN.map(z => z[0])); /* 上一個收盤的新買點：只放在「上一個交易日收盤出現的買點」那一區，其他區不重複 */
    const C = bCands().filter(z => !BNS.has(z[0])); if (!C.length && !BN.length) return '<p class="muted small">今日買點的基準價會在下一次收盤更新後出現。</p>';
    const anyLive = C.some(z => lp(z[0])) || BN.some(z => lp(z[0])); const ixp = lp('t00');
    const L = C.map(z => { const p = lp(z[0]) ?? z[5]; const t2 = z[4] != null ? z[4] : T2060[z[0]]; const { ok, pend } = BP.candOk(z, p, t2, STL[z[0]]); /* K 棒還在空頭反彈的不算；pend：月線在季線上的價位還在讀 */ return { z, p, ok, pend, chg: z[5] ? p / z[5] - 1 : null, gap: p / z[2] - 1 }; });
    /* 照規則是不是早就買了、還在持有中（K 線圖的持有狀態機）：持有中的今天再創新高不是新買點，不標 ★ */
    const refD = c => lp(c) ? tnow().date : D; L.forEach(x => { x.hs = holdState(x.z[0], refD(x.z[0])); });
    const hit = L.filter(x => x.ok).sort((a, b) => b.z[6] - a.z[6]); const hitNew = hit.filter(x => x.hs === 'new'), hitHold = hit.filter(x => x.hs === 'hold' || x.hs === 'sold'), hitY = L.filter(x => x.hs === 'yday').sort((a, b) => b.z[6] - a.z[6]), hitWait = hit.filter(x => x.hs === 'wait');
    const top10 = new Set(hitNew.slice(0, 10).map(x => x.z[0])); /* ★ 照策略：新買點裡成交值前 10 */
    const wkv = c => WK3[c] === 1 ? 0 : WK3[c] === 0 ? 2 : 1; for (const A of [hitNew, hitWait]) A.sort((a, b) => wkv(a.z[0]) - wkv(b.z[0]) || b.z[6] - a.z[6]); /* 週三線翻多的排前面 */ { const far = x => { const H = HOLD[x.z[0]]; return x.hs === 'hold' && H && H.bp ? x.p / H.bp - 1 : 9; }; hitHold.sort((a, b) => far(a) - far(b) || b.z[6] - a.z[6]); } /* 離買進價最近的排前面 */ PENDC = L.filter(x => x.pend || (x.p > x.z[2] && x.p > x.z[3])).map(x => x.z[0]); const nPend = L.filter(x => x.pend).length;
    const near = L.filter(x => !x.ok && !x.pend && x.gap > -0.03 && x.p > x.z[3]).sort((a, b) => b.gap - a.gap).slice(0, 15);
    let mk = ''; if (MK) { const ix = ixp || MK.close; const { stop, up } = BP.mkState(MK, ix);
      mk = stop ? `<b class="dnc">大盤濾網：加權 ${fmt(ix, 0)} 在 120 日線 3% 以下（約 ${fmt(MK.ma120 * 0.97, 0)}），收盤如果還在下面，今天不買，名單只供觀察。</b>` : !up ? `<b class="dnc">大盤濾網：加權 ${fmt(ix, 0)} 在季線（約 ${fmt(MK.ma60, 0)}）下，收盤如果還在下面，今天不買。</b>` : `<b class="upc">大盤濾網通過（加權 ${fmt(ix, 0)}）：收盤還成立的話，照規則明天開盤買 ★ 的股票。</b>`;
      if (BP.mkState(MK, ix).dip) mk += '<br>急跌買進：加權比季線低 10% 以上，收盤還在下面的話，空手的錢可以平均買成交值前 10 大（整體收盤跌 15% 以上就全賣）。'; }
    const vv = v => v >= 1e8 ? fmt(v / 1e8, 1) + ' 億' : Math.round(v / 1e6) + ' 百萬';
    /* 高檔買點（只是提醒，見 web/highbuy.js）：今天的新買點用現價算（收盤才確認）；上一個交易日的買點、早就買了的用 K 線圖算好的那一天 */
    const hiOf = x => { const H = HOLD[x.z[0]]; return BP.hiChip(x.hs === 'new' || x.hs === 'wait' ? (x.ok ? BP.hiLive(x.z, x.p) : null) : H && (x.hs === 'yday' || x.hs === 'hold' || x.hs === 'sold') ? H.hi : null, '｜'); };
    const row = (x, i, star) => `<div class="bwrap" data-bw="${esc(x.z[0])}"><div class="brow w5 tap" data-chart="${esc(x.z[0])}"><span>${WAS(x.z[0], x.z[1])}${star ? '<b class="upc">★</b> ' : ''}<b>${esc(x.z[1])}</b> <span class="cd">${esc(x.z[0])}</span><span class="sub">${holdTag(x)}${hiOf(x)}${WK3[x.z[0]] === 1 ? '<b class="upc">週三線✓</b>｜' : WK3[x.z[0]] === 0 ? '<span class="dnc">週三線✗</span>｜' : WK3[x.z[0]] === 'na' ? `<span class="dnc">${NEWTAG}</span>｜` : ''}${!x.ok && x.gap > 0 ? '<span class="dnc">月線還在季線下</span>｜' : ''}突破價 ${fmt(x.z[2])}｜成交值 ${vv(x.z[6])}${F5(x.z[0])}${WN(x.z[0])}</span></span><span class="rn">${fmt(x.p)}</span><span class="rn ${cls(x.chg)}">${pct(x.chg, 2)}</span><span class="rn ${cls(x.gap)}">${pct(x.gap, 1)}</span>${wcell(x.hs === 'hold' ? (HOLD[x.z[0]] && HOLD[x.z[0]].bp ? Pick3.heldRate(x.p / HOLD[x.z[0]].bp - 1, x.z[6], WST()) : null) : x.hs === 'sold' ? null : x.ok || x.hs === 'yday' ? Pick3.winRate(x.z[6], WST()) : null)}</div><div class="bmini hidden"><div class="mini"><div class="mtitle muted small"></div><canvas></canvas></div><div class="btns small"><a href="chart.html#${esc(x.z[0])}">完整走勢 ›</a> <button class="ghost small" data-wl="${esc(x.z[0])}">${WL.has(x.z[0]) ? '已在自選' : '＋自選股'}</button></div></div></div>`;
    const head = `<div class="brow w5 rhead muted small"><span>股票</span><span class="rn">${anyLive ? '現價' : '收盤'}</span><span class="rn">今日</span><span class="rn">比突破價</span>${WHD}</div>`;
    // ---- 上一個交易日收盤出現的買點（brkNew）：照規則下一個交易日開盤買；用 plan 日期寫明是哪一天，收盤後、每日更新跑完前也不會寫錯天 ----
    const td = tnow(), q0 = BQ.t00, tds = td.date.replace(/-/g, '');
    const offDay = td.hm >= '09:05' && q0 && q0.date && q0.date !== tds; /* 平日但大盤報價不是今天的：休市 */
    const bToday = td.date > D && td.wd >= 1 && td.wd <= 5 && !offDay, opened = bToday && td.hm >= '09:00';
    const yOpen = c => { const H = HOLD[c]; if (H && H.b === D && Number.isFinite(H.bp)) return H.bp; const q = BQ[c]; return opened && q && Number.isFinite(q.open) && q.open > 0 && q.date === tds ? q.open : null; };
    const YN = BN.map(z => { const lv = lp(z[0]), p = lv ?? z[2], op = yOpen(z[0]); return { z, p, lv, op, chg: lv && z[2] ? lv / z[2] - 1 : null /* 沒有今天的即時價就不寫今日漲跌 */, gap: op && lv ? lv / op - 1 : null }; });
    const yTag = x => { const H = HOLD[x.z[0]];
      if (H && H.b && H.b !== D) return `<span class="muted">K 線圖上最後的買點是 ${sd(H.b)}，以 K 線圖為準</span>｜`;
      if (H && H.b === D && H.s && H.s > H.b) return `<b style="color:#f59e0b">${sd(H.s).slice(5)} 收盤出現賣點${mOpen() && H.s === td.date ? '（盤中，收盤才確認）' : ''}</b>｜`;
      { const F0 = BP.mkState(MK, MK && MK.close); if (F0 && !F0.ok) return `<span class="dnc">大盤沒過關，照規則${bToday ? '今天' : '下個交易日'}先不買</span>｜`; }
      if (!bToday) return '<b class="upc">照規則下個交易日開盤買</b>｜';
      if (!opened) return '<b class="upc nw">照規則今天開盤買</b>｜還沒開盤｜';
      return `<b class="upc nw">照規則今天開盤買</b>｜<span class="nw">${x.op ? `開盤 ${fmt(x.op)}` : '開盤價讀取中…'}</span>｜`; }; /* 現價比開盤寫在右邊那一欄，這裡不重複 */
    const yrow = x => { const z = x.z, c = z[0]; return `<div class="bwrap" data-bw="${esc(c)}"><div class="brow w5 tap" data-chart="${esc(c)}"><span>${WAS(c, z[1])}<b>${esc(z[1])}</b> <span class="cd">${esc(c)}</span><span class="sub">${yTag(x)}${BP.hiChip(HOLD[c] && HOLD[c].b && HOLD[c].b !== D ? null : BP.hiNew(z), '｜')}${z[5] ? '<span class="dnc">收盤漲停</span>｜' : ''}${z[6] === 1 ? '<b class="upc">週三線✓</b>｜' : z[6] === 0 ? '<span class="dnc">週三線✗</span>｜' : ''}${z[4] || z[6] === -1 ? `<span class="dnc">${NEWTAG}</span>｜` : ''}<span class="nw">成交值 ${vv(z[3])}</span>${F5(c)}${WN(c)}</span></span><span class="rn">${fmt(x.p)}</span><span class="rn ${cls(x.chg)}">${pct(x.chg, 2)}</span><span class="rn ${cls(x.gap)}">${x.gap != null ? pct(x.gap, 1) : '—'}</span>${wcell(Pick3.winRate(z[3], WST()))}</div><div class="bmini hidden"><div class="mini"><div class="mtitle muted small"></div><canvas></canvas></div><div class="btns small"><a href="chart.html#${esc(c)}">完整走勢 ›</a> <button class="ghost small" data-wl="${esc(c)}">${WL.has(c) ? '已在自選' : '＋自選股'}</button></div></div></div>`; };
    const yHead = `<div class="brow w5 rhead muted small"><span>股票</span><span class="rn">${YN.some(x => x.lv) ? '現價' : '收盤'}</span><span class="rn">今日</span><span class="rn">比開盤</span>${WHD}</div>`;
    const yF = BP.mkState(MK, MK && MK.close), yBad = !!(yF && !yF.ok); const yDay = sd(D).slice(5), yWhen = bToday ? ` ${sd(td.date).slice(5)}（今天）` : '下個交易日';
    const ySec = YN.length ? `<h3>${yDay} 收盤出現的買點（${yBad ? '大盤沒過關，照規則先不買，只供觀察' : `照規則${yWhen}開盤買`}） <span class="count">${YN.length + hitY.length} 檔</span></h3><p class="muted small">${yDay} 收盤才確認的新買點（和 K 線圖同一套買賣點），照規則${bToday ? '今天' : '下個交易日'}開盤買（大盤濾網在 ${yDay} 收盤沒過的話照規則不買）。開盤沒買到的話，中午前買也是可接受的替代做法。${YN.some(x => x.z[5]) ? '收盤漲停的買點，隔天開盤平均再跳空約 2.5%～2.9%，約 7% 開盤就漲停買不到（2016–2026 回測）。' : ''}成交值大的排前面。</p>${yHead}${YN.map(yrow).join('')}${hitY.length ? head + hitY.map((x, i) => row(x, i, false)).join('') : ''}`
      : hitY.length ? `<h3>上一個交易日收盤出現的買點 <span class="count">${hitY.length} 檔</span></h3><p class="muted small">收盤才確認的買點，照規則是今天開盤買（大盤濾網沒過的話照規則不買）。</p>${head}${hitY.map((x, i) => row(x, i, false)).join('')}` : '';
    const heldSec = heldView(new Set([...hitNew, ...hitWait, ...hitY, ...hitHold].map(x => x.z[0]).concat([...BNS])), vv, anyLive || (heldList() || []).some(z => lp(z[0])));
    return `<div class="bhead small"><span>${anyLive ? `即時價 ${esc(BQAT)}｜每分鐘更新` : BLOAD ? '讀取即時價中…' : '用最近收盤價'}</span></div>
      <div class="adv ${MK && !/dnc/.test(mk) ? 'a-green' : 'a-yellow'}">${mk || '大盤資料讀取中'}</div>
      <details class="why small muted"><summary>歷史勝率：過去同樣情況、用現在的價位進場，最後有賺錢的比例。<span class="whyq">怎麼算？</span></summary><p>用 2021 年以後的回測，照規則賣、扣掉手續費和稅。新買點照平常成交值分；買點已過的照「現價比買進價高多少」分，都用現在的大盤狀況。同一級的股票數字會一樣，不是這一檔會漲的機率。</p><p>離買進價多遠影響不大（差幾個百分點以內，不用太計較），<b>大盤有沒有過關影響大得多</b>：過關時約 35～44%，加權在 120 日線 3% 以下時約 25～32%，而且這時候平均每筆是賠的。</p></details>
      <details class="small"><summary class="muted">怎麼看？</summary><p class="muted">條件：價格高過前 20 天最高收盤（突破價）、站上季線、月線在季線上、<b>上方套牢 5% 以下</b>，而且 K 棒不是空頭反彈（紫色）。<b>以收盤為準</b>，盤中成立的收盤前可能掉下去，接近收盤（13:20 後）再看最準。成交值大的先買，最多 10 檔（★）；大盤濾網沒過就不買。<b>週三線✓</b>＝本週到現在的週 K 三線都翻多，排在前面；本週還沒走完，週五收盤前可能變（週一翻多的約 7 成撐到週五，週四約 86%）。<b>持有中</b>＝照規則之前就買了、還沒出現賣點，今天再創新高也不是新買點，不標 ★（和 K 線圖的買賣點一致）。<b class="hbw">高檔 +X%</b>＝高檔買點，買點那天收盤已高於季線 X%（30% 以上；盤中用現價算，收盤才確認）。${esc(window.HighBuy ? HighBuy.TXT : '')}只是提醒，買賣規則不變。點股票可以看 K 線。不是投資建議；回測賺不代表以後一定賺。<a class="helpref" href="help.html#glossary">名詞說明 ›</a></p></details>
      <h3>今天的新買點 <span class="count">${hitNew.length} 檔</span>${nPend || hitWait.length ? ` <span class="muted small">（還在檢查 ${nPend + hitWait.length} 檔）</span>` : ''}</h3>${hitNew.length || hitWait.length ? head + hitNew.map((x, i) => row(x, i, top10.has(x.z[0]))).join('') + hitWait.map((x, i) => row(x, i, false)).join('') : `<p class="muted small">目前沒有新買點。${hitHold.length ? '下面的股票今天也創新高，但照規則早就買了、還在持有中，不是新的買點。' : ''}</p>`}
      ${ySec}
      ${hitHold.length ? `<h3>買點早就過了、今天又創新高 <span class="count">${hitHold.length} 檔</span></h3><details class="why small muted"><summary>不是你的持股，是照規則早就買了、還沒出現賣點的股票；不是新的買點。<span class="whyq">為什麼？</span></summary><p>這裡說的不是你的持股。意思是：照規則，這些股票的買點在更早的那一天（寫在每一列），之後一直沒出現賣點，所以今天再創新高不算新的買點。K 線圖上淡紅底色就是「買點之後、賣點之前」這段期間。每一列寫了當時的買進價（買點隔天的實際開盤價，中間如果有除權息沒有還原）和現價差多少，離買進價最近的排前面。當初有照買點買的，照規則續抱到賣點。沒買的要注意：回測只驗證過「買點隔天開盤買」，晚幾天才追進去沒有驗證過，差距小不代表風險一樣。</p></details>${head + hitHold.map((x, i) => row(x, i, false)).join('')}` : ''}
      ${heldSec}
`;
  }
  const C0 = { brk: false, rk: '', hi: '', sq: false, fi: '0', it: '0', ty: false, inst: '0', mb: '', sbr: false, bs: '' };
  const DEF = { st: [0, 1, 2, 3], turn: '', mk: '', ind: '', val: '0', a60: false, sort: 'rk', q: '', star: '', c: { ...C0 } };
  // ---------- 多空星星（scan 第 27 欄，見 updater/brkheld.js 的 starsOf）----------
  //   日線三條線看上一個收盤、週線三條線看本週到現在的週 K（和自選股的「日 ★★★ 週 ★★★」、K 線圖同一套）；翻多是紅星
  //   位元：1 日趨勢、2 日資金、4 日動能、8 週趨勢、16 週資金、32 週動能（1＝翻多）；64＝週線算不出來（新股，不列入五星六星）
  const SBIT = [[1, '日趨勢'], [2, '日資金'], [4, '日動能'], [8, '週趨勢'], [16, '週資金'], [32, '週動能']];
  const SKIND = [['b6', '多頭六星', 'upc'], ['b5', '多頭五星', 'upc'], ['s5', '空頭五星', 'dnc'], ['s6', '空頭六星', 'dnc']];
  // 盤中：日三線跟著現價算（伺服器 /api/livescan 用每日更新存好的 carry 算好，和 K 線圖同一套），週三線不變；收盤後、每日更新跑完前用收盤價；更新跑完回到 scan
  //   即時星星多兩個位元：128＝今天除權息（已照參考價還原）、256＝讀不到參考價，日三線算不出來（顯示「—」）
  let LIVE = null, LIVEAT = 0, LIVEBUSY = false, LIVET = null;
  const liveOn = () => !!(LIVE && LIVE.q && LIVE.md && LIVE.md === tnow().date && LIVE.md > D && !LIVE.done); // 報價是今天的、而且每日更新還沒包含今天
  const liveQ = r => liveOn() ? LIVE.q[r[K.code]] || null : null;
  const starV = r => { const z = liveQ(r); if (z && Number.isInteger(z[5])) return z[5]; const v = r.length > K.star ? r[K.star] : null; return Number.isInteger(v) ? v : null; };
  const pxOf = r => { const z = liveQ(r); return z && z[0] ? z[0] : r[K.close]; }, chgOf = r => { const z = liveQ(r); return z && z[0] && z[6] ? z[0] / z[6] - 1 : z ? null : r[K.chg]; };
  const hasStars = () => S.some(r => starV(r) != null); // 舊資料（每日更新還沒跑過新版）沒有這一欄
  const starKind = v => { if (v == null || v & 64 || v & 256) return ''; let n = 0; for (const [b] of SBIT) if (v & b) n++; return n === 6 ? 'b6' : n === 5 ? 'b5' : n === 1 ? 's5' : n === 0 ? 's6' : ''; };
  const starOdd = v => { const k = starKind(v); if (k === 'b5') return SBIT.find(([b]) => !(v & b)); if (k === 's5') return SBIT.find(([b]) => v & b); return null; }; // 五星缺的那一顆
  function starHtml(r) { const v = starV(r); if (v == null) return ''; const odd = starOdd(v), k = starKind(v);
    const dayNA = v & 256 ? '<span class="wstars muted" title="讀不到今天的參考價，不知道有沒有除權息，日三線先不算"><small>日</small>—</span>' : '';
    const one = (lab, bits) => `<span class="wstars"><small class="muted">${lab}</small>${bits.map(([b, n]) => `<i class="${v & b ? 'sup' : 'sdn'}${odd && odd[0] === b ? ' odd' : ''}" title="${n}${v & b ? '翻多' : '翻空'}">★</i>`).join('')}</span>`;
    const w = v & 64 ? '<span class="wstars muted" title="上市太短，週 K 三條線算不出來"><small>週</small>新股</span>' : one('週', SBIT.slice(3));
    const tag = odd ? `<i class="smiss ${k === 'b5' ? 'cd2' : 'cu'}">${odd[1]}未翻${k === 'b5' ? '多' : '空'}</i>` : '';
    return `<span class="rstar">${dayNA || one('日', SBIT.slice(0, 3))}${w}${tag}${v & 128 ? '<i class="smiss" title="今天除權息：日三線已照參考價還原">除權息</i>' : ''}</span>`; }
  function renderStarBar() { const el = $('#sbar'); if (!el) return; const ok = hasStars(); if (!ok && F.star) F.star = '';
    const N = { b6: 0, b5: 0, s5: 0, s6: 0 }; if (ok) for (const r of S) { const k = starKind(starV(r)); if (k) N[k]++; }
    el.innerHTML = SKIND.map(([k, n, c]) => `<button class="ghost small ${F.star === k ? 'on' : ''}" data-star="${k}" ${ok ? '' : 'disabled'}><span class="${c}">${n}</span> <b>${ok ? N[k] : '—'}</b></button>`).join('')
      + (ok ? '' : '<span class="muted small snone">等今天收盤更新後出現</span>') + (ok ? liveLine() : '');
    el.querySelectorAll('[data-star]').forEach(b => b.onclick = () => { F.star = F.star === b.dataset.star ? '' : b.dataset.star; applyF(); });
    el.querySelectorAll('[data-lsreload]').forEach(a => a.onclick = e => { e.preventDefault(); location.reload(); }); }
  // 即時狀態那一行
  function liveLine() { const t = tnow(); if (!LIVE) return '';
    if (LIVE.done && LIVE.plan > D) return `<span class="small snone slive">收盤更新已完成，<a href="#" data-lsreload style="color:#5eead4">重新整理</a>看今天收盤確認的星星</span>`;
    if (LIVE.err && !Object.keys(LIVE.q || {}).length) return `<span class="small snone slive dnc">${esc(LIVE.err)}</span>`;
    if (!liveOn()) return '';
    const hm = esc(LIVE.qHm || ''), closed = (LIVE.qHm || '') >= '13:30' || t.hm >= '13:35';
    const head = LIVE.nocarry ? `<b>即時價（${hm}）</b>｜星星照上一個收盤（盤中即時星星要等下一次收盤更新後才有）` : closed ? `<b>收盤價（13:30）</b>｜日三線用今天收盤算，每日更新後（約 17:00）確認` : `<b>盤中暫時（${hm}），收盤才確認</b>｜日三線跟著現價算、週三線看本週到現在，每分鐘更新`;
    return `<span class="small snone slive">${head}${LIVE.stale ? `<br><span class="dnc">${esc(LIVE.err || '即時價暫時讀不到')}</span>` : ''}</span>`; }
  // 選股篩選頁盤中每 60 秒更新一次（頁面在背景就停）；收盤後抓一次收盤價；每日更新已經包含今天就不抓
  const lsNeed = () => { const t = tnow(); return !!S.length && t.wd >= 1 && t.wd <= 5 && t.hm >= '09:00' && D < t.date; };
  const lsPoll = () => { const t = tnow(); return lsNeed() && t.hm < '13:36'; }; // 13:36 之後拿到收盤那一份就不再更新
  async function liveFetch(force) { if (LIVEBUSY || !lsNeed() || document.hidden || TAB !== 'list') return;
    if (!force && LIVE && Date.now() - LIVEAT < 55e3) return; if (!lsPoll() && LIVE && LIVE.after && !LIVE.stale) return;
    LIVEBUSY = true; try { const r = await authFetch(sb, '/api/livescan'); const j = r.ok ? await r.json() : null;
      if (j && j.q) { if (j.stale && !Object.keys(j.q).length && LIVE && LIVE.q) LIVE = { ...LIVE, stale: true, err: j.err }; else LIVE = j; LIVEAT = Date.now(); renderStarBar(); renderList(); } }
    catch (e) { if (LIVE) { LIVE = { ...LIVE, stale: true, err: '即時價暫時讀不到，先顯示上一次的價格和星星' }; renderStarBar(); } }
    finally { LIVEBUSY = false; } }
  function liveStart() { if (LIVET) return; liveFetch(true); LIVET = setInterval(() => { if (lsPoll()) liveFetch(); }, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) liveFetch(); }); }
  // 選股條件（全部條件同時成立才列出）
  const COND = r => { const c = F.c || C0;
    if (c.brk && r[K.brk] !== 1) return false;
    if (c.rk && !(r[K.rk60] != null && r[K.rk60] <= +c.rk)) return false;
    if (c.hi === 'new' && !(r[K.hi] >= -0.0001)) return false; if (c.hi === 'near' && !(r[K.hi] >= -0.05)) return false; if (c.hi === 'deep' && !(r[K.hi] <= -0.3)) return false;
    if (c.sq && !r[K.sq]) return false;
    if (+c.fi > 0 && !(r[K.fiR] >= +c.fi)) return false; if (+c.fi < 0 && !(r[K.fiR] <= +c.fi)) return false;
    if (+c.it > 0 && !(r[K.itR] >= +c.it)) return false; if (+c.it < 0 && !(r[K.itR] <= +c.it)) return false;
    if (c.ty && !(r[K.ty5] >= 3)) return false;
    if (+c.inst > 0 && !(r[K.inst] != null && r[K.inst] >= +c.inst)) return false; if (+c.inst < 0 && !(r[K.inst] != null && r[K.inst] <= +c.inst)) return false;
    if (c.mb === 'down' && !(r[K.mbc] != null && r[K.mbc] < 0)) return false; if (c.mb === 'down10' && !(r[K.mbc] != null && r[K.mbc] <= -0.1)) return false; if (c.mb === 'up' && !(r[K.mbc] != null && r[K.mbc] > 0.1)) return false;
    if (c.sbr && !(r[K.sbr] != null && r[K.sbr] >= 0.3)) return false;
    if (c.bs) { const x = BSM.get(r[K.code]); if (!x || !x[c.bs]) return false; }
    return true; };
  // 常用組合：一鍵套用（使用者可以再自己加減條件）
  const QUICK = [
    ['強勢股＋融資減少', { rk: '0.05', mb: 'down' }, true], ['波動收斂＋接近新高', { sq: true, hi: 'near' }, true], // 其他籌碼組合回測沒贏大盤，已拿掉
  ];
  let F = { ...DEF, ...LS.get('radarF', {}) }; F.c = { ...C0, ...(F.c || {}) }; delete F.pre; F.c.brk = false; for (const k of ['fi', 'it', 'ty', 'inst', 'sbr']) F.c[k] = C0[k]; // 已拿掉的條件不再生效

  // ---------- 大盤體質 ----------
  function renderBreadth() {
    const last = B[B.length - 1], prev = B[B.length - 2]; if (!last) { $('#bcards').innerHTML = '<p class="muted">還沒有資料（下一次收盤更新後出現）。</p>'; return; }
    const tot = last[1] + last[2] + last[3] + last[4];
    $('#bdate').textContent = `${last[0].slice(5).replace('-', '/')} 收盤｜${tot} 檔`;
    $('#bcards').innerHTML = ST.map(([n, c], i) => { const v = last[i + 1], dv = prev ? v - prev[i + 1] : 0;
      return `<button class="rcard" data-st="${i}" style="border-color:${c}"><span class="rdot" style="background:${c}"></span><b>${n}</b><span class="rnum">${v}</span><span class="muted small">${(v / tot * 100).toFixed(0)}%｜比前一天 ${dv >= 0 ? '+' : ''}${dv}</span></button>`; }).join('');
    const up = S.filter(r => r[K.sig] === 1).length, dn = S.filter(r => r[K.sig] === -1).length;
    $('#bturn').innerHTML = `<button class="ghost small" data-turn="up">今天剛轉多 <b class="upc">${up}</b> 檔</button><button class="ghost small" data-turn="down">今天剛轉空 <b class="dnc">${dn}</b> 檔</button><span class="muted small">新轉多頭強 ${last[5]}｜新轉空頭 ${last[6]}</span>`;
    const bull = (last[1] + last[2]) / tot;
    $('#bnote').textContent = `多頭（多頭強＋多頭整理）占 ${(bull * 100).toFixed(0)}%。` + (bull < 0.3 ? '多數股票在空頭，選股要更挑、部位要小。' : bull > 0.6 ? '多數股票在多頭，順勢操作比較容易。' : '多空互見，個股表現差異大。');
    document.querySelectorAll('.rcard').forEach(b => b.onclick = () => { F.st = [+b.dataset.st]; F.turn = ''; applyF(); jump(); });
    document.querySelectorAll('[data-turn]').forEach(b => b.onclick = () => { F.turn = b.dataset.turn; F.st = [0, 1, 2, 3]; applyF(); jump(); });
    drawBreadth();
  }
  function drawBreadth() {
    const cv = $('#bchart'); const W = cv.clientWidth, H = cv.clientHeight; if (!W) return; const dpr = window.devicePixelRatio || 1;
    cv.width = W * dpr; cv.height = H * dpr; const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const L = 4, R = W - 40, T = 6, Bt = H - 20, n = B.length; if (n < 2) return; const X = i => L + i * (R - L) / (n - 1);
    // 由下往上堆：空頭、空頭反彈、多頭整理、多頭強
    const order = [3, 2, 1, 0]; const base = new Array(n).fill(0);
    for (const s of order) { g.beginPath(); for (let i = 0; i < n; i++) { const t = B[i][1] + B[i][2] + B[i][3] + B[i][4]; g.lineTo(X(i), Bt - (base[i] + B[i][s + 1] / t) * (Bt - T)); }
      for (let i = n - 1; i >= 0; i--) { const t = B[i][1] + B[i][2] + B[i][3] + B[i][4]; g.lineTo(X(i), Bt - base[i] * (Bt - T)); }
      g.closePath(); g.fillStyle = ST[s][1] + 'cc'; g.fill(); for (let i = 0; i < n; i++) { const t = B[i][1] + B[i][2] + B[i][3] + B[i][4]; base[i] += B[i][s + 1] / t; } }
    g.fillStyle = '#8391a3'; g.font = '11px system-ui, sans-serif'; g.textAlign = 'left';
    for (const p of [0, 0.5, 1]) { const y = Bt - p * (Bt - T); g.fillText((p * 100) + '%', R + 6, y + 4); g.strokeStyle = 'rgba(255,255,255,.15)'; g.beginPath(); g.moveTo(L, y); g.lineTo(R, y); g.stroke(); }
    g.textAlign = 'center'; let lastM = ''; for (let i = 0; i < n; i++) { const m = B[i][0].slice(5, 7); if (m !== lastM) { if (lastM) g.fillText(+m + '月', X(i), H - 4); lastM = m; } }
  }

  // ---------- 族群 ----------
  function renderInds() {
    const G = {}; for (const r of S) { const k = r[K.ind] || ''; const x = G[k] = G[k] || { k, c: [0, 0, 0, 0], up: 0, n: 0 }; x.c[r[K.st]]++; x.n++; if (r[K.sig] === 1) x.up++; }
    const L = Object.values(G).filter(x => x.n >= 3).sort((a, b) => (b.c[0] + b.c[1]) / b.n - (a.c[0] + a.c[1]) / a.n || b.n - a.n);
    $('#icnt').textContent = `${L.length} 個族群`;
    $('#inds').innerHTML = L.length ? L.map(x => `<button class="rind ${F.ind === x.k ? 'on' : ''}" data-ind="${esc(x.k)}"><span class="rin">${esc(indName(x.k))}</span><span class="muted small">${x.n} 檔｜多頭 ${((x.c[0] + x.c[1]) / x.n * 100).toFixed(0)}%${x.up ? `｜今天轉多 ${x.up}` : ''}</span>
      <span class="rbar">${x.c.map((v, i) => v ? `<i style="width:${v / x.n * 100}%;background:${ST[i][1]}"></i>` : '').join('')}</span></button>`).join('') : '<p class="muted">產業別資料還沒抓到，下一次收盤更新後會出現。</p>';
    document.querySelectorAll('.rind').forEach(b => b.onclick = () => { F.ind = F.ind === b.dataset.ind ? '' : b.dataset.ind; applyF(); jump(); });
  }

  // ---------- 名單的買賣點標籤（和「今日買點」、K 線圖同一套：web/brkpts.js＋daily_plan 的 strat.near）----------
  //   資料：brkNew（上一個收盤的新買點）、brkAll（還差一點的基準表）＋即時價（/api/livescan，和名單的現價同一份，每分鐘更新）、brkHeld（買點已過、還沒出現賣點）
  //   今天剛突破的那幾檔要問 K 線圖的持有狀態（是不是早就買了）：和今日買點那一區共用同一份 /api/brkbatch 結果（WK3／HOLD），只問突破的那幾檔，不是整份名單逐檔問
  //   分類：new＝有新買點（上一個收盤確認、今天照規則開盤買，或今天盤中／收盤突破）｜near＝買點已過、離買進價 5% 以內、還沒出現賣點｜hold＝還在持有期間（買點後、賣點前）
  //   「還在持有期間」：brkHeld（離買進價 ±12% 內、日均成交值 5,000 萬以上）＋ brkHold（每日更新記下的全部持有中股票；舊資料沒有這份時只看得到 brkHeld）＋今天又創新高的那幾檔
  //   「離買進價 5% 以內」照舊只看 brkHeld 和今天又創新高的那幾檔
  let BSM = new Map(), SBYC = new Map();
  const BSLIVE = () => liveOn() && LIVE.q;
  const bsPx = c => { const z = BSLIVE() ? LIVE.q[c] : null; return z && z[0] ? z[0] : null; };
  function bsBuild() { const M = new Map(); if (!NEAR || !D) { BSM = M; return M; }
    const t = tnow(), open = mOpen(), lv = !!BSLIVE(), ref = lv ? t.date : D, q0 = BQ.t00;
    const offDay = t.hm >= '09:05' && q0 && q0.date && q0.date !== t.date.replace(/-/g, ''); const bToday = t.date > D && t.wd >= 1 && t.wd <= 5 && !offDay;
    const ixL = bsPx('t00') || lp('t00'); const fCl = BP.mkState(MK, MK && MK.close), fLv = BP.mkState(MK, ixL || (MK && MK.close));
    const bad = f => f && !f.ok ? ' <span class="dnc small rbsf">大盤濾網沒過</span>' : '';
    const put = (c, x) => { if (!M.has(c)) M.set(c, x); };
    const sold = (H, b) => `<b class="rbsw">${sd(H.s).slice(5)} 出現賣點${open && H.s === t.date ? '（盤中，收盤才確認）' : ''}</b>${b ? `<span class="muted small">（買點 ${sd(b).slice(5)}）</span>` : ''}`;
    const held = (b, bp, p) => { const d = bp ? p / bp - 1 : null; return { t: `<span class="rbsh">買點 ${sd(b).slice(5)}，還沒賣</span>${d != null ? `<span class="rbsh">（現價比買進價 <b class="${cls(d)}">${pct(d, 1)}</b>）</span>` : ''}`, hold: true, near: d != null && Math.abs(d) <= BP.HNEAR }; };
    const hc = r => { const h = BP.hiChip(r); return h ? ' ' + h : ''; }; // 高檔買點（只是提醒，見 web/highbuy.js）
    const openBuy = (f, lab, hi) => ({ t: `<b class="upc">${bToday ? '今天開盤買' : '下個交易日開盤買'}</b><span class="muted small">（${lab} 收盤買點）</span>${hc(hi)}${bad(f)}`, new: true });
    // 1. 上一個收盤出現的新買點（brkNew）
    const BN = BP.brkNew(NEAR, D) || [], BNS = new Set(BN.map(z => z[0]));
    for (const z of BN) { const c = z[0], H = HOLD[c];
      if (H && H.b === D && H.s && H.s > H.b) put(c, { t: sold(H, H.b) }); else if (!(H && H.b && H.b !== D)) put(c, openBuy(fCl, sd(D).slice(5), BP.hiNew(z))); }
    // 2. 還差一點的基準表 × 即時價：今天突破的（盤中暫時／收盤後確認），上一個交易日才出現買點的（yday）
    const ask = [];
    for (const z of BP.cands(NEAR)) { const c = z[0]; if (BNS.has(c)) continue; const p = lv ? bsPx(c) : null; const H = HOLD[c], hs = BP.holdState(H, ref, D);
      if (hs === 'yday') { put(c, openBuy(fCl, sd(H.b).slice(5), H.hi)); continue; }
      if (p == null) continue; const t2 = z[4] != null ? z[4] : T2060[c]; const { ok, pend } = BP.candOk(z, p, t2, STL[c]);
      if (pend || (p > z[2] && p > z[3])) { if (!(c in HOLD) || !(c in T2060)) ask.push(c); }
      if (!ok) continue;
      if (hs === 'new') { const hh = hc(BP.hiLive(z, p)); put(c, open ? { t: `<b class="rbsl">盤中買點</b><span class="rbsl">，看收盤</span>${hh}${bad(fLv)}`, new: true } : { t: `<b class="upc">今天收盤買點</b><span class="upc">，下個交易日開盤買</span>${hh}${bad(fLv)}`, new: true }); }
      else if (hs === 'sold') put(c, { t: sold(H, H.b) });
      else if (hs === 'hold' && H) { const x = held(H.b, H.bp, p); x.t += hc(H.hi); put(c, x); } }
    // 3. 買點已過、還沒出現賣點（brkHeld）
    for (const z of BP.heldList(NEAR) || []) { const c = z[0]; if (M.has(c)) continue; const p = (lv ? bsPx(c) : null) ?? z[4], H = HOLD[c];
      if (H && H.b && H.s && H.s > H.b && H.s > D) { put(c, { t: sold(H, H.b) }); continue; } // K 線圖今天（盤中）出現賣點
      let b = z[2], bp = z[3]; if (H && H.b && H.b !== z[2]) { if (!H.bp || (H.s && H.s > H.b)) continue; b = H.b; bp = H.bp; } else if (H && H.bp) bp = H.bp; // 和今日買點那一區一樣，以 K 線圖為準
      const x = held(b, bp, p), thr = z[7]; x.t += hc(b === z[2] ? BP.hiHeld(z) : H && H.hi);
      if (lv && Number.isFinite(thr) && thr > 0 && p < thr) x.t += ` <span class="dnc small">${open ? '盤中' : '今天收盤'}低於 ${fmt(thr)}，${open ? '收盤還在下面就出現賣點' : '每日更新後確認賣點'}</span>`;
      put(c, x); }
    // 4. 其他還在持有期間的（brkHold：每日更新記下的「全部」持有中股票，不限離買進價多遠、成交值多少）：標籤和上面相同；
    //    只算「還在持有期間」，不算「離買進價 5% 以內」（那個篩選照舊只看 brkHeld 名單，行為不變）
    for (const y of BP.holdAll(NEAR) || []) { const c = y[0]; if (M.has(c)) continue; const H = HOLD[c], b = BP.ymd6(y[1]), r = SBYC.get(c), p = (lv ? bsPx(c) : null) ?? (r ? r[K.close] : null);
      if (H && H.b && H.s && H.s > H.b && H.s > D) { put(c, { t: sold(H, H.b) }); continue; }
      if (H && H.b && H.b !== b) continue; // K 線圖的買點和名單不同（下次收盤更新後才對得上）：先不標
      if (p == null) continue; const x = held(b, y[2], p); x.near = false; x.t += hc(y[4] || null); const thr = y[3];
      if (lv && Number.isFinite(thr) && thr > 0 && p < thr) x.t += ` <span class="dnc small">${open ? '盤中' : '今天收盤'}低於 ${fmt(thr)}，${open ? '收盤還在下面就出現賣點' : '每日更新後確認賣點'}</span>`;
      put(c, x); }
    if (ask.length) loadWk(ask); BSM = M; return M; }
  const bsTag = r => { const x = BSM.get(r[K.code]); return x ? `<span class="rbs">${x.t}</span>` : ''; };
  const BSF = { new: '有新買點', near: '買點已過、離買進價 5% 以內', hold: '還在持有期間' };

  // ---------- 名單 ----------
  let LIST = [], SHOW = 50, VIEW = null;
  function filtered() {
    bsBuild(); const q = F.q.trim(); const v = +F.val;
    let L = S.filter(r => F.st.includes(r[K.st]) && (F.mk === '' || String(r[K.tw]) === F.mk) && (!F.ind || (r[K.ind] || '') === F.ind) && r[K.val] >= v && (!F.a60 || r[K.a60]) &&
      (!F.turn || (F.turn === 'up' ? r[K.sig] === 1 : F.turn === 'down' ? r[K.sig] === -1 : r[K.run] <= 5)) && (!q || r[K.code].startsWith(q) || String(r[K.name]).includes(q)) && (!F.star || starKind(starV(r)) === F.star) && COND(r));
    const by = { rk: (a, b) => (a[K.rk60] ?? 9) - (b[K.rk60] ?? 9), run: (a, b) => a[K.run] - b[K.run] || (a[K.rk60] ?? 9) - (b[K.rk60] ?? 9), tr: (a, b) => (b[K.tr] ?? -9) - (a[K.tr] ?? -9), val: (a, b) => b[K.val] - a[K.val], chg: (a, b) => (chgOf(b) ?? -9) - (chgOf(a) ?? -9), hi: (a, b) => (b[K.hi] ?? -9) - (a[K.hi] ?? -9), inst: (a, b) => (b[K.inst] ?? -9) - (a[K.inst] ?? -9) }[F.sort] || ((a, b) => 0);
    return L.sort(by);
  }
  function applyF() { LS.set('radarF', F); SHOW = 50; syncUI(); renderInds(); renderList(); }
  function syncUI() {
    renderStarBar();
    $('#fstate').innerHTML = `<span class="muted small">狀態：</span>` + ST.map(([n, c], i) => `<label class="chk"><input type="checkbox" data-fs="${i}" ${F.st.includes(i) ? 'checked' : ''}><span class="rdot" style="background:${c}"></span>${n}</label>`).join('');
    document.querySelectorAll('[data-fs]').forEach(x => x.onchange = () => { const i = +x.dataset.fs; F.st = x.checked ? [...new Set([...F.st, i])].sort() : F.st.filter(s => s !== i); applyF(); });
    const c = F.c = { ...C0, ...(F.c || {}) };
    $('#fquick').innerHTML = '<span class="muted small">常用組合：</span>' + QUICK.map(([n, v, a60], i) => `<button class="ghost small" data-q="${i}">${n}</button>`).join('') + '<button class="ghost small" data-q="x">清空條件</button>';
    document.querySelectorAll('[data-q]').forEach(b => b.onclick = () => { if (b.dataset.q === 'x') { F.c = { ...C0 }; F.a60 = false; } else { const [, v, a60] = QUICK[+b.dataset.q]; F.c = { ...C0, ...v }; if (a60) F.a60 = true; F.st = [0, 1, 2, 3]; F.turn = ''; if (v.brk) { F.sort = 'val'; F.val = '0'; F.mk = ''; F.ind = ''; F.q = ''; } } applyF(); });
    const set = (id, v) => { const e = $('#' + id); if (!e) return; if (e.type === 'checkbox') e.checked = !!v; else e.value = v; };
    set('crk', c.rk); set('chi', c.hi); set('csq', c.sq); set('cfi', c.fi); set('cit', c.it); set('cty', c.ty); set('cinst', c.inst); set('cmb', c.mb); set('csbr', c.sbr); set('cbs', c.bs);
    const on = Object.entries(c).filter(([k, v]) => v && v !== '0').length; $('#ccnt').textContent = on ? `已選 ${on} 個條件` : '';
    { const s = []; if (c.bs) s.push(BSF[c.bs] || ''); const on2 = on - (c.bs ? 1 : 0); if (on2) s.push(`${on2} 個選股條件`); if (F.st.length < 4) s.push(F.st.map(i => ST[i][0]).join('、')); if (F.turn) s.push({ up: '今天剛轉多', down: '今天剛轉空', fresh: '5 天內轉換' }[F.turn]); if (F.mk) s.push(F.mk === '1' ? '上市' : '上櫃'); if (F.ind) s.push(indName(F.ind)); if (+F.val) s.push(`成交值 ${+F.val >= 100 ? F.val / 100 + ' 億' : F.val + ' 百萬'}以上`); if (F.a60) s.push('站上季線'); if (F.q) s.push(`搜尋「${F.q}」`); if (F.star) s.unshift((SKIND.find(x => x[0] === F.star) || [, ''])[1]); const fs = $('#fsum'); if (fs) fs.textContent = s.length ? '目前：' + s.join('、') : '目前：全部（點這裡展開）'; }
    $('#fturn').value = F.turn; $('#fmk').value = F.mk; $('#find').value = F.ind; $('#fval').value = F.val; $('#f60').checked = F.a60; $('#fsort').value = F.sort; if (document.activeElement !== $('#fq')) $('#fq').value = F.q;
  }
  function chipLine(r) {
    const b = [];
    if (r[K.fiR] >= 3) b.push(`<i class="cu">外資連買 ${r[K.fiR]}</i>`); else if (r[K.fiR] <= -3) b.push(`<i class="cd2">外資連賣 ${-r[K.fiR]}</i>`);
    if (r[K.itR] >= 3) b.push(`<i class="cu">投信連買 ${r[K.itR]}</i>`); else if (r[K.itR] <= -3) b.push(`<i class="cd2">投信連賣 ${-r[K.itR]}</i>`);
    if (r[K.ty5] >= 3) b.push(`<i class="cu">土洋合買</i>`);
    if (r[K.inst] != null && Math.abs(r[K.inst]) >= 0.05) b.push(`<i class="${r[K.inst] > 0 ? 'cu' : 'cd2'}">法人 ${pct(r[K.inst], 0)}量</i>`);
    if (r[K.mbc] != null && Math.abs(r[K.mbc]) >= 0.1) b.push(`<i class="${r[K.mbc] < 0 ? 'cu' : 'cd2'}">融資 ${pct(r[K.mbc], 0)}</i>`);
    if (r[K.sbr] != null && r[K.sbr] >= 0.3) b.push(`<i class="cn">券資比 ${Math.round(r[K.sbr] * 100)}%</i>`);
    if (r[K.sq]) b.push(`<i class="cn">波動收斂</i>`);
    return b.length ? `<span class="chips">${b.join('')}</span>` : '';
  }
  function renderList() {
    { const bx = $('#rview'); if (bx && bx.parentNode === $('#rlist')) $('#rlist').before(bx); } // 先把展開的 K 線圖移出來，重畫名單才不會不見
    LIST = filtered(); $('#lcnt').textContent = `${LIST.length} 檔`;
    const isBrk = false;
    const top10 = new Set(isBrk ? S.filter(r => r[K.brk] === 1).sort((a, b) => b[K.val] - a[K.val]).slice(0, 10).map(r => r[K.code]) : []);
    const bn = null; if (bn) bn.innerHTML = !isBrk ? '' : 0 ? '' : S.length && S[0].length <= K.brk ? '<p class="muted small">「今日買點」名單會在下一次收盤更新（約 17:00）後出現。</p>'
      : `<div class="adv ${MK && MK.above60 && !MK.stop120 ? 'a-green' : 'a-yellow'}"><b>突破新高的今日買點</b>（${esc(D.slice(5).replace('-', '/'))} 收盤）：創 20 日新高、站上季線、月線在季線上、上方套牢 5% 以下，成交值大的先買，最多 10 檔（標 ★ 的就是照規則會買的）。<br>${MK ? (MK.stop120 ? '<b class="dnc">大盤濾網：加權跌破 120 日線 3%，今天不買，名單只供觀察。</b>' : !MK.above60 ? '<b class="dnc">大盤濾網：加權在季線下，今天不買，名單只供觀察。</b>' : '<b class="upc">大盤濾網通過：照規則明天開盤買 ★ 的股票。</b>') : ''}${MK && MK.dipBuy ? '<br>急跌買大盤：加權比季線低 10% 以上，空手的錢可以買 0050。' : ''}<br><span class="muted small">不是投資建議；回測賺不代表以後一定賺。</span></div>`;
    $('#rlist').innerHTML = LIST.length ? `<div class="rrow rhead muted small"><span>股票</span><span>狀態</span><span class="rn">${liveOn() && (LIVE.qHm || '') < '13:30' && tnow().hm < '13:35' ? '現價' : '收盤'}</span><span class="rn">今日</span><span class="rn">近三月</span><span class="rn">強度</span><span class="rn">成交值</span></div>` + LIST.slice(0, SHOW).map(r => {
      const s = ST[r[K.st]]; const rk = r[K.rk60];
      return `<div class="rrow tap ${VIEW === r[K.code] ? 'on' : ''}" data-code="${esc(r[K.code])}"><span class="rnm"><span class="rnm1">${WAS(r[K.code], r[K.name])}${top10.has(r[K.code]) ? '<b class="upc">★</b> ' : ''}<b>${esc(r[K.name])}</b></span> <span class="cd">${esc(r[K.code])}</span><span class="muted small">${esc(indName(r[K.ind]))}${r[K.tw] ? '' : '・上櫃'}</span>${starHtml(r)}${chipLine(r)}</span>
        <span><span class="tag" style="background:${s[1]}">${s[0]}</span> <span class="muted small">${r[K.sig] === 1 ? '今天轉多' : r[K.sig] === -1 ? '今天轉空' : `第 ${r[K.run]}${r[K.run] >= 99 ? '+' : ''} 天`}</span>${bsTag(r)}</span>
        <span class="rn">${fmt(pxOf(r))}</span><span class="rn ${cls(chgOf(r))}">${pct(chgOf(r), 2)}</span><span class="rn ${cls(r[K.r60])}">${pct(r[K.r60], 0)}</span>
        <span class="rn">${rk != null ? `前 ${Math.max(1, Math.round(rk * 100))}%` : '—'}</span><span class="rn">${r[K.val] >= 100 ? fmt(r[K.val] / 100, 1) + ' 億' : r[K.val] + ' 百萬'}</span></div>`; }).join('') : '<p class="muted">沒有符合的股票，試著放寬篩選。</p>';
    $('#rmore').classList.toggle('hidden', LIST.length <= SHOW); $('#rmore').textContent = `顯示更多（還有 ${LIST.length - SHOW} 檔）`;
    // 點股票：在這頁打開完整走勢視窗（上一檔／下一檔照目前名單順序）
    document.querySelectorAll('.rrow.tap').forEach(x => x.onclick = () => StockViewer.open(x.dataset.code, LIST.map(r => ({ code: r[K.code], name: r[K.name] }))));
    if (VIEW) { posRefresh(); const row = document.querySelector(`.rrow.tap[data-code="${VIEW}"]`); if (row) row.after($('#rview')); }
  }
  $('#rmore').onclick = () => { SHOW += 100; renderList(); };
  ['fturn', 'fmk', 'find', 'fval', 'fsort'].forEach(id => $('#' + id).onchange = e => { F[{ fturn: 'turn', fmk: 'mk', find: 'ind', fval: 'val', fsort: 'sort' }[id]] = e.target.value; applyF(); });
  $('#f60').onchange = e => { F.a60 = e.target.checked; applyF(); };
  [['crk', 'rk'], ['cbs', 'bs'], ['chi', 'hi'], ['csq', 'sq'], ['cfi', 'fi'], ['cit', 'it'], ['cty', 'ty'], ['cinst', 'inst'], ['cmb', 'mb'], ['csbr', 'sbr']].filter(([id]) => $('#' + id)).forEach(([id, k]) => $('#' + id).onchange = e => { F.c = { ...C0, ...(F.c || {}) }; F.c[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; applyF(); });
  let qt = null; $('#fq').oninput = e => { clearTimeout(qt); qt = setTimeout(() => { F.q = e.target.value; applyF(); }, 200); };
  $('#freset').onclick = () => { F = { ...DEF, c: { ...C0 } }; applyF(); };
  const jump = () => { showTab('list'); window.scrollTo(0, 0); };

  // ---------- 快速翻圖 ----------
  const ORDER = () => LIST.map(r => r[K.code]);
  function posRefresh() { const O = ORDER(); const k = O.indexOf(VIEW); $('#rvpos').textContent = $('#rvbpos').textContent = O.length ? `${k + 1} / ${O.length}` : ''; const r = S.find(x => x[K.code] === VIEW); $('#rvbname').textContent = r ? `${r[K.name]} ${r[K.code]}` : ''; }
  function view(code, fromNav) {
    VIEW = code; const r = S.find(x => x[K.code] === code); if (!r) return; const box = $('#rview'); box.classList.remove('hidden');
    const s = ST[r[K.st]];
    $('#rvname').innerHTML = `${chipLine(r)}<b>${esc(r[K.name])}</b> <span class="cd">${esc(code)}</span> <span class="${cls(chgOf(r))}">${fmt(pxOf(r))}（${pct(chgOf(r), 2)}）</span> <span class="tag" style="background:${s[1]}">${s[0]}</span>`;
    const inW = WL.has(code);
    $('#rvbtns').innerHTML = `<a class="btnlink" href="chart.html#${esc(code)}">完整走勢</a><a class="btnlink ghostlink" href="pulse.html#${esc(code)}">把脈</a><button id="rvadd" class="small ${inW ? 'ghost' : ''}" ${inW ? 'disabled' : ''}>${inW ? '已在自選股' : '＋ 加入自選股'}</button>`;
    // 加入自選（多組自選股：只有一組直接加；有多組時跳小選單選組，按鈕顯示「已在 自選股1」；資料庫沒升級時照舊）
    import('./watchgroups.js?v=20261216g').then(async () => { const G = window.WatchGroups, b = $('#rvadd'); const [t, all] = await Promise.all([G.btnText(sb, code), G.inAll(sb, code)]); if (b && VIEW === code) { b.textContent = t; b.disabled = all; b.classList.toggle('ghost', t !== '＋ 加入自選股'); } }).catch(() => {});
    $('#rvadd').onclick = async e => { const b = e.currentTarget; await import('./watchgroups.js?v=20261216g'); const x = await window.WatchGroups.add(sb, code, r[K.name], b); b.textContent = x.text; if (x.ok) { WL.add(code); b.disabled = !!x.all; b.classList.add('ghost'); } };
    const m = box.querySelector('.mini'); const old = m.querySelector('canvas'); const cv = old.cloneNode(); old.replaceWith(cv); m.querySelector('.mtitle').textContent = '讀取中…';
    MiniChart(sb, code, m, []); posRefresh(); $('#rvbar').classList.remove('hidden');
    document.querySelectorAll('.rrow.tap').forEach(x => x.classList.toggle('on', x.dataset.code === code));
    // K 線圖直接展開在點的那一列下面（不用跳到最上面）
    const row = document.querySelector(`.rrow.tap[data-code="${code}"]`); if (row) row.after(box);
    if (row) row.scrollIntoView({ behavior: fromNav ? 'auto' : 'smooth', block: 'start' });
  }
  const step = d => { const O = ORDER(); if (!O.length) return; let k = O.indexOf(VIEW); k = k < 0 ? 0 : (k + d + O.length) % O.length; if (k >= SHOW) { SHOW = k + 50; renderList(); } view(O[k], true); };
  document.addEventListener('keydown', e => { if (!VIEW || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return; if (e.key === 'ArrowRight') { e.preventDefault(); step(1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } });
  $('#rvprev').onclick = () => step(-1); $('#rvnext').onclick = () => step(1); $('#rvbp').onclick = () => step(-1); $('#rvbn').onclick = () => step(1);
  $('#rvclose').onclick = () => { VIEW = null; $('#rview').classList.add('hidden'); $('#rvbar').classList.add('hidden'); renderList(); };

  let TAB = LS.get('radarTab', 'buy'); { const t = new URLSearchParams(location.search).get('tab'); if (['buy', 'list', 'mkt'].includes(t)) TAB = t; } /* radar.html?tab=buy：舊「今日買點」頁 buy.html 轉過來、導覽直接到某一分頁 */
  const OPENB = new Set();
  // 週線三線（本週到現在的週 K）：從 K 線 API 讀，同一檔一天只讀一次
  const WK3 = {}, T2060 = {}, STL = {}, HOLD = {}; let PENDC = [];
  // K 線圖的買賣點（brk.b／brk.s，伺服器用個股自己的 K 線算，含持有中的狀態機）：最後一個買點、最後一個賣點
  const lastBS = BP.lastBS;
  // new：照規則今天會買｜hold：早就買了、還沒賣｜sold：今天剛出現賣點（今天不會再買）｜wait：買賣狀態還在讀（或讀不到）
  const holdState = (c, ref) => BP.holdState(HOLD[c], ref, D); /* yday：上一個交易日收盤才出現買點，照規則是今天開盤買 */
  const sd = d => d ? d.replace(/-/g, '/') : '';
  function holdTag(x) { const H = HOLD[x.z[0]]; if (x.hs === 'yday') return `<b class="upc">${sd(H.b)} 收盤出現買點，照規則今天開盤買</b>｜`;
    if (x.hs === 'hold') { const d = H.bp ? x.p / H.bp - 1 : null; return `<b style="color:#f59e0b">買點 ${sd(H.b)}，隔天開盤買進價 ${H.bp ? fmt(H.bp) : '—'}</b>｜${d != null ? `現價比買進價 <b class="${cls(d)}">${pct(d, 1)}</b>` : `照規則那時買到現在 ${Number.isFinite(H.r) ? pct(H.r, 0) : '—'}`}，還沒出現賣點｜`; }
    if (x.hs === 'sold') return `<b style="color:#f59e0b">今天出現賣點（${sd(H.b)} 買的這次已經賣出），照規則今天不再買</b>｜`; if (x.hs === 'wait' && x.ok) return '<span class="muted">確認買點是不是早就過了…</span>｜'; return ''; }
  // LinesAPI.list：在瀏覽器算（和 /api/lines 逐位相同）；算不出來、或手機第一次來還沒下載的，才問伺服器 /api/brkbatch
  const wkSet = (c, J) => { WK3[c] = J.brk && J.brk.wnow ? (J.brk.wnow.na ? 'na' : J.brk.wnow.done) : null; T2060[c] = J.brk && J.brk.t2060 != null ? J.brk.t2060 : NaN; STL[c] = J.brk ? J.brk.stl : null; HOLD[c] = J.brk ? lastBS(J.brk) : null; };
  const wkFail = c => { WK3[c] = null; T2060[c] = NaN; HOLD[c] = null; };
  const WKQ = [], WKIN = new Set(); let wkAct = 0, wkRT = null;
  function wkPump() { if (!WKQ.length) return; const L = WKQ.splice(0); L.forEach(c => WKIN.add(c)); wkAct++; const soon = t => { if (!wkRT) wkRT = setTimeout(() => { wkRT = null; if (TAB === 'buy') renderBuy(); else if (TAB === 'list') renderList(); }, t); }; // 算好幾檔就先更新一次畫面
    LinesAPI.list(sb, L, { n: 5, ok: wkSet, no: wkFail, step: () => soon(innerWidth <= 640 ? 600 : 250) }).catch(() => { }).finally(() => { L.forEach(c => { WKIN.delete(c); if (!(c in WK3)) wkFail(c); }); wkAct--; soon(0); }); }
  function loadWk(codes) { for (const c of codes) if (!(c in WK3) && !WKIN.has(c) && !WKQ.includes(c)) WKQ.push(c); wkPump(); }
  function openMini(w, code) { const m = w.querySelector('.bmini'); m.classList.remove('hidden'); MiniChart(sb, code, m.querySelector('.mini'), null, 'd'); }
  let WNOK = 0;
  function renderBuy() { const el = $('#brkNote'); if (!el) return; if (window.Warn && !WNOK) { WNOK = 1; Warn.ready.then(() => { if (el.isConnected) renderBuy(); }); } Pick3.start(sb, $('#pick3'), '完整名單在下面。'); el.innerHTML = brkView(); loadWk([...new Set([...PENDC, ...[...el.querySelectorAll('.bwrap')].map(w => w.dataset.bw), ...[...el.querySelectorAll('.hrow')].map(w => w.dataset.held)])]);
    // 買點已過那一區：點一列在這頁開 K 線圖（上一檔／下一檔照這一區畫面由上到下的順序）；切換「比買進價低／高」、顯示全部、展開第二類
    el.querySelectorAll('.hrow').forEach(w => w.onclick = () => StockViewer.open(w.dataset.held, HORDER));
    el.querySelectorAll('[data-hside]').forEach(b => b.onclick = () => { HSIDE = b.dataset.hside; LS.set('radarHeldSide', HSIDE); HALL = false; renderBuy(); });
    el.querySelectorAll('[data-hall]').forEach(hb => hb.onclick = () => { HALL = !HALL; renderBuy(); });
    { const ho = el.querySelector('[data-hopen2]'); if (ho) ho.onclick = () => { HOPEN2 = !HOPEN2; renderBuy(); }; }
    // 點股票：在原地展開 K 線圖，不用跳頁（再點一次收起）
    el.querySelectorAll('.bwrap').forEach(w => { const code = w.dataset.bw; if (OPENB.has(code)) openMini(w, code);
      w.querySelector('.brow').onclick = () => StockViewer.open(code, [...el.querySelectorAll('.bwrap')].map(v => ({ code: v.dataset.bw, name: (v.querySelector('.brow b:not(.upc)') || {}).textContent || '' }))); });
    el.querySelectorAll('[data-wl]').forEach(b => b.onclick = async e => { e.stopPropagation(); const code = b.dataset.wl; const z = bCands().find(q => q[0] === code) || (bNew() || []).find(q => q[0] === code);
      await import('./watchgroups.js?v=20261216g'); const G = window.WatchGroups; if (WL.has(code) && await G.inAll(sb, code)) { b.textContent = await G.btnText(sb, code, '已在自選'); return; } /* 多組時：還沒放進的組可以再加 */
      const x = await G.add(sb, code, z ? z[1] : '', b); if (x.ok) WL.add(code); b.textContent = x.ok ? x.text : x.cancel ? b.textContent : '加入失敗'; }); }
  function showTab(k) { TAB = k; LS.set('radarTab', k); document.querySelectorAll('#rtabs [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === k));
    $('#tabBuy').classList.toggle('hidden', k !== 'buy'); $('#tabMkt').classList.toggle('hidden', k !== 'mkt'); $('#listBlock').classList.toggle('hidden', k !== 'list');
    if (k === 'buy') { renderBuy(); bStart(); } if (k === 'mkt') setTimeout(drawBreadth, 0); if (k === 'list') { liveStart(); liveFetch(); } }
  document.querySelectorAll('#rtabs [data-tab]').forEach(b => b.onclick = () => { showTab(b.dataset.tab); window.scrollTo(0, 0); });
  async function start() {
    $('#status').innerHTML = '<span class="muted">讀取中…</span>';
    try {
      // 先拿今日買點和大盤那一份（小），畫出來；全市場清單（scan，約 250 KB）隨後才讀，不擋今日買點
      //   兩份要是同一天的計畫（剛好在每日更新的瞬間）：清單用指定日期讀
      const wlP = sb.from('watchlist').select('code').then(wl => { WL = new Set((wl.data || []).map(x => x.code)); }, () => { });
      const { data, error } = await sb.from('daily_plan_public').select('d,breadth:data->breadth,mkt:data->strat->mkt,near:data->strat->near').order('d', { ascending: false }).limit(1);
      if (error) throw error; const p = data && data[0]; const none = () => { $('#status').innerHTML = '<span class="muted">雷達資料會在下一次收盤更新（約 17:00）後出現。</span>'; };
      if (!p) { none(); return; }
      B = p.breadth || []; D = p.d; MK = p.mkt || null; NEAR = p.near || null; if (window.BuyScore) BuyScore.set(NEAR);
      const want = TAB === 'buy' && NEAR; const head = n => `<span><b>${D.slice(5).replace('-', '/')} 收盤後的狀態</b></span><span class="muted small">${n ? `共 ${n} 檔｜` : ''}每個交易日收盤後更新</span>`;
      if (want) { await wlP; $('#status').innerHTML = head(0); showTab(TAB); await new Promise(f => setTimeout(f, 0)); }
      const r2 = await sb.from('daily_plan_public').select('d,scan:data->scan').eq('d', D).limit(1); await wlP; const sc = r2.data && r2.data[0] && r2.data[0].scan;
      if (!sc) { if (r2.error) { if (!want) throw r2.error; $('#status').innerHTML = head(0) + '<span class="err small">全市場清單讀取失敗，重新整理再試</span>'; } else if (!want) none(); return; }
      S = sc; SBYC = new Map(S.map(r => [r[K.code], r])); $('#status').innerHTML = head(S.length);
      const inds = [...new Set(S.map(r => r[K.ind] || ''))].sort((a, b) => indName(a).localeCompare(indName(b), 'zh-Hant'));
      $('#find').innerHTML = '<option value="">全部產業</option>' + inds.map(k => `<option value="${esc(k)}">${esc(indName(k))}</option>`).join('');
      renderBreadth(); syncUI(); renderInds(); renderList(); if (!want || TAB !== 'buy') showTab(TAB);
      new ResizeObserver(() => drawBreadth()).observe($('#bchart'));
      const h = location.hash.slice(1); if (h && S.some(r => r[K.code] === h)) view(h); else if (h && window.BuyExtra) BuyExtra.openFromHash(h);
    } catch (e) { $('#status').innerHTML = `<span class="err">讀取失敗：${esc(e.message || e)}</span>`; }
  }
  boot();
  if (window.StockViewer) StockViewer.bindLinks(() => (TAB === 'list' ? LIST.map(r => ({ code: r[K.code], name: r[K.name] })) : [...document.querySelectorAll('#brkNote .bwrap')].map(v => ({ code: v.dataset.bw, name: '' }))));
})();
