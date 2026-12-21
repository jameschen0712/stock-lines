// 測試用的假時間（伺服器端 node 和瀏覽器頁面用同一個時鐘，測試結果不依賴執行當天、幾點）
//   環境變數 PERF_NOW=2026-12-21T10:30（台北時間）：一 import 就把時間撥到那裡（之後照常往前走）
//   也可以單獨預先載入給 tools/test_*：PERF_NOW=2026-12-21T10:30 node --import ./tools/perf/fakeclock.mjs tools/test_x.mjs
//   用法：import { clock } from './fakeclock.mjs';
//     clock.set('2026-12-19T10:00')   伺服器端撥到台北時間 12/19 10:00（Date.now()、new Date() 都改）
//     clock.tpe()                      現在的台北時間 { date, hm, dow }
//     await clock.page(ctx)            瀏覽器 context 也用同一個時鐘（撥時間後要新開 context 才會跟上；或用 clock.sync(page) 改已開的頁面）
//   假時間只是「位移」：時間照常往前走，計時器、setTimeout 都不受影響
const G = globalThis;
if (!G.__fakeClock) {
  const RealDate = G.Date; let SHIFT = 0;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + SHIFT); }
    static now() { return RealDate.now() + SHIFT; }
  }
  G.Date = FakeDate;
  const tpeMs = s => { const m = String(s).match(/^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d(?::\d\d)?))?$/); if (!m) throw new Error('PERF_NOW 格式要像 2026-12-21T10:30（台北時間）：' + s);
    return RealDate.parse(`${m[1]}T${(m[2] || '10:30').padEnd(8, ':00').slice(0, 8)}+08:00`); };
  const clock = {
    RealDate,
    get shift() { return SHIFT; },
    // 台北時間字串（2026-12-21T10:30）或 ms
    set(s) { SHIFT = (typeof s === 'number' ? s : tpeMs(s)) - RealDate.now(); return clock; },
    reset() { SHIFT = 0; return clock; },
    now: () => RealDate.now() + SHIFT,
    tpe(ms = RealDate.now() + SHIFT) { const t = new RealDate(ms + 8 * 3600e3); return { date: t.toISOString().slice(0, 10), hm: t.toISOString().slice(11, 16), dow: t.getUTCDay() }; },
    // 瀏覽器端：同一個位移（同一台機器，真實時鐘一樣）
    script(shift = SHIFT) { return `(() => { if (window.__fakeShift !== undefined) { window.__fakeShift = ${shift}; return; } window.__fakeShift = ${shift}; const R = Date;
      class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + window.__fakeShift); } static now() { return R.now() + window.__fakeShift; } }
      window.Date = D; })();`; },
    page: ctx => ctx.addInitScript(clock.script()),
    sync: page => page.evaluate(s => { window.__fakeShift = s; }, SHIFT),
  };
  G.__fakeClock = clock;
  if (process.env.PERF_NOW) clock.set(process.env.PERF_NOW);
}
export const clock = G.__fakeClock;
// 下一個平日（不管國定假日；假資料的交易日也只跳週末）
export const nextWeekday = d => { let t = clock.RealDate.parse(d + 'T00:00:00Z'); do { t += 864e5; } while ([0, 6].includes(new clock.RealDate(t).getUTCDay())); return new clock.RealDate(t).toISOString().slice(0, 10); };
