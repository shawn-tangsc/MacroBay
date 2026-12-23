import { describe, expect, it, vi } from 'vitest'

import type { JobContext, JobHandler, ScheduledJobDefinition } from '@platform/jobs'
import { readHallLines } from '@platform/agent-hall'

import type { ExchangeSlotView, RetrospectStateView } from '../contracts/connectionState'
import type { RetrospectService } from '../application/connectionServiceTypes'
import {
  desiredTradeSchedules, registerRetrospectTradeJobs, syncRetrospectTradeSchedules
} from './tradeJobs'

function slot(overrides: Partial<ExchangeSlotView> = {}): ExchangeSlotView {
  return {
    exchangeId: 'okx', displayName: { 'zh-CN': 'OKX（欧易）', 'en-US': 'OKX' },
    connectionId: 'okx-primary', status: 'ready', enabled: true, hasCredentials: true,
    credentialFields: [], permissions: [], failureCode: null, writeFlags: [], syncPolicy: null,
    effectivePolicy: 'realtime', tradeSyncEnabled: true, lastTestAt: null, lastSuccessAt: null,
    lastError: null, lastSnapshotAt: null, lastResyncAt: null, lastTradeSyncAt: null, tradeSyncComplete: null, streams: [], ...overrides
  }
}

function stateOf(slots: readonly ExchangeSlotView[]): RetrospectStateView {
  return { syncDefaults: { policy: 'balanced' }, slots, readAt: '2026-12-23T00:00:00.000Z' }
}

function fakeRuntime(): {
  runtime: {
    registerHandler: (id: string, handler: JobHandler) => void
    setSchedule: (definition: ScheduledJobDefinition) => void
    removeSchedule: (id: string) => void
    listSchedules: () => readonly ScheduledJobDefinition[]
  }
  handlers: Map<string, JobHandler>
  schedules: Map<string, ScheduledJobDefinition>
  removed: string[]
} {
  const handlers = new Map<string, JobHandler>()
  const schedules = new Map<string, ScheduledJobDefinition>()
  const removed: string[] = []
  return {
    handlers, schedules, removed,
    runtime: {
      registerHandler: (id, handler) => { handlers.set(id, handler) },
      setSchedule: (definition) => { schedules.set(definition.id, definition) },
      removeSchedule: (id) => { schedules.delete(id); removed.push(id) },
      listSchedules: () => [...schedules.values()]
    }
  }
}

function contextOf(jobRunId: string): Readonly<{ context: JobContext; logs: unknown[]; results: unknown[] }> {
  const logs: unknown[] = []
  const results: unknown[] = []
  return {
    logs, results,
    context: {
      jobRunId, signal: new AbortController().signal,
      log: async (entry) => { logs.push(entry) },
      progress: async () => undefined,
      result: async (outcome) => { results.push(outcome) }
    }
  }
}

function serviceOf(overrides: Partial<RetrospectService> = {}): RetrospectService {
  return {
    getState: async () => stateOf([slot()]),
    getExchangeCatalog: async () => [],
    getEgressIp: async () => ({ state: 'unavailable', reason: 'network-error', checkedAt: '' }),
    getPortfolioSnapshot: async () => ({
      readAt: '', connections: [], coinGroups: [], unmapped: [], unsupported: [],
      overview: {
        derivativeEquity: { label: 'total', caliber: 'derivative-equity', unit: 'USDT', total: null, availability: 'unavailable', components: [], missingReasons: [] },
        derivativeUnrealizedPnl: { label: 'total', caliber: 'derivative-unrealized-pnl', unit: 'USDT', total: null, availability: 'unavailable', components: [], missingReasons: [] },
        spotCoverage: { coinCount: null, rowCount: null, availability: 'unavailable', missingReasons: [] },
        excludedSources: []
      }
    }),
    listTrades: async () => ({ readAt: '', trades: [], unassignedIncome: [], historyCoverage: [], baseAssets: [] }),
    getTradeDetail: async () => ({ readAt: '', trade: null, baseAsset: null, versions: [], executionLinks: [], incomeLinks: [], executions: [], unassignedIncome: [], historyCoverage: [] }),
    syncTrades: vi.fn(async () => ({ ok: true as const })),
    pruneSyncRuns: vi.fn(async () => 0),
    saveConnection: async () => ({ ok: false, errorCode: 'unknown' }),
    setCredentials: async () => ({ ok: false, errorCode: 'unknown' }),
    revealCredential: async () => ({ ok: false, errorCode: 'unknown' }),
    testConnection: async () => ({ ok: false, errorCode: 'unknown' }),
    setConnectionEnabled: async () => ({ ok: false, errorCode: 'unknown' }),
    setSyncPolicy: async () => ({ ok: false, errorCode: 'unknown' }),
    setTradeSyncEnabled: async () => ({ ok: false, errorCode: 'unknown' }),
    refreshSnapshot: async () => ({ ok: false, errorCode: 'unknown' }),
    resyncTrades: async () => ({ ok: false, errorCode: 'unknown' }),
    clearCredentials: async () => ({ ok: false, errorCode: 'unknown' }),
    ...overrides
  } as RetrospectService
}

describe('交易任务定义与注册（B3-3a）', () => {
  it('按连接生成：非手动档交易同步统一 1 分钟（OKX 轮询也不再 15 秒）；手动/关闭/停用/无凭据不出现', () => {
    const okx = desiredTradeSchedules([slot()])
    expect(okx.map((item) => item.id)).toEqual([
      'retrospect.retention-prune',
      'retrospect.trade-sync:okx-primary',
      'retrospect.trade-reconcile:okx-primary'
    ])
    expect(okx.find((item) => item.id === 'retrospect.trade-sync:okx-primary')?.trigger)
      .toEqual({ kind: 'interval', intervalMs: 60_000, anchor: 'lastComplete' })
    expect(okx.find((item) => item.id === 'retrospect.retention-prune')?.audience).toBe('internal')
    const balanced = desiredTradeSchedules([slot({ effectivePolicy: 'balanced' })])
    expect(balanced.find((item) => item.id === 'retrospect.trade-sync:okx-primary')?.trigger)
      .toEqual({ kind: 'interval', intervalMs: 60_000, anchor: 'lastComplete' })
    // §3.5：均衡档不排周期对账（只在启动/启用首轮覆盖）；只有实时档有 15 分钟对账
    expect(balanced.some((item) => item.id.startsWith('retrospect.trade-reconcile:'))).toBe(false)
    for (const variant of [
      slot({ effectivePolicy: 'manual' }),
      slot({ tradeSyncEnabled: false }),
      slot({ enabled: false }),
      slot({ hasCredentials: false, enabled: false }),
      slot({ connectionId: null, hasCredentials: false, enabled: false })
    ]) {
      expect(desiredTradeSchedules([variant]).map((item) => item.id)).toEqual(['retrospect.retention-prune'])
    }
  })

  it('同步排期：停用/关闭的那条连接被注销，另一条保留；snapshot 定义不被误删', async () => {
    const fake = fakeRuntime()
    fake.schedules.set('retrospect.snapshot-refresh:okx-primary', {
      id: 'retrospect.snapshot-refresh:okx-primary', owner: 'capability', capabilityId: 'retrospect',
      handlerId: 'retrospect.snapshot-refresh', title: { 'zh-CN': 'x', 'en-US': 'x' },
      audience: 'user', trigger: { kind: 'interval', intervalMs: 60_000, anchor: 'lastComplete' },
      payload: {}, concurrencyKey: 'x'
    })
    const service = serviceOf({
      getState: async () => stateOf([
        slot({ tradeSyncEnabled: true }),
        slot({
          exchangeId: 'binance', connectionId: 'binance-primary', displayName: { 'zh-CN': '币安', 'en-US': 'Binance' },
          effectivePolicy: 'balanced', tradeSyncEnabled: false
        })
      ])
    })
    await syncRetrospectTradeSchedules(service, fake.runtime)
    expect(fake.schedules.has('retrospect.trade-sync:okx-primary')).toBe(true)
    expect(fake.schedules.has('retrospect.trade-reconcile:okx-primary')).toBe(true)
    expect(fake.schedules.has('retrospect.retention-prune')).toBe(true)
    expect(fake.schedules.has('retrospect.trade-sync:binance-primary')).toBe(false)
    expect(fake.removed).toContain('retrospect.trade-sync:binance-primary')
    expect(fake.schedules.has('retrospect.snapshot-refresh:okx-primary')).toBe(true)
  })

  it('采集任务不写工作记录：每次运行只打一行结果日志（成功/失败/跳过 + connectionId + 真实原因码）', async () => {
    const fake = fakeRuntime()
    const service = serviceOf({ syncTrades: vi.fn(async () => ({ ok: true as const })) })
    registerRetrospectTradeJobs(service, fake.runtime)
    const handler = fake.handlers.get('retrospect.trade-sync')!
    const ok = contextOf('run-ok')
    await handler({ connectionId: 'okx-primary' }, ok.context)
    expect(ok.logs).toEqual([{
      level: 'info', message: 'retrospect.trade-sync result=succeeded connectionId=okx-primary'
    }])
    expect(ok.results).toContainEqual({ counts: { total: 1, succeeded: 1, failed: 0, skipped: 0 } })
    expect(service.syncTrades).toHaveBeenCalledWith('okx-primary', 'incremental')

    const skippedService = serviceOf({
      syncTrades: vi.fn(async () => ({ ok: false as const, errorCode: 'not-enabled' as const }))
    })
    const fake2 = fakeRuntime()
    registerRetrospectTradeJobs(skippedService, fake2.runtime)
    const skipped = contextOf('run-skip')
    await fake2.handlers.get('retrospect.trade-sync')!({ connectionId: 'okx-primary' }, skipped.context)
    expect(skipped.logs).toEqual([{
      level: 'info',
      message: 'retrospect.trade-sync result=skipped connectionId=okx-primary reason=not-enabled'
    }])
    expect(skipped.results).toContainEqual({
      counts: { total: 1, succeeded: 0, failed: 0, skipped: 1 },
      reasonCode: 'retrospect.trade.not-enabled'
    })

    const failedService = serviceOf({
      syncTrades: vi.fn(async () => ({ ok: false as const, errorCode: 'source-unreadable' as const }))
    })
    const fake3 = fakeRuntime()
    registerRetrospectTradeJobs(failedService, fake3.runtime)
    const failed = contextOf('run-fail')
    await fake3.handlers.get('retrospect.trade-sync')!({ connectionId: 'okx-primary' }, failed.context)
    expect(failed.logs).toEqual([{
      level: 'warn',
      message: 'retrospect.trade-sync result=failed connectionId=okx-primary reason=source-unreadable'
    }])

    const detailedService = serviceOf({
      syncTrades: vi.fn(async () => ({
        ok: false as const, errorCode: 'invalid-request' as const,
        failure: {
          endpointId: 'binance.derivative-fills', symbol: '0GUSDT', exchangeCode: '-1104',
          reason: 'invalid-request' as const
        }
      }))
    })
    const fakeDetail = fakeRuntime()
    registerRetrospectTradeJobs(detailedService, fakeDetail.runtime)
    const detail = contextOf('run-failure-detail')
    await fakeDetail.handlers.get('retrospect.trade-sync')!({ connectionId: 'binance-primary' }, detail.context)
    expect(detail.logs).toEqual([{
      level: 'warn',
      message: 'retrospect.trade-sync result=failed connectionId=binance-primary reason=invalid-request endpoint=binance.derivative-fills symbol=0GUSDT exchangeCode=-1104'
    }])
    expect(detail.logs).toHaveLength(1)

    const skippedService2 = serviceOf({
      syncTrades: vi.fn(async () => ({
        ok: true as const,
        skippedSymbols: [{ marketKind: 'derivative' as const, symbol: 'BTCUSD_PERP', reason: 'unsupported-symbol' as const }]
      }))
    })
    const fake4 = fakeRuntime()
    registerRetrospectTradeJobs(skippedService2, fake4.runtime)
    const withSkipped = contextOf('run-skipped-symbol')
    await fake4.handlers.get('retrospect.trade-sync')!({ connectionId: 'okx-primary' }, withSkipped.context)
    expect(withSkipped.logs).toEqual([{
      level: 'info',
      message: 'retrospect.trade-sync result=succeeded connectionId=okx-primary skipped=1 skippedSymbols=derivative:BTCUSD_PERP:unsupported-symbol'
    }])
    expect(withSkipped.logs).toHaveLength(1)
  })

  it('保留期清理 handler 只调 pruneSyncRuns 并写结论；失败写失败计数', async () => {
    const fake = fakeRuntime()
    const service = serviceOf({ pruneSyncRuns: vi.fn(async () => 5) })
    registerRetrospectTradeJobs(service, fake.runtime)
    const ok = contextOf('prune-1')
    await fake.handlers.get('retrospect.retention-prune')!({}, ok.context)
    expect(service.pruneSyncRuns).toHaveBeenCalledTimes(1)
    expect(ok.results).toContainEqual({ counts: { total: 1, succeeded: 1, failed: 0, skipped: 0 } })

    const failing = serviceOf({ pruneSyncRuns: vi.fn(async () => { throw new Error('boom') }) })
    const fake2 = fakeRuntime()
    registerRetrospectTradeJobs(failing, fake2.runtime)
    const bad = contextOf('prune-2')
    await fake2.handlers.get('retrospect.retention-prune')!({}, bad.context)
    expect(bad.results).toContainEqual({
      counts: { total: 1, succeeded: 0, failed: 1, skipped: 0 },
      reasonCode: 'retrospect.retention.failed'
    })
  })

  it('每次运行写一行首页 zsh 例行流水：交易同步/对账/清理的成功、失败、跳过与角色筛选', async () => {
    const added = (before: number) => readHallLines().filter((line) => line.seq > before)
    let before = readHallLines().at(-1)?.seq ?? 0
    const okFake = fakeRuntime()
    registerRetrospectTradeJobs(serviceOf({ syncTrades: vi.fn(async () => ({ ok: true as const })) }), okFake.runtime)
    await okFake.handlers.get('retrospect.trade-sync')!({ connectionId: 'okx-primary' }, contextOf('zsh-ok').context)
    let lines = added(before)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      routine: true, actorKey: 'zodiac-horse',
      text: '午马 · 持仓复盘 · 交易同步 · OKX（欧易） · 已完成'
    })

    // 对账动作名单独成行
    before = readHallLines().at(-1)?.seq ?? 0
    await okFake.handlers.get('retrospect.trade-reconcile')!({ connectionId: 'okx-primary' }, contextOf('zsh-rec').context)
    lines = added(before)
    expect(lines).toHaveLength(1)
    expect(lines[0]?.text).toBe('午马 · 持仓复盘 · 交易对账 · OKX（欧易） · 已完成')

    before = readHallLines().at(-1)?.seq ?? 0
    const failFake = fakeRuntime()
    registerRetrospectTradeJobs(serviceOf({
      syncTrades: vi.fn(async () => ({ ok: false as const, errorCode: 'source-unreadable' as const }))
    }), failFake.runtime)
    await failFake.handlers.get('retrospect.trade-sync')!({ connectionId: 'okx-primary' }, contextOf('zsh-fail').context)
    lines = added(before)
    expect(lines).toHaveLength(1)
    expect(lines[0]?.text).toBe('午马 · 持仓复盘 · 交易同步 · OKX（欧易） · 失败 · 数据读不到')
    expect(lines[0]?.parts?.some((part) => part.kind === 'failure' && part.text === '失败')).toBe(true)

    before = readHallLines().at(-1)?.seq ?? 0
    const skipFake = fakeRuntime()
    registerRetrospectTradeJobs(serviceOf({
      syncTrades: vi.fn(async () => ({ ok: false as const, errorCode: 'not-enabled' as const }))
    }), skipFake.runtime)
    await skipFake.handlers.get('retrospect.trade-sync')!({ connectionId: 'okx-primary' }, contextOf('zsh-skip').context)
    lines = added(before)
    expect(lines).toHaveLength(1)
    expect(lines[0]?.text).toBe('午马 · 持仓复盘 · 交易同步 · OKX（欧易） · 已跳过 · 连接未启用')

    before = readHallLines().at(-1)?.seq ?? 0
    const pruneFake = fakeRuntime()
    registerRetrospectTradeJobs(serviceOf({ pruneSyncRuns: vi.fn(async () => 5) }), pruneFake.runtime)
    await pruneFake.handlers.get('retrospect.retention-prune')!({}, contextOf('zsh-prune').context)
    lines = added(before)
    expect(lines).toHaveLength(1)
    expect(lines[0]?.text).toBe('午马 · 持仓复盘 · 保留期清理 · 已完成 · 清理 5 条')

    before = readHallLines().at(-1)?.seq ?? 0
    const pruneFailFake = fakeRuntime()
    registerRetrospectTradeJobs(serviceOf({
      pruneSyncRuns: vi.fn(async () => { throw new Error('boom') })
    }), pruneFailFake.runtime)
    await pruneFailFake.handlers.get('retrospect.retention-prune')!({}, contextOf('zsh-prune-fail').context)
    lines = added(before)
    expect(lines).toHaveLength(1)
    expect(lines[0]?.text).toBe('午马 · 持仓复盘 · 保留期清理 · 失败 · 清理没有完成')

    // 所有新流水行都是午马角色的例行灰行，无进行中、无凭据
    const horseLines = readHallLines().filter((line) => line.actorKey === 'zodiac-horse')
    expect(horseLines.length).toBeGreaterThan(0)
    expect(horseLines.every((line) => line.routine === true)).toBe(true)
    expect(JSON.stringify(readHallLines())).not.toContain('进行中')
    expect(JSON.stringify(readHallLines())).not.toMatch(/apiKey|apiSecret|secret-value|signature/u)
  })
})
