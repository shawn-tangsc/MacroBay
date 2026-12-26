import { describe, expect, it, vi } from 'vitest'

import { buildOptionSkewChainFixture, type OptionSkewChainFixture } from '../option-skew/optionSkewChainFixture'
import type { DeribitChainSnapshot, DeribitOptionsClient } from '../option-skew/deribitOptionsClient'
import type { OptionSkewPointStore } from '../store/optionSkewPointStore'
import type { OptionSkewPoint } from '../option-skew/optionSkewPolicy'
import { createOptionSkewRuntime, needsStartupCatchUp } from './optionSkewRuntime'

/** 一条可用的链快照：BTC 一定有；到期聚合读 `chains`（R46 §5）。 */
function availableSnapshot(fixture: OptionSkewChainFixture, observedAt: string): DeribitChainSnapshot {
  return {
    state: 'available', ...fixture,
    chains: [{ currency: 'BTC' as const, ...fixture }],
    missingCurrencies: ['ETH'] as const,
    observedAt
  }
}

const NOW_MS = Date.parse('2026-11-22T07:00:00.000Z')

function memoryStore() {
  const points: OptionSkewPoint[] = []
  const failures: string[] = []
  /** 链没抓到的那些轮（与「算不出来」分开记，判据见 `optionSkewPolicy` 的字段注释）。 */
  const fetchFailures: string[] = []
  let clearedFetchFailures = 0
  const store: OptionSkewPointStore = {
    load: async () => undefined,
    readSnapshot: () => ({ points }),
    recordPoint: async (point) => { points.push(point) },
    recordFailure: async ({ failureCode }) => { failures.push(failureCode) },
    // 真 store 两条都记（偏斜卡要失败码、到期规模要「链没抓到」），假 store 照同一个形状。
    recordFetchFailure: async ({ failureCode }) => { failures.push(failureCode); fetchFailures.push(failureCode) },
    clearFetchFailure: async () => { clearedFetchFailures += 1 },
    readState: () => ({ schemaVersion: 1, points, consecutiveFailures: failures.length })
  }
  return { store, points, failures, fetchFailures, clearedFetchFailures: () => clearedFetchFailures }
}

function clientReturning(snapshot: DeribitChainSnapshot): DeribitOptionsClient {
  return { fetchChain: async () => snapshot, probe: async () => ({ state: 'available' }) }
}

function jobRuntimeStub() {
  return { registerHandler: vi.fn(), setSchedule: vi.fn(), removeSchedule: vi.fn() }
}

describe('needsStartupCatchUp', () => {
  const state = (days: readonly string[]) => ({
    schemaVersion: 1 as const,
    points: days.map((day) => ({ day, observedAt: `${day}T05:00:00.000Z`, riskReversal: 1, putIv25: 60, callIv25: 59, tenorDays: 30 as const, expiries: ['a', 'b'] as const, underlyingPrice: 1 })),
    consecutiveFailures: 0
  })

  it('asks for a round when the store has no day yet', () => {
    expect(needsStartupCatchUp({ state: state([]), nowMs: NOW_MS })).toBe(true)
  })

  it('asks for a round when the newest day is older than today', () => {
    expect(needsStartupCatchUp({ state: state(['2026-11-20', '2026-11-21']), nowMs: NOW_MS })).toBe(true)
  })

  it('stays quiet once today already has a point', () => {
    expect(needsStartupCatchUp({ state: state(['2026-11-21', '2026-11-22']), nowMs: NOW_MS })).toBe(false)
  })
})

describe('option skew runtime', () => {
  it('writes one 30-day point per round', async () => {
    const { store, points } = memoryStore()
    const fixture = buildOptionSkewChainFixture()
    const runtime = createOptionSkewRuntime({
      productId: 'probe-product',
      jobId: 'probe.collect-option-skew',
      jobRuntime: jobRuntimeStub() as never,
      store,
      client: clientReturning(availableSnapshot(fixture, new Date(NOW_MS).toISOString())),
      isEnabled: async () => true
    })
    const result = await runtime.run(NOW_MS)
    expect(result).toEqual({ state: 'recorded', day: '2026-11-22', riskReversal: 6.7 })
    expect(points).toHaveLength(1)
    expect(points[0]).toMatchObject({ day: '2026-11-22', putIv25: 62.7, callIv25: 56, tenorDays: 30 })
  })

  it('writes DVOL in the same round and lets a DVOL failure leave the skew round alone', async () => {
    const { store, points } = memoryStore()
    const written: string[] = []
    const dvol = {
      client: {
        fetchDvol: async (nowMs: number) => ({
          state: 'available' as const,
          readings: [
            { index: 'BTC' as const, value: 68.37, observedAt: new Date(nowMs).toISOString() },
            { index: 'ETH' as const, value: 74.89, observedAt: new Date(nowMs).toISOString() }
          ],
          missing: [] as const,
          observedAt: new Date(nowMs).toISOString()
        })
      },
      store: {
        load: async () => undefined,
        readLatest: () => undefined,
        readSeries: () => [],
        recordSnapshot: async (snapshot: { readings: readonly { index: string }[] }) => { written.push(...snapshot.readings.map(reading => reading.index)) },
        recordFailure: async () => { written.push('failed') },
        readState: () => ({ schemaVersion: 1 as const, points: [], consecutiveFailures: 0 })
      }
    }
    const runtime = createOptionSkewRuntime({
      productId: 'probe-product',
      jobId: 'probe.collect-option-skew',
      jobRuntime: jobRuntimeStub() as never,
      store,
      client: clientReturning(availableSnapshot(buildOptionSkewChainFixture(), new Date(NOW_MS).toISOString())),
      isEnabled: async () => true,
      dvol
    })
    expect(await runtime.run(NOW_MS)).toMatchObject({ state: 'recorded' })
    expect(points).toHaveLength(1)
    expect(written).toEqual(['BTC', 'ETH'])
  })

  it('keeps the skew point when the DVOL fetch explodes', async () => {
    const { store, points } = memoryStore()
    const runtime = createOptionSkewRuntime({
      productId: 'probe-product',
      jobId: 'probe.collect-option-skew',
      jobRuntime: jobRuntimeStub() as never,
      store,
      client: clientReturning(availableSnapshot(buildOptionSkewChainFixture(), new Date(NOW_MS).toISOString())),
      isEnabled: async () => true,
      dvol: {
        client: { fetchDvol: async () => { throw new Error('boom') } },
        store: { load: async () => undefined, readLatest: () => undefined, readSeries: () => [], recordSnapshot: async () => undefined, recordFailure: async () => undefined, readState: () => ({ schemaVersion: 1 as const, points: [], consecutiveFailures: 0 }) }
      }
    })
    expect(await runtime.run(NOW_MS)).toMatchObject({ state: 'recorded' })
    expect(points).toHaveLength(1)
  })

  it('does nothing while the reader has the source switched off', async () => {
    const { store, points } = memoryStore()
    const fetchChain = vi.fn()
    const runtime = createOptionSkewRuntime({
      productId: 'probe-product',
      jobId: 'probe.collect-option-skew',
      jobRuntime: jobRuntimeStub() as never,
      store,
      client: { fetchChain, probe: async () => ({ state: 'available' }) },
      isEnabled: async () => false
    })
    expect(await runtime.run(NOW_MS)).toEqual({ state: 'disabled' })
    expect(fetchChain).not.toHaveBeenCalled()
    expect(points).toHaveLength(0)
  })

  it('records the failure cause and writes no point when the venue is unreachable', async () => {
    const { store, points, failures } = memoryStore()
    const runtime = createOptionSkewRuntime({
      productId: 'probe-product',
      jobId: 'probe.collect-option-skew',
      jobRuntime: jobRuntimeStub() as never,
      store,
      client: clientReturning({ state: 'unavailable', failureCode: 'connection-unavailable' }),
      isEnabled: async () => true,
      now: () => new Date(NOW_MS).toISOString()
    })
    expect(await runtime.run()).toEqual({ state: 'skipped', failureCode: 'connection-unavailable' })
    expect(points).toHaveLength(0)
    expect(failures).toEqual(['connection-unavailable'])
  })

  it('writes no point when the chain has no usable 25Δ bracket', async () => {
    const { store, points, failures } = memoryStore()
    const fixture = buildOptionSkewChainFixture({ expiriesInDays: [25], baseVols: [52] })
    const runtime = createOptionSkewRuntime({
      productId: 'probe-product',
      jobId: 'probe.collect-option-skew',
      jobRuntime: jobRuntimeStub() as never,
      store,
      client: clientReturning(availableSnapshot(fixture, new Date(NOW_MS).toISOString())),
      isEnabled: async () => true
    })
    expect(await runtime.run(NOW_MS)).toEqual({ state: 'skipped', failureCode: 'no-bracketing-expiry' })
    expect(points).toHaveLength(0)
    expect(failures).toEqual(['no-bracketing-expiry'])
  })

  it('arms the hourly schedule on start and drops it when the switch goes off', async () => {
    const { store } = memoryStore()
    const jobRuntime = jobRuntimeStub()
    let enabled = true
    const runtime = createOptionSkewRuntime({
      productId: 'probe-product',
      jobId: 'probe.collect-option-skew',
      jobRuntime: jobRuntime as never,
      store,
      client: clientReturning({ state: 'unavailable', failureCode: 'connection-unavailable' }),
      isEnabled: async () => enabled
    })
    runtime.start()
    await vi.waitFor(() => expect(jobRuntime.setSchedule).toHaveBeenCalled())
    expect(jobRuntime.registerHandler).toHaveBeenCalledWith('probe.collect-option-skew', expect.any(Function))
    const definition = jobRuntime.setSchedule.mock.calls[0]?.[0] as { trigger: { intervalMs: number } }
    expect(definition.trigger.intervalMs).toBe(60 * 60_000)

    enabled = false
    await runtime.sync()
    expect(jobRuntime.removeSchedule).toHaveBeenCalledWith('probe.collect-option-skew')
  })

  it('probes through the client without pulling a chain', async () => {
    const { store } = memoryStore()
    const probe = vi.fn(async () => ({ state: 'available' as const }))
    const runtime = createOptionSkewRuntime({
      productId: 'probe-product',
      jobId: 'probe.collect-option-skew',
      jobRuntime: jobRuntimeStub() as never,
      store,
      client: { fetchChain: vi.fn(), probe },
      isEnabled: async () => true
    })
    expect(await runtime.probe()).toEqual({ state: 'available' })
    expect(probe).toHaveBeenCalledTimes(1)
  })
})
describe('expiry snapshots from the same round (R46 §5)', () => {
  const observedAt = new Date(NOW_MS).toISOString()
  const monthExpiry = '2026-11-27'
  const monthMs = Date.parse(`${monthExpiry}T08:00:00.000Z`)
  const instruments = [
    { instrumentName: 'BTC-27NOV26-60000-C', expiryMs: monthMs, strike: 60_000, optionType: 'call' as const,
      contractSize: 1, settlementPeriod: 'month' },
    // 同刻的日到期：只按时刻筛会把它也算进月度（R46 §5 的翻倍来源）。
    { instrumentName: 'BTC-26NOV26-60000-C', expiryMs: monthMs - 86_400_000, strike: 60_000, optionType: 'call' as const,
      contractSize: 1, settlementPeriod: 'day' }
  ]
  const quotes = [
    { instrumentName: 'BTC-27NOV26-60000-C', markIv: 50, bidPrice: 0.01, askPrice: 0.02, openInterest: 10, underlyingPrice: 60_000 },
    { instrumentName: 'BTC-26NOV26-60000-C', markIv: 50, bidPrice: 0.01, askPrice: 0.02, openInterest: 900, underlyingPrice: 60_000 }
  ]
  const snapshot: DeribitChainSnapshot = {
    state: 'available', instruments, quotes,
    chains: [{ currency: 'BTC', instruments, quotes }], missingCurrencies: ['ETH'], observedAt
  }

  it('writes the monthly row and leaves the same-instant day expiry out', async () => {
    const writes: unknown[][] = []
    const purged: string[] = []
    const { store } = memoryStore()
    const runtime = createOptionSkewRuntime({
      productId: 'probe-product',
      jobId: 'probe.collect-option-skew',
      jobRuntime: jobRuntimeStub() as never,
      store,
      client: clientReturning(snapshot),
      isEnabled: async () => true,
      expirySnapshots: { write: (rows) => { writes.push([...rows]); return rows.length }, writeMonths: () => 0, purge: (today) => { purged.push(today); return 0 } }
    })
    // 这一轮偏斜算不出来（没有 25Δ 括号），但到期规模照写：两条链互不连累。
    expect(await runtime.run(NOW_MS)).toEqual({ state: 'skipped', failureCode: 'no-bracketing-expiry' })
    expect(writes).toHaveLength(1)
    expect(writes[0]).toHaveLength(1)
    expect(writes[0]![0]).toMatchObject({ expiryDate: monthExpiry, currency: 'BTC', openInterestTotal: 10, notionalUsd: 600_000 })
    // 日到期那 900 张没有进月度行。
    expect((writes[0]![0] as { openInterestTotal: number }).openInterestTotal).toBe(10)
    expect(purged).toEqual(['2026-11-22'])
  })

  it('never lets a failed fetch touch the stored snapshots', async () => {
    const writes: unknown[][] = []
    const { store, failures } = memoryStore()
    const runtime = createOptionSkewRuntime({
      productId: 'probe-product',
      jobId: 'probe.collect-option-skew',
      jobRuntime: jobRuntimeStub() as never,
      store,
      client: clientReturning({ state: 'unavailable', failureCode: 'connection-unavailable' }),
      isEnabled: async () => true,
      expirySnapshots: { write: (rows) => { writes.push([...rows]); return rows.length }, writeMonths: () => 0, purge: () => 0 }
    })
    expect(await runtime.run(NOW_MS)).toEqual({ state: 'skipped', failureCode: 'connection-unavailable' })
    expect(writes).toEqual([])
    expect(failures).toEqual(['connection-unavailable'])
  })

  it('puts the per-period dropped counts in the round log, not only the monthly ones', async () => {
    // 闭集外的档（`quarter`）照算、缺面值的那条丢掉：两种成因都必须在这一行里看得见。
    const oddInstruments = [
      { instrumentName: 'BTC-27NOV26-60000-C', expiryMs: monthMs, strike: 60_000, optionType: 'call' as const,
        contractSize: 1, settlementPeriod: 'quarter' },
      { instrumentName: 'BTC-27NOV26-61000-C', expiryMs: monthMs, strike: 61_000, optionType: 'call' as const,
        contractSize: 0, settlementPeriod: 'month' }
    ]
    const oddQuotes = [
      { instrumentName: 'BTC-27NOV26-60000-C', markIv: 50, bidPrice: 0.01, askPrice: 0.02, openInterest: 10, underlyingPrice: 60_000 },
      { instrumentName: 'BTC-27NOV26-61000-C', markIv: 50, bidPrice: 0.01, askPrice: 0.02, openInterest: 10, underlyingPrice: 60_000 }
    ]
    const logs: string[] = []
    const { store } = memoryStore()
    const runtime = createOptionSkewRuntime({
      productId: 'probe-product',
      jobId: 'probe.collect-option-skew',
      jobRuntime: jobRuntimeStub() as never,
      store,
      client: clientReturning({
        state: 'available', instruments: oddInstruments, quotes: oddQuotes,
        chains: [{ currency: 'BTC', instruments: oddInstruments, quotes: oddQuotes }],
        missingCurrencies: ['ETH'], observedAt
      }),
      isEnabled: async () => true,
      log: (entry) => { logs.push(entry.message) },
      expirySnapshots: {
        write: () => 0,
        writeDays: (rows) => rows.length,
        writeMonths: () => 0,
        purge: () => 0
      }
    })
    await runtime.run(NOW_MS)
    const round = logs.find((message) => message.startsWith('Options expiry round:'))
    expect(round, '每轮都要有一行：没有这一行，成因就没有出口').toBeDefined()
    // 按档统计实际入行数（不是「丢掉多少非月末」）：这一轮只有一条闭集外的 quarter 档行。
    expect(round).toContain('periods={"quarter":1}')
    expect(round).toContain('"quarter":1')
    expect(round).toContain('"noContractSize":1')
  })
})
