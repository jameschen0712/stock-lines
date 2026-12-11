// 卡片裡的小 K 線圖（今日買點、自選股共用）：Yahoo 日線＋三條線＋波段／短線買點標記
(function (G) {
  let SIGS = null;
  const fmt = v => Number.isFinite(v) ? v.toLocaleString('zh-TW', { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2 }) : '—';
  G.MiniChart = async function (sb, code, box, plans) {
    const title = box.querySelector('.mtitle');
    try {
      if (!SIGS) SIGS = await fetch('data/signals.json').then(r => r.json()).catch(() => ({ s: {}, w: {} }));
      const r = await authFetch(sb, '/api/chart?code=' + encodeURIComponent(code)); const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status);
      const raw = j.bars.map(b => ({ d: b.d, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v * 1000, ref: null }));
      if (raw.length < 30) throw new Error('資料不足');
      const rows = Lines.adjust(raw), L = Lines.compute(rows); const IX = Object.fromEntries(j.index.map(x => [x.d, x.c]));
      const rules = {}, swing = {};
      for (const [d, rr, ret, days] of (SIGS.s[code] || [])) rules[d] = { r: rr, ret, days };
      for (const [d, rr, ret] of ((SIGS.w || {})[code] || [])) swing[d] = { r: rr, ret };
      for (const p of plans || []) { for (const s of p.swing || []) if (s.code === code) swing[p.d] = swing[p.d] || { r: s.rules, ret: null }; for (const b of p.buys || []) if (b.code === code) rules[p.d] = rules[p.d] || { r: b.rule }; }
      const ST = ['多頭強', '多頭整理', '空頭反彈', '空頭'];
      const ch = new Chart(box.querySelector('canvas'), i => { const x = rows[i]; title.textContent = `${x.d}　收 ${fmt(x.rc)}　${ST[L.state[i]] || ''}　動能 ${(L.mom[i] * 100).toFixed(1)}%${swing[x.d] ? '　▲ 波段買點' : rules[x.d] ? '　△ 短線買點' : ''}`; });
      ch.set({ rows, L, idx: rows.map(x => IX[x.d]), rules, swing, sells: window.SellSig ? SellSig.series(rows, L) : null });
      return { rows, L, swing, rules };
    } catch (e) { title.textContent = '走勢讀取失敗：' + (e.message || e); return null; }
  };
})(window);
