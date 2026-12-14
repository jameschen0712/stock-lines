// 賣點判斷（網頁、伺服器、每日更新程式共用）。回測：research/winrate/data/sellpoints.txt、sellrisk.txt（2015–2026 上市股）
//   有效（前後兩段時間都成立）：之後 20 個交易日內大跌 15% 以上的機率明顯變高
//     top  高檔爆量長黑：近 55 日高點附近、量 > 2.5 倍、收黑 > 3%   → 大跌機率 1.5～1.7 倍，40 個交易日後 55～57% 是跌的
//     fade 過熱後轉弱：動能曾 > 20%，跌破 5 日線                    → 大跌機率 1.8～2.3 倍
//     hot  過熱：動能（離 26 日均線）首次 > 25%                       → 大跌機率約 2.2 倍（但平均報酬仍為正：少數會繼續噴）
//   常見但沒用（之後和繼續抱差不多）：flipdn 短線翻空、brk20 跌破 20 日線、low20 跌破近 20 日最低收盤（大跌機率 1.1～1.2 倍）
(function (G) {
  const TYPES = {
    top: { name: '高檔爆量長黑', good: 1, letter: 'T', stat: '回測：之後 20 天內大跌 15% 以上的機率 26%（平常 19%），60 天後的中位數比大盤差約 2.5%' },
    // 2026-12 重新回測（2015–2026 上市櫃）：之後 60 天平均反而比大盤多賺 7.7%（沒訊號的日子 +1.6%），只是波動大——是「過熱提醒」不是賣點，不再標賣點、不再建議賣
    fade: { name: '過熱後轉弱', good: 0, letter: 'F', stat: '回測：之後 20 天內大跌 15% 以上的機率較高（33%，平常 19%），但 60 天平均反而比大盤多賺約 7.7%——波動大，不是賣點' },
    hot: { name: '過熱', good: 0, letter: 'H', stat: '回測：之後 20 天內大跌 15% 以上的機率較高（34%，平常 19%），但 60 天平均反而比大盤多賺約 9.5%——強勢股常常一路過熱，不是賣點' },
    flipdn: { name: '短線翻空', good: 0, letter: 'd', stat: '回測：之後的報酬和大跌機率都和繼續抱差不多' },
    brk20: { name: '跌破20日線', good: 0, letter: 'm', stat: '回測：之後的報酬和大跌機率都和繼續抱差不多' },
    low20: { name: '跌破20日低點', good: 0, letter: 'l', stat: '回測：之後大跌的機率只比平常高一點（1.1～1.2 倍）' },
  };
  const avg = (a, i, j) => { let t = 0; for (let x = i; x <= j; x++) t += a[x]; return t / (j - i + 1); };
  // C：收盤（還原）、O：開盤、V：成交量、k：要判斷的那天；flipdn 由呼叫端傳入（三條線的短線翻空，L.sig[k] === 'sell'）
  function detect(C, O, V, k, flipdn) {
    const out = []; if (k < 60) return out;
    const m26 = i => avg(C, i - 25, i), mom = i => C[i] / m26(i) - 1, m5 = i => avg(C, i - 4, i), m20 = i => avg(C, i - 19, i);
    let hh55 = -Infinity; for (let j = k - 55; j < k; j++) hh55 = Math.max(hh55, C[j]);
    const v20 = avg(V, k - 20, k - 1);
    if (C[k - 1] >= 0.95 * hh55 && V[k] > 2.5 * v20 && O[k] > 0 && C[k] / O[k] - 1 < -0.03) out.push('top');
    if (Math.max(mom(k - 1), mom(k - 2), mom(k - 3)) > 0.2 && C[k] < m5(k) && C[k - 1] >= m5(k - 1)) out.push('fade');
    if (mom(k) > 0.25 && mom(k - 1) <= 0.25) out.push('hot');
    if (flipdn) out.push('flipdn');
    if (C[k] < m20(k) && C[k - 1] >= m20(k - 1)) out.push('brk20');
    let lo = Infinity, lo1 = Infinity; for (let j = k - 20; j < k; j++) lo = Math.min(lo, C[j]); for (let j = k - 21; j < k - 1; j++) lo1 = Math.min(lo1, C[j]);
    if (C[k] < lo && C[k - 1] >= lo1) out.push('low20');
    return out;
  }
  // 整段 K 線的賣點（只留回測有效的），給圖上標記用：rows 為 Lines.adjust 後的資料、L 為 Lines.compute 結果
  function series(rows, L) { const C = rows.map(r => r.c), O = rows.map(r => r.o), V = rows.map(r => r.v), m = {}; for (let k = 60; k < rows.length; k++) { const t = detect(C, O, V, k, false).filter(x => TYPES[x].good); if (t.length) m[rows[k].d] = t; } return m; }
  const X = { TYPES, detect, series, good: t => t.filter(x => TYPES[x] && TYPES[x].good) };
  if (typeof module !== 'undefined' && module.exports) module.exports = X;
  G.SellSig = X;
})(typeof globalThis !== 'undefined' ? globalThis : this);
