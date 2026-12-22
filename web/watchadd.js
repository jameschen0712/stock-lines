// 加入自選股（各頁共用）：K 線圖標題的「☆ 加入自選股」按鈕、雷達／今日買點／模擬投資今日買點每一列的小星星
//   資料：watchlist（code, name, grp）＋settings.watch_groups，讀法和偵測都用 watchgroups.js（資料庫還沒有 grp 欄位時退回單一清單）
//   清單只讀一次、存在記憶體（WatchGroups.state 那一份）；換股票（上一檔／下一檔、#代號）只用記憶體裡的，不再打 API
//   改動：畫面先變（樂觀更新），寫資料庫失敗就還原並提示；成功後通知其他視窗（同網站的 K 線圖彈窗、外層自選股頁、別的分頁）
//     BroadcastChannel('gumai-watchadd')＋在彈窗裡時再 postMessage 給最上層；收到的頁面會更新快取、重畫星星，並在 window 發出 'watchadd:change'
//   用法：WatchAdd.init(sb)；K 線圖：WatchAdd.chartBtn(code, name) 放進 HTML；列：WatchAdd.rowStar(code, name)；之後 WatchAdd.paint() 會自動更新
//   列的星星：字用 CSS 畫（::before），不改變列的文字內容（雷達今日買點區有文字比對）
//   列的星星：點一下加到「上次加的那一組」（localStorage waLast，沒有就第一組）；已經在任何一組裡就跳分頁選單；長按（手機）、右鍵、旁邊小箭頭也跳選單
(function (G) {
  if (G.WatchAdd) return;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const WG = () => G.WatchGroups;
  let SB = null, S = null, LOADING = null, Q = Promise.resolve();
  const ID = Math.random().toString(36).slice(2), SEEN = new Set();
  const LS = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };

  // ---------- 資料 ----------
  function init(sb) { if (sb) SB = sb; style(); return load(); }
  function load() {
    if (S) return Promise.resolve(S); if (LOADING) return LOADING; if (!SB || !WG()) return Promise.resolve(null);
    LOADING = WG().state(SB).then(x => { S = x; LOADING = null; paint(); return S; }, () => { LOADING = null; return null; });
    return LOADING;
  }
  const DEF = () => (WG() ? WG().DEF : '自選股1');
  const groupsOf = code => S ? S.groups.filter(g => S.rows.some(r => r.code === code && r.grp === g)) : [];
  const count = g => S ? new Set(S.rows.filter(r => r.grp === g).map(r => r.code)).size : 0;
  const lastGrp = () => { const g = LS.get('waLast'); return S && S.groups.includes(g) ? g : S ? S.groups[0] : DEF(); };
  function label(code) { const gs = groupsOf(code); if (!gs.length) return '☆ 加入自選股'; if (!S.multi) return '★ 自選股'; return gs.length > 1 ? `★ ${gs[0]} 等 ${gs.length} 個` : '★ ' + gs[0]; }
  const snap = () => ({ multi: S.multi, groups: S.groups.slice(), rows: S.rows.map(r => ({ code: r.code, grp: r.grp })) });
  function apply(x) { if (!x || !Array.isArray(x.groups) || !Array.isArray(x.rows) || !S) return; // 這一頁還沒讀過清單：之後要用時自己讀
    S.multi = !!x.multi; S.groups.splice(0, S.groups.length, ...x.groups); S.rows.splice(0, S.rows.length, ...x.rows); }

  // 同網站的其他視窗：K 線圖彈窗（iframe）、外層頁面、別的分頁
  const BC = (() => { try { return 'BroadcastChannel' in G ? new BroadcastChannel('gumai-watchadd') : null; } catch (e) { return null; } })();
  function emit(code, extra) { if (!S) return; const msg = { __wa: 1, id: ID + ':' + Math.random().toString(36).slice(2), code, snap: snap(), ...extra }; SEEN.add(msg.id);
    try { if (BC) BC.postMessage(msg); } catch (e) {}
    try { if (G.top !== G) G.top.postMessage(msg, location.origin); } catch (e) {} }
  function recv(m) { if (!m || !m.__wa || !m.id || SEEN.has(m.id)) return; SEEN.add(m.id); apply(m.snap); paint(); if (POP) popRender();
    if (m.feed) return; // 自選股頁自己重讀的結果：只更新快取
    try { G.dispatchEvent(new CustomEvent('watchadd:change', { detail: { code: m.code, groups: m.snap && m.snap.groups, newGroup: m.newGroup || null } })); } catch (e) {} }
  if (BC) BC.onmessage = e => recv(e.data);
  G.addEventListener('message', e => { if (e.origin === location.origin) recv(e.data); });
  // 自選股頁自己重讀清單後交給這裡：更新這一頁的快取，並通知其他視窗（例如背景先載好的 K 線圖彈窗）
  function feed(x) { if (!x) return; if (S) { apply(x); paint(); emit(null, { feed: 1 }); } else { const id = ID + ':f' + Math.random().toString(36).slice(2); SEEN.add(id); try { if (BC) BC.postMessage({ __wa: 1, id, feed: 1, snap: x }); } catch (e) {} } }

  // 加入／移除（同一時間只寫一筆，照按的順序）
  function setIn(code, name, grp, on, extra) {
    if (!S) return Promise.resolve({ ok: false, err: '自選股清單還沒讀到' });
    const has = () => S.rows.some(r => r.code === code && r.grp === grp);
    if (has() === on) return Promise.resolve({ ok: true, same: true });
    // 畫面先變
    if (on) S.rows.push({ code, grp }); else for (let i = S.rows.length - 1; i >= 0; i--) if (S.rows[i].code === code && S.rows[i].grp === grp) S.rows.splice(i, 1);
    paint(); if (POP) popRender();
    const job = Q.then(async () => { let error = null;
      try {
        if (on) { ({ error } = await SB.from('watchlist').insert(S.multi ? { code, name: name || '', grp } : { code, name: name || '' })); if (error && /duplicate|23505/i.test((error.code || '') + ' ' + (error.message || ''))) error = null; }
        else { let q = SB.from('watchlist').delete().eq('code', code); if (S.multi) q = q.eq('grp', grp); ({ error } = await q); }
      } catch (e) { error = e; }
      if (error) { // 還原
        if (on) { const i = S.rows.findIndex(r => r.code === code && r.grp === grp); if (i >= 0) S.rows.splice(i, 1); } else if (!has()) S.rows.push({ code, grp });
        paint(); if (POP) popRender(); toast(`${on ? '加入' : '移除'}失敗：${error.message || error}`); return { ok: false, err: error.message || String(error) }; }
      if (on) LS.set('waLast', grp);
      emit(code, extra); try { G.dispatchEvent(new CustomEvent('watchadd:local', { detail: { code, grp, on } })); } catch (e) {}
      return { ok: true }; });
    Q = job.catch(() => {}); return job;
  }
  async function newGroup(name) {
    if (!S || !S.multi) return { err: '多組自選股需要先完成資料庫升級' };
    const c = WG().checkName(name, S.groups); if (c.err) return c;
    S.groups.push(c.name); const e = await WG().saveGroups(SB, S.groups);
    if (e) { const i = S.groups.indexOf(c.name); if (i >= 0) S.groups.splice(i, 1); return { err: '新增失敗：' + (e.message || e) }; }
    return { name: c.name };
  }

  // ---------- 畫面 ----------
  // 還不知道有沒有加過（清單讀取中，圖現在比清單先到）：先寫中性的「☆ 自選股」，不要說成還沒加
  function chartBtn(code, name) { if (!SB) return ''; load(); const on = groupsOf(code).length > 0;
    return `<button type="button" class="wachart${on ? ' on' : ''}" data-wa-chart="${esc(code)}" data-wan="${esc(name || '')}" aria-haspopup="menu" title="加入或移除自選股（可選分頁）">${esc(S ? label(code) : '☆ 自選股')}</button>`; }
  const tipOf = gs => gs.length ? `已在 ${gs.join('、')}（點一下管理）` : '點一下加入自選股；長按或右鍵選分頁';
  function rowStar(code, name) { if (!SB) return ''; load(); const gs = groupsOf(code), on = gs.length > 0;
    return `<span class="wa"><button type="button" class="wa-s${on ? ' on' : ''}" data-wa="${esc(code)}" data-wan="${esc(name || '')}" aria-label="${esc(on ? '已在自選股：' + gs.join('、') : '加入自選股')}" title="${esc(tipOf(gs))}"></button><button type="button" class="wa-m" data-wa-m="${esc(code)}" data-wan="${esc(name || '')}" aria-label="選擇自選股分頁" title="選擇自選股分頁"></button></span>`; }
  function paint(root) { root = root || document; if (!root.querySelectorAll) return;
    root.querySelectorAll('[data-wa-chart]').forEach(b => { const c = b.dataset.waChart, t = S ? label(c) : '☆ 自選股', on = groupsOf(c).length > 0; if (b.textContent !== t) b.textContent = t; b.classList.toggle('on', on); });
    root.querySelectorAll('[data-wa]').forEach(b => { const c = b.dataset.wa, gs = groupsOf(c), on = gs.length > 0; b.classList.toggle('on', on);
      b.setAttribute('aria-label', on ? '已在自選股：' + gs.join('、') : '加入自選股'); b.title = tipOf(gs); }); }

  // ---------- 分頁選單（就地彈出、不換頁；點一組就加入／移除，選單不關，可以連續點） ----------
  let POP = null; // { el, anchor, code, name, adding, err }
  function popClose() { if (!POP) return; POP.el.remove(); POP = null; document.removeEventListener('click', popOutside, true); document.removeEventListener('keydown', popKey, true); }
  function popOutside(e) { if (!POP || POP.el.contains(e.target)) return; if (e.target.closest && e.target.closest(SEL)) return; // 星星／按鈕自己處理（同一顆再點一次＝關掉）
    e.stopPropagation(); e.preventDefault(); popClose(); }
  function popKey(e) { if (e.key === 'Escape' && POP) { e.stopPropagation(); const a = POP.anchor; popClose(); try { a.focus(); } catch (er) {} } }
  function popRender() { if (!POP) return; const { el, code } = POP; const gs = groupsOf(code);
    const head = `<h4>${esc(POP.name || code)} <span>${esc(code)}</span></h4>`;
    const items = !S ? '<p class="wamsg">讀取自選股中…</p>' : S.groups.map((g, i) => { const on = gs.includes(g);
      return `<button type="button" role="menuitemcheckbox" aria-checked="${on}" class="waitem${on ? ' on' : ''}" data-wag="${i}"><i aria-hidden="true">${on ? '✓' : ''}</i><b>${esc(S.multi ? g : '自選股')}</b><small>${count(g)} 檔</small></button>`; }).join('');
    const add = !S ? '' : !S.multi ? '<p class="wamsg">多組自選股需要先完成資料庫升級</p>' : POP.adding
      ? `<form class="wanew" data-wanew><input type="text" maxlength="${WG().MAXLEN}" value="${esc(POP.draft ?? WG().nextName(S.groups))}" aria-label="新分頁名稱" placeholder="分頁名稱"><button type="submit" class="small">新增並加入</button><button type="button" class="ghost small" data-wanx>取消</button></form>`
      : '<button type="button" class="waitem waadd" data-wanew-open><i aria-hidden="true">＋</i><b>新分頁</b></button>';
    el.innerHTML = head + items + add + (POP.err ? `<p class="waerr">${esc(POP.err)}</p>` : '');
    const inp = el.querySelector('.wanew input'); if (inp && POP.focus) { POP.focus = false; inp.focus(); inp.select(); }
    popPlace(); }
  function popPlace() { if (!POP || !POP.anchor.isConnected) return; const el = POP.el, r = POP.anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, vw = document.documentElement.clientWidth, vh = innerHeight;
    const left = Math.max(8, Math.min(r.left, vw - w - 8)); let top = r.bottom + 6; if (top + h + 8 > vh && r.top - h - 6 > 0) top = r.top - h - 6;
    el.style.left = (left + scrollX) + 'px'; el.style.top = (Math.max(8, top) + scrollY) + 'px'; }
  async function popOpen(anchor, code, name) {
    if (POP && POP.anchor === anchor) { popClose(); return; } popClose(); style();
    if (WG() && WG().closePop) WG().closePop();
    const el = document.createElement('div'); el.className = 'wapop'; el.setAttribute('role', 'menu'); el.setAttribute('aria-label', '加入自選股');
    document.body.appendChild(el); POP = { el, anchor, code, name, adding: false, err: '' }; popRender();
    el.addEventListener('click', popClick); el.addEventListener('submit', popSubmit);
    setTimeout(() => { if (POP && POP.el === el) { document.addEventListener('click', popOutside, true); document.addEventListener('keydown', popKey, true); } }, 0);
    if (!S) { await load(); if (POP && POP.el === el) { if (!S) POP.err = '自選股讀取失敗，請稍後再試'; popRender(); } }
    const f = el.querySelector('.waitem'); if (f && !matchMedia('(pointer:coarse)').matches) try { f.focus({ preventScroll: true }); } catch (e) {}
  }
  async function popClick(e) { e.stopPropagation(); if (!POP || !S) return; const P = POP;
    if (e.target.closest('[data-wanew-open]')) { P.adding = true; P.focus = true; P.err = ''; popRender(); return; }
    if (e.target.closest('[data-wanx]')) { P.adding = false; P.draft = null; P.err = ''; popRender(); return; }
    const b = e.target.closest('[data-wag]'); if (!b) return; const g = S.groups[+b.dataset.wag]; if (!g) return;
    const on = !groupsOf(P.code).includes(g); P.err = ''; const r = await setIn(P.code, P.name, g, on); if (!r.ok && POP === P) { P.err = (on ? '加入失敗：' : '移除失敗：') + r.err; popRender(); } }
  async function popSubmit(e) { e.preventDefault(); e.stopPropagation(); if (!POP) return; const P = POP, inp = P.el.querySelector('.wanew input'), name = inp ? inp.value : ''; P.draft = name;
    const btn = P.el.querySelector('.wanew [type=submit]'); if (btn) btn.disabled = true;
    const c = await newGroup(name); if (POP !== P) return; if (c.err) { P.err = c.err; P.focus = true; popRender(); return; }
    P.adding = false; P.draft = null; P.err = ''; popRender(); const r = await setIn(P.code, P.name, c.name, true, { newGroup: c.name });
    if (!r.ok && POP === P) { P.err = '加入失敗：' + r.err; popRender(); } }

  // ---------- 提示（幾秒後自己消失；可以復原） ----------
  let TO = null;
  function toast(msg, undo) { style(); let el = document.getElementById('watoast');
    if (!el) { el = document.createElement('div'); el.id = 'watoast'; el.className = 'watoast'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); document.body.appendChild(el); }
    clearTimeout(TO); el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button" data-waundo>復原</button>' : ''}<button type="button" class="wax" data-wax aria-label="關閉">✕</button>`;
    el.classList.add('on'); el.onclick = async e => { e.stopPropagation(); if (e.target.closest('[data-wax]')) { el.classList.remove('on'); return; } if (e.target.closest('[data-waundo]') && undo) { el.classList.remove('on'); const f = undo; undo = null; await f(); } };
    TO = setTimeout(() => el.classList.remove('on'), 5000); }

  // 列的星星：點一下
  async function quick(btn) { const code = btn.dataset.wa, name = btn.dataset.wan || '';
    if (!S) { await load(); if (!S) { toast('自選股讀取失敗，請稍後再試'); return; } }
    if (groupsOf(code).length) { popOpen(btn, code, name); return; } // 已經在某一組：打開選單管理（不會一點就刪掉）
    const g = lastGrp(); const r = await setIn(code, name, g, true); if (!r.ok) return;
    const lab = S.multi ? g : '自選股';
    toast(`已加入 ${lab}${name ? '：' + name : ''}`, async () => { const x = await setIn(code, name, g, false); if (x.ok) toast(`已從 ${lab} 移除`); }); }

  // ---------- 事件（捕捉階段處理，點星星不會同時打開整列的 K 線圖） ----------
  const SEL = '[data-wa],[data-wa-m],[data-wa-chart]';
  const LP = { t: null, fired: null, x: 0, y: 0 };
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest(SEL); if (!b) return; e.preventDefault(); e.stopPropagation();
    if (LP.fired === b) { LP.fired = null; return; } // 剛剛長按已經打開選單
    if (POP && POP.anchor !== b && b.dataset.waM == null) popClose();
    if (b.dataset.waChart != null) popOpen(b, b.dataset.waChart, b.dataset.wan || '');
    else if (b.dataset.waM != null) { const s = b.closest('.wa') && b.closest('.wa').querySelector('[data-wa]'); popOpen(s || b, b.dataset.waM, b.dataset.wan || ''); }
    else quick(b); }, true);
  document.addEventListener('contextmenu', e => { const b = e.target.closest && e.target.closest('[data-wa]'); if (!b) return; e.preventDefault(); e.stopPropagation(); clearTimeout(LP.t);
    if (!(POP && POP.anchor === b)) popOpen(b, b.dataset.wa, b.dataset.wan || ''); if (e.pointerType && e.pointerType !== 'mouse') LP.fired = b; }, true);
  document.addEventListener('pointerdown', e => { const b = e.target.closest && e.target.closest('[data-wa]'); clearTimeout(LP.t); if (!b || e.pointerType === 'mouse') return; LP.fired = null; LP.x = e.clientX; LP.y = e.clientY;
    LP.t = setTimeout(() => { LP.fired = b; try { navigator.vibrate && navigator.vibrate(10); } catch (er) {} if (!(POP && POP.anchor === b)) popOpen(b, b.dataset.wa, b.dataset.wan || ''); }, 480); }, true);
  document.addEventListener('pointermove', e => { if (LP.t && (Math.abs(e.clientX - LP.x) > 10 || Math.abs(e.clientY - LP.y) > 10)) clearTimeout(LP.t); }, { passive: true, capture: true });
  ['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, () => clearTimeout(LP.t), { passive: true, capture: true }));
  G.addEventListener('resize', () => popPlace(), { passive: true });

  // ---------- 樣式 ----------
  let CSS = false;
  function style() { if (CSS) return; CSS = true; const s = document.createElement('style');
    s.textContent = `.wa{display:inline-flex;align-items:center;vertical-align:middle;margin:-8px 2px -8px -6px;flex:none}
.wa-s,.wa-m{background:transparent;border:0;color:#8391a3;cursor:pointer;padding:0;touch-action:manipulation;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;font:inherit;line-height:1}
.wa-s{width:36px;height:36px;font-size:20px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center}
.wa-m{width:18px;height:36px;font-size:11px;margin-left:-8px;border-radius:6px;opacity:.7}
.wa-s::before{content:'☆'}.wa-s.on::before{content:'★'}.wa-m::before{content:'▾'}
.wa-s:hover,.wa-m:hover{background:#1e2b3b;color:#e2e8f0}.wa-s.on{color:#fbbf24}
.wachart{display:inline-flex;align-items:center;gap:4px;min-height:36px;padding:6px 12px;border-radius:10px;border:1px solid #2b3b50;background:transparent;color:#cbd5e1;font-size:14px;cursor:pointer;white-space:nowrap;max-width:min(60vw,260px);overflow:hidden;text-overflow:ellipsis;touch-action:manipulation;align-self:center}
.wachart:hover{background:#1e2b3b}.wachart.on{color:#fbbf24;border-color:#a16207}
.wapop{position:absolute;z-index:400;min-width:220px;max-width:min(300px,calc(100vw - 16px));background:var(--panel,#151f2c);border:1px solid #2b3b50;border-radius:12px;padding:6px;box-shadow:0 8px 28px rgba(0,0,0,.5);color:var(--text,#e2e8f0);font-size:15px}
.wapop h4{margin:4px 8px 6px;font-size:13px;font-weight:600;color:var(--muted,#8391a3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.wapop h4 span{font-weight:400}
.wapop .waitem{display:flex;width:100%;align-items:center;gap:8px;background:transparent;border:0;color:inherit;min-height:42px;padding:8px 10px;border-radius:8px;font-size:15px;text-align:left;cursor:pointer}
.wapop .waitem:hover,.wapop .waitem:focus-visible{background:#1e2b3b;outline:none}.wapop .waitem i{width:18px;flex:none;font-style:normal;color:#5eead4;font-weight:700;text-align:center}
.wapop .waitem b{flex:1;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.wapop .waitem small{color:var(--muted,#8391a3);font-size:12px;white-space:nowrap}
.wapop .waitem.on b{color:#fbbf24}.wapop .waadd{border-top:1px solid #22303f;border-radius:0 0 8px 8px;color:var(--accent,#5eead4)}.wapop .waadd i{color:inherit}
.wapop .wanew{display:flex;flex-wrap:wrap;gap:6px;padding:8px 6px 4px;border-top:1px solid #22303f}.wapop .wanew input{flex:1 1 100%;min-width:0;padding:8px 10px;font-size:16px;border-radius:8px}
.wapop .wanew button{flex:1;min-height:36px}.wapop .wamsg{margin:6px 10px;color:var(--muted,#8391a3);font-size:13px}.wapop .waerr{margin:6px 10px;color:#f87171;font-size:13px}
.watoast{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(74px + env(safe-area-inset-bottom));z-index:420;display:none;align-items:center;gap:10px;max-width:calc(100vw - 20px);background:#1e2b3b;border:1px solid #2f6f6a;border-radius:12px;padding:6px 6px 6px 14px;box-shadow:0 8px 28px rgba(0,0,0,.55);font-size:14px;color:#e2e8f0}
.watoast.on{display:flex}.watoast span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.watoast [data-waundo]{flex:none;background:#14b8a6;color:#04201d;border:0;border-radius:8px;min-height:36px;padding:6px 14px;font-weight:700;cursor:pointer}
.watoast .wax{flex:none;background:none;border:0;color:#94a3b8;min-width:36px;min-height:36px;cursor:pointer}
@media (min-width:700px){.watoast{bottom:24px}}
@media (pointer:coarse){.wa-m{display:none}.wa{margin-right:4px}} /* 手機用長按；小箭頭太靠近名稱，手指點名稱時會被吸到箭頭上 */
.rnm1{display:flex;align-items:center;min-width:0}.rnm1>b{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`;
    document.head.appendChild(s); }

  G.WatchAdd = { init, load, chartBtn, rowStar, paint, setIn, newGroup, groupsOf, label, feed, toast, open: popOpen, close: popClose, _state: () => S };
})(window);
