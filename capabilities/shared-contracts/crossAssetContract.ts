/**
 * 跨能力共享的跨资产契约：窗口/资产/宏观代理闭集、网格步长与 IPC 方法名。
 *
 * market-watch 的契约校验与渲染、event-watch 的日历卡片反应（±30 分钟窗口步长）读同一份口径；
 * 步长推导只在这里有一处，避免长窗口被压缩到 5 分钟网格后再被契约自己拒收。
 */
export const crossAssetMethods = Object.freeze({
  acquire: 'intelligence.crossAsset.acquire', renew: 'intelligence.crossAsset.renew',
  release: 'intelligence.crossAsset.release', refresh: 'intelligence.crossAsset.refresh',
  getSourceConfiguration: 'intelligence.crossAsset.getSourceConfiguration', testInterface: 'intelligence.crossAsset.testInterface',
  cancelInterfaceTest: 'intelligence.crossAsset.cancelInterfaceTest', query: 'intelligence.crossAsset.query'
} as const)
export const crossAssetContractPolicy = Object.freeze({
  // 30d 不准入（读者 2026-10-16 决定），相关的表项已随之下线：这里只留准入的三个窗口，避免再出现
  // "策略里还写着 30 天"这种读者看得见却做不到的说法。
  ranges: Object.freeze(['1h', '24h', '7d'] as const), leaseIdMaxLength: 128,
  canonicalUtcPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
  leaseIdPattern: /^[a-zA-Z0-9-]+$/,
  assets: Object.freeze(['index', 'btc', 'eth'] as const),
  /**
   * The macro lines drawn beside those three: the dollar and gold, the two instruments this product
   * collects on a bar cadence of their own. They are *not* collected symbols — the bars live in the
   * macro store, on another schedule and through other providers — so they are their own list rather
   * than members of `assets`, which is also the list the collector fills and the coverage table counts.
   */
  macroProxies: Object.freeze(['dxy', 'gold'] as const), maxSnapshotBytes: 192 * 1024,
  points: Object.freeze({ '1h': 13, '24h': 289, '7d': 169 }),
  coveragePoints: Object.freeze({ '1h': 13, '24h': 289, '7d': 2017 }),
  /**
   * What each range's history coverage counts, and against what.
   *
   * `instants`: every five-minute instant in the window. The retention hot tier (eight days) holds them
   * all, so a missing one is a real hole. `curve`: the points of the same-anchor curve the reader is
   * looking at — for a window that reaches the cold tier (one bar per hour out to thirty days), where
   * eleven of every twelve instants are thinned by policy rather than missing. Counting instants there
   * would report `2832/8641`, which reads as a defect and is not one.
   */
  coverageCounting: Object.freeze({
    '1h': { expected: 13, mode: 'instants' as const }, '24h': { expected: 289, mode: 'instants' as const },
    '7d': { expected: 2017, mode: 'instants' as const }
  }),
  reasons: Object.freeze(['missing', 'insufficient', 'zero-variance', 'stale']),
  sourceStates: Object.freeze(['disabled', 'connecting', 'live', 'stale', 'limited', 'unavailable']),
  expectedPairs: 288, minimumPairs: 231, maxPriceLength: 64, pricePattern: /^(?:0|[1-9]\d*)(?:\.\d+)?$/,
  intervalMs: 300_000, hourMs: 3_600_000,
  /**
   * Which leg answers the Nasdaq 100 row: the licensed index, the tokenised Binance proxy that fills
   * it when the real source cannot answer, or nothing at all. The renderer reads this to decide
   * whether the row must carry the proxy label — the label is never inferred from a price.
   */
  indexSources: Object.freeze(['real', 'proxy', 'unavailable'] as const),
  /** A row is `closed` when its market is shut, not when its feed is quiet. */
  marketStates: Object.freeze(['open', 'closed', 'unavailable'] as const),
  /**
   * The cross-market reading's wire vocabulary (design 142).
   *
   * The *conditions* that make a scenario true live with the computation; only the words that may travel —
   * and the bounds the renderer can rely on — are named here. `maximumRefuted` is here rather than in the service because it also bounds the
   * payload: the computation reads it from this policy so the two cannot disagree.
   */
  readingLegs: Object.freeze(['dxy', 'gold', 'index', 'btc'] as const),
  readingDirections: Object.freeze(['up', 'down', 'flat'] as const),
  readingScenarios: Object.freeze(['risk-off', 'discount-rate', 'risk-on', 'risk-on-recovery', 'crypto-specific'] as const),
  readingNotices: Object.freeze(['index-proxy', 'dxy-synthetic', 'gold-synthetic'] as const),
  // 架构师 2026-12-13 签：`legs-closed` 只用于「判不出」——手上只有停盘腿的最后收盘、没有可确认的原档。
  readingReasons: Object.freeze(['window-not-judged', 'legs-missing', 'legs-closed', 'stale', 'no-match'] as const),
  /**
   * 图上能画的五条线（设计 01 §3 第 5 行）。
   *
   * 行情三腿来自主快照、美元与黄金来自宏观快照，但「谁和谁比强弱」是同一张图上的事，所以五条腿的
   * 闭集只能有一份：service 的 `sharpMoveLegs` 与渲染层的 `crossAssetChartLines` 都从这里派生
   * （观潮项目总架构师 2026-11-29 签）。
   */
  chartLines: Object.freeze(['index', 'btc', 'eth', 'dxy', 'gold'] as const),
  maximumRefuted: 3,
  emptyMethods: Object.freeze([crossAssetMethods.acquire, crossAssetMethods.getSourceConfiguration, crossAssetMethods.testInterface, crossAssetMethods.cancelInterfaceTest]),
  leaseMethods: Object.freeze([crossAssetMethods.renew, crossAssetMethods.release, crossAssetMethods.refresh])
})
export type CrossAssetRange = typeof crossAssetContractPolicy.ranges[number]
export type CrossAssetId = typeof crossAssetContractPolicy.assets[number]
export type CrossAssetMacroProxyId = typeof crossAssetContractPolicy.macroProxies[number]

/**
 * 这是网格规则的**唯一**推导处：契约校验、服务侧画宏观线、渲染侧算步长都读它。曾经服务侧自己写
 * `range === '7d' ? hour : 5min` 的三元，于是长窗口的宏观线落在 5 分钟网格上、被契约自己拒收——整包
 * 快照因此非法（界面上就是「行情暂不可用」）。
 */
export function crossAssetCurveStrideMs(range: CrossAssetRange): number {
  return crossAssetContractPolicy.intervalMs *
    ((crossAssetContractPolicy.coveragePoints[range] - 1) / (crossAssetContractPolicy.points[range] - 1))
}
