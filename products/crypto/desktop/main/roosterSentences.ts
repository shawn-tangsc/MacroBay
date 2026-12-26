/**
 * 酉鸡 · 逐条失效条件的读者面固定句（中英各一套）。
 *
 * 读侧按结构化条件生成，保证「读者面句」与「监听求值」用同一条件与同一确认方式：
 * - 价格类：1 小时收盘确认 / 盘中触及 / UTC 日收盘；
 * - 读数类：读数名 + 阈值 + 方向。
 * 模型不写整句失效人话（`whatWouldChangeIt` 不上屏）。
 */

export type RoosterReadLanguage = 'zh-CN' | 'en-US'

type ConditionShape = Readonly<{
  kind: 'price' | 'reading-level' | 'reading-change' | string
  instrument?: string
  confirmation?: 'quote' | '1h-close' | 'utc-day-close'
  comparator: 'above' | 'below'
  levelRef?: string
  windowEnd?: string
  reading?: Readonly<{ capability: string; metric: string; subject: string }>
  level?: number
  delta?: number
}>

export type ResolvedConditionShape = Readonly<{
  condition: ConditionShape
  resolvedLevel?: number
  baseline?: Readonly<{ value: number; observedAt: string; sourceId: string }> | null
}>

export type KeyLevelShape = Readonly<{ price: number; basis: string; observedAt: string }>

export type LevelLookup = Readonly<{ above: KeyLevelShape | null; below: KeyLevelShape | null; startPrice?: number }>

function formatPrice(value: number, language: RoosterReadLanguage): string {
  const digits = Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 100 ? 1 : 2
  try {
    return new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(value)
  } catch {
    return String(value)
  }
}

function priceOf(resolved: ResolvedConditionShape, levels: LevelLookup): number | null {
  if (typeof resolved.resolvedLevel === 'number' && Number.isFinite(resolved.resolvedLevel)) return resolved.resolvedLevel
  const ref = resolved.condition.levelRef
  if (ref === 'start-price') return levels.startPrice ?? null
  if (ref === '24h-high' || ref === '7d-high' || ref === 'prior-high') return levels.above?.price ?? null
  if (ref === '24h-low' || ref === '7d-low' || ref === 'prior-low') return levels.below?.price ?? null
  return null
}

function readingName(condition: ConditionShape): string {
  const reading = condition.reading
  if (reading === undefined) return ''
  return `${reading.capability} · ${reading.metric} · ${reading.subject}`
}

export function invalidationSentenceOf(
  resolved: ResolvedConditionShape,
  levels: LevelLookup,
  language: RoosterReadLanguage
): string {
  const condition = resolved.condition
  if (condition.kind === 'price') {
    const price = priceOf(resolved, levels)
    const value = price === null ? '—' : formatPrice(price, language)
    const above = condition.comparator === 'above'
    const confirmation = condition.confirmation ?? 'quote'
    if (language === 'en-US') {
      if (confirmation === '1h-close') return above ? `A 1-hour close above ${value} means it no longer counts` : `A 1-hour close below ${value} means it no longer counts`
      if (confirmation === 'utc-day-close') return above ? `A UTC daily close above ${value} means it no longer counts` : `A UTC daily close below ${value} means it no longer counts`
      return above ? `Touching ${value} means it no longer counts` : `Touching ${value} or below means it no longer counts`
    }
    if (confirmation === '1h-close') return above ? `1 小时收在 ${value} 以上就不算数` : `1 小时收在 ${value} 以下就不算数`
    if (confirmation === 'utc-day-close') return above ? `UTC 日线收在 ${value} 以上就不算数` : `UTC 日线收在 ${value} 以下就不算数`
    return above ? `碰到 ${value} 就不算数` : `碰到 ${value} 以下就不算数`
  }
  const name = readingName(condition)
  const above = condition.comparator === 'above'
  if (condition.kind === 'reading-level') {
    const level = typeof condition.level === 'number' ? String(condition.level) : '—'
    if (language === 'en-US') return above ? `${name} above ${level} means it no longer counts` : `${name} below ${level} means it no longer counts`
    return above ? `${name} 高于 ${level} 就不算数` : `${name} 低于 ${level} 就不算数`
  }
  if (condition.kind === 'reading-change') {
    const delta = typeof condition.delta === 'number' ? String(condition.delta) : '—'
    if (language === 'en-US') return above ? `${name} moves up by ${delta} or more and it no longer counts` : `${name} moves down by ${delta} or more and it no longer counts`
    return above ? `${name} 上行达到 ${delta} 就不算数` : `${name} 下行达到 ${delta} 就不算数`
  }
  return language === 'en-US' ? 'Condition unavailable' : '条件读不到'
}
