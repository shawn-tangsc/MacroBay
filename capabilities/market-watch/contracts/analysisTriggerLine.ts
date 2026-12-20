import { triggerSentenceCopy } from './analysisTriggerSentenceCopy'

/**
 * 触发句的**唯一实现**（2026-12-10）：说「发生了什么事」，不说规则名。
 *
 * 三面共用（详情 / 时间轴 / 推送）——此前各拼一份，改一处漏两处：时间轴漏过、推送漏过。
 * 放在 `contracts/`：service 生成记录时要算、渲染层历史退路也要算，两侧都合法 import。
 *
 * 只对**市场状态那几条规则**给「发生了什么」的句子（它们有足够结构：区间边界、涨跌幅、剧本序号）；
 * 其余规则返回 `undefined`，调用方走各自的老路径——那是另一个决定，不在这里顺手改。
 */
export type TriggerLineBasis = Readonly<{
  ruleId: string
  dataDay?: string
  readings: readonly Readonly<{ key: string; value: number }>[]
}>

type TriggerCopy = Readonly<Record<string, string>>

const legOf = (ruleId: string, prefix: string, copy: TriggerCopy): string | undefined => {
  const leg = ruleId.slice(prefix.length)
  const map: Readonly<Record<string, string>> = {
    btc: copy.legBtc, eth: copy.legEth, nasdaq: copy.legNasdaq, dxy: copy.legDxy, gold: copy.legGold
  }
  return map[leg]
}

const valueOf = (basis: TriggerLineBasis, key: string): number | undefined =>
  basis.readings.find(reading => reading.key === key)?.value

/** 一句话：发生了什么 + 为什么现在有这份分析。不是市场状态那几条规则就返回 `undefined`。 */
export function triggerLineOf(
  basis: TriggerLineBasis,
  language: 'zh-CN' | 'en-US',
  scenarioNames: readonly (string | undefined)[] = []
): string | undefined {
  const copy: TriggerCopy = triggerSentenceCopy[language] as unknown as TriggerCopy
  const number = (value: number): string => value.toLocaleString(language, { maximumFractionDigits: 2 })
  const ruleId = basis.ruleId

  if (ruleId.startsWith('range-break-')) {
    const leg = legOf(ruleId, 'range-break-', copy)
    const close = valueOf(basis, 'close')
    if (leg === undefined || close === undefined) return undefined
    const high = valueOf(basis, 'rangeHigh')
    const low = valueOf(basis, 'rangeLow')
    const boundary = high !== undefined && close >= high ? high : low
    if (boundary === undefined || boundary === 0) return undefined
    const template = boundary === high ? copy.rangeBreakHigh : copy.rangeBreakLow
    const pct = (Math.abs(close - boundary) / Math.abs(boundary)) * 100
    return `${template
      .replace('{leg}', leg).replace('{from}', number(boundary)).replace('{to}', number(close))
      .replace('{pct}', pct.toLocaleString(language, { maximumFractionDigits: 1 }))}${copy.whyNow}`
  }

  if (ruleId.startsWith('sharp-move-')) {
    const leg = legOf(ruleId, 'sharp-move-', copy)
    const move = valueOf(basis, 'returnPercent') ?? valueOf(basis, 'observedPercent')
    if (leg === undefined || move === undefined) return undefined
    const pct = number(Math.abs(move))
    return `${copy.sharpMove.replace('{leg}', leg).replace('{pct}', pct)}${copy.whyNow}`
  }

  if (ruleId === 'reading-flip' || ruleId === 'reading-no-match') {
    const change = valueOf(basis, 'readingChange')
    const landed = valueOf(basis, 'previousLanded')
    const from = scenarioNames[valueOf(basis, 'previousScenarioIndex') ?? -1]
    const to = scenarioNames[valueOf(basis, 'scenarioIndex') ?? -1]
    if (change === 1) return `${copy.flipUnknown}${copy.whyNow}`
    if (to === undefined) return `${copy.flipGap}${copy.whyNow}`
    if (landed === 0) return `${copy.flipNow.replace('{to}', to)}${copy.whyNow}`
    if (from === undefined) return `${copy.flipGap}${copy.whyNow}`
    return `${copy.flipFromTo.replace('{from}', from).replace('{to}', to)}${copy.whyNow}`
  }
  return undefined
}
