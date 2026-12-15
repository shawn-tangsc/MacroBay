import { describe, expect, it, vi } from 'vitest'

import { createPolicyPathRuntime } from './policyPathRuntime'
import type { MacroCalendarRevision } from '../macro-calendar/macroCalendarContracts'

const meeting = (scheduledDate: string): MacroCalendarRevision => ({
  revisionId: `r-${scheduledDate}`, eventKey: `US.FOMC.${scheduledDate}`, releaseGroupKey: `US.FOMC.${scheduledDate}`,
  eventFamily: 'fomc', eventNameKey: 'fomc', countryCode: 'US', importance: 'high', periodKey: scheduledDate,
  lifecycleState: 'scheduled', revisionKind: 'schedule', scheduledDate, detectedAt: '2026-10-01T00:00:00.000Z',
  recordedAt: '2026-10-01T00:00:00.000Z', providerId: 'macro-calendar-fed', descriptorId: 'macro-calendar-fed-schedule',
  sourceUrl: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm', evidenceHash: 'a'.repeat(64),
  evidenceRefs: [], snapshotHash: 'b'.repeat(64), parserVersion: 'fed-fomc-schedule-v3', caveats: []
})

const search = JSON.stringify({ events: [{ title: 'Fed Decision in December?', slug: 'fed-decision-in-december', endDate: '2026-12-10T04:59:00Z' }] })
const event = JSON.stringify([{ markets: [
  { groupItemTitle: '25 bps increase', outcomePrices: '["0.765","0.235"]', bestBid: 0.76, bestAsk: 0.77 },
  { groupItemTitle: 'No change', outcomePrices: '["0.215","0.785"]', bestBid: 0.21, bestAsk: 0.22 },
  { groupItemTitle: '50+ bps increase', outcomePrices: '["0.0195","0.9805"]', bestBid: 0.02, bestAsk: 0.02 },
  { groupItemTitle: '25 bps decrease', outcomePrices: '["0.0045","0.9955"]', bestBid: 0, bestAsk: 0.01 },
  { groupItemTitle: '50+ bps decrease', outcomePrices: '["0.0025","0.9975"]', bestBid: 0, bestAsk: 0 }
] }])

const runtimeWith = (input: { enabled?: boolean; scheduled?: string; facts?: { hasProjectionMaterials: boolean; sep?: { asOf: string } }; fetch?: (url: string) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }> }) => {
  const appended: Array<{ meetingDate: string; at: string }> = []
  const sepWrites: Array<{ meetingDate: string }> = []
  const runtime = createPolicyPathRuntime({
    jobRuntime: { registerHandler: vi.fn(), setSchedule: vi.fn(), removeSchedule: vi.fn() },
    repository: {
      listEffectiveMonthAsOf: () => input.scheduled ? [meeting(input.scheduled)] : [],
      policyObservations: { append: (meetingDate: string, observation: { at: string }) => { appended.push({ meetingDate, at: observation.at }) } },
      policyMarketLinks: { record: () => undefined, read: () => undefined },
        policyFacts: {
        read: () => input.facts,
        recordSep: (value: { meetingDate: string }) => { sepWrites.push(value) },
        // The published table is the newest projection meeting at or before today.
        listProjectionMeetings: () => (input.facts?.hasProjectionMaterials ? ['2026-09-16'] : [])
      }
    } as never,
    fetch: input.fetch ?? (async (url: string) => ({ ok: true, status: 200, text: async () => url.includes('public-search') ? search : event })),
    isEnabled: async () => input.enabled ?? true,
    now: () => '2026-11-25T13:10:00.000Z'
  })
  return { runtime, appended, sepWrites }
}

describe('policy path runtime', () => {
  it('discovers the event by month and records one observation', async () => {
    const { runtime, appended } = runtimeWith({ scheduled: '2026-12-09' })
    await expect(runtime.run()).resolves.toEqual({ state: 'recorded', meetings: [{ meetingDate: '2026-12-09', at: '2026-11-25T13:10:00.000Z' }] })
    expect(appended).toEqual([{ meetingDate: '2026-12-09', at: '2026-11-25T13:10:00.000Z' }])
  })

  it('does nothing while the source is switched off', async () => {
    const { runtime, appended } = runtimeWith({ enabled: false, scheduled: '2026-12-09' })
    await expect(runtime.run()).resolves.toEqual({ state: 'disabled' })
    expect(appended).toEqual([])
  })

  it('skips without a meeting, without an event and without a full distribution', async () => {
    await expect(runtimeWith({ scheduled: undefined }).runtime.run()).resolves.toEqual({ state: 'skipped', reason: 'no-meeting' })
    await expect(runtimeWith({ scheduled: '2026-12-09', fetch: async () => ({ ok: true, status: 200, text: async () => '{"events":[]}' }) }).runtime.run())
      .resolves.toEqual({ state: 'skipped', reason: 'no-event' })
    await expect(runtimeWith({ scheduled: '2026-12-09', fetch: async (url) => ({ ok: true, status: 200, text: async () => url.includes('public-search') ? search : '[]' }) }).runtime.run())
      .resolves.toEqual({ state: 'skipped', reason: 'no-reading' })
  })

  it('registers exactly one schedule and no startup duplicate', async () => {
    const { runtime } = runtimeWith({ scheduled: '2026-12-09' })
    const jobRuntime = { registerHandler: vi.fn(), setSchedule: vi.fn(), removeSchedule: vi.fn() }
    const scoped = createPolicyPathRuntime({
      jobRuntime,
      repository: { listEffectiveMonthAsOf: () => [], policyObservations: { append: vi.fn() }, policyMarketLinks: { record: () => undefined, read: () => undefined },
        policyFacts: { read: () => undefined, recordSep: vi.fn(), listProjectionMeetings: () => [] } } as never,
      fetch: async () => ({ ok: false, status: 0, text: async () => '' }),
      isEnabled: async () => true
    })
    scoped.start()
    // The schedule is armed from the switch, so it lands one microtask after start().
    await vi.waitFor(() => expect(jobRuntime.setSchedule).toHaveBeenCalledTimes(1))
    expect(jobRuntime.registerHandler).toHaveBeenCalledTimes(1)
    expect(jobRuntime.removeSchedule).not.toHaveBeenCalled()
    void runtime
  })
})

describe('policy path runtime SEP collection', () => {
  const projection = `<table>
<tr><th>Variable</th><th>2026</th><th>2027</th><th>2028</th><th>2029</th><th>Longer run</th><th>2026</th><th>2027</th><th>2028</th><th>2029</th><th>Longer run</th><th>2026</th><th>2027</th><th>2028</th><th>2029</th><th>Longer run</th></tr>
<tr><td>Federal funds rate</td><td>4.1</td><td>4.1</td><td>3.9</td><td>3.6</td><td>3.2</td><td>4.1–4.4</td><td>3.6–4.4</td><td>3.1–4.1</td><td>3.1–3.6</td><td>3.0–3.6</td><td>3.9–4.4</td><td>3.1–4.4</td><td>3.1–4.1</td><td>2.9–3.9</td><td>2.9–3.9</td></tr>
<tr><td>June projection</td><td>3.8</td><td>3.6</td><td>3.4</td><td>—</td><td>3.1</td><td>3.6–4.1</td><td>3.1–3.9</td><td>3.1–3.6</td><td>—</td><td>3.0–3.5</td><td>3.4–4.4</td><td>2.9–4.4</td><td>2.9–3.9</td><td>—</td><td>2.9–3.9</td></tr>
</table>`

  it('reads the projections once for a meeting that publishes them', async () => {
    const sepWrites: Array<{ meetingDate: string; sep: { asOf: string } }> = []
    const runtime = createPolicyPathRuntime({
      jobRuntime: { registerHandler: vi.fn(), setSchedule: vi.fn(), removeSchedule: vi.fn() },
      repository: {
        listEffectiveMonthAsOf: () => [meeting('2026-12-09')],
        policyObservations: { append: vi.fn() },
        policyMarketLinks: { record: () => undefined, read: () => undefined },
        policyFacts: { read: () => ({ hasProjectionMaterials: true }), recordSep: (value: never) => { sepWrites.push(value) }, listProjectionMeetings: () => ['2026-09-16'] }
      } as never,
      fetch: async (url: string) => ({ ok: true, status: 200, text: async () => url.includes('fomcprojtabl') ? projection : url.includes('public-search') ? search : event }),
      isEnabled: async () => true,
      now: () => '2026-11-25T13:10:00.000Z'
    })
    await runtime.run()
    expect(sepWrites).toHaveLength(1)
    // The published table is September's, even though the next meeting is December's.
    expect(sepWrites[0]).toMatchObject({ meetingDate: '2026-09-16', sep: { asOf: '2026-09-16' } })
  })

  it('does not re-read projections it already has', async () => {
    const recordSep = vi.fn()
    const runtime = createPolicyPathRuntime({
      jobRuntime: { registerHandler: vi.fn(), setSchedule: vi.fn(), removeSchedule: vi.fn() },
      repository: {
        listEffectiveMonthAsOf: () => [meeting('2026-12-09')],
        policyObservations: { append: vi.fn() },
        policyMarketLinks: { record: () => undefined, read: () => undefined },
        policyFacts: { read: () => ({ hasProjectionMaterials: true, sep: { asOf: '2026-09-16' } }), recordSep, listProjectionMeetings: () => ['2026-09-16'] }
      } as never,
      fetch: async (url: string) => ({ ok: true, status: 200, text: async () => url.includes('public-search') ? search : event }),
      isEnabled: async () => true
    })
    await runtime.run()
    expect(recordSep).not.toHaveBeenCalled()
  })
})

/**
 * **两场会议并行跟**（用户 2026-12-10「其实同时会有这一期的盘口和下一期的盘口」）：
 * 盘口上每场会议是独立市场，下一场通常在这一场结束前就已经开市。只跟「当前那一场」的采集，
 * 会在换会那一刻才发现新市场，序列看起来「清零」——图上就是一张几乎空白的图。
 */
describe('policy path runtime tracks the next two meetings', () => {
  const searchBoth = JSON.stringify({
    events: [
      { title: 'Fed Decision in December?', slug: 'fed-decision-in-december', endDate: '2026-12-10T04:59:00Z' },
      { title: 'Fed Decision in January?', slug: 'fed-decision-in-january', endDate: '2027-01-28T04:59:00Z' },
      { title: 'Fed Decision in March?', slug: 'fed-decision-in-march', endDate: '2027-03-18T04:59:00Z' }
    ]
  })

  const runtimeTracking = (input: { scheduled: readonly string[]; search?: string; now?: string }) => {
    const appended: Array<{ meetingDate: string; at: string }> = []
    const links: Array<{ meetingDate: string; slug: string }> = []
    const runtime = createPolicyPathRuntime({
      jobRuntime: { registerHandler: vi.fn(), setSchedule: vi.fn(), removeSchedule: vi.fn() },
      repository: {
        listEffectiveMonthAsOf: () => input.scheduled.map(meeting),
        policyObservations: { append: (meetingDate: string, observation: { at: string }) => { appended.push({ meetingDate, at: observation.at }) } },
        policyMarketLinks: {
          record: (value: { meetingDate: string; slug: string }) => { links.push({ meetingDate: value.meetingDate, slug: value.slug }) },
          read: () => undefined
        },
        policyFacts: { read: () => undefined, recordSep: () => undefined, listProjectionMeetings: () => [] }
      } as never,
      fetch: async (url: string) => ({
        ok: true, status: 200,
        text: async () => url.includes('public-search') ? (input.search ?? searchBoth) : event
      }),
      isEnabled: async () => true,
      now: () => input.now ?? '2026-11-25T13:10:00.000Z'
    })
    return { runtime, appended, links }
  }

  it('records one observation for each meeting the venue already prices, at the same instant', async () => {
    const { runtime, appended, links } = runtimeTracking({ scheduled: ['2026-12-09', '2027-01-27'] })
    await expect(runtime.run()).resolves.toEqual({
      state: 'recorded',
      meetings: [
        { meetingDate: '2026-12-09', at: '2026-11-25T13:10:00.000Z' },
        { meetingDate: '2027-01-27', at: '2026-11-25T13:10:00.000Z' }
      ]
    })
    expect(appended.map((row) => row.meetingDate)).toEqual(['2026-12-09', '2027-01-27'])
    // 两条映射各自记在自己的会议日期上，不互相覆盖。
    expect(links).toEqual([
      { meetingDate: '2026-12-09', slug: 'fed-decision-in-december' },
      { meetingDate: '2027-01-27', slug: 'fed-decision-in-january' }
    ])
  })

  it('carries the next-meeting series through the rollover instead of starting it at zero', async () => {
    // 换会前一拍：两场都在采，1 月那条从 12-09 之前就开始了。
    const before = runtimeTracking({ scheduled: ['2026-12-09', '2027-01-27'], now: '2026-12-09T18:00:00.000Z' })
    await before.runtime.run()
    // 换会那一拍：12-09 开过，日历自然只给后两场；1 月由「下一场」升为「当前」。
    const after = runtimeTracking({ scheduled: ['2027-01-27', '2027-03-17'], now: '2026-12-10T04:00:00.000Z' })
    await after.runtime.run()
    expect(before.appended.map((row) => row.meetingDate)).toEqual(['2026-12-09', '2027-01-27'])
    expect(after.appended.map((row) => row.meetingDate)).toEqual(['2027-01-27', '2027-03-17'])
    // 接缝两侧同一场会议都有读数：不存在「零长度的接缝」。
    expect(before.appended.filter((row) => row.meetingDate === '2027-01-27')).toHaveLength(1)
    expect(after.appended.filter((row) => row.meetingDate === '2027-01-27')).toHaveLength(1)
  })

  it('records the meeting it can price and never invents the other one', async () => {
    const onlyDecember = JSON.stringify({
      events: [{ title: 'Fed Decision in December?', slug: 'fed-decision-in-december', endDate: '2026-12-10T04:59:00Z' }]
    })
    const { runtime, appended } = runtimeTracking({ scheduled: ['2026-12-09', '2027-01-27'], search: onlyDecember })
    await expect(runtime.run()).resolves.toEqual({
      state: 'recorded',
      meetings: [{ meetingDate: '2026-12-09', at: '2026-11-25T13:10:00.000Z' }]
    })
    expect(appended.map((row) => row.meetingDate)).toEqual(['2026-12-09'])
  })

  it('skips with no-event only when neither meeting has a market', async () => {
    const none = JSON.stringify({ events: [] })
    const { runtime, appended } = runtimeTracking({ scheduled: ['2026-12-09', '2027-01-27'], search: none })
    await expect(runtime.run()).resolves.toEqual({ state: 'skipped', reason: 'no-event' })
    expect(appended).toEqual([])
  })
})

/**
 * **所有已开市的单会议决议盘都采**（用户 2026-12-11「polymarket 同时有多少利率盘口」）：
 * 真实同时在市的常常不止两场——2026-12-11 实测四场开着、共 20 桶。这里判的是「同一拍能采几场、
 * 各自记在自己会议日期上、没开市的跳过、组合盘与反对票盘不混进来」。
 */
describe('policy path runtime tracks every listed meeting', () => {
  const four = ['2027-01-27', '2027-03-17', '2027-04-28', '2027-06-09']
  const eventOf = (month: string, slug: string, endDate: string) => ({ title: `Fed Decision in ${month}?`, slug, endDate })
  const searchFour = JSON.stringify({
    events: [
      eventOf('January', 'fed-decision-in-january', '2027-01-28T04:59:00Z'),
      eventOf('March', 'fed-decision-in-march', '2027-03-18T04:59:00Z'),
      eventOf('April', 'fed-decision-in-april', '2027-04-29T04:59:00Z'),
      eventOf('June', 'fed-decision-in-june', '2027-06-10T04:59:00Z'),
      // 跨会组合盘与反对票盘：不是「这一场的决议定价」，不许采。
      { title: 'Fed decisions in 2026', slug: 'fed-decisions-in-2026', endDate: '2027-01-28T04:59:00Z' },
      { title: 'How many dissents at the January 2027 FOMC?', slug: 'january-dissents', endDate: '2027-01-28T04:59:00Z' }
    ]
  })
  const runtimeAll = (input: { scheduled: readonly string[]; search?: string; now?: string; stored?: readonly string[] }) => {
    const appended: Array<{ meetingDate: string; at: string }> = []
    const links: Array<{ meetingDate: string; slug: string }> = []
    const runtime = createPolicyPathRuntime({
      jobRuntime: { registerHandler: vi.fn(), setSchedule: vi.fn(), removeSchedule: vi.fn() },
      repository: {
        listEffectiveMonthAsOf: () => input.scheduled.map(meeting),
        policyObservations: { append: (meetingDate: string, observation: { at: string }) => { appended.push({ meetingDate, at: observation.at }) } },
        policyMarketLinks: {
          record: (value: { meetingDate: string; slug: string }) => { links.push({ meetingDate: value.meetingDate, slug: value.slug }) },
          read: (meetingDate: string) => (input.stored ?? []).includes(meetingDate)
            ? { meetingDate, slug: `stored-${meetingDate}`, url: 'https://example.invalid', detectedAt: '2026-12-10T00:00:00.000Z' }
            : undefined
        },
        policyFacts: { read: () => undefined, recordSep: () => undefined, listProjectionMeetings: () => [] }
      } as never,
      fetch: async (url: string) => ({
        ok: true, status: 200,
        text: async () => url.includes('public-search') ? (input.search ?? searchFour) : event
      }),
      isEnabled: async () => true,
      now: () => input.now ?? '2026-11-25T13:10:00.000Z'
    })
    return { runtime, appended, links }
  }

  it('records every meeting whose market is open in the same tick, each on its own date', async () => {
    const { runtime, appended } = runtimeAll({ scheduled: four })
    await expect(runtime.run()).resolves.toEqual({
      state: 'recorded',
      meetings: four.map((meetingDate) => ({ meetingDate, at: '2026-11-25T13:10:00.000Z' }))
    })
    expect(appended.map((row) => row.meetingDate)).toEqual(four)
  })

  it('skips a meeting whose market is not listed yet, without inventing a reading', async () => {
    const onlyTwo = JSON.stringify({
      events: [
        eventOf('January', 'fed-decision-in-january', '2027-01-28T04:59:00Z'),
        eventOf('June', 'fed-decision-in-june', '2027-06-10T04:59:00Z')
      ]
    })
    const { runtime, appended } = runtimeAll({ scheduled: four, search: onlyTwo })
    const result = await runtime.run()
    expect(result.state).toBe('recorded')
    expect(appended.map((row) => row.meetingDate)).toEqual(['2027-01-27', '2027-06-09'])
  })

  it('never collects the cross-meeting combo or the dissent-count market', async () => {
    const { runtime, links } = runtimeAll({ scheduled: four })
    await runtime.run()
    const slugs = links.map((row) => row.slug)
    expect(slugs).not.toContain('fed-decisions-in-2026')
    expect(slugs).not.toContain('january-dissents')
    expect(slugs).toHaveLength(4)
  })

  it('keeps the other meetings going when the first one rolls over', async () => {
    const { runtime, appended } = runtimeAll({ scheduled: ['2027-03-17', '2027-04-28', '2027-06-09', '2027-07-28'], now: '2027-01-28T15:00:00.000Z' })
    await runtime.run()
    // 1 月开过：原下一场（3 月）自然升为当前，其余照采，没有哪一场被清零。
    expect(appended.map((row) => row.meetingDate)).toEqual(['2027-03-17', '2027-04-28', '2027-06-09'])
    void runtime
  })
})
