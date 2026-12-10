import type { JobRuntime } from '@platform/jobs'

import { createMacroEconomicCalendarQueryService } from '../macro-calendar/macroEconomicCalendarQueryService'
import type { MacroCalendarRepository } from '../macro-calendar/macroCalendarRepository'
import type { PolicyPathSep } from '../../../contracts/policyPath'
import { createPolicyPathMarketSource, type PolicyPathMarketResponse } from './policyPathMarketSource'
import { parsePolicyPathSep } from './policyPathSepParser'

/**
 * Collects one meeting's implied odds and appends them to the series.
 *
 * Discovery comes first: the venue identifies a meeting by an event slug that carries a timestamp
 * (`fed-decision-in-december-20260729232808632`), so the slug cannot be derived from the date. The
 * event is found by month and then matched on its settlement date, which is the meeting's own day.
 */
export const policyPathRuntimePolicy = {
  sourceId: 'policy-path-market',
  jobId: 'market-intelligence.collect-policy-path',
  productId: 'market-intelligence',
  /** Ten minutes: the measured median gap between two prints is ten minutes. */
  intervalMs: 10 * 60_000,
  searchQuery: 'fed decision',
  titlePrefix: 'Fed Decision in ',
  /** The venue settles the day after the decision at 23:59 ET; allow a day of slack either side. */
  settlementSlackDays: 2,
  /**
   * **跟两场，不是一场**（用户 2026-12-10「其实同时会有这一期的盘口和下一期的盘口」）：盘口上每场
   * 会议是独立市场，下一场在这一场结束前就已经在交易。只跟「当前那一场」，换会那一刻才发现新市场，
   * 序列就看起来「清零」；跟两场，下一场在被升为当前之前已经积累了读数，接缝两侧都有点。
   */
  meetingsTracked: 2
} as const

export type PolicyPathRunResult =
  | Readonly<{ state: 'disabled' }>
  | Readonly<{ state: 'skipped'; reason: 'no-meeting' | 'no-event' | 'no-reading' }>
  /** 这一拍真正写进去了哪几场（一场也可能：另一场的盘口还没开市）。 */
  | Readonly<{ state: 'recorded'; meetings: readonly Readonly<{ meetingDate: string; at: string }>[] }>

export type PolicyPathRuntime = Readonly<{
  run: (atMs?: number) => Promise<PolicyPathRunResult>
  /** Arm or drop the schedule to match the switch; the handler itself also re-checks. */
  sync: () => Promise<void>
  start: () => void
}>

type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>

export function createPolicyPathRuntime(deps: {
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule'>
  repository: Pick<MacroCalendarRepository, 'policyObservations' | 'policyFacts' | 'policyMarketLinks' | 'listEffectiveMonthAsOf' | 'getEffectiveEventAsOf'>
  fetch: FetchLike
  isEnabled: () => Promise<boolean>
  /** Why a SEP read ended as it did: the run record is the only place a silent parse failure shows. */
  noteSep?: (input: { meetingDate: string; outcome: 'stored' | 'fetch-failed' | 'parse-empty' }) => void
  now?: () => string
}): PolicyPathRuntime {
  const now = deps.now ?? (() => new Date().toISOString())
  const source = createPolicyPathMarketSource({ request: (url) => requestJson(deps.fetch, url) })
  const calendar = createMacroEconomicCalendarQueryService({ repository: deps.repository })

  async function run(atMs?: number): Promise<PolicyPathRunResult> {
    if (!(await enabled())) return { state: 'disabled' }
    const at = atMs === undefined ? now() : new Date(atMs).toISOString()
    const upcoming = calendar.upcomingFomcMeetings({ asOf: at, limit: policyPathRuntimePolicy.meetingsTracked })
    if (upcoming.state !== 'available' || upcoming.meetings.length === 0) return { state: 'skipped', reason: 'no-meeting' }
    const recorded: Array<{ meetingDate: string; at: string }> = []
    // 一场盘口还没开市只是「这一场没有」，不是整拍失败：另一场照采，也不替缺席那场造读数。
    let failure: 'no-event' | 'no-reading' = 'no-event'
    for (const upcomingMeeting of upcoming.meetings) {
      const meetingDate = upcomingMeeting.scheduledDate
      const slug = await discoverSlug(deps.fetch, meetingDate)
      if (!slug) continue
      // The venue page the odds come from: stored so the number can be opened, not trusted.
      deps.repository.policyMarketLinks.record({ meetingDate, slug, detectedAt: at })
      const observation = await source.fetchMeeting({ slug, at })
      if (!observation) { failure = 'no-reading'; continue }
      deps.repository.policyObservations.append(meetingDate, observation)
      recorded.push({ meetingDate, at })
    }
    if (recorded.length === 0) return { state: 'skipped', reason: failure }
    // The projection materials belong to the most recent meeting that published them, not to the
    // next meeting: between meetings the published table is the September one, and reading it off
    // the next meeting's row would leave the card empty until that meeting happens.
    const publishedSepMeeting = deps.repository.policyFacts.listProjectionMeetings(at, 1)[0]
    if (publishedSepMeeting) {
      const facts = deps.repository.policyFacts.read(publishedSepMeeting)
      if (facts?.sep?.asOf !== publishedSepMeeting) {
        const { projection, outcome } = await readSep(deps.fetch, publishedSepMeeting)
        if (projection) deps.repository.policyFacts.recordSep({ meetingDate: publishedSepMeeting, sep: projection })
        deps.noteSep?.({ meetingDate: publishedSepMeeting, outcome: projection ? 'stored' : outcome })
      }
    }
    return { state: 'recorded', meetings: recorded }
  }

  /** A profile store that cannot answer is treated as "off", not as a broken job. */
  async function enabled(): Promise<boolean> {
    try {
      return await deps.isEnabled()
    } catch {
      return false
    }
  }

  async function sync(): Promise<void> {
    const on = await enabled()
    if (!on) {
      deps.jobRuntime.removeSchedule?.(policyPathRuntimePolicy.jobId)
      return
    }
    deps.jobRuntime.setSchedule({
        id: policyPathRuntimePolicy.jobId,
        owner: 'product',
        productId: policyPathRuntimePolicy.productId,
        handlerId: policyPathRuntimePolicy.jobId,
        title: 'Collect the policy path odds',
        audience: 'user' as const,
        trigger: { kind: 'interval', intervalMs: policyPathRuntimePolicy.intervalMs, anchor: 'lastComplete' },
      payload: {}
    } as never)
  }

  return Object.freeze({
    run,
    sync,
    start() {
      deps.jobRuntime.registerHandler(policyPathRuntimePolicy.jobId, async () => { await run() })
      void sync()
    }
  })
}

/** The venue answers a search with events; the one whose month and settlement match wins. */
async function discoverSlug(fetchImpl: FetchLike, meetingDate: string): Promise<string | undefined> {
  const response = await fetchImpl(`https://gamma-api.polymarket.com/public-search?q=${encodeURIComponent(policyPathRuntimePolicy.searchQuery)}&limit_per_type=20`)
  if (!response.ok) return undefined
  const body = await response.text().catch(() => '')
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return undefined
  }
  const events = (parsed as { events?: unknown })?.events
  if (!Array.isArray(events)) return undefined
  const month = monthName(meetingDate)
  const candidates = events.flatMap((event) => {
    const row = event as { title?: unknown; slug?: unknown; endDate?: unknown }
    if (typeof row.title !== 'string' || typeof row.slug !== 'string' || typeof row.endDate !== 'string') return []
    if (!row.title.startsWith(policyPathRuntimePolicy.titlePrefix)) return []
    const endDay = Date.parse(row.endDate)
    if (!Number.isFinite(endDay)) return []
    const distance = Math.abs(endDay - Date.parse(`${meetingDate}T23:59:00.000Z`)) / 86_400_000
    if (distance > policyPathRuntimePolicy.settlementSlackDays) return []
    return [{ slug: row.slug, distance, matchesMonth: row.title.includes(month) }]
  })
  candidates.sort((left, right) => Number(right.matchesMonth) - Number(left.matchesMonth) || left.distance - right.distance)
  return candidates[0]?.slug
}

async function readSep(fetchImpl: FetchLike, meetingDate: string): Promise<{ projection?: PolicyPathSep; outcome: 'stored' | 'fetch-failed' | 'parse-empty' }> {
  const sourceUrl = `https://www.federalreserve.gov/monetarypolicy/fomcprojtabl${meetingDate.replaceAll('-', '')}.htm`
  try {
    const response = await fetchImpl(sourceUrl)
    if (!response.ok) return { outcome: 'fetch-failed' }
    const projection = parsePolicyPathSep({ body: await response.text(), sourceUrl })
    return projection ? { projection, outcome: 'stored' } : { outcome: 'parse-empty' }
  } catch {
    return { outcome: 'fetch-failed' }
  }
}

function monthName(date: string): string {
  const parsed = Date.parse(`${date}T00:00:00.000Z`)
  if (!Number.isFinite(parsed)) return ''
  return new Date(parsed).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })
}

async function requestJson(fetchImpl: FetchLike, url: string): Promise<PolicyPathMarketResponse> {
  try {
    const response = await fetchImpl(url)
    return { ok: response.ok, status: response.status, body: await response.text() }
  } catch {
    return { ok: false, status: 0, body: '' }
  }
}
