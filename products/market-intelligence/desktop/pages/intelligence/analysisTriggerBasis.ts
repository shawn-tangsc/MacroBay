import type { MarketAnalysisTimelineDetail } from '../../shared/ipc/marketAnalysisTimelineViews'

/**
 * 「判据一句话」：**只念记录里真实存在的数字**。
 *
 * 账本证据在判定的那一刻写下了读数，这里做的只有挑选与排版：
 *
 * 1. **不读今天的常量**。阈值会变，用现在的阈值去解释一条旧记录，就是把昨天那行说反——
 *    证据列自己的注释就是为这件事写的。记录里没有阈值时，句子只写读数。
 * 2. **缺的就是缺的**。没有证据（老记录、定时盘口、读者重跑）返回 `undefined`，界面写
 *    「这次没记录触发依据」，不拿一个看起来合理的数字补上。
 * 3. **名字由调用方给**（文案表按语言一份），这里不写死任何中文，也不把内部 key 端上屏。
 */

export type TriggerBasisReading = Readonly<{ label: string; value: number; percent: boolean }>

export type TriggerBasis = Readonly<{
  /** 规则的人话名字；记录里没有规则 id 时用调用方给的「规则未记录」。 */
  rule: string
  /** 读数，最多两条：再多就不是一句话了。 */
  readings: readonly TriggerBasisReading[]
  /** 当时用的阈值线；记录里没有就是 undefined（不补）。 */
  threshold?: TriggerBasisReading
}>

/** 只认这两类键名形状：`observed…` 是对照值，`threshold…` 是当时用的线。 */
const OBSERVED_PREFIX = 'observed'
const THRESHOLD_PREFIX = 'threshold'

export function triggerBasisOf(input: Readonly<{
  evidence: NonNullable<MarketAnalysisTimelineDetail['run']['triggerEvidence']>
  ruleName: (ruleId: string) => string | undefined
  valueName: (key: string) => string | undefined
  ruleUnnamed: string
}>): TriggerBasis {
  const { evidence } = input
  const named = Object.entries(evidence.values)
    .map(([key, value]) => ({ key, value, label: input.valueName(key) }))
    .filter((entry): entry is { key: string; value: number; label: string } => entry.label !== undefined)

  const thresholdEntry = named.find((entry) => entry.key.toLowerCase().startsWith(THRESHOLD_PREFIX))
  const readings = named
    .filter((entry) => !entry.key.toLowerCase().startsWith(THRESHOLD_PREFIX))
    .slice(0, 2)
    .map((entry) => ({ label: entry.label, value: entry.value, percent: /pct/i.test(entry.key) }))

  return {
    rule: (evidence.ruleId === undefined ? undefined : input.ruleName(evidence.ruleId)) ?? input.ruleUnnamed,
    readings,
    ...(thresholdEntry === undefined ? {} : {
      threshold: { label: thresholdEntry.label, value: thresholdEntry.value, percent: /pct/i.test(thresholdEntry.key) }
    })
  }
}

/** 读数是否以「对照值」那一路记录下来：是的话句子写成「变化 X，超过 Y 阈值」。 */
export function hasObservedPair(basis: TriggerBasis): boolean {
  return basis.threshold !== undefined && basis.readings.length > 0
}

export const OBSERVED_KEY_PREFIX = OBSERVED_PREFIX
