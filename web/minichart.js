// 卡片裡的小 K 線圖（今日買點、自選股共用）：Yahoo 日線＋三條線＋波段／短線買點標記
(function (G) {
  let SIGS = null;
  const fmt = v => Number.isFinite(v) ? v.toLocaleString('zh-TW', { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2 }) : '—';
  G.MiniChart = async function (sb, code, box, plans, tf, quiet) {
    tf = tf || 'd';
    const title = box.querySelector('.mtitle');
    try {
      if (!SIGS) SIGS = await fetch('data/signals.json').then(r => r.json()).catch(() => ({ s: {}, w: {} }));
      const J = await LinesAPI(sb, code, { tf, n: tf === 'd' ? 300 : tf === 'w' ? 260 : 300 }); if (!J.rows) throw new Error('資料不足');
      const rows = J.rows, L = J.L;
      if (quiet) { const old = box.querySelector('canvas'); const cv = old.cloneNode(); old.replaceWith(cv); }
      const rules = {}, swing = {};
      for (const [d, rr, ret, days] of (SIGS.s[code] || [])) rules[d] = { r: rr, ret, days };
      for (const [d, rr, ret] of ((SIGS.w || {})[code] || [])) swing[d] = { r: rr, ret };
      for (const p of plans || []) { for (const s of p.swing || []) if (s.code === code) swing[p.d] = swing[p.d] || { r: s.rules, ret: null }; for (const b of p.buys || []) if (b.code === code) rules[p.d] = rules[p.d] || { r: b.rule }; }
      const ST = ['多頭強', '多頭整理', '空頭反彈', '空頭'];
      const ch = new Chart(box.querySelector('canvas'), i => { const x = rows[i]; title.textContent = `${x.d}　收 ${fmt(x.rc)}　${ST[L.state[i]] || ''}　動能 ${(L.mom[i] * 100).toFixed(1)}%${swing[x.d] ? '　▲ 波段買點' : rules[x.d] ? '　△ 短線買點' : ''}`; });
      ch.set(tf === 'd' ? { rows, L, idx: J.idx.map(v => v ?? undefined), rules, swing, sells: J.sells } : { rows, L, idx: J.idx.map(v => v ?? undefined), rules: {}, swing: {}, tf, noCross: true });
      return { rows, L, swing, rules };
    } catch (e) { if (quiet) return null; title.textContent = '走勢讀取失敗：' + (e.message || e); return null; }
  };
})(window);
