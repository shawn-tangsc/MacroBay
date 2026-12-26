/**
 * 酉鸡冻结读数块：依据 7 张读数卡（利率/美元/黄金/纳指/资金费率/资金面/情绪）+ 独立日程域
 * 与全量事实来源索引（`readingRefs` → factRef 解析用）。行为与从 dailyStrategyDerivation 抽出前一致。
 */
import type { AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'

import type {
  ReadingCardKey,
  ReadingFactGroup,
  ReadingFactSource,
  ReadingsBlock
} from '../contracts/verdictRecord'
import { READING_CARD_KEYS } from '../contracts/verdictRecord'

export const CALENDAR_CARD_METRICS = new Set(['scheduled-at', 'scheduled-date', 'event-name', 'importance'])
/** 日历域的全部事实型指标（卡片只画前四个；其余进来源索引，不丢）。 */
const CALENDAR_FACT_METRICS = new Set([
  'scheduled-at', 'scheduled-date', 'event-name', 'importance', 'lifecycle-state', 'official-release-date',
  'actual', 'previous', 'consensus', 'surprise',
  'reader-entered-actual', 'reader-entered-consensus', 'reader-entered-surprise'
])
/** 纳指事实的 subject（真指数 USTEC / 代币化代理 QQQUSDT，与跨资产投影同一词）。 */
const NASDAQ_INDEX_SUBJECTS = new Set(['USTEC', 'QQQUSDT'])
const READING_CARD_SOURCE_DOMAIN: Readonly<Record<ReadingCardKey, string>> = Object.freeze({
  rates: 'macro', usd: 'macro', gold: 'macro', nasdaq: 'cross-asset',
  funding: 'funding', capital: 'capital', sentiment: 'sentiment', calendar: 'macro'
})

/** 事实归属的依据读数卡（7 张卡 + 日程；跨资产里的 BTC/ETH/关键位等不进依据卡，只进来源索引）。 */
function readingGroupOfFact(fact: Pick<AgentFact, 'domain' | 'subject' | 'metric'>): ReadingFactGroup {
  if (fact.domain === 'macro') {
    if (fact.subject === 'us-treasury' || fact.metric.startsWith('us-') || fact.metric.startsWith('policy-')) return 'rates'
    if (fact.subject === 'usd-index' || fact.metric.startsWith('dollar-index-')) return 'usd'
    if (fact.subject === 'gold' || fact.metric.startsWith('gold-')) return 'gold'
    if (CALENDAR_FACT_METRICS.has(fact.metric)) return 'calendar'
    return 'other'
  }
  if (fact.domain === 'cross-asset') return NASDAQ_INDEX_SUBJECTS.has(fact.subject) ? 'nasdaq' : 'cross-asset'
  if (fact.domain === 'funding' || fact.domain === 'capital' || fact.domain === 'sentiment') return fact.domain
  return 'other'
}

/** 原主能力 id（来源归属；读者面名称由展示层按 owner / group 词表翻）。 */
function readingOwnerOfFact(fact: Pick<AgentFact, 'domain' | 'sourceId'>, group: ReadingFactGroup): string {
  if (fact.sourceId === 'market-open-verdicts') return 'market-open'
  switch (group) {
    case 'rates': return 'macro-research'
    case 'usd': case 'gold': case 'nasdaq': case 'cross-asset': return 'market-watch'
    case 'calendar': return 'event-watch'
    case 'funding': return 'derivatives'
    case 'capital': return 'funds-ledger'
    case 'sentiment': return 'sentiment'
    default: return fact.domain === 'macro' ? 'macro-research' : 'market-open'
  }
}

export function readingsBlockOf(snapshot: Readonly<{
  asOf: string
  facts: readonly AgentFact[]
  missingDomains?: readonly string[]
  caveats?: readonly string[]
}>): ReadingsBlock {
  const facts = snapshot.facts.filter((fact) => fact.domain !== 'meta')
  const missing = new Set(snapshot.missingDomains ?? [])
  const caveats = snapshot.caveats ?? []
  const calendarUnavailable = caveats.some((code) => code.includes('calendar')
    && (code.includes('unavailable') || code.includes('not-wired')))
  const factsIndex: ReadingFactSource[] = facts.map((fact) => {
    const group = readingGroupOfFact(fact)
    return {
      factRef: fact.factId,
      group,
      metric: fact.metric,
      subject: fact.subject,
      owner: readingOwnerOfFact(fact, group),
      sourceId: fact.sourceId,
      ...(typeof fact.sourceLabel === 'string' && fact.sourceLabel !== '' ? { sourceLabel: fact.sourceLabel } : {}),
      ...(fact.observedAt === null || fact.observedAt === undefined ? {} : { observedAt: fact.observedAt })
    }
  })
  return {
    schemaVersion: 1,
    asOf: snapshot.asOf,
    domains: READING_CARD_KEYS.map((domain) => {
      const items = facts.filter((fact) => {
        if (readingGroupOfFact(fact) !== domain) return false
        return domain !== 'calendar' || CALENDAR_CARD_METRICS.has(fact.metric)
      })
      const state = domain === 'calendar'
        ? items.length > 0 ? 'available' as const : calendarUnavailable ? 'missing' as const : 'empty' as const
        : items.length > 0 ? 'available' as const
          : missing.has(READING_CARD_SOURCE_DOMAIN[domain]) ? 'missing' as const : 'empty' as const
      return {
        domain,
        state,
        items: items.map((fact) => ({
          metric: fact.metric,
          subject: fact.subject,
          value: fact.value,
          ...(fact.unit === null || fact.unit === undefined ? {} : { unit: fact.unit }),
          ...(fact.observedAt === null || fact.observedAt === undefined ? {} : { observedAt: fact.observedAt }),
          sourceId: fact.sourceId,
          sourceLabel: fact.sourceLabel,
          factRef: fact.factId
        }))
      }
    }),
    facts: factsIndex
  }
}
