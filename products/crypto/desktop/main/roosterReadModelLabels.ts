/**
 * 酉鸡 · 产品读模型的读者标签与来源名。
 */
import type { ConditionSentenceLanguage } from '@capabilities/market-open/browser'
import { formatProductText, resolveProductTextKey } from '../shared/i18n/productTextTable'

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
  const group = groupKey === 'calendar'
    ? readingsDomainLabel('calendar', language)
    : groupKey === 'cross-asset'
      ? readingsDomainLabel('cross-asset', language)
      : textOf(language, `pages.roosterAnalysis.more.evidence.cards.${groupKey}`, groupKey)
  const head = [owner, group].filter((part) => part !== '').join(' · ')
  if (fact.observedAt === undefined) {
    return formatProductText(textOf(language, 'pages.roosterAnalysis.common.sourceNoTime', '{owner}'), { owner: head })
  }
  const parsed = Date.parse(fact.observedAt)
  let time = ''
  if (Number.isFinite(parsed)) {
    try {
      time = new Intl.DateTimeFormat(language, { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(parsed))
    } catch {
      time = ''
    }
  }
  return time === ''
    ? formatProductText(textOf(language, 'pages.roosterAnalysis.common.sourceNoTime', '{owner}'), { owner: head })
    : formatProductText(textOf(language, 'pages.roosterAnalysis.common.sourceAt', '{owner} · 截至 {time}'), { owner: head, time })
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
  return textOf(language, `pages.intelligence.portal.analysisWorkspace.readableNames.domain.${domain}`, domain)
}

export function readingsMetricLabel(metric: string, language: ConditionSentenceLanguage): string {
  return textOf(language, `pages.intelligence.portal.analysisWorkspace.readableNames.metric.${metric}`, metric)
}

export function readingsSubjectLabel(subject: string, language: ConditionSentenceLanguage): string {
  return textOf(language, `pages.intelligence.portal.analysisWorkspace.readableNames.subject.${subject}`, subject)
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
