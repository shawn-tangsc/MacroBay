/**
 * 酉鸡 · 同一记录两版之间的读者面差异（产品 §12.3A「版本与差异」）。
 *
 * 只比较当前版与上一版（同 recordId 的 version-1）；首版没有上一版，调用方不调用本函数。
 * 只陈述变化：方向 / 建议投入 / 起点价 / 上下方价位 / 失效条件 / 主要理由 / 有多确定。
 */
import type { RecordRevision } from '@capabilities/market-open/browser'

import { conditionSentenceOf, type ConditionLevelsForSentence, type ConditionSentenceLanguage } from '@capabilities/market-open/browser'

type Instrument = RecordRevision['instruments'][number]
type Horizon = Instrument['horizons'][number]
type Direction = Horizon['direction']
type Allocation = NonNullable<Horizon['allocation']>
type Confidence = NonNullable<Instrument['confidence']>

const DIRECTION: Readonly<Record<ConditionSentenceLanguage, Readonly<Record<Direction, string>>>> = {
  'zh-CN': { bullish: '看涨', bearish: '看跌', range: '震荡', 'no-call': '今天不判断' },
  'en-US': { bullish: 'Bullish', bearish: 'Bearish', range: 'Range-bound', 'no-call': 'No call today' }
}

const ALLOCATION: Readonly<Record<ConditionSentenceLanguage, Readonly<Record<Allocation, string>>>> = {
  'zh-CN': { less: '少', normal: '照常', more: '多' },
  'en-US': { less: 'Less', normal: 'As usual', more: 'More' }
}

const CONFIDENCE: Readonly<Record<ConditionSentenceLanguage, Readonly<Record<Confidence, string>>>> = {
  'zh-CN': { high: '高', medium: '中', low: '低' },
  'en-US': { high: 'High', medium: 'Medium', low: 'Low' }
}

function horizonOf(instrument: Instrument, horizon: '24h' | '7d' | '30d'): Horizon | undefined {
  return instrument.horizons.find((entry) => entry.horizon === horizon)
}

function formatPrice(value: number | null | undefined, language: ConditionSentenceLanguage): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const digits = Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 100 ? 1 : 2
  try {
    return new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(value)
  } catch {
    return String(value)
  }
}

function levelsOf(instrument: Instrument): ConditionLevelsForSentence {
  const above = instrument.keyLevels.above
  const below = instrument.keyLevels.below
  return {
    above: above === null ? null : { price: above.price },
    below: below === null ? null : { price: below.price },
    startPrice: instrument.startPrice
  }
}

function invalidationText(instrument: Instrument, language: ConditionSentenceLanguage): string {
  const main = horizonOf(instrument, '24h')
  if (main === undefined) return ''
  const levels = levelsOf(instrument)
  return main.invalidation
    .map((entry) => conditionSentenceOf(entry as never, levels, language))
    .join(language === 'zh-CN' ? '；' : '; ')
}

function directionText(value: Direction, language: ConditionSentenceLanguage): string {
  return DIRECTION[language][value]
}

function allocationText(value: Allocation | null, language: ConditionSentenceLanguage): string {
  return value === null ? '—' : ALLOCATION[language][value]
}

function confidenceText(value: Confidence | null, language: ConditionSentenceLanguage): string {
  return value === null ? '—' : CONFIDENCE[language][value]
}

function emptyText(language: ConditionSentenceLanguage): string {
  return language === 'zh-CN' ? '（无）' : '(none)'
}

function directionLine(symbol: string, label: string, previous: Direction, current: Direction, language: ConditionSentenceLanguage): string | null {
  if (previous === current) return null
  return language === 'zh-CN'
    ? `${symbol}：${label} ${directionText(previous, language)} → ${directionText(current, language)}`
    : `${symbol}: ${label} ${directionText(previous, language)} → ${directionText(current, language)}`
}

function valueLine(symbol: string, label: string, previous: string, current: string, language: ConditionSentenceLanguage): string | null {
  if (previous === current) return null
  return language === 'zh-CN'
    ? `${symbol}：${label} ${previous} → ${current}`
    : `${symbol}: ${label} ${previous} → ${current}`
}

function textLine(symbol: string, label: string, previous: string, current: string, language: ConditionSentenceLanguage): string | null {
  if (previous === current) return null
  const before = previous === '' ? emptyText(language) : previous
  const after = current === '' ? emptyText(language) : current
  return language === 'zh-CN'
    ? `${symbol}：${label} 原「${before}」→ 现「${after}」`
    : `${symbol}: ${label} was “${before}” → now “${after}”`
}

export function revisionDiffLinesOf(
  previous: RecordRevision,
  current: RecordRevision,
  language: ConditionSentenceLanguage
): readonly string[] {
  const lines: string[] = []
  for (const instrument of current.instruments) {
    const symbol = instrument.priceBasis.symbol
    const prior = previous.instruments.find((entry) => entry.instrument === instrument.instrument)
    if (prior === undefined) {
      lines.push(language === 'zh-CN' ? `${symbol}：上一版没有这只标的` : `${symbol}: not in the previous version`)
      continue
    }
    const prior24 = horizonOf(prior, '24h')
    const current24 = horizonOf(instrument, '24h')
    if (prior24 !== undefined && current24 !== undefined) {
      const line = directionLine(symbol, language === 'zh-CN' ? '24 小时' : '24 hours', prior24.direction, current24.direction, language)
      if (line !== null) lines.push(line)
      const allocation = valueLine(
        symbol,
        language === 'zh-CN' ? '建议投入' : 'suggested size',
        allocationText(prior24.allocation, language),
        allocationText(current24.allocation, language),
        language
      )
      if (allocation !== null) lines.push(allocation)
    }
    for (const horizon of ['7d', '30d'] as const) {
      const priorHorizon = horizonOf(prior, horizon)
      const currentHorizon = horizonOf(instrument, horizon)
      if (priorHorizon === undefined || currentHorizon === undefined) continue
      const label = horizon === '7d' ? (language === 'zh-CN' ? '1 周' : '1 week') : (language === 'zh-CN' ? '1 月' : '1 month')
      const line = directionLine(symbol, label, priorHorizon.direction, currentHorizon.direction, language)
      if (line !== null) lines.push(line)
    }
    const startPrice = valueLine(
      symbol,
      language === 'zh-CN' ? '起点价' : 'starting price',
      formatPrice(prior.startPrice, language),
      formatPrice(instrument.startPrice, language),
      language
    )
    if (startPrice !== null) lines.push(startPrice)
    const upper = valueLine(
      symbol,
      language === 'zh-CN' ? '上方价位' : 'upper level',
      prior.keyLevels.above === null ? '—' : formatPrice(prior.keyLevels.above.price, language),
      instrument.keyLevels.above === null ? '—' : formatPrice(instrument.keyLevels.above.price, language),
      language
    )
    if (upper !== null) lines.push(upper)
    const lower = valueLine(
      symbol,
      language === 'zh-CN' ? '下方价位' : 'lower level',
      prior.keyLevels.below === null ? '—' : formatPrice(prior.keyLevels.below.price, language),
      instrument.keyLevels.below === null ? '—' : formatPrice(instrument.keyLevels.below.price, language),
      language
    )
    if (lower !== null) lines.push(lower)
    const invalidation = textLine(
      symbol,
      language === 'zh-CN' ? '失效条件' : 'invalidation',
      invalidationText(prior, language),
      invalidationText(instrument, language),
      language
    )
    if (invalidation !== null) lines.push(invalidation)
    const why = textLine(
      symbol,
      language === 'zh-CN' ? '主要理由' : 'main rationale',
      prior.why.text,
      instrument.why.text,
      language
    )
    if (why !== null) lines.push(why)
    const confidence = valueLine(
      symbol,
      language === 'zh-CN' ? '有多确定' : 'how sure',
      confidenceText(prior.confidence, language),
      confidenceText(instrument.confidence, language),
      language
    )
    if (confidence !== null) lines.push(confidence)
  }
  if (lines.length === 0) {
    lines.push(language === 'zh-CN' ? '这一版与上一版没有变化' : 'No change from the previous version')
  }
  return lines
}
