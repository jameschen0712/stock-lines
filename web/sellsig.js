// 賣點的名稱和回測說明（畫面用）。判斷條件在伺服器，不放在網頁上。
(function (G) {
  const TYPES = {
    top: { name: '高檔爆量長黑', good: 1, letter: 'T', stat: '回測：之後 20 個交易日內大跌 15% 以上的機率是平常的 1.5～1.7 倍，40 個交易日後 55～57% 是跌的' },
    fade: { name: '過熱後轉弱', good: 1, letter: 'F', stat: '回測：之後 20 個交易日內大跌 15% 以上的機率是平常的 1.8～2.3 倍' },
    hot: { name: '過熱', good: 1, letter: 'H', stat: '回測：之後 20 個交易日內大跌 15% 以上的機率約平常的 2.2 倍（平均報酬仍為正，少數會繼續大漲）' },
    flipdn: { name: '短線翻空', good: 0, letter: 'd', stat: '回測：之後的報酬和大跌機率都和繼續抱差不多' },
    brk20: { name: '跌破20日線', good: 0, letter: 'm', stat: '回測：之後的報酬和大跌機率都和繼續抱差不多' },
    low20: { name: '跌破20日低點', good: 0, letter: 'l', stat: '回測：之後大跌的機率只比平常高一點（1.1～1.2 倍）' },
  };
  G.SellSig = { TYPES, good: t => (t || []).filter(x => TYPES[x] && TYPES[x].good) };
})(window);
