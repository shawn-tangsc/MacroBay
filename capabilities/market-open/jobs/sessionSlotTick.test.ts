import { expect, it, vi } from 'vitest'

import { marketOpenSchedulePolicy } from './sessionSlotSchedule'
import { analysisSlotTickPolicy, createAnalysisSlotTick } from './sessionSlotTick'
import { dailyOpenInstantFor, type SessionSlotInstant } from './dailyOpenSlot'

/** Local wall clock helper: 2026-10-14 is a Wednesday; Asia/Shanghai is the suite's reader zone. */
const at = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2026, 9, day, hour - 8, minute)).toISOString()

const tick = (overrides: Record<string, unknown> = {}) => {
  const requestSlotAnalysis = vi.fn(async (_instant: SessionSlotInstant) => undefined)
  const log = vi.fn(async () => undefined)
  const instance = createAnalysisSlotTick({
    now: () => at(14, 8),
    timeZone: () => 'Asia/Shanghai',
    isDelivered: () => false,
    attemptsToday: () => 0,
    requestSlotAnalysis,
    log,
    ...overrides
  } as never)
  return { instance, requestSlotAnalysis, log }
}

const slotsOf = (calls: readonly unknown[]) => (calls as readonly [SessionSlotInstant][]).map(([instant]) => instant.slot)

it('declares the daily policy: 5-minute tick, 3 attempts at 08:00/08:05/08:15, cutoff 10:00', () => {
  expect(analysisSlotTickPolicy.version).toBe('marketAnalysisSlotTickPolicy.v3')
  expect(analysisSlotTickPolicy.intervalMs).toBe(5 * 60 * 1_000)
  expect(analysisSlotTickPolicy.intervalMs).toBe(marketOpenSchedulePolicy.dailyTickIntervalMs)
  expect(analysisSlotTickPolicy.maxAttemptsPerPointPerDay).toBe(3)
  expect(analysisSlotTickPolicy.attemptOffsetsMs).toEqual([0, 5 * 60_000, 15 * 60_000])
  expect(analysisSlotTickPolicy.cutoffAfterMs).toBe(2 * 60 * 60_000)
})

it('serves the single daily slot at reader-local 08:00 (08:00Z in Asia/Shanghai) and only that one', async () => {
  const { instance, requestSlotAnalysis } = tick()
  const result = await instance.run()
  expect(result.outcome).toBe('requested')
  expect(result.requested).toEqual(['daily'])
  expect(slotsOf(requestSlotAnalysis.mock.calls)).toEqual(['daily'])
  const instant = requestSlotAnalysis.mock.calls[0]![0] as SessionSlotInstant
  expect(instant.at).toBe('2026-10-14T00:00:00.000Z')
})

it('runs on weekends too (Sunday 08:00)', async () => {
  // 2026-10-18 is a Sunday.
  const { instance, requestSlotAnalysis } = tick({ now: () => at(18, 8) })
  const result = await instance.run()
  expect(result.requested).toEqual(['daily'])
  expect((requestSlotAnalysis.mock.calls[0]![0] as SessionSlotInstant).at).toBe('2026-10-18T00:00:00.000Z')
})

it('is not due before 08:00', async () => {
  const { instance, requestSlotAnalysis } = tick({ now: () => at(14, 7, 59) })
  const result = await instance.run()
  expect(result.outcome).toBe('not-due')
  expect(requestSlotAnalysis).not.toHaveBeenCalled()
})

it('retries only at 08:05 and 08:15: before the next retry moment the tick does not request', async () => {
  const earlyRetry = tick({ now: () => at(14, 8, 3), attemptsToday: () => 1 })
  expect((await earlyRetry.instance.run()).requested).toEqual([])
  expect(earlyRetry.requestSlotAnalysis).not.toHaveBeenCalled()

  const firstRetry = tick({ now: () => at(14, 8, 5), attemptsToday: () => 1 })
  expect((await firstRetry.instance.run()).requested).toEqual(['daily'])
  expect(firstRetry.requestSlotAnalysis).toHaveBeenCalledOnce()

  const between = tick({ now: () => at(14, 8, 12), attemptsToday: () => 2 })
  expect((await between.instance.run()).requested).toEqual([])
  expect(between.requestSlotAnalysis).not.toHaveBeenCalled()

  const secondRetry = tick({ now: () => at(14, 8, 15), attemptsToday: () => 2 })
  expect((await secondRetry.instance.run()).requested).toEqual(['daily'])
  expect(secondRetry.requestSlotAnalysis).toHaveBeenCalledOnce()
})

it('stops after three attempts and says why', async () => {
  const { instance, requestSlotAnalysis, log } = tick({ now: () => at(14, 8, 20), attemptsToday: () => 3 })
  const result = await instance.run()
  expect(requestSlotAnalysis).not.toHaveBeenCalled()
  expect(result.requested).toEqual([])
  expect(result.exhausted).toEqual(['daily'])
  expect(log).toHaveBeenCalledWith(
    'Market analysis daily slot skipped: attempts exhausted.',
    expect.objectContaining({ slot: 'daily', reasonCode: 'slot-attempts-exhausted', attempts: 3 })
  )
})

it('does not request after the 10:00 cutoff', async () => {
  for (const now of [at(14, 10, 0), at(14, 10, 30), at(14, 12)]) {
    const { instance, requestSlotAnalysis } = tick({ now: () => now })
    const result = await instance.run()
    expect(result.outcome).toBe('not-due')
    expect(requestSlotAnalysis).not.toHaveBeenCalled()
  }
})

it('still catches up a late start before 10:00 (app opens at 09:30)', async () => {
  const { instance, requestSlotAnalysis } = tick({ now: () => at(14, 9, 30) })
  const result = await instance.run()
  expect(result.requested).toEqual(['daily'])
  expect((requestSlotAnalysis.mock.calls[0]![0] as SessionSlotInstant).at).toBe('2026-10-14T00:00:00.000Z')
})

it('stays quiet once the slot is delivered and when a request is refused', async () => {
  const delivered = tick({ isDelivered: () => true })
  expect((await delivered.instance.run()).requested).toEqual([])
  expect(delivered.requestSlotAnalysis).not.toHaveBeenCalled()

  const refused = tick({ requestSlotAnalysis: vi.fn(async () => { throw new Error('analysis-already-available') }) })
  const result = await refused.instance.run()
  expect(result.requested).toEqual([])
  expect(result.deferred).toEqual(['daily'])
})

it('dailyOpenInstantFor maps an instant to its reader-local 08:00 scheduledFor', () => {
  expect(dailyOpenInstantFor('2026-10-14T04:00:00.000Z', 'Asia/Shanghai')?.at).toBe('2026-10-14T00:00:00.000Z')
  // UTC reader: 08:00 local is 08:00Z.
  expect(dailyOpenInstantFor('2026-10-14T09:30:00.000Z', 'UTC')?.at).toBe('2026-10-14T08:00:00.000Z')
})
