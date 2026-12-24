// 「先看這 3 檔」：從新買點和還來得及的舊買點裡，照成交值挑前 3 檔（今日頁、雷達共用）
//   條件（回測 2016–2026，研究檔 rank2.mjs）：
//     舊買點＝還沒出現賣點、買點後 20 個交易日內、收盤在月線上、K 棒多頭強、沒有漲過 10% 又跌回（雷達①類），而且現價在買進價上方 0～5%
//     新買點＝上一個收盤才出現的買點（brkNew），現價離買進價 5% 以內
//   兩種合在一起，日均成交值最大的排前面、取 3 檔；買點狀態再用 K 線圖（含今天那根）確認一次。大盤濾網沒過就明講「先不要買」，名單只供觀察
//   pick() 是純計算（tools/test_pick3.mjs）
(function (G) {
  const NEAR = 0.05, TOP = 3;
  // near：daily_plan strat.near；d：計畫日；px(code)：現價或 null；bs：{code: BrkPts.lastBS 或 undefined（還沒讀到）}；lim(code)：是不是漲停
  function pick(BP, near, d, px, bs, lim) {
    const A = [], src = BP.heldList(near) || [], late = src.some(BP.hasLate), seen = new Set();
    for (const z of BP.brkNew(near, d) || []) { const c = z[0], H = bs[c], p = px(c) ?? z[2]; seen.add(c); if (H && (H.b !== d || (H.s && H.s > H.b))) continue; const bp = H && H.bp > 0 ? H.bp : z[2], g = p / bp - 1; if (Math.abs(g) > NEAR || lim(c)) continue;
      A.push({ c, name: z[1], kind: 'new', b: d, bp, p, d: g, val: z[3], nw: z[4] || z[6] === -1, hi: BP.hiNew(z), est: !(H && H.bp > 0) }); }
    if (late) for (const z of src) { const c = z[0]; if (seen.has(c)) continue; const p = px(c) ?? z[4], k = BP.heldPick(z, p, bs[c], d, late); if (!k || k.sold || k.why.length || k.d < 0 || lim(c) || (z[7] > 0 && p < z[7])) continue;
      A.push({ c, name: z[1], kind: 'old', b: k.b, bp: k.bp, p, d: k.d, val: z[5], nw: z[6], hi: k.hi }); }
    return A.sort((x, y) => y.val - x.val); }
  // 歷史勝率：一檔一個數字，全部用 2021 年以後的回測（研究檔 wr3.mjs；扣手續費和稅後賺錢的比例，照規則賣；同一檔出場前不重複算）。st：BrkPts.mkState（大盤）
  //   日均成交值 [10 億以上, 3～10 億, 3 億以下]：過關 42／36／36%（1,065、1,499、5,283 筆）｜季線下 37／33／30%（230、411、1,156 筆）｜120 日線 3% 以下 32／25／25%（117、240、716 筆）
  //   高檔、波動、新股的差別不穩定，不用
  const WR = { ok: [42, 36, 36], below: [37, 33, 30], stop: [32, 25, 25] };
  const winRate = (val, st) => WR[st && st.stop ? 'stop' : st && !st.up ? 'below' : 'ok'][val >= 1e9 ? 0 : val >= 3e8 ? 1 : 2];
  // 買點已過、還沒出現賣點的：用「現在的價位才進場」算（研究檔 wr4.mjs，2021 年以後；之後照規則賣、漲跌從自己的進場價算）。g＝現價比買進價（比例）
  //   分段：跌 5%～0、0～5%、5～10%、10～20%、20～50%、50% 以上。過關時另外分成交值 10 億以上／以下；沒過關時筆數少，不再分
  //   過關 6,937／6,479／4,827／4,073／2,893／1,530 筆｜季線下 2,370／1,972／1,345／1,159／911／399 筆｜120 日線 3% 以下 1,330／1,069／668／542／330／106 筆
  const WG = [0, 0.05, 0.1, 0.2, 0.5], WH = { okBig: [40, 42, 44, 42, 43, 42], ok: [35, 36, 38, 38, 38, 40], below: [34, 35, 38, 42, 41, 43], stop: [29, 27, 29, 32, 26, 28] };
  const heldRate = (g, val, st) => { if (!Number.isFinite(g) || g < -0.1) return null; let k = 0; while (k < 5 && g >= WG[k]) k++; return WH[st && st.stop ? 'stop' : st && !st.up ? 'below' : val >= 1e9 ? 'okBig' : 'ok'][k]; };
  // 勝率用哪個大盤狀態：收盤前看計畫日的收盤，13:30 後看今天收盤
  const winState = (BP, MK, d, ix) => { const t = new Date(Date.now() + 8 * 3600e3).toISOString(); return MK ? BP.mkState(MK, t.slice(0, 10) > d && t.slice(11, 16) >= '13:30' && ix > 0 ? ix : MK.close) : null; };
  const api = { pick, winRate, heldRate, winState, NEAR, TOP }; if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), fmt = (v, n) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: n ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: n ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = v => (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%', cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '', sd = s => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`, vv = v => v >= 1e8 ? fmt(v / 1e8, 1) + ' 億' : Math.round(v / 1e6) + ' 百萬';
  const tnow = () => { const t = new Date(Date.now() + 8 * 3600e3); return { hm: t.toISOString().slice(11, 16), wd: t.getUTCDay(), date: t.toISOString().slice(0, 10) }; };
  let EL = null, SB = null, FULL = '', PLAN = null, PAT = 0, Q = {}, BS = {}, HELD = new Set(), ERR = '', BUSY = false, READY = false;
  const fresh = q => q && q.price > 0 && String(q.date || '').replace(/-/g, '') === tnow().date.replace(/-/g, ''), px = c => fresh(Q[c]) ? Q[c].price : null;
  // 漲停買不到：昨收 +10%，往下取到升降單位
  const lim = c => { const q = Q[c]; if (!fresh(q) || !(q.prev > 0)) return false; const u = q.prev * 1.1, k = u < 10 ? 0.01 : u < 50 ? 0.05 : u < 100 ? 0.1 : u < 500 ? 0.5 : u < 1000 ? 1 : 5; return q.price >= Math.floor(u / k + 1e-6) * k - 1e-6; };
  const codes = () => [...new Set([...(BrkPts.brkNew(PLAN.near, PLAN.d) || []).map(z => z[0]), ...(BrkPts.heldList(PLAN.near) || []).filter(z => z[4] / z[3] - 1 > -0.1 && BrkPts.hasLate(z) && !BrkPts.lateWhy(z).length).map(z => z[0])])];
  async function load() {
    if (BUSY || !EL) return; BUSY = true; try {
      if (!PLAN || Date.now() - PAT > 20 * 60e3) { const { data, error } = await SB.from('daily_plan_public').select('d,mkt:data->strat->mkt,near:data->strat->near').order('d', { ascending: false }).limit(1); if (error) throw error; const P = (data && data[0]) || null; if (!PLAN || !P || P.d !== PLAN.d) BS = {}; PLAN = P; PAT = Date.now();
        try { const r = await SB.from('positions').select('code').is('sell_date', null); HELD = new Set((r.data || []).map(x => x.code)); } catch (e) { } }
      if (!PLAN || !PLAN.near) return; const L = ['t00', ...codes()], parts = []; for (let i = 0; i < L.length; i += 80) parts.push(L.slice(i, i + 80));
      if (tnow().date > PLAN.d) for (const j of await Promise.all(parts.map(async p => { try { const r = await authFetch(SB, '/api/quotes?codes=' + p.join(',')); return r.ok ? (await r.json()).quotes || {} : {}; } catch (e) { return {}; } }))) Object.assign(Q, j);
      // 只有排在前面、會顯示的幾檔才去讀 K 線確認；有被剔除的就再往下補
      for (let n = 0; n < 4; n++) { const need = pick(BrkPts, PLAN.near, PLAN.d, px, BS, lim).slice(0, TOP).map(x => x.c).filter(c => !(c in BS)); if (!need.length) break;
        await LinesAPI.list(SB, need, { n: 5, ok: (c, J) => { BS[c] = J.brk ? BrkPts.lastBS(J.brk) : null; }, no: c => { BS[c] = null; }, step: () => { } }).catch(() => { }); need.forEach(c => { if (!(c in BS)) BS[c] = null; }); }
      ERR = ''; READY = true;
    } catch (e) { ERR = e.message || String(e); } finally { BUSY = false; paint(); } }
  // 符合幾項：寫出是哪幾項，方便在 3 檔裡挑
  const f5 = c => { const f = BrkPts.five(PLAN.near, c); return f ? `<span class="f5l">${BrkPts.fiveChip(PLAN.near, c)}${f.hit.length ? '：' + f.hit.join('、') : ''}${f.na.length ? `<i class="muted">（${f.na.join('、')}：資料不足）</i>` : ''}</span>` : ''; };
  function html() {
    if (!PLAN) return ERR ? `<h2>🎯 先看這 3 檔</h2><p class="err small">讀取失敗：${esc(ERR)}</p>` : '<h2>🎯 先看這 3 檔</h2><p class="muted small">挑選中…</p>'; if (!PLAN.near || !READY) return '<h2>🎯 先看這 3 檔</h2><p class="muted small">挑選中…</p>';
    const t = tnow(), L = pick(BrkPts, PLAN.near, PLAN.d, px, BS, lim), S = L.slice(0, TOP), MK = PLAN.mkt, after = t.date > PLAN.d && fresh(Q.t00) && t.hm >= '13:30', st = MK && BrkPts.mkState(MK, after ? Q.t00.price : MK.close), day = after ? '今天' : sd(PLAN.d);
    const back = MK ? fmt(Math.max(MK.ma60, MK.ma120 * 0.97), 0) : '', bad = st && !st.ok;
    const top = !st ? '' : bad ? `<div class="adv a-yellow"><b>大盤還沒過關，照規則先不要買。</b>加權 ${day}收盤 ${fmt(st.ix, 0)}，要收盤站上約 ${back} 才開始買。下面這幾檔先觀察。</div>` : `<div class="adv a-green"><b>大盤過關，可以買。</b>不知道挑哪檔時，從上面往下看。</div>`;
    const rows = S.map((x, i) => `<div class="brow tap p3r" data-p3="${esc(x.c)}" role="button" tabindex="0"><span><b class="p3n">${i + 1}</b> <b>${esc(x.name)}</b> <span class="cd">${esc(x.c)}</span>${HELD.has(x.c) ? ' <b class="p3h">已持有</b>' : ''}<span class="sub">${x.kind === 'new' ? `<b class="upc">${sd(x.b)} 新買點</b>` : `買點 ${sd(x.b)}，還沒出現賣點`}｜${BrkPts.hiChip(x.hi, '｜')}${x.nw ? '<span class="dnc">新股，波動大</span>｜' : ''}<span class="nw">買進價 ${fmt(x.bp)}</span>｜<span class="nw">成交值 ${vv(x.val)}</span>${window.Warn ? Warn.chips(x.c, '｜') : ''}</span></span><span class="rn">${fmt(x.p)}</span><span class="rn ${cls(x.d)}"><b>${pct(x.d)}</b></span><span class="rn"><b class="nw">${x.kind === 'new' ? winRate(x.val, st) : heldRate(x.d, x.val, st)}%</b></span>${f5(x.c)}</div>`).join('');
    return `<h2>🎯 先看這 ${S.length || TOP} 檔 <span class="muted small">離買點不遠、還沒出現賣點、成交值最大</span></h2>${top}
      ${S.length ? `<div class="brow rhead muted small"><span>股票</span><span class="rn">${S.some(x => px(x.c)) ? '現價' : '收盤'}</span><span class="rn">比買進價</span><span class="rn">歷史勝率</span></div>${rows}${bad ? '<p class="muted small">歷史勝率是「大盤像現在這麼弱」時的數字，大盤過關後會自動換成過關時的（約 36～42%）。</p>' : ''}` : '<p class="muted">目前沒有符合的股票，不用硬找。</p>'}
      <p class="muted small">符合條件的共 ${L.length} 檔。${FULL}</p>
      ${PLAN.near.five ? `<details class="why small muted f5d"><summary>「符合幾項」是什麼？<span class="whyq">為什麼？</span></summary>${BrkPts.FIVEHTML}</details>` : ''}
      <details class="why small muted"><summary>這 3 檔怎麼挑的？<span class="whyq">為什麼？</span></summary><p>先留下「新買點」和「買點 20 天內、還沒出現賣點、現價在買進價上方 0～5%」的股票，再挑平常成交值最大的 3 檔。</p><p>2016–2026 回測，大盤過關時每天這樣挑：平均每筆 +6.7%、勝率約 43%；全部都買是 +3.5%、38%。11 年裡 2018、2021、2024 年平均是賠的，有一半以上的單會小賠，靠少數大漲的賺回來；2025 年特別好，拉高了平均。</p><p>跌到買進價以下的不列：看起來比較便宜，但同樣挑成交值最大的 3 檔，平均只有 +4.0%、勝率 36%。</p><p><b>歷史勝率</b>是過去同類買點照規則買賣，扣掉手續費和稅後有賺錢的比例，不是這一檔會漲的機率。用 2021 年以後的回測，照平常成交值和現在的大盤狀況給數字：成交值 10 億以上，大盤過關時 42%、現在這麼弱時 32%；3 億以下是 36% 和 25%。同一級的股票數字會一樣，這時候照排名挑，成交值大的在前面。過關時賺的平均賺約 29～38%、賠的平均賠約 12～14%，所以勝率不到一半，平均還是正的。</p><p>「買進價」是照規則買點隔天的開盤價，不是你的成本。以上是照規則和歷史統計整理的名單，不是針對你個人的投資建議。</p></details>`; }
  function paint() { if (!EL) return; const op = [...EL.querySelectorAll('details')].filter(d => d.open).map(d => d.classList.contains('f5d')); EL.innerHTML = html(); EL.querySelectorAll('details').forEach(d => { if (op.includes(d.classList.contains('f5d'))) d.open = true; });
    EL.querySelectorAll('[data-p3]').forEach(r => { const go = () => { const c = r.dataset.p3, L = [...EL.querySelectorAll('[data-p3]')].map(x => ({ code: x.dataset.p3, name: x.querySelectorAll('b')[1].textContent })); if (window.StockViewer) StockViewer.open(c, L); else location.href = 'chart.html#' + encodeURIComponent(c); }; r.onclick = go; r.onkeydown = e => { if (e.key === 'Enter') go(); }; }); }
  api.start = (sb, el, full) => { if (EL || !sb || !el) return; SB = sb; EL = el; FULL = full || ''; paint(); load(); if (window.Warn) Warn.ready.then(paint); setInterval(() => { const t = tnow(); if (!document.hidden && t.wd >= 1 && t.wd <= 5 && t.hm >= '08:55' && t.hm <= '13:35') load(); }, 60000); document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - PAT > 20 * 60e3) load(); }); };
  api.reload = () => { PAT = 0; load(); }; G.Pick3 = api;
})(typeof window !== 'undefined' ? window : globalThis);
