// 風險提醒／賣點標籤的名稱和回測說明（畫面用）。判斷條件在伺服器（shared/sellsig.js），不放在網頁上。
// 下面的 TYPES 必須和 shared/sellsig.js 一模一樣（node tools/test_sellsig_sync.js 檢查）。
// good = 1 是「回測有效的風險提醒」（目前只有 top 高檔爆量長黑），不是賣點：買賣規則不會因為它賣出。
(function (G) {
  const TYPES = {
    top: { name: '高檔爆量長黑', good: 1, letter: 'T', stat: '回測（2015–2026）：之後 20 個交易日內大跌 15% 以上的機率比平常高，60 天後的表現也比較差；但多數時候沒有大跌。這是風險提醒，不是賣點' },
    fade: { name: '過熱後轉弱', good: 0, letter: 'F', stat: '回測：之後波動大、大跌的機率較高，但 60 天平均報酬並沒有比較差——不是賣點' },
    hot: { name: '過熱', good: 0, letter: 'H', stat: '回測：之後波動大、大跌的機率較高，但強勢股常常一路過熱，60 天平均報酬反而較好——不是賣點' },
    flipdn: { name: '短線翻空', good: 0, letter: 'd', stat: '回測：之後的報酬和大跌機率都和繼續抱差不多' },
    brk20: { name: '跌破20日線', good: 0, letter: 'm', stat: '回測：之後的報酬和大跌機率都和繼續抱差不多' },
    low20: { name: '跌破20日低點', good: 0, letter: 'l', stat: '回測：之後大跌的機率只比平常高一點（1.1～1.2 倍）' },
  };
  G.SellSig = { TYPES, good: t => (t || []).filter(x => TYPES[x] && TYPES[x].good) };
})(window);
