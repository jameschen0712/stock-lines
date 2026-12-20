// 網站改版提醒（所有頁面都載入）：分頁開著的時候網站更新了，舊的 JS 讀新格式的資料可能出錯。
//   每 5 分鐘、以及分頁回到前景時，問一次 /api/ver（很小：{ v }，v＝所有頁面 HTML 的雜湊，見 functions/api/ver.js）；
//   和這個分頁打開時拿到的不一樣 → 頂端出現一條「網站有新版本，點這裡更新」。不自動重新整理（避免打斷正在輸入的東西）。
//   在 K 線圖視窗（StockViewer 的 iframe，?embed=1）裡不顯示、也不另外問，由外層頁面顯示。
//   版本已經不同時，頁面上新出現的錯誤訊息（.err）後面自動加「（網站已更新，重新整理就會好）」；
//   JS 例外（error／unhandledrejection）會立刻再問一次版本。各頁也可以自己用 VerWatch.note(訊息)。
(function (G) {
  const SUFFIX = '（網站已更新，重新整理就會好）';
  const inFrame = (() => { try { return G.top !== G; } catch (e) { return true; } })() || document.documentElement.classList.contains('embed') || /[?&]embed=1/.test(location.search);
  const outer = () => { try { return inFrame && G.top.VerWatch && G.top.VerWatch !== VW ? G.top.VerWatch : null; } catch (e) { return null; } };
  let base = null, cur = null, stale = false, last = 0, busy = null, bar = null, mo = null, crashed = false;

  async function check(force) {
    if (inFrame) return outer() ? outer().check(force) : false;
    if (busy) return busy; if (!force && Date.now() - last < 20e3) return stale; last = Date.now();
    busy = (async () => {
      try { const r = await fetch('/api/ver', { cache: 'no-store' }); const j = r.ok ? await r.json() : null; const v = j && j.v;
        if (v) { cur = v; if (!base) base = v; else if (v !== base && !stale) { stale = true; onStale(); } } } catch (e) { }
      busy = null; return stale;
    })();
    return busy;
  }
  const css = `.vwbar{position:fixed;left:0;right:0;top:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;gap:10px;padding:8px 40px 8px 12px;background:#1d4ed8;color:#fff;font-size:15px;line-height:1.4;box-shadow:0 2px 8px #0006;cursor:pointer;text-align:center}
    .vwbar b{text-decoration:underline}.vwbar .vwx{position:absolute;right:6px;top:50%;transform:translateY(-50%);background:none;border:0;color:#fff;font-size:20px;padding:4px 10px;cursor:pointer}
    .vwerr{color:#fbbf24;font-weight:600}`;
  function showBar() {
    if (inFrame || !document.body) return;
    if (!bar) { const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s);
      bar = document.createElement('div'); bar.className = 'vwbar'; bar.setAttribute('role', 'status'); document.body.appendChild(bar);
      bar.addEventListener('click', e => { if (e.target.closest('.vwx')) { bar.style.display = 'none'; return; } location.reload(); }); }
    bar.innerHTML = `<span>${crashed ? '剛剛出錯是因為網站已經更新、這一頁還是舊版。' : '網站有新版本，'}<b>點這裡更新</b></span><button class="vwx" title="先不要" aria-label="關閉">×</button>`;
    bar.style.display = '';
  }
  // 錯誤訊息加註：只在版本已經不同時才看（平常不花任何時間）
  const looksErr = el => el && el.nodeType === 1 && (el.classList.contains('err') || el.classList.contains('error')) && !el.querySelector('.vwnote') && /失敗|錯誤|出錯|error|undefined|null|not a function|cannot|of undefined/i.test(el.textContent || '');
  function tag(el) { if (!looksErr(el)) return; const s = document.createElement('span'); s.className = 'vwnote vwerr'; s.textContent = SUFFIX; el.appendChild(s); }
  function scan(root) { if (!root || root.nodeType !== 1) return; tag(root); root.querySelectorAll('.err,.error').forEach(tag); }
  function watchErrs() {
    if (mo || !document.body) return; scan(document.body);
    mo = new MutationObserver(L => { for (const m of L) { if (m.type === 'characterData') { const p = m.target.parentElement; if (p) tag(p.closest('.err,.error')); continue; } m.addedNodes.forEach(n => n.nodeType === 1 ? scan(n) : n.parentElement && tag(n.parentElement.closest('.err,.error'))); } });
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  function onStale() { showBar(); watchErrs(); try { G.dispatchEvent(new CustomEvent('siteupdated', { detail: { from: base, to: cur } })); } catch (e) { } }
  function onCrash() { if (inFrame) { const o = outer(); if (o) o.crash(); return; } check().then(s => { if (s) { crashed = true; showBar(); } }); }

  const VW = G.VerWatch = {
    check, crash: onCrash,
    stale: () => inFrame ? !!(outer() && outer().stale()) : stale,
    note: msg => { const s = VW.stale(); return s && !String(msg).includes(SUFFIX) ? msg + SUFFIX : msg; },
    _test: { setBase: v => { base = v; stale = false; last = 0; }, state: () => ({ base, cur, stale }) },
  };
  if (inFrame) { // iframe 裡：外層已經知道版本不同時，錯誤訊息一樣加註
    G.addEventListener('error', () => { onCrash(); if (VW.stale()) watchErrs(); });
    G.addEventListener('unhandledrejection', () => { onCrash(); if (VW.stale()) watchErrs(); });
    G.addEventListener('load', () => { if (VW.stale()) watchErrs(); });
    return;
  }
  G.addEventListener('error', onCrash); G.addEventListener('unhandledrejection', onCrash);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  G.addEventListener('focus', () => check());
  setInterval(() => { if (!document.hidden) check(true); }, 5 * 60e3);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => check(true)); else check(true);
})(window);
