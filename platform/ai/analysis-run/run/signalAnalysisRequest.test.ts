import { describe, expect, it, vi } from 'vitest'

import type { JobRuntime } from '@platform/jobs'

import { signalRevisionPolicy } from './analysisSignalRevisionPolicy'
import { signalRunRetryPolicy } from './analysisSignalRunRetryPolicy'
import { signalWakeCooldownPolicy } from './signalWakeCooldownPolicy'
import {
  createSignalAnalysisRequest,
  type SignalAnalysisEntryLike,
  type SignalAnalysisSignal
} from './signalAnalysisRequest'

type Entry = SignalAnalysisEntryLike & Readonly<{ window: unknown }>

function entryOf(overrides: Partial<SignalAnalysisSignal> = {}): Entry {
  return {
    signal: {
      moduleId: 'open-interest',
      ruleId: 'liq-band-near',
      severity: 'medium',
      observedAt: '2026-12-27T00:00:00.000Z',
      values: { distancePct: 2.4, thicknessShare: 30 },
      dedupeKey: 'open-interest:liq-band-near:btc:2026-12-27T00:00:00.000Z',
      readiness: 'available',
      triggerOwner: 'module-signal',
      ...overrides
    },
    window: { unit: 'buckets', amount: 1, bucketMs: 15 * 60_000, upperBoundMs: 15 * 60_000 }
  }
}

function harness() {
  let now = '2026-12-27T00:00:00.000Z'
  let id = 0
  const groups = new Map<string, Record<string, unknown>>()
  const runs: unknown[] = []
  const ledger: Array<Record<string, unknown>> = []
  const triggers = new Map<string, { id: string; decision: string; reasonCode: string; analysisRunId: string | null; values?: Record<string, number>; severity?: string }>()
  const enqueued: unknown[] = []
  const repository = {
    listRuns: () => runs,
    findEventGroupByMergeKey: (mergeKey: string) => groups.get(mergeKey),
    appendEventGroup: (group: Record<string, unknown>) => {
      groups.set(String(group.mergeKey), group)
    },
    appendTriggerLedger: (row: Record<string, unknown>) => {
      ledger.push(row)
      return row.id
    },
    listTriggerLedger: (eventGroupId: string) => ledger.filter(row => row.eventGroupId === eventGroupId),
    appendSignalTrigger: (value: Readonly<{
      id: string; eventGroupId: string; triggerKey: string; changeHash: string
      reasonCode: string; evidence: unknown; createdAt: string
    }>) => {
      const key = `${value.eventGroupId}|${value.triggerKey}|${value.changeHash}`
      const existing = triggers.get(key)
      if (existing !== undefined) return { id: existing.id, created: false, previous: existing }
      const evidence = value.evidence as { signals?: readonly { values?: Record<string, number>; severity?: string }[] } | null
      const first = evidence?.signals?.[0]
      const row = {
        id: value.id, decision: 'queued', reasonCode: value.reasonCode, analysisRunId: null as string | null,
        ...(first?.values === undefined ? {} : { values: first.values }),
        ...(first?.severity === undefined ? {} : { severity: first.severity })
      }
      triggers.set(key, row)
      ledger.push({
        id: value.id, eventGroupId: value.eventGroupId, triggerKey: value.triggerKey, changeHash: value.changeHash,
        decision: 'queued', reasonCode: value.reasonCode, snapshotHash: null, analysisRunId: null, createdAt: value.createdAt
      })
      return { id: value.id, created: true, previous: null }
    },
    getRun: () => undefined,
    rewriteSignalTrigger: () => undefined,
    updateTriggerLedgerDecision: (rowId: string, decision: string, reasonCode: string) => {
      const row = ledger.find(candidate => candidate.id === rowId)
      if (row !== undefined) { row.decision = decision; row.reasonCode = reasonCode }
    }
  }
  const jobRuntime = {
    listRuns: () => [],
    enqueueDefinition: vi.fn(async (definition: unknown) => {
      enqueued.push(definition)
      return { id: `job-${enqueued.length}` }
    })
  } as unknown as JobRuntime
  const service = createSignalAnalysisRequest<Entry, 'funding'>({
    repository: repository as never,
    jobRuntime,
    now: () => now,
    idFactory: () => `id-${++id}`,
    isEnabled: async () => true,
    policy: {
      version: 'test',
      mergeKeyPrefix: 'signal',
      freezeUnavailableReasonCode: 'signal-freeze-unavailable',
      batchOversizedReasonCode: 'signal-batch-oversized',
      queuedReasonCodes: { medium: 'signal-medium-triggered', high: 'signal-high-triggered' },
      queuedRuleReasonCodes: []
    },
    triggerKeyOf: signal => `signal.${signal.moduleId}.${signal.ruleId}`,
    queuedEvidenceOf: signals => ({
      signalCount: signals.length,
      signals: signals.map(({ signal }) => ({
        severity: signal.severity, observedAt: signal.observedAt,
        window: { unit: 'buckets', amount: 1, bucketMs: 15 * 60_000, upperBoundMs: 15 * 60_000 },
        values: signal.values, moduleId: signal.moduleId, ruleId: signal.ruleId,
        asset: null, dedupeKey: signal.dedupeKey
      }))
    }),
    mergeKeyOf: (primary) => `signal|${primary.signal.moduleId}|${primary.signal.observedAt.slice(0, 10)}`,
    isStateMachineWakeTriggerKey: () => false,
    phaseOf: () => 'initial',
    interpretationKindOf: () => 'market',
    reviewWindowMs: 120 * 60_000,
    signalRevisionPolicy,
    signalRunRetryPolicy,
    signalWakeCooldownPolicy,
    isShapeMismatchLedgerError: () => false,
    isRewriteRefusedLedgerError: () => false,
    freezeJob: { handlerId: 'freeze', definitionIdPrefix: 'freeze:', title: 'Freeze' }
  })
  return {
    service,
    enqueued,
    ledger,
    triggers,
    setNow: (next: string) => { now = next }
  }
}

const requestOf = (signal: Partial<SignalAnalysisSignal>) => ({ signals: [entryOf(signal)], groupType: 'funding' as const })

describe('信号唤醒冷却：状态变化旁路，旧行为不变', () => {
  it('stateChanged=true 在 1 小时内再次命中立即入队，不被 market-state-cooldown 吞掉', async () => {
    const h = harness()
    expect((await h.service(requestOf({ values: { distancePct: 2.4, thicknessShare: 30, stateChanged: 1 } }))).state).toBe('queued')
    h.setNow('2026-12-27T00:15:00.000Z')
    const second = await h.service(requestOf({
      observedAt: '2026-12-27T00:15:00.000Z',
      dedupeKey: 'open-interest:liq-band-near:btc:2026-12-27T00:15:00.000Z',
      values: { distancePct: 2.4, thicknessShare: 30, stateChanged: 1 }
    }))
    expect(second.state).toBe('queued')
    expect(h.enqueued).toHaveLength(2)
  })

  it('未带 stateChanged 的旧模块仍在 1 小时内被冷却挡掉，账本记 market-state-cooldown', async () => {
    const h = harness()
    await h.service(requestOf({ moduleId: 'market-state', ruleId: 'range-break' }))
    h.setNow('2026-12-27T00:15:00.000Z')
    const second = await h.service(requestOf({
      moduleId: 'market-state', ruleId: 'range-break',
      observedAt: '2026-12-27T00:15:00.000Z',
      dedupeKey: 'market-state:range-break:btc:2026-12-27T00:15:00.000Z'
    }))
    expect(second.state).toBe('duplicate')
    expect(h.enqueued).toHaveLength(1)
    expect(h.ledger.some(row => row.reasonCode === 'market-state-cooldown' && String(row.changeHash).endsWith('#cooldown'))).toBe(true)
  })
})

describe('同桶修订：显式 stateChanged 档只有 severity 升级才重跑', () => {
  it('同桶数值修订但 stateChanged=false：不产生新 run、不写 :rev1 行', async () => {
    const h = harness()
    await h.service(requestOf({ values: { distancePct: 2.4, thicknessShare: 30, stateChanged: 0 } }))
    h.setNow('2026-12-27T00:05:00.000Z')
    const second = await h.service(requestOf({ values: { distancePct: 3.1, thicknessShare: 45, stateChanged: 0 } }))
    expect(second.state).toBe('duplicate')
    expect(h.enqueued).toHaveLength(1)
    expect([...h.triggers.keys()].some(key => key.endsWith(':rev1'))).toBe(false)
  })

  it('同桶 stateChanged=true 但无 severity 升级：不产生新 run、不写 :rev1 行', async () => {
    const h = harness()
    await h.service(requestOf({ values: { distancePct: 2.4, stateChanged: 0 } }))
    h.setNow('2026-12-27T00:05:00.000Z')
    const second = await h.service(requestOf({ values: { distancePct: 2.45, stateChanged: 1 } }))
    expect(second.state).toBe('duplicate')
    expect(h.enqueued).toHaveLength(1)
    expect([...h.triggers.keys()].some(key => key.endsWith(':rev1'))).toBe(false)
  })

  it('同桶 stateChanged 反复 0/1 抖动：只推一次，不产生新 run 或 :rev1', async () => {
    const h = harness()
    await h.service(requestOf({ values: { distancePct: 2.4, stateChanged: 1 } }))
    for (const [offset, flag] of [['00:05:00.000Z', 0], ['00:10:00.000Z', 1], ['00:15:00.000Z', 0], ['00:20:00.000Z', 1]] as const) {
      h.setNow(`2026-12-27T${offset}`)
      const again = await h.service(requestOf({ values: { distancePct: 2.45, stateChanged: flag } }))
      expect(again.state).toBe('duplicate')
    }
    expect(h.enqueued).toHaveLength(1)
    expect([...h.triggers.keys()].some(key => key.endsWith(':rev1'))).toBe(false)
  })

  it('stateChanged=false 但 severity medium→high 升级：允许 :rev1 重跑', async () => {
    const h = harness()
    await h.service(requestOf({ values: { distancePct: 2.4, stateChanged: 0 }, severity: 'medium' }))
    h.setNow('2026-12-27T00:05:00.000Z')
    const second = await h.service(requestOf({ values: { distancePct: 2.4, stateChanged: 0 }, severity: 'high' }))
    expect(second.state).toBe('queued')
    expect(h.enqueued).toHaveLength(2)
    expect([...h.triggers.keys()].some(key => key.endsWith(':rev1'))).toBe(true)
  })

  it('未声明 stateChanged 的旧模块仍按原数值修订判据（20% 变化 → :rev1）', async () => {
    const h = harness()
    await h.service(requestOf({
      moduleId: 'capital', ruleId: 'stablecoin-daily-arrival',
      values: { netFlowUsd: -480_000_000 },
      dedupeKey: 'capital:stablecoin-daily-arrival:market:2026-12-27'
    }))
    h.setNow('2026-12-27T00:05:00.000Z')
    const second = await h.service(requestOf({
      moduleId: 'capital', ruleId: 'stablecoin-daily-arrival',
      values: { netFlowUsd: -624_000_000 },
      dedupeKey: 'capital:stablecoin-daily-arrival:market:2026-12-27'
    }))
    expect(second.state).toBe('queued')
    expect(h.enqueued).toHaveLength(2)
    expect([...h.triggers.keys()].some(key => key.endsWith(':rev1'))).toBe(true)
  })
})
