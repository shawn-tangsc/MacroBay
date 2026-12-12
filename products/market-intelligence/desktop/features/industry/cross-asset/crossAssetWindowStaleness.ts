import type { CrossAssetMetric } from '../../../../contracts/crossAssetObservationContracts'
import type { CrossAssetWindow } from './crossAssetWindowReturns'

/**
 * 休市期不许把旧读数当成「刚刚在动」（用户 2026-12-12 发现：周六美元/黄金/QQQ 仍显示
 * `15m +0.03% / 1h −0.03% / 24h +0.21%`，那是周五最后一笔成交算出来的旧值）。
 *
 * 判据只有一个、且只在这里：**这条腿最后一次读数距离现在超过窗口长度，这个窗口就没有现状可言**
 * （`now - 最后读数 > 窗口长度` → 不可用）。不写死「周末」，也不看交易日历：闭市、停更、采集停了
 * 都是同一件事——过期的读数不能当现状。
 *
 * 三条边界：
 * - **只把数字换成 `—`**：不新增「休市」「截至」这类可见元素（用户明令）；
 * - **「最新」格不动**：它走实时报价那条路，缺席就是 `—`；
 * - **24/7 的腿不受影响**：BTC/ETH 只要 K 线在动，`now - 最后读数` 就小于最短窗口，行为不变。
 */
const windowMs: Readonly<Record<CrossAssetWindow, number>> = Object.freeze({
  '15m': 900_000, '1h': 3_600_000, '24h': 86_400_000, '7d': 7 * 86_400_000
})

/** 窗口长度（毫秒）——与表头那四档同一份口径。 */
export function crossAssetWindowMs(window: CrossAssetWindow): number {
  return windowMs[window]
}

/**
 * 给这条腿的四个窗口过一遍时效：最后读数比某个窗口还旧，那个窗口就判不可用。
 *
 * @param metrics 已经算出来的四个窗口（来自闭合收益阶梯或曲线）
 * @param lastReadingMs 这条腿最后一次读数的时刻（毫秒）；读不到就不做任何判断，原样返回
 * @param nowMs 判定用的「现在」——取快照自己的 `analysisEnd`，不读宿主时钟
 */
export function freshWindowMetrics(
  metrics: Readonly<Record<CrossAssetWindow, CrossAssetMetric>>,
  lastReadingMs: number | undefined,
  nowMs: number | undefined,
  /** 这条腿自己的更新节律（毫秒）：超过两拍没有新读数就算「不在此刻」。 */
  cadenceMs: number
): Readonly<Record<CrossAssetWindow, CrossAssetMetric>> {
  if (lastReadingMs === undefined || nowMs === undefined || !Number.isFinite(lastReadingMs) || !Number.isFinite(nowMs)) return metrics
  const age = nowMs - lastReadingMs
  // 未来时刻（时钟回拨/夹具）按「刚读到」处理：这里只判过期，不判时钟异常。
  if (age <= 0) return metrics
  /**
   * 判定用**最短窗口**：超过 15 分钟没有新读数，这条腿就已经不在「此刻」上了——
   * 周五收盘到周六上午是十几个小时，此时 24h 那格虽然「窗口还没超出」，但它描述的是收盘前那一段，
   * 给读者看就是「刚刚在动」。所以三个短窗口一起收成 `—`；7d 是区间不是现状，按自己的窗口判。
   */
  // 「停更」按这条腿自己的节律判：加密 5 分钟一拍、宏观 15 分钟一拍，两拍没到就算停了；
  // 不拿 15 分钟去卡黄金（它本来就 15 分钟才更新一次）。
  const quiet = age > Math.max(cadenceMs * 2, 60_000)
  const sevenDayStale = age > windowMs['7d']
  if (!quiet && !sevenDayStale) return metrics
  const next = { ...metrics }
  if (quiet) {
    next['15m'] = { state: 'unavailable', reason: 'stale' }
    next['1h'] = { state: 'unavailable', reason: 'stale' }
    next['24h'] = { state: 'unavailable', reason: 'stale' }
  }
  if (sevenDayStale) next['7d'] = { state: 'unavailable', reason: 'stale' }
  return Object.freeze(next)
}
