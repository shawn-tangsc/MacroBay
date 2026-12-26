/**
 * 酉鸡 · 失效条件读者面固定句（中英各一套，唯一一处）。
 *
 * 按结构化条件 + 代码解析出的价位生成；确认方式必须与字段一一对应（1h-close / quote /
 * utc-day-close），读数类按产品 §20.4 的可读名 + 单位 + 周期词 + 模板。推送、抽屉「触发哪条」、
 * 复盘回放共用这一份。
 */
import type { InvalidationCondition, PriceConfirmation } from './verdictRecord'
import { watchableReadingEntryOfRef, type WatchableReadingPeriod, type WatchableReadingUnit } from './watchableReadings'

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

function formatNumber(value: number, language: ConditionSentenceLanguage, maximumFractionDigits: number): string {
  try {
    return new Intl.NumberFormat(language, { maximumFractionDigits }).format(value)
  } catch {
    return String(value)
  }
}

function formatUsd(value: number, language: ConditionSentenceLanguage): string {
  const abs = Math.abs(value)
  if (language === 'zh-CN') {
    if (abs >= 1e8) return `${formatNumber(value / 1e8, language, 2)} 亿美元`
    if (abs >= 1e4) return `${formatNumber(value / 1e4, language, 2)} 万美元`
    return `${formatNumber(value, language, 2)} 美元`
  }
  if (abs >= 1e9) return `$${formatNumber(value / 1e9, language, 2)}b`
  if (abs >= 1e6) return `$${formatNumber(value / 1e6, language, 2)}m`
  if (abs >= 1e3) return `$${formatNumber(value / 1e3, language, 2)}k`
  return `$${formatNumber(value, language, 2)}`
}

/** 读数数值带既有单位（% / 美元 / 点 / 波动点 / 个百分点）；不得裸数、不拼内部单位枚举。 */
export function readingValueTextOf(
  value: number,
  unit: WatchableReadingUnit,
  language: ConditionSentenceLanguage
): string {
  if (unit === 'usd') return formatUsd(value, language)
  const number = formatNumber(value, language, 6)
  if (unit === 'percent') return `${number}%`
  if (unit === 'points') return language === 'zh-CN' ? `${number} 点` : `${number} points`
  if (unit === 'vol-points') return language === 'zh-CN' ? `${number} 波动点` : `${number} vol points`
  return language === 'zh-CN' ? `${number} 个百分点` : `${number} percentage points`
}

function plainValueTextOf(value: number, language: ConditionSentenceLanguage): string {
  return formatNumber(value, language, 6)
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

const READING_PERIOD_WORD: Readonly<Record<ConditionSentenceLanguage, Readonly<Record<WatchableReadingPeriod, string>>>> = Object.freeze({
  'zh-CN': Object.freeze({ '1h': '每小时确认', '8h': '每 8 小时确认', '1d': '每日确认' }),
  'en-US': Object.freeze({ '1h': 'confirmed hourly', '8h': 'confirmed every 8 hours', '1d': 'confirmed daily' })
})

/** 读数类条件的读者名（只含读数名；周期词另按 §20.4 放模板尾巴；未注册不露内部键）。 */
export function readingDisplayNameOf(
  reading: Readonly<{ capability: string; metric: string; subject: string }>,
  language: ConditionSentenceLanguage
): string {
  const entry = watchableReadingEntryOfRef(reading)
  if (entry === undefined) return language === 'zh-CN' ? '该读数' : 'this reading'
  return entry.label[language]
}

function readingPeriodSuffixOf(
  reading: Readonly<{ capability: string; metric: string; subject: string }>,
  language: ConditionSentenceLanguage
): string {
  const entry = watchableReadingEntryOfRef(reading)
  if (entry === undefined) return ''
  const period = READING_PERIOD_WORD[language][entry.period]
  return language === 'zh-CN' ? `（${period}）` : ` (${period})`
}

function readingValueOf(
  reading: Readonly<{ capability: string; metric: string; subject: string }>,
  value: number,
  language: ConditionSentenceLanguage
): string {
  const entry = watchableReadingEntryOfRef(reading)
  return entry === undefined ? plainValueTextOf(value, language) : readingValueTextOf(value, entry.unit, language)
}

/** 触发时「当时价格 / 读数」的读者面标签（读数类写「读数 X（含单位）」，价格类按确认方式写「收 / 当时」）。 */
export function observedValueLabelOf(
  confirmation: PriceConfirmation | 'reading',
  value: number,
  language: ConditionSentenceLanguage,
  reading?: Readonly<{ capability: string; metric: string; subject: string }>
): string {
  if (confirmation === 'reading') {
    const formatted = reading === undefined
      ? plainValueTextOf(value, language)
      : readingValueOf(reading, value, language)
    return language === 'zh-CN' ? `读数 ${formatted}` : `reading ${formatted}`
  }
  const digits = Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 100 ? 1 : 2
  let formatted: string
  try {
    formatted = new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(value)
  } catch {
    formatted = String(value)
  }
  if (language === 'zh-CN') {
    if (confirmation === '1h-close' || confirmation === 'utc-day-close') return `收 ${formatted}`
    return `当时 ${formatted}`
  }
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
  const name = readingDisplayNameOf(condition.reading, language)
  const suffix = readingPeriodSuffixOf(condition.reading, language)
  if (condition.kind === 'reading-level') {
    const value = typeof condition.level === 'number' ? readingValueOf(condition.reading, condition.level, language) : '—'
    if (language === 'en-US') return above ? `${name} at or above ${value}${suffix}` : `${name} at or below ${value}${suffix}`
    return above ? `${name}读到 ${value} 以上${suffix}` : `${name}读到 ${value} 以下${suffix}`
  }
  const delta = typeof condition.delta === 'number' ? readingValueOf(condition.reading, condition.delta, language) : '—'
  if (language === 'en-US') {
    return above
      ? `${name} up at least ${delta} from its published level${suffix}`
      : `${name} down at least ${delta} from its published level${suffix}`
  }
  return above ? `${name}较发布时上升达到 ${delta}${suffix}` : `${name}较发布时下降达到 ${delta}${suffix}`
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
  const name = readingDisplayNameOf(condition.reading, language)
  const suffix = readingPeriodSuffixOf(condition.reading, language)
  if (condition.kind === 'reading-level') {
    const value = typeof condition.level === 'number' ? readingValueOf(condition.reading, condition.level, language) : '—'
    if (language === 'en-US') {
      return above
        ? `No longer counts if ${name} reads at or above ${value}${suffix}`
        : `No longer counts if ${name} reads at or below ${value}${suffix}`
    }
    return above ? `${name}读到 ${value} 以上就不算数${suffix}` : `${name}读到 ${value} 以下就不算数${suffix}`
  }
  const delta = typeof condition.delta === 'number' ? readingValueOf(condition.reading, condition.delta, language) : '—'
  if (language === 'en-US') {
    return above
      ? `No longer counts if ${name} rises by at least ${delta} from its level at publication${suffix}`
      : `No longer counts if ${name} falls by at least ${delta} from its level at publication${suffix}`
  }
  return above ? `${name}较发布时上升达到 ${delta} 就不算数${suffix}` : `${name}较发布时下降达到 ${delta} 就不算数${suffix}`
}
