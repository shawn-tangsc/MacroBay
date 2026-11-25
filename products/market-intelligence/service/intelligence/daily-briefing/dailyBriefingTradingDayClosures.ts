import type { UsEquityTradingDayClosures } from '../macro-calendar/usEquityTradingDayClosures'

/**
 * 交易日口径（R47 §6.1）：表里有这一年的休市表就用表，没有就交给规则。
 *
 * 三个判据都在这一个函数里，调用点不再各判一次：
 * - **按读数与窗口起点两端的年份取**：跨年那两天，窗口起点在去年、读数是今年，只取一端会退化成规则；
 * - **同步读**：日报装配在同一轮里就要它，await 一次只会把「表不可用」变成「这一轮没有口径」；
 * - **失败一律当「没有表」**：计算的 fail-soft 是设计，但调用方必须能从 `tradingDayBasis` 看出
 *   这次用的是近似——不许把规则算出来的东西冒充成源给的事实。
 */
export function readTradingDayClosures(
  read: ((years: readonly number[]) => UsEquityTradingDayClosures | undefined) | undefined,
  asOf: string,
  windowStart: string
): UsEquityTradingDayClosures | undefined {
  if (read === undefined) return undefined
  const years = [...new Set([asOf, windowStart].map((instant) => Number(instant.slice(0, 4))))]
    .filter((year) => Number.isInteger(year))
  try {
    return read(years)
  } catch {
    return undefined
  }
}
