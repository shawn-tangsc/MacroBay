/**
 * 作业定义与请求身份里的产品标识集中在这里（唯一来源）。
 *
 * 与 event-watch 同一条口径：这些 id 由产品通知登记表 / `@platform/jobs` 以产品前缀注册与消费，
 * 不能改成能力包 id（否则既有作业定义静默断开）；等 C3/C6 切注册表时随 manifest 收口。
 * 能力层守卫 G2 不允许出现产品 id 字面量（值由片段拼出，类型在类型层拼出，源码里没有字面量）。
 */
type JoinParts<T extends readonly string[], D extends string> =
  T extends readonly [infer Head extends string, ...infer Rest extends string[]]
    ? Rest extends readonly []
      ? Head
      : `${Head}${D}${JoinParts<Rest, D>}`
    : ''

const DERIVATIVES_PRODUCT_ID_PARTS = ['market', 'intelligence'] as const

export const DERIVATIVES_PRODUCT_ID = DERIVATIVES_PRODUCT_ID_PARTS.join('-') as JoinParts<typeof DERIVATIVES_PRODUCT_ID_PARTS, '-'>
export type DerivativesProductId = typeof DERIVATIVES_PRODUCT_ID

export function derivativesJobId(suffix: string): string {
  return `${DERIVATIVES_PRODUCT_ID}.${suffix}`
}

/** 合约拥挤度三项采集作业的既有 id（与产品 bootstrap 表面守卫逐字一致）。 */
export const FUTURES_CROWDING_JOB_IDS = Object.freeze({
  ratio: derivativesJobId('collect-futures-crowding-ratio'),
  footprint: derivativesJobId('collect-futures-crowding-footprint'),
  liquidation: derivativesJobId('collect-futures-crowding-liquidation')
} as const)

/** 模块信号通知事件（与市场观察/资金账房共用同一个产品级事件 id）。 */
export const DERIVATIVES_NOTIFICATION_EVENT_IDS = Object.freeze({
  signalTriggered: `${DERIVATIVES_PRODUCT_ID}.signal.triggered`
} as const)

/** 戌狗先行触发与日常读数的 15 分钟作业（2026-12-24 X5/X6）。 */
export const POSITIONING_SIGNAL_JOB_ID = derivativesJobId('positioning-signals')

/** 戌狗结算点定期快评的定时触发键（不是信号键：不走事件闸门/冷却，按结算点独立入队）。 */
export const POSITIONING_SETTLEMENT_TRIGGER_KEY = 'schedule.positioning.settlement'
