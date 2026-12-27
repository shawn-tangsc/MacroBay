/**
 * 酉鸡 · 读模型的数值语义与读者格式（金额压缩、百分比/bp、波动点、恐贪档位、来源标记）。
 *
 * 所有固定词与单位走 `formats.*` / `domains.tags.*` 文案键；数字一律 Intl；负号统一 U+2212。
 */
import type { ConditionSentenceLanguage } from '@capabilities/market-open'
import { formatProductText, resolveProductTextKey } from '../shared/i18n/productTextTable'
import { formatNumber } from './roosterReadModelShapes'

const BASE = 'pages.roosterAnalysis'
type Language = ConditionSentenceLanguage

export type ReadingItemLike = Readonly<{
  metric: string
  subject: string
  value: number | string | null
  unit?: string
  observedAt?: string
}>

export type SeriesFlagsLike = Readonly<{
  synthetic?: boolean
  proxy?: boolean
  estimated?: boolean
}>

export type ChartPointLike = Readonly<{ at: string; value: number }>

function template(language: Language, key: string): string {
  return resolveProductTextKey(language, `${BASE}.${key}`)
}

function text(language: Language, key: string, params: Readonly<Record<string, string | number>>): string {
  return formatProductText(template(language, key), params)
}

function wrapSign(value: number, language: Language, body: string, allowPlus: boolean): string {
  if (value > 0) return allowPlus ? text(language, 'formats.signPlus', { value: body }) : body
  if (value < 0) return text(language, 'formats.signMinus', { value: body })
  return body
}

function fixedNumber(value: number, language: Language, digits: number): string {
  try {
    return new Intl.NumberFormat(language, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value)
  } catch {
    return value.toFixed(digits)
  }
}

/** 金额压缩：中英文统一 `$` + K/M/B/T；正数不带号，负数统一 −（金额本身有方向时另用 flow 或 signed）。 */
export function formatUsdCompact(value: number, language: Language): string {
  if (!Number.isFinite(value)) return template(language, 'common.dash')
  const abs = Math.abs(value)
  let body: string
  if (abs >= 1e12) {
    body = text(language, 'formats.usdTrillion', { value: formatNumber(abs / 1e12, language, 2) })
  } else if (abs >= 1e9) {
    body = text(language, 'formats.usdLarge', { value: formatNumber(abs / 1e9, language, 2) })
  } else if (abs >= 1e6) {
    body = text(language, 'formats.usdMid', { value: formatNumber(abs / 1e6, language, 2) })
  } else if (abs >= 1e3) {
    body = text(language, 'formats.usdThousand', { value: formatNumber(abs / 1e3, language, 2) })
  } else {
    body = text(language, 'formats.usdPlain', { value: formatNumber(abs, language, 2) })
  }
  return wrapSign(value, language, body, false)
}

/** 带方向的金额：正数 +，负数 −（稳定币 24h 变化等）。 */
export function formatUsdSigned(value: number, language: Language): string {
  if (!Number.isFinite(value)) return template(language, 'common.dash')
  const absBody = formatUsdCompact(Math.abs(value), language)
  return wrapSign(value, language, absBody, true)
}

/** ETF 净流：正=净流入、负=净流出、零=净流持平；金额取绝对值避免「流出 −」。 */
export function formatUsdFlow(value: number, language: Language): string {
  if (!Number.isFinite(value)) return template(language, 'common.dash')
  const absBody = formatUsdCompact(Math.abs(value), language)
  if (value > 0) return text(language, 'formats.netInflow', { value: absBody })
  if (value < 0) return text(language, 'formats.netOutflow', { value: absBody })
  return template(language, 'formats.netFlat')
}

export function formatPercent(value: number, language: Language, options: Readonly<{ digits?: number; signed?: boolean; fixed?: boolean }> = {}): string {
  if (!Number.isFinite(value)) return template(language, 'common.dash')
  const digits = options.digits ?? 2
  const numberText = options.fixed === true
    ? fixedNumber(Math.abs(value), language, digits)
    : formatNumber(Math.abs(value), language, digits)
  const body = text(language, 'formats.percent', { value: numberText })
  return wrapSign(value, language, body, options.signed === true)
}

/** 资金费率：最多 4 位小数、去尾零，正值不强制 +；非零极小值写 <0.0001%，不得四舍五入成 0。 */
export function formatFundingRate(value: number, language: Language): string {
  if (!Number.isFinite(value)) return template(language, 'common.dash')
  const abs = Math.abs(value)
  if (abs > 0 && abs < 0.0001) {
    if (value < 0) return template(language, 'formats.fundingTinyNegative')
    return template(language, 'formats.fundingTiny')
  }
  const body = text(language, 'formats.fundingRate', { value: formatNumber(abs, language, 4) })
  return wrapSign(value, language, body, false)
}

export function formatBp(value: number, language: Language, signed = false): string {
  if (!Number.isFinite(value)) return template(language, 'common.dash')
  const body = text(language, 'formats.bp', { value: formatNumber(Math.abs(value), language, 1) })
  return wrapSign(value, language, body, signed)
}

/** 百分点变化（如 BTC 市占率 24h）：最多 2 位小数去尾零，带方向时 +/−，单位 pp。 */
export function formatPp(value: number, language: Language, signed = false): string {
  if (!Number.isFinite(value)) return template(language, 'common.dash')
  const body = text(language, 'formats.pp', { value: formatNumber(Math.abs(value), language, 2) })
  return wrapSign(value, language, body, signed)
}

export function formatVolPoints(value: number, language: Language): string {
  if (!Number.isFinite(value)) return template(language, 'common.dash')
  const body = text(language, 'formats.volPoints', { value: formatNumber(Math.abs(value), language, 1) })
  return wrapSign(value, language, body, false)
}

export function formatPoints(value: number, language: Language): string {
  if (!Number.isFinite(value)) return template(language, 'common.dash')
  const body = text(language, 'formats.points', { value: formatNumber(Math.abs(value), language, 2) })
  return wrapSign(value, language, body, false)
}

export function formatIndexValue(value: number, language: Language, digits = 2): string {
  if (!Number.isFinite(value)) return template(language, 'common.dash')
  return wrapSign(value, language, formatNumber(Math.abs(value), language, digits), false)
}

export function formatFearGreed(value: number, band: string | null, language: Language): string {
  if (!Number.isFinite(value)) return template(language, 'common.dash')
  const score = formatNumber(value, language, 0)
  if (band === null || band === '') return score
  return text(language, 'formats.withBand', { value: score, band })
}

export function formatChange24h(body: string, language: Language): string {
  return text(language, 'formats.change24h', { value: body })
}

export function formatTotal24h(body: string, language: Language): string {
  return text(language, 'formats.total24h', { value: body })
}

export function fearGreedBandLabelOf(raw: string | null, language: Language): string | null {
  if (raw === null || raw === '') return null
  const resolved = resolveProductTextKey(language, `pages.intelligence.portal.analysisWorkspace.readableNames.fearGreedBand.${raw}`)
  return resolved === '' ? null : resolved
}

const TAG_KEYS: ReadonlyArray<readonly [keyof SeriesFlagsLike, string]> = [
  ['synthetic', 'synthetic'],
  ['proxy', 'proxy'],
  ['estimated', 'estimated']
]

export function flagTagOf(flags: SeriesFlagsLike | undefined, language: Language): string | null {
  if (flags === undefined) return null
  const parts = TAG_KEYS
    .filter(([key]) => flags[key] === true)
    .map(([, key]) => template(language, `domains.tags.${key}`))
  if (parts.length === 0) return null
  return parts.join(template(language, 'formats.tagSeparator'))
}

export function flagTagTitleOf(flags: SeriesFlagsLike | undefined, language: Language): string | null {
  if (flags === undefined) return null
  for (const [key, name] of TAG_KEYS) {
    if (flags[key] === true) return template(language, `domains.tags.${name}Title`)
  }
  return null
}

function latestReading(
  items: readonly ReadingItemLike[],
  metric: string,
  subject?: string
): ReadingItemLike | undefined {
  const matches = items.filter((item) => item.metric === metric && (subject === undefined || item.subject === subject))
  if (matches.length === 0) return undefined
  let best = matches[matches.length - 1]!
  let bestMs = Date.parse(best.observedAt ?? '')
  for (const item of matches) {
    const ms = Date.parse(item.observedAt ?? '')
    if (Number.isFinite(ms) && (!Number.isFinite(bestMs) || ms > bestMs)) {
      best = item
      bestMs = ms
    }
  }
  return best
}

export function latestReadingNumber(items: readonly ReadingItemLike[], metric: string, subject?: string): number | null {
  const item = latestReading(items, metric, subject)
  return item !== undefined && typeof item.value === 'number' && Number.isFinite(item.value) ? item.value : null
}

export function latestReadingString(items: readonly ReadingItemLike[], metric: string, subject?: string): string | null {
  const item = latestReading(items, metric, subject)
  return item !== undefined && typeof item.value === 'string' ? item.value : null
}

export function percentChange24h(points: readonly ChartPointLike[]): number | null {
  if (points.length < 2) return null
  const last = points[points.length - 1]!
  const lastMs = Date.parse(last.at)
  if (!Number.isFinite(lastMs) || last.value === 0) return null
  let base: ChartPointLike | undefined
  for (const point of points) {
    const ms = Date.parse(point.at)
    if (Number.isFinite(ms) && ms <= lastMs - 24 * 60 * 60 * 1000) {
      if (base === undefined || Date.parse(base.at) < ms) base = point
    }
  }
  if (base === undefined || base.value === 0) return null
  return (last.value / base.value - 1) * 100
}

export function differenceLastTwo(points: readonly ChartPointLike[]): number | null {
  if (points.length < 2) return null
  return points[points.length - 1]!.value - points[points.length - 2]!.value
}
