import { describe, expect, it, vi } from 'vitest'

import type { JobContext, JobHandler, ScheduledJobDefinition } from '@platform/jobs'
import { readHallLines } from '@platform/agent-hall'

import type { ExchangeSlotView, RetrospectStateView } from '../contracts/connectionState'
import { RETROSPECT_SNAPSHOT_JOB_ID } from '../contracts/jobs'
import {
  buildRetrospectJobDefinitions,
  desiredSnapshotSchedules,
  syncRetrospectSnapshotSchedules
} from './snapshotJob'

const NOW = '2026-12-23T02:00:00.000Z'

function slotOf(overrides: Readonly<Partial<ExchangeSlotView>> & Readonly<{ exchangeId: string }>): ExchangeSlotView {
  return {
    displayName: overrides.exchangeId === 'okx'
      ? { 'zh-CN': 'OKX（欧易）', 'en-US': 'OKX' }
      : { 'zh-CN': '币安', 'en-US': 'Binance' },
    connectionId: `${overrides.exchangeId}-primary`,
    status: 'ready',
    enabled: true,
    hasCredentials: true,
    credentialFields: [],
    permissions: [],
    failureCode: null,
    writeFlags: [],
    syncPolicy: null,
    effectivePolicy: 'balanced',
    tradeSyncEnabled: false,
    lastTestAt: NOW,
    lastSuccessAt: null,
    lastError: null,
    lastSnapshotAt: null,
    lastResyncAt: null, lastTradeSyncAt: null, tradeSyncComplete: null,
    streams: [],
    ...overrides
  }
}

function stateOf(slots: readonly ExchangeSlotView[]): RetrospectStateView {
  return { syncDefaults: { policy: 'balanced' }, slots, readAt: NOW }
}

function runtimeOf() {
  const schedules = new Map<string, ScheduledJobDefinition>()
  const handlers = new Map<string, JobHandler>()
  const runtime = {
    registerHandler: vi.fn((id: string, handler: JobHandler) => { handlers.set(id, handler) }),
    setSchedule: vi.fn((definition: ScheduledJobDefinition) => { schedules.set(definition.id, definition) }),
    removeSchedule: vi.fn((id: string) => { schedules.delete(id) }),
    listSchedules: vi.fn(() => [...schedules.values()])
  }
  return { runtime, schedules, handlers }
}

function contextOf(): { context: JobContext; results: unknown[]; logs: unknown[] } {
  const results: unknown[] = []
  const logs: unknown[] = []
  const context = {
    jobRunId: 'run-1',
    signal: new AbortController().signal,
    log: async (entry: unknown) => { logs.push(entry) },
    progress: async () => undefined,
    result: async (outcome: unknown) => { results.push(outcome) }
  } as JobContext
  return { context, results, logs }
}

describe('账户快照任务（B2-C）', () => {
  it('按连接生成定义：interval 取有效策略、id/concurrencyKey/payload 按连接隔离；手动/停用/无凭据/未实现连接不生成', () => {
    const definitions = desiredSnapshotSchedules([
      slotOf({ exchangeId: 'binance', effectivePolicy: 'balanced' }),
      slotOf({ exchangeId: 'okx', effectivePolicy: 'realtime' })
    ])
    expect(definitions.map((definition) => definition.id)).toEqual([
      `${RETROSPECT_SNAPSHOT_JOB_ID}:binance-primary`,
      `${RETROSPECT_SNAPSHOT_JOB_ID}:okx-primary`
    ])
    expect(definitions[0]).toMatchObject({
      owner: 'capability', capabilityId: 'retrospect', handlerId: RETROSPECT_SNAPSHOT_JOB_ID,
      audience: 'user', payload: { connectionId: 'binance-primary' },
      concurrencyKey: 'retrospect:binance-primary:snapshot',
      trigger: { kind: 'interval', intervalMs: 300_000, anchor: 'lastComplete' }
    })
    expect(definitions[1]?.trigger).toEqual({ kind: 'interval', intervalMs: 300_000, anchor: 'lastComplete' })
    expect(definitions[0]?.titleParams).toEqual({ exchange: { 'zh-CN': '币安', 'en-US': 'Binance' } })

    expect(desiredSnapshotSchedules([
      slotOf({ exchangeId: 'binance', effectivePolicy: 'manual' }),
      slotOf({ exchangeId: 'okx', enabled: false }),
      slotOf({ exchangeId: 'okx', hasCredentials: false, connectionId: null })
    ])).toEqual([])
  })

  it('build 注册 handler 并按当前状态排期；停用/清除/改手动后注销该连接，另一条不受影响', async () => {
    const { runtime, schedules, handlers } = runtimeOf()
    let slots: readonly ExchangeSlotView[] = [
      slotOf({ exchangeId: 'binance' }),
      slotOf({ exchangeId: 'okx' })
    ]
    const service = {
      getState: vi.fn(async () => stateOf(slots)),
      refreshSnapshot: vi.fn(async () => ({ ok: true as const }))
    }
    const definitions = await buildRetrospectJobDefinitions(service, runtime)
    expect(definitions).toHaveLength(2)
    expect(handlers.has(RETROSPECT_SNAPSHOT_JOB_ID)).toBe(true)
    expect([...schedules.keys()].sort()).toEqual([
      `${RETROSPECT_SNAPSHOT_JOB_ID}:binance-primary`,
      `${RETROSPECT_SNAPSHOT_JOB_ID}:okx-primary`
    ])

    slots = [slotOf({ exchangeId: 'binance' }), slotOf({ exchangeId: 'okx', enabled: false })]
    await syncRetrospectSnapshotSchedules(service, runtime)
    expect([...schedules.keys()]).toEqual([`${RETROSPECT_SNAPSHOT_JOB_ID}:binance-primary`])
    expect(runtime.removeSchedule).toHaveBeenCalledWith(`${RETROSPECT_SNAPSHOT_JOB_ID}:okx-primary`)

    slots = [slotOf({ exchangeId: 'binance', effectivePolicy: 'manual' }), slotOf({ exchangeId: 'okx', enabled: false })]
    await syncRetrospectSnapshotSchedules(service, runtime)
    expect(schedules.size).toBe(0)
    expect(runtime.removeSchedule).toHaveBeenCalledWith(`${RETROSPECT_SNAPSHOT_JOB_ID}:binance-primary`)
  })

  it('handler 复查失败（停用）不记失败、记 skipped；成功记 succeeded；缺 connectionId 也 skipped', async () => {
    const { runtime, handlers } = runtimeOf()
    const refreshSnapshot = vi.fn()
    const service = { getState: vi.fn(async () => stateOf([])), refreshSnapshot }
    await buildRetrospectJobDefinitions(service, runtime)
    const handler = handlers.get(RETROSPECT_SNAPSHOT_JOB_ID)!

    refreshSnapshot.mockResolvedValueOnce({ ok: true })
    const ok = contextOf()
    await handler({ connectionId: 'binance-primary' }, ok.context)
    expect(refreshSnapshot).toHaveBeenCalledWith({ connectionId: 'binance-primary' })
    expect(ok.results).toEqual([{ counts: { total: 1, succeeded: 1, failed: 0, skipped: 0 } }])

    refreshSnapshot.mockResolvedValueOnce({ ok: false, errorCode: 'not-enabled' })
    const skipped = contextOf()
    await handler({ connectionId: 'okx-primary' }, skipped.context)
    expect(skipped.results).toEqual([{
      counts: { total: 1, succeeded: 0, failed: 0, skipped: 1 },
      reasonCode: 'retrospect.snapshot.not-enabled'
    }])

    refreshSnapshot.mockResolvedValueOnce({ ok: false, errorCode: 'network-error' })
    const failed = contextOf()
    await handler({ connectionId: 'okx-primary' }, failed.context)
    expect(failed.results).toEqual([{
      counts: { total: 1, succeeded: 0, failed: 1, skipped: 0 },
      reasonCode: 'retrospect.snapshot.network-error',
      reasons: { 'retrospect.snapshot.network-error': 1 }
    }])

    const invalid = contextOf()
    await handler({}, invalid.context)
    expect(refreshSnapshot).toHaveBeenCalledTimes(3)
    expect(invalid.results).toEqual([{
      counts: { total: 1, succeeded: 0, failed: 0, skipped: 1 },
      reasonCode: 'retrospect.snapshot.invalid-payload'
    }])
  })

  it('采集任务不写工作记录：每次运行只打一行结果日志（成功/失败/跳过 + connectionId + 真实原因码）', async () => {
    const { runtime, handlers } = runtimeOf()
    const refreshSnapshot = vi.fn()
    const service = { getState: vi.fn(async () => stateOf([])), refreshSnapshot }
    await buildRetrospectJobDefinitions(service, runtime, { now: () => NOW })
    const handler = handlers.get(RETROSPECT_SNAPSHOT_JOB_ID)!

    refreshSnapshot.mockResolvedValueOnce({ ok: true })
    const ok = contextOf()
    await handler({ connectionId: 'binance-primary' }, ok.context)
    expect(ok.logs).toEqual([{
      level: 'info', message: 'retrospect.snapshot result=succeeded connectionId=binance-primary'
    }])
    expect(ok.results).toContainEqual({ counts: { total: 1, succeeded: 1, failed: 0, skipped: 0 } })

    refreshSnapshot.mockResolvedValueOnce({ ok: false, errorCode: 'network-error' })
    const failed = contextOf()
    await handler({ connectionId: 'okx-primary' }, failed.context)
    expect(failed.logs).toEqual([{
      level: 'warn',
      message: 'retrospect.snapshot result=failed connectionId=okx-primary reason=network-error'
    }])

    refreshSnapshot.mockResolvedValueOnce({ ok: false, errorCode: 'not-enabled' })
    const skipped = contextOf()
    await handler({ connectionId: 'okx-primary' }, skipped.context)
    expect(skipped.logs).toEqual([{
      level: 'info',
      message: 'retrospect.snapshot result=skipped connectionId=okx-primary reason=not-enabled'
    }])
    expect(skipped.results).toContainEqual({
      counts: { total: 1, succeeded: 0, failed: 0, skipped: 1 },
      reasonCode: 'retrospect.snapshot.not-enabled'
    })
  })

  it('每次运行写一行首页 zsh 例行流水：成功/失败/跳过带角色与交易所显示名，无「进行中」、无凭据', async () => {
    const { runtime, handlers } = runtimeOf()
    const refreshSnapshot = vi.fn()
    const slots = [slotOf({ exchangeId: 'binance' }), slotOf({ exchangeId: 'okx' })]
    const service = { getState: vi.fn(async () => stateOf(slots)), refreshSnapshot }
    await buildRetrospectJobDefinitions(service, runtime)
    const handler = handlers.get(RETROSPECT_SNAPSHOT_JOB_ID)!
    const added = (before: number) => readHallLines().filter((line) => line.seq > before)

    refreshSnapshot.mockResolvedValueOnce({ ok: true })
    let before = readHallLines().at(-1)?.seq ?? 0
    await handler({ connectionId: 'binance-primary' }, contextOf().context)
    let lines = added(before)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      routine: true, actorKey: 'zodiac-horse',
      text: '午马 · 持仓复盘 · 账户快照 · 币安 · 已完成'
    })
    expect(lines[0]?.parts).toBeUndefined()

    refreshSnapshot.mockResolvedValueOnce({ ok: false, errorCode: 'network-error' })
    before = readHallLines().at(-1)?.seq ?? 0
    await handler({ connectionId: 'okx-primary' }, contextOf().context)
    lines = added(before)
    expect(lines).toHaveLength(1)
    expect(lines[0]?.text).toBe('午马 · 持仓复盘 · 账户快照 · OKX（欧易） · 失败 · 暂时连不上交易所')
    expect(lines[0]?.parts?.some((part) => part.kind === 'failure' && part.text === '失败')).toBe(true)

    refreshSnapshot.mockResolvedValueOnce({ ok: false, errorCode: 'not-enabled' })
    before = readHallLines().at(-1)?.seq ?? 0
    await handler({ connectionId: 'okx-primary' }, contextOf().context)
    lines = added(before)
    expect(lines).toHaveLength(1)
    expect(lines[0]?.text).toBe('午马 · 持仓复盘 · 账户快照 · OKX（欧易） · 已跳过 · 连接未启用')

    before = readHallLines().at(-1)?.seq ?? 0
    await handler({}, contextOf().context)
    lines = added(before)
    expect(lines).toHaveLength(1)
    expect(lines[0]?.text).toBe('午马 · 持仓复盘 · 账户快照 · 已跳过 · 任务参数无效')
    expect(JSON.stringify(readHallLines())).not.toContain('进行中')
    expect(JSON.stringify(readHallLines())).not.toMatch(/apiKey|apiSecret|secret-value|signature/u)
  })
})
