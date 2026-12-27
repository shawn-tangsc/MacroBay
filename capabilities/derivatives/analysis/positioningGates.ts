/**
 * 戌狗先行触发闸门表（2026-12-24 X3）：**建议默认值、可调**，唯一来源。
 *
 * 口径来源：`docs-private/zodiac/modules/戌狗-永续持仓与资金费率-定位与输出-2026-12-24.md`
 * §5.3 / §6.2。数值是用户拍板前的建议默认值，不写进界面文案；调整只改这里一处，
 * 触发判定、SKILL 与文档样例都从这里取数。
 *
 * 三类：
 * - 先行（leading）：crowd-buildup / liq-band-near / funding-pre-settlement / short-covering /
 *   new-long / new-short / divergence——在拥挤形成、临近强平带、结算前就说话；
 * - 确认 / 记录（confirm）：oi-flush / funding-sign-flip——沿用原阈值，只作确认，不作预警；
 * - 日常与缺口（routine / gap）：daily / data-gap。
 *
 * 沿用不改的全局口径：同一桶 / 结算点、同规则、同资产只出一条（账本唯一键）；2 小时是通知
 * 合并窗，不是分析冷却；没有额度；免打扰时段照写记录不推送；样本不足不响、记具名缺口。
 */
import { fundingSignFlipPolicy } from '../contracts/fundingSignFlip'
import { liquidationHintPolicy, positioningPolicy } from '../contracts/openInterestPositioning'

export type PositioningGateTriggerId =
  | 'crowd-buildup'
  | 'liq-band-near'
  | 'funding-pre-settlement'
  | 'funding-sign-flip'
  | 'oi-flush'
  | 'short-covering'
  | 'new-long'
  | 'new-short'
  | 'divergence'
  | 'daily'
  | 'data-gap'

export type PositioningGatePhase = 'leading' | 'confirm' | 'routine' | 'gap'

export type PositioningGateTrigger = Readonly<{
  phase: PositioningGatePhase
  /** 判定的桶宽；`settlement` 按结算点、`run` 随一次运行。 */
  bucket: '15m' | '1h' | '4h' | 'settlement' | 'run'
  /** 账本唯一键的形状（`{asset}` 等占位由写点替换）。 */
  uniqueKey: string
  /** 进入先行触发的读数；确认 / 日常 / 缺口没有则为空。 */
  readingKeys: readonly string[]
}>

const HOUR_MS = 60 * 60 * 1_000
const MINUTE_MS = 60 * 1_000

export const positioningGatePolicy = Object.freeze({
  schemaVersion: 1 as const,
  /** 沿用：通知合并窗 2 小时，不是分析冷却。 */
  notificationMergeWindowMs: 2 * HOUR_MS,
  scope: Object.freeze({
    venue: 'binance-usdm-futures' as const,
    assets: Object.freeze(['BTC', 'ETH'] as const),
    window: '24h' as const
  }),
  /** 分位样本下限：不足不写分位、该闸门不响并记具名缺口。 */
  sampleMinimums: Object.freeze({
    openInterestGrowth: 100,
    fundingRate: 40,
    longShortRatio: 120
  }),
  windows: Object.freeze({
    signalBucketMs: 15 * MINUTE_MS,
    quadrantBucketMs: 4 * HOUR_MS,
    divergenceBucketMs: HOUR_MS,
    fundingPreSettlementLeadMs: 60 * MINUTE_MS
  }),
  /** 分位线（历史分布内排名，百分数）。 */
  quantiles: Object.freeze({
    openInterestGrowth: 90,
    openInterestGrowthExtreme: 95,
    fundingRateHigh: 80,
    fundingRateExtreme: 95,
    longShortRatioHigh: 90,
    longShortRatioLow: 10
  }),
  /** 费率档：中性区 / 拥挤线与符号反转阈值，全部从既有 policy 取，不写第二家。 */
  funding: Object.freeze({
    neutralBandPct: positioningPolicy.fundingNeutralBandPct,
    crowdedPct: positioningPolicy.fundingCrowdedPct,
    signFlipFloorPct: fundingSignFlipPolicy.floorPct,
    signFlipStrongPct: fundingSignFlipPolicy.strongPct
  }),
  crowdBuildup: Object.freeze({
    /** 多头拥挤：费率同号为正且 > 中性边；空头拥挤：同号为负且 < −中性边。 */
    fundingQuantile: 80,
    fundingExtremeQuantile: 95,
    /** 大户持仓比 ≥ P90 为多头极端；≤ P10 且 < 1.0 为空头极端。 */
    longShortRatioHighQuantile: 90,
    longShortRatioLowQuantile: 10,
    longShortRatioShortBelow: 1.0,
    /** OI 4h 增速分位 ≥ 90；high 再要费率 ≥ 0.03% 或分位 ≥ 95，且 OI 分位 ≥ 95。 */
    openInterestGrowthQuantile: 90,
    openInterestGrowthExtremeQuantile: 95
  }),
  liquidationBandNear: Object.freeze({
    /** 距最近强平带近侧边 ≤ 3%（high ≤ 1.5%），带厚 ≥ 当轮全部清算档名义额 10%。 */
    nearDistancePct: 3,
    extremeDistancePct: 1.5,
    minimumThicknessShare: 0.1
  }),
  fundingPreSettlement: Object.freeze({
    /** 结算前窗口 60 分钟。 */
    leadMs: 60 * MINUTE_MS,
    /** 预估与上次结算异号且 |预估| ≥ 0.004%/8h，或 |预估| ≥ 0.03%/8h；high 为后者。 */
    flipFloorPct: fundingSignFlipPolicy.floorPct,
    crowdedPct: fundingSignFlipPolicy.strongPct
  }),
  /** 四象限先行触发（4h 桶；15m 桶同向达同一条线时升 high）。 */
  quadrant: Object.freeze({
    priceMove4hPct: 1.5,
    openInterestMove4hPct: 2.0,
    escalationPrice15mPct: liquidationHintPolicy.priceRisePct,
    escalationOpenInterest15mPct: Math.abs(liquidationHintPolicy.dropPct)
  }),
  /** 大户 / 散户背离（1h 桶）：两条比值环比异号且各 ≥ 2%，high 各 ≥ 4%。 */
  divergence: Object.freeze({
    changePct: 2,
    strongChangePct: 4,
    /** 解除线：下一小时桶重新同号且各 |变化| ≥ 0.5%。 */
    quietChangePct: 0.5
  }),
  /** 确认 / 记录两条沿用现有实现，不在这里重写阈值。 */
  confirmations: Object.freeze({
    oiFlush: liquidationHintPolicy,
    fundingSignFlip: fundingSignFlipPolicy
  }),
  /** 日常状态读数：15 分钟简版 + 每结算点完整版；规则生成、不调模型、不推手机。 */
  daily: Object.freeze({
    cadenceMs: 15 * MINUTE_MS,
    modelCall: false,
    push: false,
    /**
     * 日常读数记录的跨档：象限变化 / 费率换档 / 距离跨 3% 或 1.5% / OI 分位跨 90 或 10 / 多空比跨 P90 或 P10。
     * 其中 distance-tier-change 只进日常读数；跨档信号触发忽略它（强平带规则自己负责必达/12h 一般档）。
     */
    crossTier: Object.freeze([
      'position-state-change',
      'funding-tier-change',
      'liquidation-band-distance-cross',
      'open-interest-growth-quantile-cross',
      'long-short-ratio-quantile-cross'
    ] as const)
  })
})

export const positioningGateTriggers: Readonly<Record<PositioningGateTriggerId, PositioningGateTrigger>> = Object.freeze({
  'crowd-buildup': Object.freeze({
    phase: 'leading' as const,
    bucket: '4h' as const,
    uniqueKey: 'crowd-buildup:{asset}:{bucket4h}',
    readingKeys: Object.freeze([
      'open-interest-change-4h-percentile', 'funding-rate-percent', 'funding-rate-percentile',
      'long-short-ratio-top-position-percentile'
    ])
  }),
  'liq-band-near': Object.freeze({
    phase: 'leading' as const,
    bucket: '15m' as const,
    uniqueKey: 'liq-band-near:{asset}:{bucket15m}:{side}',
    readingKeys: Object.freeze([
      'liquidation-band-below-distance-pct', 'liquidation-band-above-distance-pct',
      'liquidation-band-below-notional-usd', 'liquidation-band-above-notional-usd',
      'liquidation-map-total-notional-usd'
    ])
  }),
  'funding-pre-settlement': Object.freeze({
    phase: 'leading' as const,
    bucket: 'settlement' as const,
    uniqueKey: 'funding-pre-settlement:{asset}:{settlementAt}',
    readingKeys: Object.freeze([
      'funding-estimated-rate-percent', 'funding-rate-percent', 'funding-next-settlement-at', 'funding-basis-rate-percent'
    ])
  }),
  'funding-sign-flip': Object.freeze({
    phase: 'confirm' as const,
    bucket: 'settlement' as const,
    uniqueKey: 'funding-sign-flip:{asset}:{settlementAt}',
    readingKeys: Object.freeze(['funding-rate-percent'])
  }),
  'oi-flush': Object.freeze({
    phase: 'confirm' as const,
    bucket: '15m' as const,
    uniqueKey: 'oi-liquidation-proxy:{asset}:{bucket15m}',
    readingKeys: Object.freeze(['open-interest-change-15m-pct', 'price-return-15m', 'volume-multiple'])
  }),
  'short-covering': Object.freeze({
    phase: 'leading' as const,
    bucket: '4h' as const,
    uniqueKey: 'short-covering:{asset}:{bucket4h}',
    readingKeys: Object.freeze(['price-return-4h', 'open-interest-change-4h-pct'])
  }),
  'new-long': Object.freeze({
    phase: 'leading' as const,
    bucket: '4h' as const,
    uniqueKey: 'new-long:{asset}:{bucket4h}',
    readingKeys: Object.freeze(['price-return-4h', 'open-interest-change-4h-pct'])
  }),
  'new-short': Object.freeze({
    phase: 'leading' as const,
    bucket: '4h' as const,
    uniqueKey: 'new-short:{asset}:{bucket4h}',
    readingKeys: Object.freeze(['price-return-4h', 'open-interest-change-4h-pct'])
  }),
  divergence: Object.freeze({
    phase: 'leading' as const,
    bucket: '1h' as const,
    uniqueKey: 'divergence:{asset}:{bucket1h}',
    readingKeys: Object.freeze(['long-short-ratio-top-position', 'long-short-ratio-all-account'])
  }),
  daily: Object.freeze({
    phase: 'routine' as const,
    bucket: '15m' as const,
    uniqueKey: 'daily:{asset}:{bucket15m}',
    readingKeys: Object.freeze([
      'open-interest-notional-usd', 'open-interest-change-24h-pct', 'price-return-24h',
      'funding-rate-percent', 'funding-estimated-rate-percent', 'funding-next-settlement-at',
      'footprint-densest-distance-pct', 'liquidation-band-below-distance-pct'
    ])
  }),
  'data-gap': Object.freeze({
    phase: 'gap' as const,
    bucket: 'run' as const,
    uniqueKey: 'data-gap:{runId}:{asset}',
    readingKeys: Object.freeze([])
  })
})

export const positioningGateTriggerIds: readonly PositioningGateTriggerId[] = Object.freeze(
  Object.keys(positioningGateTriggers) as PositioningGateTriggerId[]
)
