import { describe, expect, it, vi } from 'vitest'

import {
  createCapitalConditionsCurrentStateStore,
  createCapitalConditionsStateJsonStorage,
  createInMemoryCapitalConditionsStateStorage,
  stablecoinCapitalCurrentStatePolicy
} from './stablecoinCapitalCurrentStateStore'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'

const snapshot = {
  coreCurrentUsd: 310,
  change1dUsd: 10,
  change1dPercent: 10 / 300 * 100,
  change7dUsd: 10,
  change7dPercent: 10 / 300 * 100,
  change30dUsd: 30,
  change30dPercent: 30 / 280 * 100
} as const

describe('capital conditions current state store', () => {
  it('keeps the current snapshot and bounded history while same content retains observedAt', async () => {
    const storage = createInMemoryCapitalConditionsStateStorage()
    const store = createCapitalConditionsCurrentStateStore({ storage })

    await expect(store.recordSuccess({ snapshot, verifiedAt: '2026-08-17T00:00:00.000Z' })).resolves.toEqual({ state: 'updated' })
    await expect(store.recordSuccess({ snapshot, verifiedAt: '2026-08-17T00:10:00.000Z' })).resolves.toEqual({ state: 'unchanged' })

    expect(await store.read()).toEqual({
      schemaVersion: 3,
      snapshot: {
        ...snapshot,
        basis: 'all-usd-complete-day',
        observedAt: '2026-08-17T00:00:00.000Z',
        verifiedAt: '2026-08-17T00:10:00.000Z'
      },
      history: [
        { ...snapshot, basis: 'all-usd-complete-day', observedAt: '2026-08-17T00:00:00.000Z', verifiedAt: '2026-08-17T00:00:00.000Z' },
        { ...snapshot, basis: 'all-usd-complete-day', observedAt: '2026-08-17T00:00:00.000Z', verifiedAt: '2026-08-17T00:10:00.000Z' }
      ],
      health: {
        status: 'healthy',
        lastAttemptAt: '2026-08-17T00:10:00.000Z',
        lastSuccessAt: '2026-08-17T00:10:00.000Z',
        consecutiveFailures: 0,
        snapshotReplaceCount: 1,
        snapshotNoWriteCount: 1,
        rejectionCount: 0,
        responseBodyTooLargeCount: 0
      }
    })
  })

  it('replaces the single snapshot only when canonical content changes', async () => {
    const storage = createInMemoryCapitalConditionsStateStorage()
    const store = createCapitalConditionsCurrentStateStore({ storage })

    await store.recordSuccess({ snapshot, verifiedAt: '2026-08-17T00:00:00.000Z' })
    await store.recordSuccess({
      snapshot: { ...snapshot, coreCurrentUsd: 320, change7dUsd: 20 },
      verifiedAt: '2026-08-17T01:00:00.000Z'
    })

    expect((await store.read())?.snapshot).toMatchObject({
      coreCurrentUsd: 320,
      change7dUsd: 20,
      observedAt: '2026-08-17T01:00:00.000Z',
      verifiedAt: '2026-08-17T01:00:00.000Z'
    })
    expect((await store.read())?.health).toMatchObject({ snapshotReplaceCount: 2, snapshotNoWriteCount: 0 })
  })

  it('preserves the prior complete current state when an atomic replacement fails', async () => {
    const storage = createInMemoryCapitalConditionsStateStorage()
    const store = createCapitalConditionsCurrentStateStore({ storage })
    await store.recordSuccess({ snapshot, verifiedAt: '2026-08-17T00:00:00.000Z' })
    const before = await store.read()
    const failedStorage = {
      read: storage.read,
      write: vi.fn(async () => { throw new Error('disk unavailable') })
    }
    const failingStore = createCapitalConditionsCurrentStateStore({ storage: failedStorage })

    await expect(failingStore.recordSuccess({
      snapshot: { ...snapshot, coreCurrentUsd: 320, change7dUsd: 20 },
      verifiedAt: '2026-08-17T01:00:00.000Z'
    })).resolves.toEqual({ state: 'unavailable' })
    await expect(storage.read()).resolves.toEqual(before)
  })

  it('treats corrupt persisted state as unavailable instead of empty', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'capital-conditions-'))
    const storage = createCapitalConditionsStateJsonStorage(join(directory, 'capital-conditions-state.json'))
    await writeFile(join(directory, 'capital-conditions-state.json'), '{not-json', 'utf8')
    const store = createCapitalConditionsCurrentStateStore({ storage })

    await expect(store.read()).rejects.toThrow()
    await expect(store.recordSuccess({ snapshot, verifiedAt: '2026-08-17T00:00:00.000Z' })).resolves.toEqual({ state: 'unavailable' })
  })

  it('keeps one snapshot and one health slot through ten years of same and changed polling', async () => {
    const storage = createInMemoryCapitalConditionsStateStorage()
    const store = createCapitalConditionsCurrentStateStore({ storage })
    const start = Date.parse('2026-01-01T00:00:00.000Z')
    const days = 365 * 10

    for (let index = 0; index < days; index += 1) {
      const verifiedAt = new Date(start + index * 24 * 60 * 60 * 1_000).toISOString()
      await store.recordSuccess({
        snapshot: index % 2 === 0 ? snapshot : { ...snapshot, coreCurrentUsd: snapshot.coreCurrentUsd + 1, change7dUsd: snapshot.change7dUsd + 1 },
        verifiedAt
      })
    }

    const state = await storage.read()
    expect(state).toHaveProperty('snapshot')
    expect(Object.keys(state ?? {})).toEqual(expect.arrayContaining(['schemaVersion', 'snapshot', 'health']))
    expect(Buffer.byteLength(JSON.stringify(state), 'utf8')).toBeLessThanOrEqual(stablecoinCapitalCurrentStatePolicy.maximumStateBytes)
    expect(Buffer.byteLength(JSON.stringify(state), 'utf8') * 2).toBeLessThanOrEqual(stablecoinCapitalCurrentStatePolicy.maximumAtomicDiskBytes)
  })

  it('keeps thirty hours of points by age and drops anything older', async () => {
    const storage = createInMemoryCapitalConditionsStateStorage()
    const store = createCapitalConditionsCurrentStateStore({ storage })
    const end = Date.parse('2026-10-31T13:00:00.000Z')
    const start = end - 40 * 60 * 60 * 1_000

    for (let at = start; at <= end; at += tenMinutesMs) {
      await store.recordSuccess({ snapshot: { ...snapshot, coreCurrentUsd: at / 1_000 }, verifiedAt: new Date(at).toISOString() })
    }

    const history = await store.readHistory()
    const first = Date.parse(history[0]!.verifiedAt)
    // A point at or before the thirty-hour mark is still there; the physical horizon adds one
    // thinning bucket so bucket thinning cannot shorten the promised coverage.
    expect(history.some((entry) => Date.parse(entry.verifiedAt) <= end - 30 * 60 * 60 * 1_000)).toBe(true)
    expect(end - first).toBeGreaterThanOrEqual(30 * 60 * 60 * 1_000)
    expect(end - first).toBeLessThanOrEqual(31 * 60 * 60 * 1_000)
    // Nothing older than the physical horizon survives.
    expect(history.every((entry) => end - Date.parse(entry.verifiedAt) <= 31 * 60 * 60 * 1_000)).toBe(true)
  })

  it('thins the span older than the dense window to one point per hour', async () => {
    const storage = createInMemoryCapitalConditionsStateStorage()
    const store = createCapitalConditionsCurrentStateStore({ storage })
    const end = Date.parse('2026-10-31T13:00:00.000Z')

    for (let at = end - 40 * 60 * 60 * 1_000; at <= end; at += tenMinutesMs) {
      await store.recordSuccess({ snapshot, verifiedAt: new Date(at).toISOString() })
    }

    const history = await store.readHistory()
    const denseFloor = end - stablecoinCapitalCurrentStatePolicy.historyDenseMs
    const older = history.filter((entry) => Date.parse(entry.verifiedAt) < denseFloor)
    const buckets = new Map<number, number>()
    for (const entry of older) {
      const bucket = Math.floor(Date.parse(entry.verifiedAt) / (60 * 60 * 1_000))
      buckets.set(bucket, (buckets.get(bucket) ?? 0) + 1)
    }
    // 31h physical horizon minus the 8h dense span leaves 23 hourly buckets.
    expect(older.length).toBe(23)
    expect([...buckets.values()].every((count) => count === 1)).toBe(true)
  })

  it('keeps a maximum-size snapshot history inside the state byte budget', async () => {
    const storage = createInMemoryCapitalConditionsStateStorage()
    const store = createCapitalConditionsCurrentStateStore({ storage })
    const end = Date.parse('2026-10-31T13:00:00.000Z')
    const heavy = { ...snapshot, coreCurrentUsd: 123456789012.345, dailyFlows: maximalDailyFlows() }

    for (let at = end - 40 * 60 * 60 * 1_000; at <= end; at += tenMinutesMs) {
      await store.recordSuccess({ snapshot: heavy, verifiedAt: new Date(at).toISOString() })
    }

    const state = await storage.read()
    const bytes = Buffer.byteLength(JSON.stringify(state), 'utf8')
    expect(bytes).toBeLessThanOrEqual(stablecoinCapitalCurrentStatePolicy.maximumStateBytes)
    expect(bytes * 2).toBeLessThanOrEqual(stablecoinCapitalCurrentStatePolicy.maximumAtomicDiskBytes)
    // The budget is met by thinning and trimming, not by losing the thirty-hour window.
    const history = await store.readHistory()
    expect(end - Date.parse(history[0]!.verifiedAt)).toBeGreaterThanOrEqual(30 * 60 * 60 * 1_000)
  })

  it('drops a schema-1 snapshot on read: its rows carry no daily supply, so its numbers cannot be re-based', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'capital-conditions-legacy-'))
    const filePath = join(directory, 'capital-conditions-state.json')
    const legacySnapshot = { ...snapshot, observedAt: '2026-10-30T23:50:00.000Z', verifiedAt: '2026-10-30T23:50:00.000Z' }
    await writeFile(filePath, JSON.stringify({
      schemaVersion: 1,
      snapshot: legacySnapshot,
      health: {
        status: 'healthy', lastAttemptAt: '2026-10-30T23:50:00.000Z', lastSuccessAt: '2026-10-30T23:50:00.000Z',
        consecutiveFailures: 0, snapshotReplaceCount: 1, snapshotNoWriteCount: 0, rejectionCount: 0, responseBodyTooLargeCount: 0
      }
    }), 'utf8')

    // 1 版的行只有净流、没有每日总供给，换算不出百分比分母：宁可这一版不可用，也不拿旧口径的数继续显示。
    await expect(createCapitalConditionsCurrentStateStore({ storage: createCapitalConditionsStateJsonStorage(filePath) }).read())
      .resolves.toBeNull()
    const upgraded = createCapitalConditionsCurrentStateStore({ storage: createCapitalConditionsStateJsonStorage(filePath) })
    await expect(upgraded.recordSuccess({ snapshot: { ...snapshot, coreCurrentUsd: 320 }, verifiedAt: '2026-10-31T13:00:00.000Z' }))
      .resolves.toEqual({ state: 'updated' })

    // 丢掉旧点之后，历史从升级后的第一轮开始，不把旧口径的数混进可回看的窗口。
    const history = await upgraded.readHistory()
    expect(history.map((entry) => entry.verifiedAt)).toEqual(['2026-10-31T13:00:00.000Z'])
    await expect(createCapitalConditionsCurrentStateStore({ storage: createCapitalConditionsStateJsonStorage(filePath) }).read())
      .resolves.toHaveProperty('snapshot.verifiedAt', '2026-10-31T13:00:00.000Z')
    await rm(directory, { recursive: true, force: true })
  })

  /**
   * 判据 4（产品 2026-11-26 定）：口径切换要留一条**新旧两组数并排**的差异记录，一次切换只落一组。
   *
   * 「旧算法最后一次」只有在切换那一刻还拿得到：更早的行已经在迁移时被丢掉了，事后再算就是编数
   * （源端 `circulating` 与三个 prev 锚点是抓取当时才成立的数）。所以旧数在迁移时记下来，等第一个
   * 新口径读数落库时一起发，发完即销。
   */
  it('records the basis switch once: old and new readings side by side at the same instant', async () => {
    const lines: { level: string; event: string; fields?: Record<string, unknown> }[] = []
    const store = createCapitalConditionsCurrentStateStore({
      storage: createInMemoryCapitalConditionsStateStorage({
        schemaVersion: 2,
        snapshot: {
          coreCurrentUsd: 243_999_000_000,
          change1dUsd: 34_700_000,
          change1dPercent: 34_700_000 / 243_964_300_000 * 100,
          change7dUsd: -1_203_000_000,
          change7dPercent: -1_203_000_000 / 245_202_000_000 * 100,
          change30dUsd: -9_990_000_000,
          change30dPercent: -9_990_000_000 / 253_989_000_000 * 100,
          observedAt: '2026-11-25T12:07:18.083Z',
          verifiedAt: '2026-11-25T12:07:18.083Z'
        },
        health: {
          status: 'healthy', lastAttemptAt: '2026-11-25T12:07:18.083Z', lastSuccessAt: '2026-11-25T12:07:18.083Z',
          consecutiveFailures: 0, snapshotReplaceCount: 1, snapshotNoWriteCount: 0, rejectionCount: 0, responseBodyTooLargeCount: 0
        }
      } as never),
      log: (level, event, fields) => { lines.push({ level, event, ...(fields === undefined ? {} : { fields }) }) }
    })

    const firstAllStablecoins = {
      coreCurrentUsd: 243_125_904_511.35,
      change1dUsd: -871_800_000,
      change1dPercent: -871_800_000 / 243_997_700_000 * 100,
      change7dUsd: -1_383_700_000,
      change7dPercent: -1_383_700_000 / 244_509_600_000 * 100,
      change30dUsd: -10_823_700_000,
      change30dPercent: -10_823_700_000 / 253_949_600_000 * 100
    } as const
    await expect(store.recordSuccess({ snapshot: firstAllStablecoins, verifiedAt: '2026-11-26T05:00:00.000Z' }))
      .resolves.toEqual({ state: 'updated' })

    // 2 版的行也是旧口径：迁移先把它记成「旧算法最后一次」，丢掉的告警照发一条。
    expect(lines.filter((line) => line.event === 'capital-conditions.state-version-dropped')).toHaveLength(1)
    expect(lines.filter((line) => line.event === 'MI_CAPITAL_CONDITIONS_BASIS_SWITCH')).toEqual([{
      level: 'info',
      event: 'MI_CAPITAL_CONDITIONS_BASIS_SWITCH',
      fields: {
        capturedAt: '2026-11-26T05:00:00.000Z',
        surface: 'card',
        oldBasis: 'usdt-usdc-now',
        newBasis: 'all-usd-complete-day',
        old: { totalSupplyUsd: 243_999_000_000, change1d: 34_700_000, change7d: -1_203_000_000, change30d: -9_990_000_000 },
        new: { totalSupplyUsd: 243_125_904_511.35, change1d: -871_800_000, change7d: -1_383_700_000, change30d: -10_823_700_000 }
      }
    }])

    // 第二轮同一口径：切换已经落过一次，不许每轮刷新再发一遍。
    await store.recordSuccess({ snapshot: { ...firstAllStablecoins, coreCurrentUsd: 243_200_000_000 }, verifiedAt: '2026-11-26T05:10:00.000Z' })
    expect(lines.filter((line) => line.event === 'MI_CAPITAL_CONDITIONS_BASIS_SWITCH')).toHaveLength(1)

    // 切换记录发完即销：盘上不再留着旧口径的那组数。
    const persisted = await store.read()
    expect(persisted).not.toHaveProperty('pendingBasisSwitch')
    expect(JSON.stringify(persisted)).not.toContain('usdt-usdc-now')
  })

  /**
   * 盘中总供给每 10 分钟都在动。它**不算**「数据变了」——否则稳定币那条更新通知会每十分钟弹一次，
   * 历史也会被每一次盘中抖动塞满。变更判据只认已结算的那几个数。
   */
  it('does not treat a live-total-only move as a change', async () => {
    const storage = createInMemoryCapitalConditionsStateStorage()
    const store = createCapitalConditionsCurrentStateStore({ storage })
    await expect(store.recordSuccess({ snapshot: { ...snapshot, todayTotalUsd: 100 }, verifiedAt: '2026-11-28T05:00:00.000Z' }))
      .resolves.toEqual({ state: 'updated' })
    await expect(store.recordSuccess({ snapshot: { ...snapshot, todayTotalUsd: 250 }, verifiedAt: '2026-11-28T05:10:00.000Z' }))
      .resolves.toEqual({ state: 'unchanged' })
    // 判据看计数器：没有发生「替换」（= 不会发通知），这一轮记的是「没写」。
    // 历史仍然每轮留一个点（那是给截止查询用的时间序列，和「数据变没变」是两件事）。
    expect(await store.readHealth()).toMatchObject({ snapshotReplaceCount: 1, snapshotNoWriteCount: 1 })
    // 最新那份快照仍然带着最新的盘中数（读者看得到今天）。
    expect(await store.read()).toMatchObject({ snapshot: { todayTotalUsd: 250 } })
  })

  it('records no basis switch on a fresh install: there is no old basis to compare against', async () => {
    const lines: { level: string; event: string; fields?: Record<string, unknown> }[] = []
    const store = createCapitalConditionsCurrentStateStore({
      storage: createInMemoryCapitalConditionsStateStorage(),
      log: (level, event, fields) => { lines.push({ level, event, ...(fields === undefined ? {} : { fields }) }) }
    })
    await store.recordSuccess({ snapshot, verifiedAt: '2026-11-26T05:00:00.000Z' })
    await store.recordSuccess({ snapshot: { ...snapshot, coreCurrentUsd: 320 }, verifiedAt: '2026-11-26T05:10:00.000Z' })
    expect(lines).toEqual([])
  })

  it('keeps the pending switch across a failed round, so a rejected collection does not lose the old reading', async () => {
    const lines: { level: string; event: string; fields?: Record<string, unknown> }[] = []
    const store = createCapitalConditionsCurrentStateStore({
      storage: createInMemoryCapitalConditionsStateStorage({
        schemaVersion: 2,
        snapshot: { ...snapshot, observedAt: '2026-11-25T00:00:00.000Z', verifiedAt: '2026-11-25T00:00:00.000Z' } as never,
        health: {
          status: 'healthy', lastAttemptAt: '2026-11-25T00:00:00.000Z', lastSuccessAt: '2026-11-25T00:00:00.000Z',
          consecutiveFailures: 0, snapshotReplaceCount: 1, snapshotNoWriteCount: 0, rejectionCount: 0, responseBodyTooLargeCount: 0
        }
      } as never),
      log: (level, event, fields) => { lines.push({ level, event, ...(fields === undefined ? {} : { fields }) }) }
    })

    await store.recordFailure({ attemptedAt: '2026-11-26T04:50:00.000Z' })
    expect(lines.filter((line) => line.event === 'MI_CAPITAL_CONDITIONS_BASIS_SWITCH')).toEqual([])
    await store.recordSuccess({ snapshot: { ...snapshot, coreCurrentUsd: 320 }, verifiedAt: '2026-11-26T05:00:00.000Z' })
    const switches = lines.filter((line) => line.event === 'MI_CAPITAL_CONDITIONS_BASIS_SWITCH')
    expect(switches).toHaveLength(1)
    expect(switches[0]!.fields).toMatchObject({ oldBasis: 'usdt-usdc-now', newBasis: 'all-usd-complete-day' })
  })

  /**
   * 丢掉旧版状态必须是**有留痕的**丢：否则将来有人看到稳定币这一整块数消失、历史也空了，只能当故障查
   * 半天（上一版日历线就吃过「加了留痕、实际没有」的亏：日志写了 `console.warn`，打包后直接丢）。
   */
  it('logs one diagnostic line, with the reason, when a schema-1 state is dropped', async () => {
    const lines: { level: string; event: string; fields?: Record<string, unknown> }[] = []
    const store = createCapitalConditionsCurrentStateStore({
      storage: createInMemoryCapitalConditionsStateStorage({
        schemaVersion: 1,
        snapshot: { ...snapshot, observedAt: '2026-10-30T23:50:00.000Z', verifiedAt: '2026-10-30T23:50:00.000Z' } as never,
        health: {
          status: 'healthy', lastAttemptAt: '2026-10-30T23:50:00.000Z', lastSuccessAt: '2026-10-30T23:50:00.000Z',
          consecutiveFailures: 0, snapshotReplaceCount: 1, snapshotNoWriteCount: 0, rejectionCount: 0, responseBodyTooLargeCount: 0
        }
      } as never),
      log: (level, event, fields) => { lines.push({ level, event, ...(fields === undefined ? {} : { fields }) }) }
    })

    // 读两次：迁移有缓存，留痕只该有一条，不能每读一次就重复报一次。
    await expect(store.read()).resolves.toBeNull()
    await expect(store.read()).resolves.toBeNull()

    expect(lines).toEqual([{
      level: 'warn',
      event: 'capital-conditions.state-version-dropped',
      fields: {
        storedSchemaVersion: 1,
        schemaVersion: 3,
        droppedSnapshot: true,
        droppedHistoryEntries: 0,
        reason: 'stored rows predate the per-day supply and the basis marker, so they cannot be re-based on the current basis'
      }
    }])
  })

  it('measures cold read and atomic write p95 within the current-state budget', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'capital-conditions-performance-'))
    const filePath = join(directory, 'capital-conditions-state.json')
    try {
      // The suite runs thousands of SQLite/temp-file tests in parallel, so one
      // scheduler or IO stall must not turn a healthy store into a budget failure.
      // Re-measure once before failing; the budgets themselves are unchanged.
      let measurement = await measureCurrentStateIo(filePath)
      if (measurement.coldReadP95 > 25 || measurement.writeP95 > 50) {
        measurement = await measureCurrentStateIo(filePath)
      }
      expect(measurement.coldReadP95).toBeLessThanOrEqual(25)
      expect(measurement.writeP95).toBeLessThanOrEqual(50)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

})

async function measureCurrentStateIo(filePath: string): Promise<{ coldReadP95: number; writeP95: number }> {
  const coldReadSamples: number[] = []
  const writeSamples: number[] = []

  for (let index = 0; index < 25; index += 1) {
    const writeStore = createCapitalConditionsCurrentStateStore({ storage: createCapitalConditionsStateJsonStorage(filePath) })
    const writeStartedAt = performance.now()
    await writeStore.recordSuccess({ snapshot: { ...snapshot, coreCurrentUsd: snapshot.coreCurrentUsd + index }, verifiedAt: `2026-08-17T00:${String(index).padStart(2, '0')}:00.000Z` })
    writeSamples.push(performance.now() - writeStartedAt)

    const readStartedAt = performance.now()
    await createCapitalConditionsCurrentStateStore({ storage: createCapitalConditionsStateJsonStorage(filePath) }).read()
    coldReadSamples.push(performance.now() - readStartedAt)
  }

  return { coldReadP95: p95(coldReadSamples), writeP95: p95(writeSamples) }
}

function p95(samples: readonly number[]): number {
  return [...samples].sort((left, right) => left - right)[Math.ceil(samples.length * 0.95) - 1]!
}

const tenMinutesMs = 10 * 60 * 1_000

/** The largest daily-flow series the contract accepts, so a history point is at its byte ceiling. */
function maximalDailyFlows(): readonly { tradingDate: string; netFlowUsd: number; totalUsd: number }[] {
  const firstDay = Date.parse('2026-09-01T00:00:00.000Z')
  return Array.from({ length: 31 }, (_, index) => ({
    tradingDate: new Date(firstDay + index * 24 * 60 * 60 * 1_000).toISOString().slice(0, 10),
    netFlowUsd: -1234567890.123456,
    totalUsd: 123456789012.345 - index * 1234567890.123456
  }))
}
