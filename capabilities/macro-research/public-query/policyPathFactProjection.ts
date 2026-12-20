import {
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  MARKET_ANALYSIS_POLICY_PATH_CAVEATS,
  MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID
} from '@capabilities/briefing/browser'
import type { AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { MARKET_ANALYSIS_RUN_SOURCE_BUDGET } from '@platform/ai/analysis-run/run/runPolicy'
import { fact, mergeDomainObservation, observation, type MarketAnalysisDomainObservation } from '@capabilities/shared-contracts'
import type { PolicyPathContextRead, PolicyPathReading } from '../policy-path/policyPathQueryService'
import { MARKET_ANALYSIS_POLICY_PATH_METRICS } from '../contracts/analysisPolicyPathMetrics'

const METRICS = MARKET_ANALYSIS_POLICY_PATH_METRICS
const SOURCE_ID = MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID

/** The public pages a reader can open to check each class of policy fact. */
export const POLICY_PATH_SOURCE_URLS = Object.freeze({
  calendar: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm',
  pressReleases: 'https://www.federalreserve.gov/newsevents/pressreleases.htm',
  fredTargetUpper: 'https://fred.stlouisfed.org/series/DFEDTARU',
  fredTargetLower: 'https://fred.stlouisfed.org/series/DFEDTARL',
  polymarket: 'https://polymarket.com/'
} as const)

const ALLOWED_HOSTS = Object.freeze(['federalreserve.gov', 'fred.stlouisfed.org', 'polymarket.com'])

type PolicyFactDraft = Readonly<{
  metric: string
  subject: string
  value: string | number
  unit: string | null
  observedAt: string
  sourceUrl?: string
  suffix: string
}>

type Projection = Readonly<{
  asOf: string
  facts: AgentFact[]
  caveats: Set<string>
  observations: Partial<Record<'macro', MarketAnalysisDomainObservation>>
}>

/**
 * Projects the policy path into macro facts.
 *
 * Every value keeps the instant it describes: the odds carry the observation's `at`, the SEP carries
 * the publishing meeting, the range and vote carry the decision date, and the next meeting carries the
 * analysis boundary. That is what lets a conclusion say "市场定价 71%，截至 …" instead of an
 * unfalsifiable percentage, and it is why this projection runs before the snapshot is frozen.
 *
 * The set is capped on purpose. These facts are contextual — they explain a meeting, not an intraday
 * move — so they may not crowd out the domains that do. A reading that exceeds the fixed share is
 * truncated here, with a caveat, rather than silently dropped by the global budget later.
 */
export function projectPolicyPath(
  read: PolicyPathContextRead | undefined,
  asOf: string,
  facts: AgentFact[],
  caveats: Set<string>,
  observations: Partial<Record<'macro', MarketAnalysisDomainObservation>>
): void {
  if (!read || read.state === 'disabled') return
  const projection: Projection = { asOf, facts, caveats, observations }
  if (read.state === 'unavailable') {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathUnavailable)
    observations.macro = mergeDomainObservation(observations.macro,
      observation('unavailable', 'unavailable', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathUnavailable]))
    return
  }
  const reading = read.reading
  const drafts: PolicyFactDraft[] = []
  const add = (draft: PolicyFactDraft): void => { drafts.push(draft) }
  const probability = reading.probability
  const probabilityUrl = probability?.venue === 'polymarket' ? safeUrl(POLICY_PATH_SOURCE_URLS.polymarket, caveats) : undefined
  if (probability) {
    caveats.add(MARKET_ANALYSIS_POLICY_PATH_CAVEATS.oddsAreMarketPricing)
    const value = percent(probability.value)
    add({
      metric: METRICS.impliedProbability, subject: probability.outcome, value, unit: 'percent',
      observedAt: probability.asOf, sourceUrl: probabilityUrl ?? POLICY_PATH_SOURCE_URLS.polymarket,
      suffix: reading.meetingDate
    })
    if (probability.changeInPp24h === undefined) {
      caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathChange24hUnavailable)
    } else {
      add({
        metric: METRICS.probabilityChange24h, subject: probability.outcome, value: probability.changeInPp24h, unit: 'pp',
        observedAt: probability.asOf, sourceUrl: probabilityUrl ?? POLICY_PATH_SOURCE_URLS.polymarket,
        suffix: `${reading.meetingDate}-change-24h`
      })
    }
    /*
     * 整条分布挪了多少（bp，滚动 24 小时）。subject 是 `fomc` 而不是某一个桶：它是五桶的加权合成，
     * 不属于其中任何一桶——挂在胜出的那桶上会让人以为「这一个结果的赔率动了 8bp」。
     *
     * 缺席时**不写 0、不写一句「没动」**：那是「还没读到 24 小时前的分布」，与「分布没挪」是两件
     * 事，读者据前者知道该等，据后者会得到一个错误的事实。
     */
    if (probability.expectationChange24hBp !== undefined) {
      add({
        metric: METRICS.expectationChange24h, subject: 'fomc', value: probability.expectationChange24hBp, unit: 'bp',
        observedAt: probability.asOf, sourceUrl: probabilityUrl ?? POLICY_PATH_SOURCE_URLS.polymarket,
        suffix: `${reading.meetingDate}-expectation-change-24h`
      })
    }
  }
  add({
    metric: METRICS.nextMeetingDate, subject: 'fomc', value: reading.meetingDate, unit: null,
    observedAt: asOf, sourceUrl: POLICY_PATH_SOURCE_URLS.calendar, suffix: reading.meetingDate
  })
  const statementUrl = safeUrl(reading.lastDecision?.statementUrl, caveats)
  const decisionDate = decisionDateOf(reading, statementUrl, asOf)
  if (reading.targetRange) {
    // A statement-derived range links to the statement; a FRED fallback links to the series, even
    // when an unrelated decision row happens to carry a statement URL.
    const rangeUrl = reading.targetRange.source === 'fred'
      ? POLICY_PATH_SOURCE_URLS.fredTargetUpper
      : statementUrl ?? POLICY_PATH_SOURCE_URLS.fredTargetUpper
    add({
      metric: METRICS.targetRange, subject: 'fomc',
      value: `${reading.targetRange.lowerPercent.toFixed(2)}%-${reading.targetRange.upperPercent.toFixed(2)}%`,
      unit: null, observedAt: decisionDate, sourceUrl: rangeUrl,
      suffix: decisionDate.slice(0, 10)
    })
  } else {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathRangeUnavailable)
  }
  if (reading.sep) {
    caveats.add(MARKET_ANALYSIS_POLICY_PATH_CAVEATS.projectionsFromLatestSepMeeting)
    const sep = reading.sep
    const sepDate = `${sep.asOf.slice(0, 10)}T00:00:00.000Z`
    const sepUrl = safeUrl(sep.sourceUrl, caveats) ?? safeUrl(sepTableUrl(sep.asOf), caveats) ?? POLICY_PATH_SOURCE_URLS.calendar
    const median = sep.medianCurrentYear
    if (median !== undefined) {
      add({
        metric: METRICS.sepMedianCurrentYear, subject: 'fomc', value: median, unit: 'percent',
        observedAt: sepDate, sourceUrl: sepUrl ?? POLICY_PATH_SOURCE_URLS.calendar, suffix: sep.asOf
      })
    }
    const path = medianPathText(sep.medianPath)
    if (path) {
      add({
        metric: METRICS.sepMedianPath, subject: 'fomc', value: path, unit: null,
        observedAt: sepDate, sourceUrl: sepUrl ?? POLICY_PATH_SOURCE_URLS.calendar, suffix: `${sep.asOf}-path`
      })
    }
  } else {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathSepUnavailable)
  }
  if (reading.lastDecision?.vote) {
    const vote = reading.lastDecision.vote
    const dissents = (reading.lastDecision.dissents ?? []).map(dissent => `${dissent.name} 主张${preferenceText(dissent.preferred)}`)
    add({
      metric: METRICS.lastDecisionVote, subject: 'fomc',
      value: `${vote.for}-${vote.against}${dissents.length > 0 ? `（反对：${dissents.join('、')}）` : ''}`,
      unit: null, observedAt: decisionDate,
      sourceUrl: statementUrl ?? POLICY_PATH_SOURCE_URLS.pressReleases,
      suffix: decisionDate.slice(0, 10)
    })
  }
  const kept = withinBudget(drafts, caveats)
  let count = 0
  for (const draft of kept) {
    projection.facts.push(fact('macro', draft.subject, draft.metric, draft.value, draft.unit, SOURCE_ID,
      draft.observedAt, projection.asOf, 'comparable', draft.suffix, {
        identityFromEventOnly: true,
        ...(draft.sourceUrl ? { sourceUrl: draft.sourceUrl } : {})
      }))
    count += 1
  }
  if (count === 0) {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathUnavailable)
    observations.macro = mergeDomainObservation(observations.macro,
      observation('unavailable', 'unavailable', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathUnavailable]))
    return
  }
  const domainCaveats = [...caveats].filter(caveat => caveat.startsWith('policy-') || caveat === 'odds-are-market-pricing' || caveat === 'projections-from-latest-sep-meeting')
  observations.macro = mergeDomainObservation(observations.macro,
    observation('available', 'fresh', count, 0, domainCaveats))
}

/** The fixed share: at most eight facts and 900 characters of prompt text. */
function withinBudget(drafts: readonly PolicyFactDraft[], caveats: Set<string>): readonly PolicyFactDraft[] {
  const byCount = drafts.slice(0, MARKET_ANALYSIS_RUN_SOURCE_BUDGET.policyPath.maximumFacts)
  const kept: PolicyFactDraft[] = []
  let characters = 0
  for (const draft of byCount) {
    const cost = JSON.stringify({ metric: draft.metric, value: draft.value, unit: draft.unit, observedAt: draft.observedAt }).length
    if (kept.length > 0 && characters + cost > MARKET_ANALYSIS_RUN_SOURCE_BUDGET.policyPath.maximumPromptCharacters) break
    kept.push(draft)
    characters += cost
  }
  if (kept.length < drafts.length) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathTruncated)
  return kept
}

/**
 * The panel prints the odds as a whole percent (`71%`), so the fact carries the same whole percent.
 * A fact that said `70.6%` would make a reader's quote of the card fail the citation check for a
 * difference the reader cannot see.
 */
function percent(value: number): number {
  return Math.round(value * 100)
}

/** The official table URL is derived from the publishing meeting when the stored link is unusable. */
function sepTableUrl(asOf: string): string | undefined {
  const day = asOf.slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(day)
    ? `https://www.federalreserve.gov/monetarypolicy/fomcprojtabl${day.replaceAll('-', '')}.htm`
    : undefined
}

function decisionDateOf(reading: PolicyPathReading, statementUrl: string | undefined, asOf: string): string {
  // Only a URL that passed the host check may date the decision; an arbitrary string that happens
  // to contain `monetaryYYYYMMDDa.htm` is not evidence.
  const match = statementUrl ? /monetary(\d{4})(\d{2})(\d{2})a\.htm/.exec(statementUrl) : null
  return match ? `${match[1]}-${match[2]}-${match[3]}T00:00:00.000Z` : reading.probability?.asOf ?? asOf
}

function medianPathText(path: Readonly<Record<string, number>> | undefined): string | undefined {
  if (!path) return undefined
  const parts = Object.keys(path).sort()
    .filter(key => /^y\d{4}$/.test(key) && typeof path[key] === 'number')
    .map(key => `${key.slice(1)} 年 ${path[key]!.toFixed(1)}%`)
  if (typeof path.longerRun === 'number') parts.push(`长期 ${path.longerRun.toFixed(1)}%`)
  return parts.length > 0 ? parts.join('；') : undefined
}

function preferenceText(preferred: 'raise' | 'lower' | 'maintain'): string {
  if (preferred === 'raise') return '加息'
  return preferred === 'lower' ? '降息' : '维持'
}

function safeUrl(candidate: string | undefined, caveats: Set<string>): string | undefined {
  if (!candidate) return undefined
  try {
    const url = new URL(candidate)
    if (url.protocol !== 'https:' || !ALLOWED_HOSTS.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))) {
      throw new Error('host')
    }
    return candidate
  } catch {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathSourceUrlInvalid)
    return undefined
  }
}
