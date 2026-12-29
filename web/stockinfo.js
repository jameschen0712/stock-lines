// 個股走勢頁「這檔現在的狀況」：外資投信每天買賣超、今天比大盤／同類股強還是弱、離處置多遠（只是資訊，不改買賣規則）
//   資料：/api/lines?basic=1（籌碼）、/api/quotes（盤中報價）、daily_plan_public 的 scan（同類股名單，一次）、data/warn.json（注意股次數，tools/warn/build.mjs）
//   StockInfo.show(sb, 代號, 元素)。算法（純函式）給 tools/test_stockinfo.mjs 測
(function (G) {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])), sd = s => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
  const n0 = x => x == null ? '—' : (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(Math.round(x)).toLocaleString('zh-TW'), pc = x => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x * 100).toFixed(1) + '%', cl = x => x > 0 ? 'up' : x < 0 ? 'down' : '';
  // 連續買（+）或賣（−）幾天；0 或沒資料就停
  function streak(L) { let n = 0; for (let i = L.length - 1; i >= 0; i--) { const v = L[i]; if (!v) break; if (n && Math.sign(v) !== Math.sign(n)) break; n += Math.sign(v); } return n; }
  // rows、chips：/api/lines?basic=1。回最近有籌碼的 5 天（新→舊）、近 20 天合計、連買連賣
  function chip(rows, chips) { const A = rows.map((r, i) => ({ d: String(r.d).slice(0, 10), c: chips && chips[i] })).filter(x => x.c && x.c[0] != null); if (!A.length) return null; const s = (k, n) => A.slice(-n).reduce((t, x) => t + (x.c[k] || 0), 0);
    return { days: A.slice(-5).reverse().map(x => ({ d: x.d, fi: x.c[0], it: x.c[1], dl: x.c[2] })), s20: [s(0, 20), s(1, 20), s(2, 20)], n20: Math.min(20, A.length), st: [streak(A.map(x => x.c[0])), streak(A.map(x => x.c[1]))] }; }
  const med = L => { const a = [...L].sort((x, y) => x - y), h = a.length >> 1; return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2; };
  // q、ix：報價；P：同類股報價。差 1.5 個百分點以上才說強弱
  function rel(q, ix, P) { if (!q || !(q.price > 0) || !(q.prev > 0)) return null; const g = q.price / q.prev - 1, m = ix && ix.prev > 0 ? ix.price / ix.prev - 1 : null, L = (P || []).filter(p => p && p.code !== q.code && p.price > 0 && p.prev > 0).map(p => p.price / p.prev - 1), s = L.length >= 4 ? med(L) : null;
    const w = (a, b) => b == null ? null : a - b >= 0.015 ? '強' : a - b <= -0.015 ? '弱' : '差不多'; const t = [w(g, m), w(g, s)]; let say = '';
    if (t[0] === '弱' && t[1] && t[1] !== '弱') say = '整個類股都比大盤弱，不是只有這一檔。'; else if (t[0] === '弱' && t[1] === '弱') say = '比大盤、比同類股都弱，是這一檔自己弱。'; else if (t[0] === '強' && t[1] === '強') say = '比大盤、比同類股都強。'; else if (t[0] === '強' && t[1] && t[1] !== '強') say = '整個類股今天都比大盤強。';
    return { g, m, s, n: L.length, vm: t[0], vs: t[1], say, date: q.date, time: q.time }; }
  // att：這檔被公布注意的日子（新→舊）、days：最近 30 個交易日（舊→新）。算離三種常見門檻還差幾次
  function attn(att, days, near, pun) { const L = att || [], D = days || []; const set = new Set(L), last = D.at(-1); let run = 0; for (let i = D.length - 1; i >= 0 && set.has(D[i]); i--) run++; const in10 = D.slice(-10).filter(d => set.has(d)).length, in30 = D.filter(d => set.has(d)).length;
    // 最快還要幾個交易日：接下來每天都被公布的話（連 3 天／10 天內 6 次／30 天內 12 次先到的那個）
    let k = null; for (let a = 0; a <= 12 && k == null; a++) { const F = [...D.map(d => set.has(d)), ...Array(a).fill(true)]; let r = 0; for (let i = F.length - 1; i >= 0 && F[i]; i--) r++; if (r >= 3 || F.slice(-10).filter(Boolean).length >= 6 || F.slice(-30).filter(Boolean).length >= 12) k = a; }
    return { run, in10, in30, last: L[0] || null, need: k, near: near || null, pun: pun || null, asof: last || null }; }
  const api = { streak, chip, rel, attn }; if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  let SCAN = null, WARN = null, tok = 0; const scan = sb => SCAN || (SCAN = sb.from('daily_plan_public').select('scan:data->scan').order('d', { ascending: false }).limit(1).then(r => (r.data && r.data[0] && r.data[0].scan) || []).catch(() => { SCAN = null; return []; }));
  const warn = () => WARN || (WARN = fetch('data/warn.json?d=' + new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 13)).then(r => r.ok ? r.json() : null).catch(() => null));
  const jget = (sb, u) => G.authFetch(sb, u).then(r => r.ok ? r.json() : null).catch(() => null);
  const chipHtml = C => { if (!C) return '<p class="muted small">這檔沒有法人買賣超資料。</p>'; const say = (n, t) => Math.abs(n) >= 2 ? `${t}連${n > 0 ? '買' : '賣'} ${Math.abs(n)} 天` : '', S = [say(C.st[0], '外資'), say(C.st[1], '投信')].filter(Boolean).join('、');
    const tr = (h, a, b, c, k) => `<tr${k ? ' class="sum"' : ''}><td>${h}</td>${[a, b, c].map(x => `<td class="num ${cl(x)}">${n0(x)}</td>`).join('')}</tr>`;
    return `<div class="scroll"><table class="tbl"><tr><th>日期</th><th class="num">外資</th><th class="num">投信</th><th class="num">自營商</th></tr>${C.days.map(x => tr(sd(x.d), x.fi, x.it, x.dl)).join('')}${tr(`近 ${C.n20} 天合計`, ...C.s20, 1)}</table></div><p class="small muted">單位是張，正的是買超。${S ? S + '。' : ''}法人買賣只當參考，測過「法人在買就買、投信轉賣就賣」都沒有比較好。</p>`; };
  const relHtml = R => !R ? '<p class="muted small">現在抓不到報價。</p>' : `<p>這檔 <b class="${cl(R.g)}">${pc(R.g)}</b>${R.m != null ? `｜大盤 <b class="${cl(R.m)}">${pc(R.m)}</b>（比大盤${R.vm}）` : ''}${R.s != null ? `｜同類股 <b class="${cl(R.s)}">${pc(R.s)}</b>（比同類股${R.vs}）` : ''}</p><p class="small muted">${R.say ? R.say : ''}${R.s != null ? `同類股是成交值較大的 ${R.n} 檔的中間值。` : '同類股不夠多，沒有比較。'}只看一天，不是買賣訊號。</p>`;
  const attHtml = A => { if (!A || !A.asof) return '<p class="muted small">注意股資料還沒更新。</p>'; if (A.pun && A.pun[1] >= new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)) return `<p><b>處置中</b>：${sd(A.pun[0])}～${sd(A.pun[1])}。</p>`; if (!A.in30) return '<p>最近 30 個交易日沒有被列注意股。</p>';
    return `<p>${A.near ? `<b class="warnt">交易所已列為「可能達處置標準」</b>：${esc(A.near)}。` : !A.run && A.in10 <= 1 ? '離處置還遠。' : '還沒有在交易所的「可能處置」名單上。'}</p><p class="small">最近 10 天被列 ${A.in10} 次、30 天 ${A.in30} 次${A.run ? `，現在連續 ${A.run} 天` : ''}；最近一次 ${sd(A.last)}。${A.need > 0 && (A.run || A.in10 > 1) ? `接下來如果每天都被列，最快再 ${A.need} 個交易日可能被處置。` : ''}</p><p class="small muted">常見的處置條件：連續 3 天、10 天內 6 次、30 天內 12 次。實際由交易所決定，有些條款要連 5 天。資料到 ${sd(A.asof)}。</p>`; };
  async function show(sb, code, el) { if (!el) return; const t = ++tok; el.innerHTML = ''; if (!code || code === 't00' || !/^[1-9]\d{3}$/.test(code)) return; const ok = () => t === tok;
    el.innerHTML = `<div class="sinfo"><section><h3>今天強還是弱</h3><div data-p="rel" class="muted small">讀取中…</div></section><section><h3>外資、投信買賣超</h3><div data-p="chip" class="muted small">讀取中…</div></section><section><h3>離處置多遠</h3><div data-p="att" class="muted small">讀取中…</div></section></div>`;
    const put = (k, h) => { if (!ok()) return; const x = el.querySelector(`[data-p="${k}"]`); if (x) { x.className = ''; x.innerHTML = h; } };
    warn().then(w => put('att', attHtml(w && w.att ? attn(w.att[code], w.attd, (w.near || {})[code], (w.pun || {})[code]) : null)));
    jget(sb, `/api/lines?basic=1&tf=d&n=60&code=${code}`).then(j => put('chip', chipHtml(j && j.rows ? chip(j.rows, j.chips) : null)));
    const S = await scan(sb), me = S.find(x => x[0] === code), P = me ? S.filter(x => x[3] === me[3] && x[0] !== code && /^[1-9]\d{3}$/.test(x[0])).sort((a, b) => b[15] - a[15]).slice(0, 20).map(x => x[0]) : []; if (!ok()) return;
    const j = await jget(sb, '/api/quotes?codes=' + [code, 't00', ...P].join(',')), Q = (j && j.quotes) || {}; put('rel', relHtml(rel(Q[code], Q.t00, P.map(c => Q[c])))); }
  G.StockInfo = { ...api, show, chipHtml, relHtml, attHtml };
})(typeof window !== 'undefined' ? window : globalThis);
