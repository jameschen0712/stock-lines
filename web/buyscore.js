// 股票旁邊的「套牢 幾 %、分數」：只給人挑股票時參考。套牢 5% 以下是買點條件之一（shared/overhang.js）；分數不影響買賣規則、排序、模擬持股。
//   資料：每天收盤後算好的 daily_plan 的 strat.near.s3（updater/score3.js）＝ { d, v:1, c:{ 代號: [好位元, 警位元, 資料不足位元, 上方套牢 %] } }。舊資料沒有就不顯示
//   已經讀了計畫的頁面用 BuyScore.set(near)；自選股、持股用 BuyScore.load(sb) 只讀這一小份
(function (G) {
  const GOOD = [[1, '套牢少'], [2, '營收加速'], [4, '外資增加']], WARN = [[1, '剛除權或大額除息'], [2, '財報偏弱或擴張太快'], [4, '爆量']], NA = [[1, '營收'], [2, '外資'], [4, '財報'], [8, '套牢']];
  let S = null, P = null; const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])), pick = (L, b) => L.filter(x => b & x[0]).map(x => x[1]);
  const set = near => { if (near && near.s3 && near.s3.v === 1 && near.s3.c) S = near.s3; return !!S; };
  function of(c, src = S) { const z = src && src.c && src.c[c]; if (!z) return null; const good = pick(GOOD, z[0]), warn = pick(WARN, z[1]), na = pick(NA, z[2]); return { ov: Number.isFinite(z[3]) ? z[3] : null, n: good.length - warn.length, good, warn, na, d: src.d }; }
  const sg = n => n > 0 ? '+' + n : n < 0 ? '−' + -n : '0', lv = n => n >= 2 ? 'bsc2' : n <= 0 ? 'bsc0' : '';
  const why = f => [f.good.length ? '好：' + f.good.join('、') : '', f.warn.length ? '警訊：' + f.warn.join('、') : '', f.na.length ? `資料不足：${f.na.join('、')}` : ''].filter(Boolean).join('｜') || '沒有加分也沒有警訊';
  const ovt = f => f.ov == null ? '' : `套牢 ${f.ov}%`;
  // 小標籤（一行裡）：套牢 3%　分數 +2
  const chip = (c, sep = '') => { const f = of(c); return f ? `${sep}<span class="nw bsc ${lv(f.n)}" title="${esc(why(f))}">${ovt(f) ? `<span class="${f.ov > 5 ? 'bscov' : ''}">${ovt(f)}</span> ` : ''}<b>分數 ${sg(f.n)}</b></span>` : ''; };
  // 詳細一行：套牢 3%　分數 +2｜好：套牢少、營收加速｜警訊：爆量
  const line = c => { const f = of(c); return f ? `<span class="bscl">${chip(c)}｜${esc(why(f))}</span>` : ''; };
  const HTML = `<p><b>套牢 幾 %</b>：最近 250 個交易日成交的量裡，有多少是買在比現在更貴的價位。這些人等著解套就會賣，所以越少越好。<b>5% 以下才算買點</b>（2026-12-25 起的買賣規則；2005–2014、2016–2026 和 2008–2014 上櫃三份資料都比較好）。</p>
    <p><b>分數</b>＝好的幾項 − 警訊幾項，最高 +3、最低 −3。只給你挑股票時參考，<b>不改買賣規則，也不影響排名</b>。</p><ul class="bscu"><li><b>好</b>：套牢 5% 以下／營收加速（近 3 個月營收年增率比一季前高）／外資 13 週來持股增加</li><li><b>警訊</b>：60 個交易日內除權或除息 6% 以上／財報偏弱（6 項只過 0～2 項）或擴張太快（總資產一年增 20% 以上，過去這種公司平均表現較差，不代表公司不好）／當天量是平常 5 倍以上</li></ul>
    <p>2016–2026、照規則會買的買點，扣掉手續費和稅：</p><table class="bsct"><tr><th>分數</th><th>勝率</th><th>平均每筆</th></tr><tr><td>+3</td><td>45%</td><td>+10.2%</td></tr><tr><td>+2</td><td>45%</td><td>+6.6%</td></tr><tr><td>+1</td><td>40%</td><td>+3.0%</td></tr><tr><td>0</td><td>38%</td><td>+1.9%</td></tr><tr><td>−1 以下</td><td>35%</td><td>−2.6%</td></tr></table>
    <p>這是過去的統計，不是這一檔會漲的機率，以後的差距通常會縮小。營收、外資、財報沒有 2015 年以前的資料可以驗證，只有套牢通過了早年的考試（上市 2005–2014、上櫃 2008–2014）。大盤剛站回季線的頭 20 天，分數比較不準。每天收盤後更新，盤中不變。</p>`;
  const load = sb => S ? Promise.resolve(true) : P || (P = (async () => { try { const { data, error } = await sb.from('daily_plan_public').select('d,s3:data->strat->near->s3').order('d', { ascending: false }).limit(1); if (error) throw error; return set(data && data[0]); } catch (e) { P = null; return false; } })());
  const api = { set, of, chip, line, load, HTML, why }; if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; } G.BuyScore = api;
})(typeof window !== 'undefined' ? window : globalThis);
