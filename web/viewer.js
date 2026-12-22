// 在同一頁打開「完整走勢」：全螢幕視窗（裡面就是 chart.html 的全部功能），可以上一檔／下一檔，關掉回到原本位置
// 加快打開：
//   1. 頁面讀完、閒下來後，先在背景把 K 線圖視窗（chart.html）載入好（看不到），點股票時只換 #代號，不用重新載入整頁
//   2. 手指按下（滑鼠按下）某一列時，就先開始讀那一檔的 K 線；K 線圖視窗直接拿來用
//   3. 打開後把前後各 2 檔先下載、先算好（手機或省流量模式各 1 檔）：在瀏覽器裡算（web/linesapi.js），不吃伺服器；
//      退回伺服器算的時候照舊只先讀下一檔（按過上一檔的話，上一檔也先讀）
(function (G) {
  let ov = null, fr = null, list = [], idx = 0, scrollY = 0, ready = false, pend = null, back = false, dir = 1;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SRC = 'chart.html?embed=1';
  function key(e) {
    if (!ov || ov.classList.contains('hidden')) return;
    const t = e.target && e.target.tagName; if (t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT') return;
    if (e.key === 'Escape') close(); else if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1);
  }
  function build() {
    ov = document.createElement('div'); ov.className = 'sv hidden';
    ov.innerHTML = `<div class="svbar"><button class="ghost small" data-sv="prev">◀ 上一檔</button><span class="svt"></span><button class="small" data-sv="next">下一檔 ▶</button><button class="ghost small svx" data-sv="x" title="關閉（Esc）">✕</button></div><iframe class="svf" title="完整走勢"></iframe>`;
    document.body.appendChild(ov); fr = ov.querySelector('iframe');
    ov.querySelector('[data-sv=prev]').onclick = () => step(-1); ov.querySelector('[data-sv=next]').onclick = () => step(1); ov.querySelector('[data-sv=x]').onclick = close;
    document.addEventListener('keydown', key);
    fr.addEventListener('load', () => { ready = true; try { fr.contentWindow.addEventListener('keydown', key); } catch (e) { }
      if (pend) { const c = pend; pend = null; try { fr.contentWindow.location.hash = c; } catch (e) { fr.src = SRC + '#' + encodeURIComponent(c); } } });
  }
  // 背景先載入 K 線圖視窗（不帶 #代號：只準備好，不讀任何一檔）
  function warm() { if (!ov) build(); if (!fr.getAttribute('src')) { ready = false; fr.src = SRC; } if (G.LinesAPI && G.LinesAPI.warm) G.LinesAPI.warm(); }
  // 先讀 K 線（週期照 K 線圖上次用的；分 K 不先讀）
  const sbOf = () => G.__sb || null;
  const tfNow = () => { try { return localStorage.getItem('tf') || 'd'; } catch (e) { return 'd'; } };
  const few = () => { const n = G.navigator.connection; return !!(n && (n.saveData || /2g/.test(n.effectiveType || ''))) || (G.matchMedia && matchMedia('(max-width: 640px)').matches); }; // 手機、省流量：前後各 1 檔
  function prefetch(code) { try { if (!code || !G.LinesAPI || !G.LinesAPI.prefetch || !sbOf()) return Promise.resolve(); const tf = tfNow();
    if (tf !== 'd' && tf !== 'w') return Promise.resolve(); return G.LinesAPI.prefetch(sbOf(), code, { tf }); } catch (e) { return Promise.resolve(); } }
  function show() {
    const c = list[idx]; if (!c) return;
    ov.querySelector('.svt').innerHTML = `<b>${esc(c.name || '')}</b> ${esc(c.code)}${list.length > 1 ? ` <span class="muted small">${idx + 1} / ${list.length}${orig && glabel ? `｜族群：${esc(glabel)}` : ''}</span>` : ''}`;
    ov.querySelector('[data-sv=prev]').disabled = ov.querySelector('[data-sv=next]').disabled = list.length < 2;
    // 這一檔先讀（K 線圖視窗會直接用）；讀完再先讀前後檔
    const me = c.code, N = list.length, still = () => !ov.classList.contains('hidden') && list[idx] && list[idx].code === me && N > 1;
    const span = Math.min(few() ? 1 : 2, Math.floor(N / 2)), D = []; for (let k = 1; k <= span; k++) D.push(k, -k); if (dir < 0) for (let k = 0; k < D.length; k++) D[k] = -D[k]; // 先算正在往的那個方向
    const nb = [...new Set(D.map(k => list[(idx + k + N) % N].code))].filter(x => x !== me);
    prefetch(me).then(async () => { if (!still()) return; const tf = tfNow(); if ((tf === 'd' || tf === 'w') && G.LinesAPI && G.LinesAPI.near && sbOf()) { let ok = true; for (const x of nb) { if (!still()) return; ok = await G.LinesAPI.near(sbOf(), [x], tf); if (!ok) break; } if (ok) return; }
      setTimeout(() => { if (!still()) return; prefetch(list[(idx + 1) % N].code); if (back && N > 2) prefetch(list[(idx - 1 + N) % N].code); }, 300); }); // 伺服器算的：上一檔按過才先讀（多數人只按下一檔，不要白讀）
    if (!fr.getAttribute('src')) { ready = false; fr.src = SRC + '#' + encodeURIComponent(c.code); }
    else if (!ready) pend = c.code; // 背景還在載入：載入完再換
    else { try { fr.contentWindow.location.hash = c.code; } catch (e) { fr.src = SRC + '#' + encodeURIComponent(c.code); } }
  }
  // K 線圖裡的族群名單（web/grouppanel.js）：點族群裡的一檔 → 上一檔／下一檔改照族群順序；「回到原名單順序」換回原本的名單
  //   orig：換成族群順序前的名單和位置（只記第一次，連續換族群也回得去）
  let orig = null, glabel = '';
  const tell = () => { try { fr.contentWindow.postMessage(orig ? { __gp: 'mode', on: true, gid: orig.gid, items: list } : { __gp: 'mode', on: false }, location.origin); } catch (e) { } };
  G.addEventListener('message', e => { if (e.origin !== location.origin || !e.data || !ov || ov.classList.contains('hidden')) return; const m = e.data;
    if (m.__gp === 'set' && Array.isArray(m.items) && m.items.length) { if (!orig) orig = { list, idx };
      orig.gid = m.gid; glabel = String(m.label || ''); list = m.items.filter(x => x && x.code); idx = Math.max(0, list.findIndex(x => x.code === m.code)); show(); tell(); }
    else if (m.__gp === 'restore' && orig) { const cur = list[idx] && list[idx].code; list = orig.list; const k = list.findIndex(x => x.code === cur);
      idx = k >= 0 ? k : orig.idx; orig = null; glabel = ''; show(); tell(); } });
  function step(d) { if (list.length < 2) return; if (d < 0) back = true; dir = d; idx = (idx + d + list.length) % list.length; show(); }
  function close() { if (!ov) return; ov.classList.add('hidden'); document.body.classList.remove('svopen'); window.scrollTo(0, scrollY); }
  // code：要看的股票；items：目前名單 [{code,name}]（上一檔／下一檔照這個順序）
  function open(code, items) {
    if (!ov) build();
    if (orig) { orig = null; glabel = ''; if (ready) tell(); } // 重新打開視窗（換了名單）：不再照族群順序
    list = (items && items.length ? items : [{ code }]).filter(x => x && x.code); idx = Math.max(0, list.findIndex(x => x.code === code));
    if (list.findIndex(x => x.code === code) < 0) { list.unshift({ code }); idx = 0; }
    scrollY = window.scrollY; ov.classList.remove('hidden'); document.body.classList.add('svopen'); show();
  }
  // 頁面上所有「完整走勢」連結（chart.html#代號）都改成在這頁打開；getList 回傳目前名單
  function bindLinks(getList) {
    document.addEventListener('click', e => {
      const a = e.target.closest && e.target.closest('a[href^="chart.html#"]'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault(); const code = decodeURIComponent(a.getAttribute('href').split('#')[1] || ''); if (code) open(code, getList ? getList() : null);
    });
  }
  // 按下去（還沒放開）就先讀：雷達、自選股、今日頁會打開 K 線圖的那些列
  const ROW = '.rrow.tap[data-code], .bwrap[data-bw], .hrow[data-held], .lrow[data-code], [data-ord], [data-ix], [data-bsa], a[href^="chart.html#"]';
  const codeOf = el => el.dataset.code || el.dataset.bw || el.dataset.held || el.dataset.ord || el.dataset.ix || el.dataset.bsa || (el.getAttribute('href') || '').split('#')[1] || '';
  let pt = null;
  document.addEventListener('pointerdown', e => { const el = e.target.closest && e.target.closest(ROW); if (!el || (ov && !ov.classList.contains('hidden'))) return;
    if (e.target.closest('button, input, select, textarea, [data-wl], .lbs, .wbs, .editing')) return; const code = decodeURIComponent(codeOf(el)); if (!/^[0-9A-Za-z]{2,7}$/.test(code)) return;
    clearTimeout(pt); pt = setTimeout(() => prefetch(code), e.pointerType === 'mouse' ? 0 : 60); }, { passive: true }); // 手指：60ms 內就開始捲動的不算
  document.addEventListener('pointercancel', () => clearTimeout(pt), { passive: true });
  // 頁面讀完、閒下來後先載入 K 線圖視窗
  const idle = f => (G.requestIdleCallback ? G.requestIdleCallback(f, { timeout: 4000 }) : setTimeout(f, 200));
  const can = () => G.__sb && !document.querySelector('#login:not(.hidden)'); // 已登入才先載入
  const sched = () => setTimeout(() => idle(() => { if (can()) warm(); else setTimeout(() => idle(() => { if (can()) warm(); }), 3000); }), 1500);
  if (document.readyState === 'complete') sched(); else G.addEventListener('load', sched);
  G.StockViewer = { open, close, bindLinks, warm, prefetch };
})(window);
