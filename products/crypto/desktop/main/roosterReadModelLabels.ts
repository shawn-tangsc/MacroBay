/**
 * 酉鸡 · 产品读模型的读者标签与来源名。
 */
import type { ConditionSentenceLanguage } from '@capabilities/market-open'
import { formatProductText, resolveProductTextKey } from '../shared/i18n/productTextTable'
import {
  formatBp,
  formatFundingRate,
  formatIndexValue,
  formatPercent,
  formatPoints,
  formatUsdCompact,
  formatUsdFlow,
  formatUsdSigned,
  formatVolPoints
} from './roosterReadModelFormat'
import { formatNumber } from './roosterReadModelShapes'

export function textOf(language: ConditionSentenceLanguage, key: string, fallback: string): string {
  const text = resolveProductTextKey(language, key)
  return text === '' ? fallback : text
}

export function chartDomainLabel(domain: string, language: ConditionSentenceLanguage): string {
  return textOf(language, `pages.roosterAnalysis.chartLabels.domains.${domain}`, textOf(language, 'pages.roosterAnalysis.chartLabels.other', domain))
}

export function chartWindowLabel(window: string, language: ConditionSentenceLanguage): string {
  return textOf(language, `pages.roosterAnalysis.chartLabels.windows.${window}`, window)
}

export function chartSeriesLabel(key: string, domain: string, language: ConditionSentenceLanguage): string {
  const direct = resolveProductTextKey(language, `pages.roosterAnalysis.chartLabels.series.${key}`)
  if (direct !== '') return direct
  const window = key.split('-').at(-1) ?? ''
  return `${chartDomainLabel(domain, language)} · ${chartWindowLabel(window, language)}`
}

export function readableSources(
  refs: readonly string[],
  language: ConditionSentenceLanguage,
  sourceByRef: ReadonlyMap<string, string>
): readonly string[] {
  if (refs.length === 0) return []
  const found = [...new Set(refs.map((ref) => sourceByRef.get(ref)).filter((label): label is string => label !== undefined && label !== ''))]
  if (found.length > 0) return found
  const missing = textOf(language, 'pages.roosterAnalysis.common.sourceMissing', '')
  return missing === '' ? [] : [missing]
}

/** 主线节点域标签：从该环真实 readingRefs 对应的冻结事实 group 派生；认不出返回 null，不编阶段名。 */
export function mainlineDomainLabel(group: string, language: ConditionSentenceLanguage): string | null {
  if (group === 'other') {
    const other = textOf(language, 'pages.roosterAnalysis.common.sourceGroup.other', '')
    return other === '' ? null : other
  }
  const domain = resolveProductTextKey(language, `pages.roosterAnalysis.more.evidence.domains.${group}`)
  if (domain !== '') return domain
  const sourceGroup = textOf(language, `pages.roosterAnalysis.common.sourceGroup.${GROUP_CARD[group] ?? group}`, '')
  return sourceGroup === '' ? null : sourceGroup
}

export const OWNER_ZODIAC: Readonly<Record<string, string>> = {
  'macro-research': 'ust-rates',
  'market-watch': 'market-state',
  derivatives: 'open-interest',
  'funds-ledger': 'capital',
  sentiment: 'fear-greed',
  'event-watch': 'macro-calendar',
  'market-open': 'scheduledOpen'
}

export const GROUP_CARD: Readonly<Record<string, string>> = {
  rates: 'rates', usd: 'usd', gold: 'gold', nasdaq: 'ndx', funding: 'derivatives',
  capital: 'funds', sentiment: 'sentiment'
}

/** 冻结事实的来源读者名：辰龙 · 利率 · 截至 07:55（owner 生肖 + 分组 + 观测时刻）。 */
export function readingSourceLabelOf(
  fact: Readonly<{ group: string; owner?: string; observedAt?: string }>,
  language: ConditionSentenceLanguage,
  timeZone: string
): string {
  const owner = fact.owner === undefined
    ? ''
    : textOf(language, `pages.intelligence.portal.analysisWorkspace.triggerOrigin.zodiac.${OWNER_ZODIAC[fact.owner] ?? fact.owner}`, '')
  const groupKey = GROUP_CARD[fact.group] ?? fact.group
  const group = textOf(language, `pages.roosterAnalysis.common.sourceGroup.${groupKey}`, '')
  const head = [owner, group].filter((part) => part !== '').join(' · ')
  if (fact.observedAt === undefined) {
    return formatProductText(textOf(language, 'pages.roosterAnalysis.common.sourceNoTime', '{owner}'), { owner: head })
  }
  const time = sourceTimeOf(fact.observedAt, language, timeZone)
  return time === ''
    ? formatProductText(textOf(language, 'pages.roosterAnalysis.common.sourceNoTime', '{owner}'), { owner: head })
    : formatProductText(textOf(language, 'pages.roosterAnalysis.common.sourceAt', '{owner} · 截至 {time}'), { owner: head, time })
}

function sourceTimeOf(instant: string, language: ConditionSentenceLanguage, timeZone: string): string {
  const parsed = Date.parse(instant)
  if (!Number.isFinite(parsed)) return ''
  try {
    return new Intl.DateTimeFormat(language, { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(parsed))
  } catch {
    return ''
  }
}

/** 图表序列的来源读者名：owner（生肖 + 类目）+ sourceId + observedAt；解析不到返回 null（调用方写「来源没读到」）。 */
export function chartSourceLabelOf(
  series: Readonly<{ owner?: string; sourceId?: string; observedAt?: string; priceBasis?: Readonly<{ sourceId: string }> }>,
  language: ConditionSentenceLanguage,
  timeZone: string
): string | null {
  const owner = series.owner
  const sourceId = series.sourceId ?? series.priceBasis?.sourceId
  if (owner === undefined || sourceId === undefined || sourceId === '') return null
  const zodiacKey = OWNER_ZODIAC[owner]
  if (zodiacKey === undefined) return null
  const zodiac = textOf(language, `pages.intelligence.portal.analysisWorkspace.triggerOrigin.zodiac.${zodiacKey}`, '')
  const category = textOf(language, `pages.roosterAnalysis.common.sourceOwner.${owner}`, '')
  if (zodiac === '' || category === '') return null
  const head = `${zodiac} · ${category}`
  if (series.observedAt === undefined) return head
  const time = sourceTimeOf(series.observedAt, language, timeZone)
  if (time === '') return head
  return formatProductText(textOf(language, 'pages.roosterAnalysis.common.sourceAt', '{owner} · 截至 {time}'), { owner: head, time })
}

export function directionLabel(direction: string, language: ConditionSentenceLanguage): string {
  return textOf(language, `pages.roosterAnalysis.dir.${direction}`, direction)
}

export function fallbackChangeText(kind: 'hold' | 'flip', previousDirection: string | undefined, currentDirection: string, language: ConditionSentenceLanguage): string {
  if (kind === 'hold') return textOf(language, 'pages.roosterAnalysis.more.compare.holdFallback', '')
  if (previousDirection === undefined) return ''
  return textOf(language, 'pages.roosterAnalysis.more.compare.flipFallback', '')
    .replace('{previous}', directionLabel(previousDirection, language))
    .replace('{current}', directionLabel(currentDirection, language))
}

export function readingsDomainLabel(domain: string, language: ConditionSentenceLanguage): string {
  const rooster = resolveProductTextKey(language, `pages.roosterAnalysis.more.evidence.domains.${domain}`)
  if (rooster !== '') return rooster
  return textOf(language, `pages.intelligence.portal.analysisWorkspace.readableNames.domain.${domain}`, domain)
}

export function readingsMetricLabel(metric: string, language: ConditionSentenceLanguage): string {
  const rooster = resolveProductTextKey(language, `pages.roosterAnalysis.more.evidence.readingNames.metric.${metric}`)
  if (rooster !== '') return rooster
  const shared = resolveProductTextKey(language, `pages.intelligence.portal.analysisWorkspace.readableNames.metric.${metric}`)
  if (shared !== '') return shared
  return textOf(language, 'pages.roosterAnalysis.more.evidence.readingNames.metricFallback', '')
}

export function readingsSubjectLabel(subject: string, language: ConditionSentenceLanguage): string {
  return resolveProductTextKey(language, `pages.intelligence.portal.analysisWorkspace.readableNames.subject.${subject}`)
}

function enumLabelOf(kind: string, value: string, language: ConditionSentenceLanguage): string {
  const resolved = resolveProductTextKey(language, `pages.intelligence.portal.analysisWorkspace.readableNames.${kind}.${value}`)
  return resolved === '' ? textOf(language, 'pages.roosterAnalysis.common.dash', '—') : resolved
}

function unitKeyOf(unit: string | undefined): string | null {
  const normalized = (unit ?? '').trim().toLowerCase()
  if (normalized === '' || normalized === 'null') return null
  if (normalized === 'percent' || normalized === 'relative-percent' || normalized === '%') return 'percent'
  if (normalized === 'score') return 'score'
  if (normalized === 'index') return 'index'
  if (normalized === 'index-point') return 'indexPoint'
  if (normalized === 'usd') return 'usd'
  if (normalized === 'pp' || normalized === 'percentage-points') return 'pp'
  if (normalized === 'bp') return 'bp'
  if (normalized === 'points') return 'points'
  if (normalized === 'vol-points') return 'volPoints'
  if (normalized === 'btc') return 'btc'
  if (normalized === 'eth') return 'eth'
  if (normalized === 'count') return 'count'
  return null
}

/** 依据读数的数字按 unit 与读者语言格式化；金额/百分比/bp/波动点与页面共用 formats.*，认不出的 unit 只写数字。 */
function readingNumberText(value: number, unit: string | undefined, language: ConditionSentenceLanguage, metric: string): string {
  const key = unitKeyOf(unit)
  if (key === null) return formatNumber(value, language, 2)
  if (key === 'eth') return `${formatNumber(value, language, 2)} ETH`
  if (key === 'usd') {
    if (metric.startsWith('etf-net-flow')) return formatUsdFlow(value, language)
    const signed = metric.startsWith('change-') || metric.includes('-change-')
    return signed ? formatUsdSigned(value, language) : formatUsdCompact(value, language)
  }
  if (key === 'percent') {
    if (metric === 'funding-rate-percent') return formatFundingRate(value, language)
    const signed = metric.includes('return') || metric.includes('change')
    return formatPercent(value, language, { digits: 2, signed })
  }
  if (key === 'bp') {
    return formatBp(value, language, metric.includes('change') || metric.includes('return'))
  }
  if (key === 'points') {
    return metric.includes('skew') ? formatVolPoints(value, language) : formatPoints(value, language)
  }
  if (key === 'volPoints') return formatVolPoints(value, language)
  if (key === 'index') return formatIndexValue(value, language, 1)
  if (key === 'indexPoint') return formatIndexValue(value, language, 2)
  const template = textOf(language, `pages.roosterAnalysis.more.evidence.units.${key}`, '{value}')
  return formatProductText(template, { value: formatNumber(value, language, 2) })
}

/** 依据读数的一项：单位按读者语言渲染，枚举翻成读者词，内部单位 / 枚举码不上屏。 */
export function readingValueTextOf(
  item: Readonly<{ metric: string; value: number | string | null; unit?: string }>,
  language: ConditionSentenceLanguage
): string {
  const value = item.value
  if (value === null) return '—'
  if (typeof value === 'string') {
    switch (item.metric) {
      case 'event-name': {
        const resolved = resolveProductTextKey(language, value)
        return resolved === '' ? value : resolved
      }
      case 'lifecycle-state':
        return enumLabelOf('lifecycleState', value, language)
      case 'comparability':
        return enumLabelOf('comparability', value, language)
      case 'positioning-state':
        return enumLabelOf('positioningState', value, language)
      case 'fear-greed-band':
      case 'fear-greed-previous-band':
        return enumLabelOf('fearGreedBand', value, language)
      default:
        return value
    }
  }
  return readingNumberText(value, item.unit, language, item.metric)
}


export type EvidenceCardKey = 'rates' | 'usd' | 'gold' | 'ndx' | 'derivatives' | 'funds' | 'sentiment' | 'other'

export function reasonFamilyOf(code: string | undefined): string {
  if (code === undefined) return 'unknown'
  if (code.includes('not-wired') || code.includes('未接')) return 'notWired'
  if (code.includes('empty') || code.includes('no-series')) return 'noSeries'
  if (code.includes('threw') || code.includes('stale') || code.includes('unavailable') || code.includes('missing')) return 'readFailed'
  if (code.includes('closed')) return 'closed'
  if (code.includes('disabled')) return 'disabled'
  return 'unknown'
}

export function reasonTextOf(code: string | undefined, language: ConditionSentenceLanguage): string {
  return textOf(language, `pages.roosterAnalysis.reason.${reasonFamilyOf(code)}`, '')
}

export function reasonTextOfState(state: string, language: ConditionSentenceLanguage): string {
  if (state === 'missing') return textOf(language, 'pages.roosterAnalysis.reason.readFailed', '')
  if (state === 'empty') return textOf(language, 'pages.roosterAnalysis.reason.empty', '')
  if (state === 'closed') return textOf(language, 'pages.roosterAnalysis.reason.closed', '')
  if (state === 'disabled') return textOf(language, 'pages.roosterAnalysis.reason.disabled', '')
  return textOf(language, 'pages.roosterAnalysis.reason.unknown', '')
}

export function cardKeyOf(domain: string, item: Readonly<{ metric: string; subject: string }>): EvidenceCardKey | null {
  if (domain === 'funding') return 'derivatives'
  if (domain === 'capital') return 'funds'
  if (domain === 'sentiment') return 'sentiment'
  if (domain === 'cross-asset') return 'other'
  if (domain === 'macro') {
    if (item.subject === 'usd-index' || item.metric.startsWith('dollar-index-')) return 'usd'
    if (item.subject === 'gold' || item.metric.startsWith('gold-')) return 'gold'
    if (item.subject === 'ndx' || item.subject === 'nasdaq' || item.subject === 'qqq' || item.metric.startsWith('ndx-')) return 'ndx'
    return 'rates'
  }
  if (domain === 'calendar') return null
  return 'other'
}

export const CARD_DOMAIN: Readonly<Record<EvidenceCardKey, string>> = {
  rates: 'macro', usd: 'macro', gold: 'macro', ndx: 'macro',
  derivatives: 'funding', funds: 'capital', sentiment: 'sentiment', other: 'cross-asset'
}
