import { afterEach, describe, expect, it, vi } from 'vitest'

const runtimeState = vi.hoisted(() => ({ runtime: undefined as unknown }))

vi.mock('@platform/desktop/main/analysisRuntimeAssembly', () => ({
  currentPlatformAnalysisRuntime: () => runtimeState.runtime
}))

import type { PositioningGateState } from '../analysis/positioningTriggerEvaluation'
import {
  enqueuePositioningSettlementAnalysis,
  positioningSettlementPointsOf,
  POSITIONING_SETTLEMENT_TRIGGER_KEY
} from './positioningSettlementTrigger'

function stateOf(asOf: string, next?: Readonly<{ btc?: string; eth?: string }>): PositioningGateState {
  return {
    asOf,
    assets: {
      BTC: { ...(next?.btc === undefined ? {} : { fundingNextSettlementAt: next.btc }) },
      ETH: { ...(next?.eth === undefined ? {} : { fundingNextSettlementAt: next.eth }) }
    }
  }
}

afterEach(() => {
  runtimeState.runtime = undefined
  vi.restoreAllMocks()
})

describe('戌狗结算点定期快评：窗口、按结算点建组与去重', () => {
  it('按 nextFundingTime−8h 取结算点：只在结算后 15 分钟窗口内返回，BTC/ETH 同一结算点只算一个', () => {
    const next = { btc: '2026-12-24T08:00:00.000Z', eth: '2026-12-24T08:00:00.000Z' }
    expect(positioningSettlementPointsOf(stateOf('2026-12-24T00:10:00.000Z', next))).toEqual(['2026-12-24T00:00:00.000Z'])
    expect(positioningSettlementPointsOf(stateOf('2026-12-24T00:15:00.000Z', next))).toEqual(['2026-12-24T00:00:00.000Z'])
    expect(positioningSettlementPointsOf(stateOf('2026-12-24T00:15:01.000Z', next))).toEqual([])
    expect(positioningSettlementPointsOf(stateOf('2026-12-24T07:59:00.000Z', next))).toEqual([])
    expect(positioningSettlementPointsOf(stateOf('2026-12-24T00:10:00.000Z'))).toEqual([])
  })

  it('一结算点一个事件组、一次按组入队；同结算点已有运行回 duplicate 不再入队，不同结算点各自一份', async () => {
    const groups = new Map<string, unknown>()
    const runs: Array<{ eventGroupId: string }> = []
    const calls: Array<Readonly<{ eventGroupId: string; triggerKey?: string; moduleId?: string }>> = []
    runtimeState.runtime = {
      runtime: {
        repository: {
          getEventGroup: (id: string) => groups.get(id),
          appendEventGroup: (group: unknown) => { groups.set((group as { id: string }).id, group) },
          listRuns: () => runs
        },
        requestGroupCorrection: async (eventGroupId: string, triggerKey?: string, moduleId?: string) => {
          calls.push({ eventGroupId, triggerKey, moduleId })
          runs.push({ eventGroupId })
          return { eventGroupId, queued: true as const }
        }
      }
    }
    expect(await enqueuePositioningSettlementAnalysis({ settlementAt: '2026-12-24T00:00:00.000Z' })).toBe('queued')
    expect(await enqueuePositioningSettlementAnalysis({ settlementAt: '2026-12-24T00:00:00.000Z' })).toBe('duplicate')
    expect(await enqueuePositioningSettlementAnalysis({ settlementAt: '2026-12-24T08:00:00.000Z' })).toBe('queued')
    expect(calls).toHaveLength(2)
    expect(calls.map(call => call.triggerKey)).toEqual([POSITIONING_SETTLEMENT_TRIGGER_KEY, POSITIONING_SETTLEMENT_TRIGGER_KEY])
    expect(calls.map(call => call.moduleId)).toEqual(['open-interest', 'open-interest'])
    expect(calls[0]!.eventGroupId).toContain('2026-12-24T00:00:00.000Z')
    expect(calls[1]!.eventGroupId).toContain('2026-12-24T08:00:00.000Z')
    expect(groups.size).toBe(2)
    expect([...groups.values()]).toEqual([
      expect.objectContaining({
        groupType: 'funding', mergeKey: 'positioning|settlement|2026-12-24T00:00:00.000Z',
        firstObservedAt: '2026-12-24T00:00:00.000Z'
      }),
      expect.objectContaining({
        groupType: 'funding', mergeKey: 'positioning|settlement|2026-12-24T08:00:00.000Z',
        firstObservedAt: '2026-12-24T08:00:00.000Z'
      })
    ])
  })

  it('平台分析运行时/仓库未装配：回 unavailable；非 8h 整点结算点也回 unavailable', async () => {
    runtimeState.runtime = undefined
    expect(await enqueuePositioningSettlementAnalysis({ settlementAt: '2026-12-24T00:00:00.000Z' })).toBe('unavailable')
    runtimeState.runtime = { runtime: { repository: {}, requestGroupCorrection: async () => ({ eventGroupId: 'x', queued: true as const }) } }
    expect(await enqueuePositioningSettlementAnalysis({ settlementAt: '2026-12-24T00:00:01.000Z' })).toBe('unavailable')
  })
})
