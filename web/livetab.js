// 同一個人開好幾個分頁（視窗）時，盤中即時報價只由一個分頁跟伺服器要，其他分頁直接用它拿到的（BroadcastChannel）
//   負責的分頁＝拿到 navigator.locks 那把鎖的「看得見」的分頁；關掉或切到背景就放掉，別的看得見的分頁馬上接手（瀏覽器保證同時只有一個）
//   其他分頁每 5 秒說一次自己要哪些代號，負責的分頁一起問；瀏覽器不支援 locks／BroadcastChannel：每個分頁自己問（和以前一樣）
// 用法：const T = LiveTab(頻道名, { codes: () => 自己要的代號, got: j => … });  T.turn() → 這次要不要由我去問；T.codes() → 要問的代號（含別的分頁的）；T.send(j) → 分給其他分頁
(function (G) {
  G.LiveTab = function (name, { codes, got }) {
    const ok = typeof BroadcastChannel !== 'undefined' && G.navigator && navigator.locks && navigator.locks.request;
    const id = Math.random().toString(36).slice(2), WANT = new Map(); let lead = false, free = null, asking = false, last = Date.now(), ctl = null;
    if (!ok) return { turn: () => true, codes, send() { }, lead: () => true, id };
    const ch = new BroadcastChannel(name);
    const say = () => { if (!document.hidden && !lead) ch.postMessage({ k: 'want', id, codes: codes() }); };
    ch.onmessage = e => { const m = e.data || {}; if (m.id === id) return;
      if (m.k === 'want') WANT.set(m.id, { t: Date.now(), codes: m.codes || [] }); else if (m.k === 'bye') WANT.delete(m.id); else if (m.k === 'hi') say();
      else if (m.k === 'data') { last = Date.now(); if (!document.hidden) got(m.j); } };
    const take = () => { if (document.hidden || asking || lead) return; asking = true; ctl = new AbortController();
      navigator.locks.request(name, { signal: ctl.signal }, () => new Promise(f => { asking = false; if (document.hidden) { f(); return; } lead = true; free = f; ch.postMessage({ k: 'hi', id }); })).catch(() => { }).finally(() => { asking = false; lead = false; free = null; }); };
    const drop = () => { ch.postMessage({ k: 'bye', id }); if (free) { lead = false; free(); } else if (ctl && asking) ctl.abort(); };
    document.addEventListener('visibilitychange', () => { if (document.hidden) drop(); else { last = Date.now(); say(); setTimeout(take, 0); } });
    G.addEventListener('pagehide', drop); G.addEventListener('pageshow', e => { if (e.persisted) take(); });
    setInterval(() => { say(); take(); }, 5000); take(); say();
    return { id, lead: () => lead,
      // 不是負責的分頁平常不問；超過 12 秒沒收到（負責的分頁當掉、被系統凍結）就自己問一次
      turn: () => lead || Date.now() - last > 12e3,
      codes: () => { const S = new Set(codes()); for (const [k, w] of WANT) { if (Date.now() - w.t > 15e3) WANT.delete(k); else w.codes.forEach(c => S.add(c)); } return [...S]; },
      send: j => { last = Date.now(); ch.postMessage({ k: 'data', id, j }); } };
  };
})(window);
