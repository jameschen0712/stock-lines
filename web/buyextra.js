// 雷達「今日買點」分頁下方的兩個折疊區（原本在「今日買點」頁 buy.html，2026-12-21 頁面整併搬過來，buy.html 只剩轉址）：
//   ① 今日風險提醒（高檔爆量長黑等，不是賣點）：收盤後計畫的 sells，可依訊號類型篩選；點股票在原頁開 K 線圖
//   ② 策略規則與回測成績（web/strategies.js 的 STRATS；名單本身就是上面的「今日買點」，不重複列）
//   打開才讀資料（daily_plan_public 的 sells 只讀一次、/api/quotes 只問名單上的代號），不拖慢雷達。
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  const sbOf = () => window.__sb;

  // ---------- ① 今日風險提醒 ----------
  let P0 = null, Q = {}, RS = 0, SF = LS.get('sellFilter2', ['top']);
  async function loadRisk() {
    if (RS) return; RS = 1; const box = $('#slist'); if (box) box.innerHTML = '<p class="muted small">讀取中…</p>';
    try { const sb = sbOf(); const { data, error } = await sb.from('daily_plan_public').select('d,sells:data->sells').order('d', { ascending: false }).limit(1); if (error) throw error; P0 = (data && data[0]) || null;
      const codes = ((P0 && P0.sells) || []).map(x => x.code); renderRisk();
      if (codes.length) { const r = await authFetch(sb, '/api/quotes?codes=' + codes.slice(0, 400).join(',')); if (r.ok) Q = (await r.json()).quotes || {}; }
    } catch (e) { RS = 0; if (box) box.innerHTML = `<p class="err">讀取失敗：${esc(e.message || e)}</p>`; return; }
    renderRisk();
  }
  function renderRisk() {
    const box = $('#slist'); if (!box) return; const T = window.SellSig ? SellSig.TYPES : {}; const L = (P0 && P0.sells) || [];
    $('#ssub').innerHTML = P0 ? `${esc(P0.d)} 收盤後算出來的（上市股票）。橘色是回測有效的風險提醒，灰色是常見但回測沒用的。` : '';
    const cnt = {}; for (const x of L) for (const t of x.types) cnt[t] = (cnt[t] || 0) + 1;
    $('#stypes').innerHTML = Object.entries(T).map(([k, t]) => `<label class="tchip ${SF.includes(k) ? 'on' : ''}" style="--c:${t.good ? '#f59e0b' : '#64748b'}" title="${esc(t.stat)}"><input type="checkbox" data-st="${k}" ${SF.includes(k) ? 'checked' : ''}>${t.name}<b>${cnt[k] || 0}</b>${t.good ? '<i style="color:#fbbf24">風險提醒</i>' : ''}</label>`).join('');
    const F = L.filter(x => x.types.some(t => SF.includes(t)));
    $('#scnt').textContent = F.length ? F.length + ' 檔' : '';
    box.innerHTML = F.length ? `<div class="scroll"><table class="tbl"><tr><th>股票</th><th>訊號</th><th>收盤</th><th>漲跌</th><th>現價</th><th>20日均成交值</th><th></th></tr>${F.map(x => { const q = Q[x.code] || {}; const chg = q.price && q.prev ? q.price / q.prev - 1 : NaN;
      return `<tr><td><a href="chart.html#${esc(x.code)}" data-risk="${esc(x.code)}">${esc(x.name)} ${esc(x.code)}</a></td><td>${x.types.map(t => `<span class="tag ${T[t] && T[t].good ? 'srisk' : 'sgray'}" title="${esc(T[t] ? T[t].stat : '')}">${T[t] && T[t].good ? '▽!' : '▼'} ${esc(T[t] ? T[t].name : t)}</span>`).join(' ')}</td><td>${fmt(x.close)}</td><td class="${cls(x.chg)}">${pct(x.chg, 2)}</td><td class="${cls(chg)}">${q.price ? `${fmt(q.price)}（${pct(chg, 2)}）` : '—'}</td><td>${(x.val20 / 1e8).toFixed(1)} 億</td><td><a class="btnlink ghostlink" href="pulse.html#${esc(x.code)}">把脈</a></td></tr>`; }).join('')}</table></div>`
      : `<p class="muted">${P0 && !P0.sells ? '風險提醒從下一次收盤更新後開始有資料。' : P0 ? '目前選的類型今天沒有股票。' : '還沒有收盤資料。'}</p>`;
    document.querySelectorAll('[data-st]').forEach(c => c.onchange = () => { SF = [...document.querySelectorAll('[data-st]:checked')].map(x => x.dataset.st); LS.set('sellFilter2', SF); renderRisk(); });
    // 點股票：在這頁開 K 線圖，上一檔／下一檔照這張表
    box.querySelectorAll('[data-risk]').forEach(a => a.onclick = e => { if (!window.StockViewer || e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); e.stopPropagation();
      StockViewer.open(a.dataset.risk, F.map(x => ({ code: x.code, name: x.name }))); });
  }

  // ---------- ② 策略規則與回測成績 ----------
  function renderStrat() {
    const box = $('#stratRules'); if (!box || box.dataset.done || !window.STRATS) return; box.dataset.done = '1';
    const S = STRATS.brk || Object.values(STRATS)[0]; if (!S) return; const li = a => a.map(t => `<li>${esc(t)}</li>`).join('');
    box.innerHTML = `<div class="stratcard" style="--c:${S.color}"><p><b>${esc(S.idea)}</b></p>
      <div class="stratgrid"><div><h4>什麼時候買</h4><ul>${li(S.buy)}</ul></div><div><h4>什麼時候賣</h4><ul>${li(S.sell)}</ul></div></div>
      ${S.fit ? `<h4>適合配合的股票類型</h4><ul class="fitlist">${S.fit.map(([k, t]) => `<li class="fit-${k}">${k === 'good' ? '✅' : k === 'plus' ? '➕' : '⛔'} ${esc(t)}</li>`).join('')}</ul>` : ''}
      <table class="tbl vtconf">${S.stats.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table>
      <p class="muted small">回測 2015/09–2026/12，同期大盤年報酬約 15%（指數不含股息）、最大回檔 −32%。${esc(S.warn)}</p>
      <p><a class="btnlink ghostlink" href="playback.html#:brk">用操作回放看這個策略怎麼做</a></p></div>`;
  }

  function init() {
    const r = $('#riskBlock'), s = $('#stratBlock');
    if (r) { r.addEventListener('toggle', () => { if (r.open) loadRisk(); }); if (r.open) loadRisk(); }
    if (s) { s.addEventListener('toggle', () => { if (s.open) renderStrat(); }); if (s.open) renderStrat(); }
  }
  // 從舊網址 buy.html#sell / #strat 轉過來：打開對應的區塊、捲過去
  function openFromHash(h) { const el = h === 'sell' || h === 'sellBlock' || h === 'risk' ? $('#riskBlock') : h === 'strat' || h === 'stratBlock' ? $('#stratBlock') : null; if (!el) return false;
    el.open = true; setTimeout(() => el.scrollIntoView({ block: 'start' }), 50); return true; }
  window.BuyExtra = { init, openFromHash };
})();
