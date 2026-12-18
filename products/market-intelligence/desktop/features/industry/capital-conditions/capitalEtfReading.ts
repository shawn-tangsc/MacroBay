import { computeEtfCumulativeFlow, etfFlowPolicy } from '../../../../contracts/etfFlows'
import { isVisibleEtfPublicSnapshot, type EtfPublicAssetSnapshot } from '../../../../contracts/intelligenceQueryContracts'
import { marketPulsePolicy } from '../../../../contracts/marketPulse'
import { dashboardCapitalConditionsPresentationPolicy, formatUsd } from './capitalConditionsPresentation'
import type {
  DashboardEtfComparison,
  DashboardEtfCumulativeCoverage,
  DashboardEtfCumulativeWindow,
  DashboardEtfFlowAsset,
  DashboardEtfMissingReason,
  DashboardEtfReading
} from './capitalConditionsModel'

/**
 * ETF 那两列读数：快照 → 每支的最新净流、5/20 日累计、两支之间的可比性。
 *
 * 抽出来是因为 `capitalConditionsModel.ts` 贴着 500 行体积门禁：卡片本体管状态判定与牌子，
 * 这一块只管「一支 ETF 的窗口怎么变成可显示的数」，是单一职责，也正好是改动最频繁的一块。
 * 类型留在模型里，这里只消费——所以对本文件的依赖是 `import type`，没有运行期环。
 */

/** 两支都对不上时的原因：读不到 → 缺一支 → 最新交易日不同（落后的一方是 `lagging`）。 */
export function projectEtf(value: unknown, asOf: string): DashboardEtfReading {
  if (!isVisibleEtfPublicSnapshot(value, asOf, marketPulsePolicy.etfStaleAfterMs)) {
    return {
      state: 'unreadable',
      missing: { btc: 'source-unreadable', eth: 'source-unreadable' },
      comparison: { state: 'unaligned', reason: 'source-unreadable' },
      coverage: []
    }
  }
  const btc = projectEtfAsset(value.btc)
  const eth = projectEtfAsset(value.eth)
  const missing: { btc?: DashboardEtfMissingReason; eth?: DashboardEtfMissingReason } = {}
  // 「一行都没有」与「有行但最新一行给不出可显示的值」是两种缺法：前者从来没发生过，后者发生过但读不出来。
  if (!btc) missing.btc = value.btc.rows.length === 0 ? 'asset-missing' : 'value-missing'
  if (!eth) missing.eth = value.eth.rows.length === 0 ? 'asset-missing' : 'value-missing'
  const state = btc && eth ? 'available' as const : btc || eth ? 'partial' as const : 'unreadable' as const
  return {
    state,
    ...(btc ? { btc } : {}),
    ...(eth ? { eth } : {}),
    ...(missing.btc || missing.eth ? { missing } : {}),
    comparison: etfComparison(btc, eth, missing),
    coverage: etfCoverage(btc, eth),
    verifiedAt: value.verifiedAt
  }
}

/**
 * 能不能并列比较，只看两支**最新交易日**是否同一天。
 *
 * 原来这里比的是 `cumulative.length`，而合法的快照里两支都恰好有两个窗口（5/20 天），那个比较
 * 永远相等——真正的「ETH 晚一天」根本没被它发现，反而靠「任一支缺值就整块作废」掩盖过去。
 */
function etfComparison(
  btc: DashboardEtfFlowAsset | undefined,
  eth: DashboardEtfFlowAsset | undefined,
  missing: Readonly<{ btc?: DashboardEtfMissingReason; eth?: DashboardEtfMissingReason }>
): DashboardEtfComparison {
  if (!btc || !eth) {
    // 缺因就是不可比的原因：`source-unreadable` 优先——连快照都没读到，谈不上哪一支缺。
    const reason = missing.btc === 'source-unreadable' || missing.eth === 'source-unreadable'
      ? 'source-unreadable' as const
      : (missing.btc ?? missing.eth ?? 'asset-missing')
    return { state: 'unaligned', reason }
  }
  const btcDay = btc.rows.at(-1)!.tradingDate
  const ethDay = eth.rows.at(-1)!.tradingDate
  if (btcDay === ethDay) return { state: 'aligned' }
  const lagging = btcDay < ethDay ? 'btc' as const : 'eth' as const
  const [laggingAsset, leadingAsset] = lagging === 'btc' ? [btc, eth] : [eth, btc]
  const laggingLatest = laggingAsset.rows.at(-1)!.tradingDate
  // 按领先一方自己的交易日数，不按自然日：日期不同 ⇒ 至少 1。
  const laggingDays = leadingAsset.rows.filter((row) => row.tradingDate > laggingLatest).length
  return { state: 'unaligned', reason: 'latest-trading-day-differs', lagging, laggingDays }
}

/**
 * 跨两支的窗口覆盖：按 `windowDays` 配对（不是按下标），`min(coveredDays)` + `complete` 相与。
 *
 * 某一侧在但**缺这个窗口** → 那条窗口按「没覆盖」算（`coveredDays: 0`），不整块作废；
 * 某一支整个没有值时只用有值的那一支，`min` 自然退化成它。
 */
function etfCoverage(
  btc: DashboardEtfFlowAsset | undefined,
  eth: DashboardEtfFlowAsset | undefined
): readonly DashboardEtfCumulativeCoverage[] {
  const sides = [btc, eth]
  const present = sides.filter((asset): asset is DashboardEtfFlowAsset => asset !== undefined)
  if (present.length === 0) return []
  const windowDays = [...new Set(present.flatMap((asset) => asset.cumulative.map((window) => window.windowDays)))].sort((left, right) => left - right)
  return windowDays.map((days) => {
    const windows = sides.map((asset) => asset?.cumulative.find((window) => window.windowDays === days))
    const covered = windows.filter((window): window is DashboardEtfCumulativeWindow => window !== undefined)
    const missingWindow = sides.some((asset, index) => asset !== undefined && windows[index] === undefined)
    const coveredDays = missingWindow ? 0 : Math.min(...covered.map((window) => window.coveredDays))
    return { windowDays: days, coveredDays, complete: !missingWindow && covered.every((window) => window.complete) }
  })
}

function projectEtfAsset(value: EtfPublicAssetSnapshot): DashboardEtfFlowAsset | undefined {
  const latest = value.rows.at(-1)
  if (!latest) return undefined
  const latestNetFlowUsd = formatUsd(latest.netFlowUsd, true)
  const largestAbsoluteFlow = Math.max(...value.rows.map((row) => Math.abs(row.netFlowUsd)))
  const cumulative = projectEtfCumulativeWindows(value)
  if (!latestNetFlowUsd || !Number.isFinite(largestAbsoluteFlow) || !cumulative) return undefined
  const rows = value.rows.map((row) => ({
    tradingDate: row.tradingDate,
    netFlowUsd: row.netFlowUsd,
    direction: row.netFlowUsd > 0 ? dashboardCapitalConditionsPresentationPolicy.flowChart.directions.inflow : row.netFlowUsd < 0 ? dashboardCapitalConditionsPresentationPolicy.flowChart.directions.outflow : dashboardCapitalConditionsPresentationPolicy.flowChart.directions.zero,
    magnitudePercent: row.netFlowUsd === 0 ? 0 : Math.max(1, Math.min(dashboardCapitalConditionsPresentationPolicy.flowChart.maximumMagnitudePercent, Math.round(Math.abs(row.netFlowUsd) / largestAbsoluteFlow * dashboardCapitalConditionsPresentationPolicy.flowChart.maximumMagnitudePercent)))
  }))
  return { asset: value.asset, latestNetFlowUsd, observedAt: latest.observedAt, cumulative, rows }
}

/**
 * Sums the same validated rows the chart already uses. The window lengths live in the
 * contract-level helper; this projection only formats each already-summed amount, and fails
 * closed when a window cannot be represented as a display number.
 */
function projectEtfCumulativeWindows(value: EtfPublicAssetSnapshot): readonly DashboardEtfCumulativeWindow[] | undefined {
  const windows = computeEtfCumulativeFlow(value.rows, etfFlowPolicy.cumulativeWindows)
  if (!windows) return undefined
  const projected: DashboardEtfCumulativeWindow[] = []
  for (const window of windows) {
    if (!Number.isInteger(window.windowDays) || !Number.isInteger(window.coveredDays) || window.coveredDays < 0 || window.coveredDays > window.windowDays) return undefined
    // 不完整就不出数：跨缺口的求和是一个数穿了「N 日」的名字，宁可写「不足 N 天」。
    if (!window.complete) {
      projected.push({ windowDays: window.windowDays, coveredDays: window.coveredDays, complete: false })
      continue
    }
    const netFlowUsd = formatUsd(window.netFlowUsd, true)
    if (!netFlowUsd) return undefined
    projected.push({ windowDays: window.windowDays, coveredDays: window.coveredDays, netFlowUsd, complete: true })
  }
  return projected
}
