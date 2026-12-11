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
    triggerOwner: fundingSignFlipRule.triggerOwner,
    subjectLabel: subjectLabelOf(input.asset, input.values, input.ready),
    subjectSummary: subjectSummaryOf(input.asset, input.values, input.ready)
  })
}

/**
 * 殿上那一行读什么（Chief 2026-12-11）：币种 + 规则 + 本次费率，**符号必须留着**。
 *
 * 读不到就写「没读到」，不写数值、也不写 0：一个 0 会把「没看」冒充成「看到了零」。
 */
function subjectLabelOf(asset: 'btc' | 'eth', values: Readonly<Record<string, number>>, ready: boolean): string {
  const name = asset.toUpperCase()
  const rate = ready ? finiteOf(values.ratePct) : undefined
  return rate === undefined ? `${name} 费率读数这次没读到` : `${name} 费率符号反转 ${percentOf(rate)}`
}

/** 摘要 ≤2 行：先读数（本次 / 前一结算点），再一句持仓含义与下一拍看什么。 */
function subjectSummaryOf(asset: 'btc' | 'eth', values: Readonly<Record<string, number>>, ready: boolean): string {
  const name = asset.toUpperCase()
  const rate = ready ? finiteOf(values.ratePct) : undefined
  const previous = ready ? finiteOf(values.previousRatePct) : undefined
  if (rate === undefined) return `这一次没有读到 ${name} 的结算点序列，没有据此判断费率是否翻转。`
  if (previous === undefined) return `读数：费率 ${percentOf(rate)}；前一结算点没有读到，方向对比这一格缺。`
  const turned = rate > 0 ? '负转正' : '正转负'
  const payer = rate > 0 ? '多头开始付费（正费率）' : '空头开始付费（负费率）'
  return [
    `读数：费率 ${percentOf(rate)}，前一结算点 ${percentOf(previous)}（${turned}）。`,
    `含义：${payer}；下一拍看下一个结算点是否延续为${rate > 0 ? '正' : '负'}。`
  ].join('\n')
}

function finiteOf(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** 百分数：保留到 0.000001%，符号必须在——0.000004% 不许写成 0%。 */
function percentOf(value: number): string {
  const sign = value < 0 ? '-' : '+'
  const text = Math.abs(value).toFixed(6).replace(/0+$/, '').replace(/\.$/, '')
  return `${sign}${text}%`
}