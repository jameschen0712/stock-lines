// /api/lines 在伺服器邊緣快取的鍵（lines.js 存、brkbatch.js 直接讀同一份；兩邊用同一個算式，才不會一邊改了另一邊讀不到）
//   P：URLSearchParams（_ 是防瀏覽器快取用的亂數，不算）
export const linesCacheKey = P => new Request('https://lines-cache.stock-lines/v6?' + [...P.entries()].filter(([k]) => k !== '_').sort().map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&'));
