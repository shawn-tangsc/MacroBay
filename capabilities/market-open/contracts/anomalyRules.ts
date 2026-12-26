/**
 * 酉鸡 · 盘中异动规则表（版本化，2026-12-26 已定口径）。
 *
 * 纯数据 + 版本：每条注明来源 / 窗口 / 样本 / 阈值 / 确认方式；算不出的规则不启用、
 * 不编默认值。规则版本写进每条异动记录，回放可复现。
 * 阈值只在模型输出/规则表一处，不在监听与通知里各写一份。
 */
export const INTRADAY_ANOMALY_RULES_VERSION = 'intraday-anomalies.v1' as const

export type IntradayRuleFamily =
  | 'price-move'
  | 'key-level'
  | 'macro-release'
  | 'confirmed-news'
  | 'positioning'

export type IntradayRuleStatus = 'enabled' | 'disabled'

export type IntradayAnomalyRule = Readonly<{
  ruleId: 'R1' | 'R2' | 'R3' | 'R4' | 'R5'
  family: IntradayRuleFamily
  /** 读数来源（谁家的读口 / 哪份系列）。 */
  source: string
  /** 窗口 / 样本口径。 */
  sourceWindow: string
  /** 阈值（人可核的一行；实际比较在监听器按同一常量）。 */
  threshold: string
  confirmBy: '1h-close' | 'release' | 'news' | 'new-period'
  sampleRule: string
  status: IntradayRuleStatus
  /** 未启用时的具名原因（闭集原因码，不是句子）。 */
  disabledReasonCode?: 'news-not-wired' | 'threshold-not-computable'
}>

export const INTRADAY_R1_MIN_RETURN_FORMULA = Object.freeze({
  /** |r| >= 2 * σ20d / sqrt(24)；σ 取该版发布的 20 个 UTC 日收益标准差（比例）。 */
  sigmaMultiplier: 2,
  hoursPerDay: 24
})

export const INTRADAY_R5_THRESHOLD_PERCENT = Object.freeze({
  highPercentile: 95,
  lowPercentile: 5,
  liquidationPercentile: 99
})

/** R5 实际爆仓历史样本下限：最多回看 48 小时逐小时桶，至少 24 个可比桶才计算 99 分位。 */
export const INTRADAY_LIQUIDATION_SAMPLE_POLICY = Object.freeze({
  windowHours: 48,
  minimumHistoryBuckets: 24
})

export const intradayAnomalyRules: readonly IntradayAnomalyRule[] = Object.freeze([
  Object.freeze({
    ruleId: 'R1',
    family: 'price-move',
    source: 'event-trade.readInstrumentPriceAt（与 08:00 同 priceBasis 的 5m 收盘）',
    sourceWindow: '当前 1 小时收盘相对上一根 1 小时收盘的涨跌',
    threshold: '|r| >= 2 × σ20d / sqrt(24)（σ 取该版发布值；无 σ 或今天不判断则不启用）',
    confirmBy: '1h-close',
    sampleRule: `σ20d 取发布版本的 20 日样本；阈值系数 ${INTRADAY_R1_MIN_RETURN_FORMULA.sigmaMultiplier}/sqrt(${INTRADAY_R1_MIN_RETURN_FORMULA.hoursPerDay})`,
    status: 'enabled'
  }),
  Object.freeze({
    ruleId: 'R2',
    family: 'key-level',
    source: '该版冻结 keyLevels（上方 / 下方价位）+ 同源 1 小时收盘',
    sourceWindow: '当前 1 小时收盘',
    threshold: '1 小时收盘 >= 上方价位 或 <= 下方价位（含边界；缺哪侧不判哪侧）',
    confirmBy: '1h-close',
    sampleRule: '取该版发布时冻结的上方 / 下方价位；不重算',
    status: 'enabled'
  }),
  Object.freeze({
    ruleId: 'R3',
    family: 'macro-release',
    source: '该版冻结日程（丑牛一级事件）+ event-watch.queryMacroReleases 的 actual / consensus',
    sourceWindow: '发布后 24 小时内、尚未发布的一级日程；发布后实际值出现',
    threshold: '一级事件发布、actual 存在且 actual ≠ consensus；缺 consensus 不触发；二级及以下不触发',
    confirmBy: 'release',
    sampleRule: '每条发布按 releaseKey 只触发一次',
    status: 'enabled'
  }),
  Object.freeze({
    ruleId: 'R4',
    family: 'confirmed-news',
    source: '申猴已确认突发 / 重点新闻事实 + 受影响市场（B23，未接）',
    sourceWindow: '已确认且高影响、含 BTC/ETH',
    threshold: '已确认 + 高影响 + 含 BTC/ETH；同一新闻只触发一次',
    confirmBy: 'news',
    sampleRule: '只取事实与分类，不取申猴判读结论、不作方向依据',
    status: 'disabled',
    disabledReasonCode: 'news-not-wired'
  }),
  Object.freeze({
    ruleId: 'R5',
    family: 'positioning',
    source: '戌狗当时新一期分位（资金费率 / OI 4h·24h 增速 / 多空比 topPositions）+ 交易所实际爆仓 1h 桶',
    sourceWindow: '三项分位按戌狗各自窗口；实际爆仓 1h 桶对比可得历史（最长 48 小时）同口径',
    threshold: `分位 >= ${INTRADAY_R5_THRESHOLD_PERCENT.highPercentile}% 或 <= ${INTRADAY_R5_THRESHOLD_PERCENT.lowPercentile}%；实际爆仓 1h 桶 >= 可得历史 ${INTRADAY_R5_THRESHOLD_PERCENT.liquidationPercentile} 分位`,
    confirmBy: 'new-period',
    sampleRule: `只读查询时刻的新一期读数，不拿 08:00 快照冒充当刻；爆仓样本至少 ${INTRADAY_LIQUIDATION_SAMPLE_POLICY.minimumHistoryBuckets} 桶（最多回看 ${INTRADAY_LIQUIDATION_SAMPLE_POLICY.windowHours} 小时）`,
    status: 'enabled'
  })
])

/** 某类规则当前是否启用（通知/读侧展示「没检查」用同一份表）。 */
export function intradayRuleEnabled(ruleId: IntradayAnomalyRule['ruleId']): boolean {
  return intradayAnomalyRules.some((rule) => rule.ruleId === ruleId && rule.status === 'enabled')
}
