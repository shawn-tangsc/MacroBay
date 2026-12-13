import { closeAtUtcDay, type UtcDayCloseDeps } from '../cross-asset/closesAtUtcDay'

/**
 * 「某一天（UTC）的 BTC 收盘」注入给情绪卡的适配器（用户/Chief 2026-12-13）。
 *
 * 这里**只做搬运**：日界与折叠规则归市场状态那条线的 `closeAtUtcDay`（`cross-asset/closesAtUtcDay.ts`），
 * 本线不自取数、不改日界——第二套口径就是「图例说 12-10、价格取到 12-11」那种错。
 *
 * - `asOfMs` 由调用方逐次传入（情绪卡每次查询带自己的截止时刻），不在这里固化；
 * - 读不到返回 `undefined`：由 `readBtcWindowReturn` 落成 empty / unavailable，不补 0、不拿最近一根顶替；
 * - 依赖用 getter 取：跨资产 store 在 bootstrap 里晚于偏斜接线才建好，onReady 是异步的，
 *   但写死成 `const` 会让「建好之前被调用」变成一次 ReferenceError。
 */
export function createBtcDayCloseReader(
  getDeps: () => UtcDayCloseDeps | undefined
): (day: string, asOfMs: number) => Readonly<{ value: number; observedAt: string }> | undefined {
  return (day, asOfMs) => {
    const deps = getDeps()
    if (deps === undefined) return undefined
    const close = closeAtUtcDay(deps, { symbol: 'BTCUSDT', day, asOfMs })
    return close === undefined ? undefined : { value: close.value, observedAt: close.observedAt }
  }
}
