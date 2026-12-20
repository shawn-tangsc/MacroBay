import { describe, expect, it, vi } from 'vitest'

import { MARKET_HISTORY_RETENTION_JOB_ID } from './marketHistoryRetentionJob'
import { logRetentionStoreSkip, registerMarketRetention, type RetentionStoreSkip } from './registerMarketRetention'

/**
 * 这一组钉的是「缺一站不等于整跑不注册」：跨资产库打不开时，宏观/舆情/分析/原始记录照剪，
 * 而且缺的那一站必须留一行「哪个没剪、为什么」——静默跳过等于回到 0.4.5「记录只增不减」那个病。
 */
function harness(options: { withCrossAsset?: boolean; withRawRecords?: boolean } = {}) {
  const handlers = new Map<string, () => Promise<unknown>>()
  const called: string[] = []
  const barStore = { retention: () => { called.push('bar'); return { thinned: 0, deleted: 0, oldestKeptAtMs: null } }, note: () => undefined }
  const newsStore = { purgeBefore: () => { called.push('news'); return { documents: 2, sentiments: 1, capped: false } } }
  const analysisRepository = {
    retention: () => { called.push('analysis'); return { deleted: 0, ledgerDeleted: 0, triggerLedgerDeleted: 0, oldestKeptAtMs: null } },
    note: () => undefined,
    analysisIo: { retention: () => ({ deleted: 0, oldestKeptAtMs: null }) }
  }
  const rawRecordStore = {
    pruneRawRecords: () => {
      called.push('raw')
      return { cutoff: 'c', removedRecords: 0, removedPayloadFiles: 0, removedOrphanFiles: 0, reclaimedPayloadBytes: 0, remainingRecords: 0 }
    }
  }
  const skips = registerMarketRetention({
    jobRuntime: {
      registerHandler: (id: string, handler: () => Promise<unknown>) => { handlers.set(id, handler) },
      setSchedule: () => undefined,
      enqueueDefinition: async () => ({ id: 'run-1' })
    } as never,
    macroStore: barStore,
    ...(options.withCrossAsset ? { crossAssetStore: barStore } : {}),
    analysisRepository: analysisRepository as never,
    newsStore,
    ...(options.withRawRecords === false ? {} : { rawRecordStore }),
    ...(options.withCrossAsset ? {} : { skipReasons: { crossAsset: 'cross-asset-store-unavailable' } })
  })
  return { handlers, called, skips, run: () => handlers.get(MARKET_HISTORY_RETENTION_JOB_ID)!() }
}

describe('registering the daily retention pass', () => {
  it('runs every other store when the cross-asset database never opened', async () => {
    const fixture = harness()

    await fixture.run()

    // 四站都跑到了：缺一站不是「整跑不注册」。
    expect([...new Set(fixture.called)].sort()).toEqual(['analysis', 'bar', 'news', 'raw'])
    // 缺的那一站有一行、带原因——不是静默少一个 store id。
    expect(fixture.skips).toEqual([{ store: 'crossAsset', reason: 'cross-asset-store-unavailable' }])
  })

  it('gives a missing store a default reason instead of passing it over', () => {
    const fixture = harness({ withCrossAsset: true, withRawRecords: false })
    expect(fixture.skips).toEqual([{ store: 'rawRecords', reason: 'store-unavailable' }])
  })

  it('reports each skip once, through the injected collector', () => {
    const reported: RetentionStoreSkip[] = []
    const barStore = { retention: () => ({ thinned: 0, deleted: 0, oldestKeptAtMs: null }), note: () => undefined }
    const skips = registerMarketRetention({
      jobRuntime: { registerHandler: () => undefined, setSchedule: () => undefined, enqueueDefinition: async () => ({ id: 'run-1' }) } as never,
      macroStore: barStore,
      analysisRepository: {
        retention: () => ({ deleted: 0, ledgerDeleted: 0, triggerLedgerDeleted: 0, oldestKeptAtMs: null }),
        note: () => undefined,
        analysisIo: { retention: () => ({ deleted: 0, oldestKeptAtMs: null }) }
      } as never,
      reportSkip: (skip) => reported.push(skip)
    })

    expect(reported).toEqual(skips)
    expect(skips.map((skip) => skip.store).sort()).toEqual(['crossAsset', 'news', 'rawRecords'])
  })

  it('writes the skip as one marker line with the store and the reason', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    logRetentionStoreSkip({ store: 'crossAsset', reason: 'cross-asset-store-unavailable' })
    expect(log).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toEqual({
      marker: 'RETENTION_STORE_SKIPPED', store: 'crossAsset', reason: 'cross-asset-store-unavailable'
    })
    log.mockRestore()
  })
})
describe('调用记录的清理：两条窗口 + 一行只有数与时刻的日志（用户 2026-12-13）', () => {
  it('给清理那站两条截止时刻（判读三十天、其余七天），并留一行不含正文的日志', async () => {
    const handlers = new Map<string, () => Promise<unknown>>()
    const given: Array<Record<string, unknown>> = []
    const logs: string[] = []
    const barStore = { retention: () => ({ thinned: 0, deleted: 0, oldestKeptAtMs: null }), note: () => undefined }
    registerMarketRetention({
      jobRuntime: {
        registerHandler: (id: string, handler: () => Promise<unknown>) => { handlers.set(id, handler) },
        setSchedule: () => undefined,
        enqueueDefinition: async () => ({ id: 'run-1' })
      } as never,
      macroStore: barStore,
      analysisRepository: {
        retention: () => ({ deleted: 0, ledgerDeleted: 0, triggerLedgerDeleted: 0, oldestKeptAtMs: null }),
        note: () => undefined,
        analysisIo: {
          retention: (input: Record<string, unknown>) => {
            given.push(input)
            return { deleted: 3, deletedInterpretation: 2, deletedOther: 1, bytesBefore: 100, bytesAfter: 40, oldestKeptAtMs: null }
          }
        }
      } as never,
      log: line => logs.push(line)
    })

    await handlers.get(MARKET_HISTORY_RETENTION_JOB_ID)!()

    expect(given).toHaveLength(1)
    const interpretation = Date.parse(String(given[0]!.interpretationCutoffIso))
    const other = Date.parse(String(given[0]!.otherCutoffIso))
    // 两条窗口相差正好二十三天：判读三十天、其余七天。
    expect(other - interpretation).toBe(23 * 24 * 3_600_000)

    expect(logs).toHaveLength(1)
    const line = JSON.parse(logs[0]!) as Record<string, unknown>
    expect(line).toMatchObject({ marker: 'ANALYSIS_IO_RETENTION', deletedInterpretation: 2, deletedOther: 1, bytesBefore: 100, bytesAfter: 40 })
    expect(line.interpretationCutoff).toBe(given[0]!.interpretationCutoffIso)
    expect(line.otherCutoff).toBe(given[0]!.otherCutoffIso)
    // 日志里不带任何题面/答复内容：这张表存的正是那些东西。
    expect(logs[0]).not.toContain('prompt')
    expect(logs[0]).not.toContain('output')
  })
})

describe('装配把调用记录与原始记录接到同一跑（自 marketHistoryRetentionJob 用例并回）', () => {
  const atMs = Date.UTC(2026, 9, 15, 12, 0, 0)

  it('registers the analysis call record as its own store on the one daily pass', async () => {
    const registered = new Map<string, () => Promise<unknown>>()
    const notes = new Map<string, string>()
    const barStore = { retention: () => ({ thinned: 0, deleted: 0, oldestKeptAtMs: null }), note: (key: string, value: string) => { notes.set(key, value) } }
    await registerMarketRetention({
      jobRuntime: {
        registerHandler: (id: string, handler: () => Promise<unknown>) => { registered.set(id, handler) },
        setSchedule: () => undefined,
        enqueueDefinition: async () => ({ id: 'run-1' })
      } as never,
      macroStore: barStore,
      crossAssetStore: barStore,
      analysisRepository: {
        retention: () => ({ deleted: 0, ledgerDeleted: 0, triggerLedgerDeleted: 4, oldestKeptAtMs: null }),
        note: (key: string, value: string) => { notes.set(key, value) },
        analysisIo: { retention: () => ({ deleted: 0, bytesBefore: 20, bytesAfter: 20, oldestKeptAtMs: null }) }
      } as never
    })

    // The handler is the pass itself: running it proves both new segments are actually wired to the
    // one job, not merely constructed somewhere.
    await registered.get(MARKET_HISTORY_RETENTION_JOB_ID)!()
    expect(notes.get('analysis.retention.lastTriggerLedgerDeleted')).toBe('4')
    expect(notes.get('analysis-io.retention.lastBytesBefore')).toBe('20')
    expect(notes.get('analysis-io.retention.lastBytesAfter')).toBe('20')
    expect(notes.get('analysis-io.retention.lastDeleted')).toBe('0')
  })

  it('absorbs the raw record store into the same pass and hands it the pass clock', async () => {
    // 复用这一跑而不是新开一条：保留天数是代码里的常量，不是读者能开关的能力，
    // 再开一条定义只多一条失败路径与一份重试策略（Chief 2026-11-21 定）。
    const prune = vi.fn(() => ({
      cutoff: new Date(atMs - 7 * 24 * 3_600_000).toISOString(),
      removedRecords: 0, removedPayloadFiles: 0, removedOrphanFiles: 48,
      reclaimedPayloadBytes: 251_658, remainingRecords: 740
    }))
    const registered = new Map<string, () => Promise<unknown>>()
    const barStore = { retention: () => ({ thinned: 0, deleted: 0, oldestKeptAtMs: null }), note: () => undefined }
    vi.useFakeTimers()
    vi.setSystemTime(new Date(atMs))
    try {
      registerMarketRetention({
        jobRuntime: {
          registerHandler: (id: string, handler: () => Promise<unknown>) => { registered.set(id, handler) },
          setSchedule: () => undefined,
          enqueueDefinition: async () => ({ id: 'run-1' })
        } as never,
        macroStore: barStore,
        crossAssetStore: barStore,
        analysisRepository: {
          retention: () => ({ deleted: 0, ledgerDeleted: 0, triggerLedgerDeleted: 0, oldestKeptAtMs: null }),
          note: () => undefined,
          analysisIo: { retention: () => ({ deleted: 0, oldestKeptAtMs: null }) }
        } as never,
        rawRecordStore: { pruneRawRecords: prune }
      })
      await registered.get(MARKET_HISTORY_RETENTION_JOB_ID)!()
    } finally {
      vi.useRealTimers()
    }
    // 同一颗钟：这一跑的 `atMs` 减 7 天，不是清理自己再读一次。
    expect(prune).toHaveBeenCalledWith({
      retentionDays: 7,
      now: new Date(atMs).toISOString(),
      includeOrphans: true
    })
  })
})
