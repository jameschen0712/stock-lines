// 在同一頁打開「完整走勢」：全螢幕視窗（裡面就是 chart.html 的全部功能），可以上一檔／下一檔，關掉回到原本位置
(function (G) {
  let ov = null, fr = null, list = [], idx = 0, scrollY = 0;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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
    fr.addEventListener('load', () => { try { fr.contentWindow.addEventListener('keydown', key); } catch (e) { } });
  }
  function show() {
    const c = list[idx]; if (!c) return;
    ov.querySelector('.svt').innerHTML = `<b>${esc(c.name || '')}</b> ${esc(c.code)}${list.length > 1 ? ` <span class="muted small">${idx + 1} / ${list.length}</span>` : ''}`;
    ov.querySelector('[data-sv=prev]').disabled = ov.querySelector('[data-sv=next]').disabled = list.length < 2;
    if (!fr.getAttribute('src')) fr.src = 'chart.html?embed=1#' + encodeURIComponent(c.code);
    else { try { fr.contentWindow.location.hash = c.code; } catch (e) { fr.src = 'chart.html?embed=1#' + encodeURIComponent(c.code); } }
  }
  function step(d) { if (list.length < 2) return; idx = (idx + d + list.length) % list.length; show(); }
  function close() { if (!ov) return; ov.classList.add('hidden'); document.body.classList.remove('svopen'); window.scrollTo(0, scrollY); }
  // code：要看的股票；items：目前名單 [{code,name}]（上一檔／下一檔照這個順序）
  function open(code, items) {
    if (!ov) build();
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
  G.StockViewer = { open, close, bindLinks };
})(window);
