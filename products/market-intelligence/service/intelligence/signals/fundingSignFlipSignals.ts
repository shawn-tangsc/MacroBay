import { buildSignalDedupeKey, moduleSignalPolicy, type ModuleSignal } from '../../../contracts/moduleSignal'
import type { FundingRateHistoryResult } from '../../../contracts/intelligenceQueryContracts'
import { fundingSignFlipPolicy, resolveFundingSignFlip } from '../../../contracts/fundingSignFlip'

/**
 * 费率符号反转，作为一条信号。
 *
 * 它不自己判阈值：判定读的是 `resolveFundingSignFlip`——与卡上读到的是同一份结算点序列、同一套
 * 门槛。这里只做三件事：给判定套上共享词表、把「判不了」记成具名 marker、把「读不到」报成
 * `readiness: unavailable` 而不是安静。
 *
 * 一条规则表达两个方向：翻转后的费率符号本身就是方向（>0 转正、<0 转负），所以 `ruleId` 不按方向
 * 分成两条，`dedupeKey` 也就不必带方向——同一个结算点只可能有一种符号。
 */
export const fundingSignFlipRule = Object.freeze({
  moduleId: 'funding-rate' as const,
  ruleId: 'funding-sign-flip',
  /** 判定桶：一个 8 小时结算区间。规则自己的常量，不按数据点间隔推导。 */
  bucketMs: fundingSignFlipPolicy.settlementMs,
  triggerOwner: 'module-signal'
})

/**
 * The same settlement points the funding card draws, read once.
 *
 * A failed read is `unavailable` for both assets rather than an empty list: "we could not look" and
 * "the rate did not flip" are different facts, and the chip has to be able to say the first one.
 */
export function fundingSignFlipSignalsFromHistory(
  reading: FundingRateHistoryResult,
  asOf: string
): readonly ModuleSignal[] {
  if (reading.state !== 'available') return unavailableForBothAssets(asOf)
  const signals: ModuleSignal[] = []
  for (const asset of ['btc', 'eth'] as const) {
    const verdict = resolveFundingSignFlip(reading[asset])
    if (verdict.kind === 'unjudgeable') {
      // 判不了与「没发生」分开记：缺口 / 不在网格是数据问题，安静不是。
      console.log(JSON.stringify({
        marker: 'MI_FUNDING_SIGN_FLIP_UNJUDGED',
        asset,
        reason: verdict.reason
      }))
      continue
    }
    if (verdict.kind !== 'flip') continue
    const signal = build({
      asset,
      observedAt: verdict.observedAt,
      severity: verdict.severity,
      values: { ratePct: verdict.ratePct, previousRatePct: verdict.previousRatePct, turnedSign: verdict.turnedSign },
      ready: true
    })
    // 结算点读不出来就拼不出去重键，那也算不出「这是哪一次结算」——不产出，不猜。
    if (signal) signals.push(signal)
  }
  return Object.freeze(signals)
}

/** Neither asset can be read, and the rule cannot name one as a guess. */
function unavailableForBothAssets(asOf: string): readonly ModuleSignal[] {
  return Object.freeze((['btc', 'eth'] as const)
    .map(asset => build({ asset, observedAt: asOf, severity: 'medium', values: {}, ready: false }))
    .filter((signal): signal is ModuleSignal => signal !== undefined))
}

function build(input: Readonly<{
  asset: 'btc' | 'eth'
  observedAt: string
  severity: ModuleSignal['severity']
  values: Readonly<Record<string, number>>
  ready: boolean
}>): ModuleSignal | undefined {
  const cadence = Object.freeze({ kind: 'intraday' as const, bucketMs: fundingSignFlipRule.bucketMs })
  const dedupeKey = buildSignalDedupeKey({
    moduleId: fundingSignFlipRule.moduleId,
    ruleId: fundingSignFlipRule.ruleId,
    asset: input.asset,
    observedAt: input.observedAt,
    cadence
  })
  if (!dedupeKey) return undefined
  return Object.freeze({
    version: moduleSignalPolicy.version,
    moduleId: fundingSignFlipRule.moduleId,
    ruleId: fundingSignFlipRule.ruleId,
    asset: input.asset,
    severity: input.severity,
    observedAt: input.observedAt,
    cadence,
    values: Object.freeze({ ...input.values }),
    dedupeKey,
    readiness: input.ready ? 'available' as const : 'unavailable' as const,
    triggerOwner: fundingSignFlipRule.triggerOwner
  })
}