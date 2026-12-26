/**
 * 酉鸡 · 失效条件读者面固定句（中英各一套，唯一一处）。
 *
 * 按结构化条件 + 代码解析出的价位生成；确认方式必须与字段一一对应（1h-close / quote /
 * utc-day-close），读数类按读数名 + 阈值。推送、抽屉「触发哪条」、复盘回放共用这一份。
 */
import type { InvalidationCondition, PriceConfirmation } from './verdictRecord'
import { watchableReadingEntryOfRef, type WatchableReadingPeriod } from './watchableReadings'

export type ConditionSentenceLanguage = 'zh-CN' | 'en-US'

export type ResolvedConditionForSentence = Readonly<{
  condition: InvalidationCondition
  resolvedLevel?: number
}>

export type ConditionLevelsForSentence = Readonly<{
  above: Readonly<{ price: number }> | null
  below: Readonly<{ price: number }> | null
  /** 缺核心价的 no-call 标的没有起点价；无价格条件时不会被用到。 */
  startPrice?: number
}>

function formatPrice(value: number, language: ConditionSentenceLanguage): string {
  const digits = Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 100 ? 1 : 2
  try {
    return new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(value)
  } catch {
    return String(value)
  }
}

function priceOf(resolved: ResolvedConditionForSentence, levels: ConditionLevelsForSentence): number | null {
  if (resolved.condition.kind !== 'price') return null
  if (typeof resolved.resolvedLevel === 'number' && Number.isFinite(resolved.resolvedLevel)) return resolved.resolvedLevel
  const ref = resolved.condition.levelRef
  if (ref === 'start-price') return levels.startPrice ?? null
  if (ref === '24h-high' || ref === '7d-high' || ref === 'prior-high') return levels.above?.price ?? null
  if (ref === '24h-low' || ref === '7d-low' || ref === 'prior-low') return levels.below?.price ?? null
  return null
}

const CONFIRMATION_WORD_ZH: Readonly<Record<PriceConfirmation, (above: boolean, value: string) => string>> = Object.freeze({
  '1h-close': (above, value) => above ? `1 小时收在 ${value} 以上就不算数` : `1 小时收在 ${value} 以下就不算数`,
  quote: (above, value) => above ? `碰到 ${value} 就不算数` : `碰到 ${value} 以下就不算数`,
  'utc-day-close': (above, value) => above ? `UTC 日线收在 ${value} 以上就不算数` : `UTC 日线收在 ${value} 以下就不算数`
})

const CONFIRMATION_WORD_EN: Readonly<Record<PriceConfirmation, (above: boolean, value: string) => string>> = Object.freeze({
  '1h-close': (above, value) => above
    ? `no longer counts if a 1-hour close is above ${value}`
    : `no longer counts if a 1-hour close is below ${value}`,
  quote: (above, value) => above
    ? `no longer counts once price touches ${value}`
    : `no longer counts once price touches ${value} or below`,
  'utc-day-close': (above, value) => above
    ? `no longer counts if a UTC daily close is above ${value}`
    : `no longer counts if a UTC daily close is below ${value}`
})

const READING_PERIOD_WORD: Readonly<Record<'zh-CN' | 'en-US', Readonly<Record<WatchableReadingPeriod, string>>>> = Object.freeze({
  'zh-CN': Object.freeze({ '1h': '每小时确认', '8h': '每 8 小时结算确认', '1d': '每日确认' }),
  'en-US': Object.freeze({ '1h': 'confirmed hourly', '8h': 'confirmed at each 8-hour settlement', '1d': 'confirmed daily' })
})

/** 读数类条件的读者名（注册表可读名 + 确认周期；未注册不露内部键）。 */
export function readingDisplayNameOf(
  reading: Readonly<{ capability: string; metric: string; subject: string }>,
  language: ConditionSentenceLanguage
): string {
  const entry = watchableReadingEntryOfRef(reading)
  if (entry === undefined) {
    return language === 'zh-CN' ? '该读数' : 'this reading'
  }
  const label = entry.label[language]
  const period = READING_PERIOD_WORD[language][entry.period]
  return language === 'zh-CN' ? `${label}（${period}）` : `${label} (${period})`
}

function readingName(
  condition: Extract<InvalidationCondition, { kind: 'reading-level' | 'reading-change' }>,
  language: ConditionSentenceLanguage
): string {
  return readingDisplayNameOf(condition.reading, language)
}

/** 触发时「当时价格 / 读数」的读者面标签（读数类写「读数 X」，价格类按确认方式写「收 / 当时」）。 */
export function observedValueLabelOf(
  confirmation: PriceConfirmation | 'reading',
  value: number,
  language: ConditionSentenceLanguage
): string {
  const digits = Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 100 ? 1 : 2
  let formatted: string
  try {
    formatted = new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(value)
  } catch {
    formatted = String(value)
  }
  if (language === 'zh-CN') {
    if (confirmation === 'reading') return `读数 ${formatted}`
    if (confirmation === '1h-close' || confirmation === 'utc-day-close') return `收 ${formatted}`
    return `当时 ${formatted}`
  }
  if (confirmation === 'reading') return `reading ${formatted}`
  if (confirmation === '1h-close' || confirmation === 'utc-day-close') return `closed at ${formatted}`
  return `at ${formatted}`
}

/**
 * 触发句的「条件短语」（不带「就不算数」尾巴）：失效通知正文 = 时刻 + 这句 + 当时价格 / 读数。
 * 与 `conditionSentenceOf` 用同一份确认方式映射，保证读者面句子与监听条件一致。
 */
export function conditionTriggerPhraseOf(
  resolved: ResolvedConditionForSentence,
  levels: ConditionLevelsForSentence,
  language: ConditionSentenceLanguage
): string {
  const condition = resolved.condition
  const above = condition.comparator === 'above'
  if (condition.kind === 'price') {
    const price = priceOf(resolved, levels)
    const value = price === null ? '—' : formatPrice(price, language)
    const confirmation: PriceConfirmation = condition.confirmation ?? 'quote'
    if (language === 'zh-CN') {
      if (confirmation === '1h-close') return above ? `1 小时收在 ${value} 以上` : `1 小时收在 ${value} 以下`
      if (confirmation === 'utc-day-close') return above ? `UTC 日线收在 ${value} 以上` : `UTC 日线收在 ${value} 以下`
      return above ? `碰到 ${value}` : `碰到 ${value} 以下`
    }
    if (confirmation === '1h-close') return above ? `a 1-hour close above ${value}` : `a 1-hour close below ${value}`
    if (confirmation === 'utc-day-close') return above ? `a UTC daily close above ${value}` : `a UTC daily close below ${value}`
    return above ? `price touches ${value}` : `price touches ${value} or below`
  }
  const name = readingName(condition, language)
  if (condition.kind === 'reading-level') {
    const level = typeof condition.level === 'number' ? String(condition.level) : '—'
    if (language === 'en-US') return above ? `${name} above ${level}` : `${name} below ${level}`
    return above ? `${name}高于 ${level}` : `${name}低于 ${level}`
  }
  const delta = typeof condition.delta === 'number' ? String(condition.delta) : '—'
  if (language === 'en-US') return above ? `${name} moves up by ${delta} or more` : `${name} moves down by ${delta} or more`
  return above ? `${name}上行达到 ${delta}` : `${name}下行达到 ${delta}`
}

export function conditionSentenceOf(
  resolved: ResolvedConditionForSentence,
  levels: ConditionLevelsForSentence,
  language: ConditionSentenceLanguage
): string {
  const condition = resolved.condition
  const above = condition.comparator === 'above'
  if (condition.kind === 'price') {
    const price = priceOf(resolved, levels)
    const value = price === null ? '—' : formatPrice(price, language)
    const confirmation: PriceConfirmation = condition.confirmation ?? 'quote'
    const words = language === 'zh-CN' ? CONFIRMATION_WORD_ZH : CONFIRMATION_WORD_EN
    return words[confirmation](above, value)
  }
  const name = readingName(condition, language)
  if (condition.kind === 'reading-level') {
    const level = typeof condition.level === 'number' ? String(condition.level) : '—'
    if (language === 'en-US') return above ? `${name} above ${level} means it no longer counts` : `${name} below ${level} means it no longer counts`
    return above ? `${name}高于 ${level} 就不算数` : `${name}低于 ${level} 就不算数`
  }
  const delta = typeof condition.delta === 'number' ? String(condition.delta) : '—'
  if (language === 'en-US') return above ? `${name} moves up by ${delta} or more and it no longer counts` : `${name} moves down by ${delta} or more and it no longer counts`
  return above ? `${name}上行达到 ${delta} 就不算数` : `${name}下行达到 ${delta} 就不算数`
}
