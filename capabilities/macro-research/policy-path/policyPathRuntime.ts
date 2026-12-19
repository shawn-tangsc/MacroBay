import type { JobRuntime } from '@platform/jobs'

import { createMacroEconomicCalendarQueryService, type MacroCalendarRepository } from '@capabilities/event-watch'
import { createPolicyPathFactStore, type PolicyPathFactStore } from './policyPathFactStore'
import { createPolicyPathObservationStore, type PolicyPathObservationStore } from './policyPathObservationStore'
import { createPolicyPathMarketLinkStore, type PolicyPathMarketLinkStore } from './policyPathMarketLinkStore'
import type { PolicyPathSep } from '../contracts/policyPath'
import { createPolicyPathMarketSource, type PolicyPathMarketResponse } from './policyPathMarketSource'
import { parsePolicyPathSep } from './policyPathSepParser'
import { MACRO_RESEARCH_PRODUCT_ID, POLICY_PATH_JOB_ID } from '../contracts/macroResearchIdentity'

/**
 * Collects one meeting's implied odds and appends them to the series.
 *
 * Discovery comes first: the venue identifies a meeting by an event slug that carries a timestamp
 * (`fed-decision-in-december-20260729232808632`), so the slug cannot be derived from the date. The
 * event is found by month and then matched on its settlement date, which is the meeting's own day.
 */
export const policyPathRuntimePolicy = {
  sourceId: 'policy-path-market',
  jobId: POLICY_PATH_JOB_ID,
  productId: MACRO_RESEARCH_PRODUCT_ID,
  /** Ten minutes: the measured median gap between two prints is ten minutes. */
  intervalMs: 10 * 60_000,
  searchQuery: 'fed decision',
  titlePrefix: 'Fed Decision in ',
  /** The venue settles the day after the decision at 23:59 ET; allow a day of slack either side. */
  settlementSlackDays: 2,
  /**
   * **所有已开市的单会议决议盘都采**（用户 2026-12-11「同时有多少盘口」）。
   *
   * 盘口上每场会议是独立市场，下一场在这一场结束前就已经在交易，真实同时在市的常常不止两场
   * （2026-12-11 实测：1/3/4/6 月四场同时开着，共 20 桶）。这里按 14 个月的会议表逐场探测，
   * 开市的都采、各记各的 `meeting_date`；没开市的跳过，不报错也不造数。
   *
   * 上限 8 场：一个滚动年度的会议数，再往前就超出了这张表能回答的范围。
   * **不采**跨会组合盘（如 Oct–Jan 那种）与反对票数盘——它们不是「这一场会议的决议定价」，
   * 混进来会让「本场期望」这条曲线读错对象。
   */
  meetingsTracked: 8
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
  repository: Pick<MacroCalendarRepository, 'listEffectiveMonthAsOf' | 'getEffectiveEventAsOf'> & Partial<Pick<{ policyObservations: PolicyPathObservationStore; policyFacts: PolicyPathFactStore; policyMarketLinks: PolicyPathMarketLinkStore }, 'policyObservations' | 'policyFacts' | 'policyMarketLinks'>>
  policyFacts?: PolicyPathFactStore
  policyObservations?: PolicyPathObservationStore
  policyMarketLinks?: PolicyPathMarketLinkStore
  fetch: FetchLike
  isEnabled: () => Promise<boolean>
  /** Why a SEP read ended as it did: the run record is the only place a silent parse failure shows. */
  noteSep?: (input: { meetingDate: string; outcome: 'stored' | 'fetch-failed' | 'parse-empty' }) => void
  now?: () => string
}): PolicyPathRuntime {
  const policyFacts = deps.policyFacts ?? deps.repository.policyFacts
  const policyObservations = deps.policyObservations ?? deps.repository.policyObservations
  const policyMarketLinks = deps.policyMarketLinks ?? deps.repository.policyMarketLinks
  if (policyFacts === undefined || policyObservations === undefined || policyMarketLinks === undefined) {
    throw new Error('policy-path-stores-unbound')
  }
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
      // 已经发现过市场就直接用存下来的标识，只有它取不到读数时才重搜一次：
      // 每拍对每场都做一次检索，八场就是八次白请求；而市场改标识时这一次重搜能自愈。
      const stored = policyMarketLinks!.read(meetingDate)?.slug
      let slug = stored
      let observation = slug === undefined ? undefined : await source.fetchMeeting({ slug, at })
      if (observation === undefined) {
        const discovered = await discoverSlug(deps.fetch, meetingDate)
        if (discovered === undefined) {
          if (slug !== undefined) failure = 'no-reading'
          continue
        }
        slug = discovered
        observation = await source.fetchMeeting({ slug, at })
        if (observation === undefined) { failure = 'no-reading'; continue }
      }
      // 走到这里 slug 一定有值（上面两条路径要么赋值、要么 continue），类型收窄写出来备读。
      if (slug === undefined) continue
      // The venue page the odds come from: stored so the number can be opened, not trusted.
      policyMarketLinks!.record({ meetingDate, slug, detectedAt: at })
      policyObservations!.append(meetingDate, observation)
      recorded.push({ meetingDate, at })
    }
    if (recorded.length === 0) return { state: 'skipped', reason: failure }
    // The projection materials belong to the most recent meeting that published them, not to the
    // next meeting: between meetings the published table is the September one, and reading it off
    // the next meeting's row would leave the card empty until that meeting happens.
    const publishedSepMeeting = policyFacts!.listProjectionMeetings(at, 1)[0]
    if (publishedSepMeeting) {
      const facts = policyFacts!.read(publishedSepMeeting)
      if (facts?.sep?.asOf !== publishedSepMeeting) {
        const { projection, outcome } = await readSep(deps.fetch, publishedSepMeeting)
        if (projection) policyFacts!.recordSep({ meetingDate: publishedSepMeeting, sep: projection })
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
