import { describe, expect, it, vi } from 'vitest'

import type { AnalysisRun, EventGroup } from '../../../contracts/marketAnalysisContracts'
import { createMarketAnalysisRepository } from '../store/marketAnalysisRepository'
import {
  createManualMacroGroupEnsurer,
  createManualMacroReads,
  createManualMacroReadsFor,
  manualMacroGroupIdOf,
  manualMacroReadPolicy
} from './manualMacroRead'

/**
 * 宏观抽屉两个动作的服务层（Chief 2026-12-07）：
 * 常驻组幂等、两路读数都不可用才拒、推送按 runId 且没有就用具名原因拒。
 */
const run = (overrides: Partial<AnalysisRun> & Pick<AnalysisRun, 'id'>): AnalysisRun => ({
  schemaVersion: 1, eventGroupId: 'mi-eg-manual', snapshotId: 'mi-es-1', snapshotHash: 'h', analysisPhase: 'correction',
  triggerKey: 'manual.refresh', moduleId: 'ust-rates', status: 'succeeded', failureCode: null, failureDetailCode: null,
  queuedAt: '2026-12-07T00:00:00.000Z', startedAt: '2026-12-07T00:00:01.000Z', completedAt: '2026-12-07T00:01:00.000Z',
  modelProviderId: null, modelId: null, ...overrides
} as AnalysisRun)

function setup(overrides: Readonly<{
  rates?: boolean
  path?: boolean
  runs?: readonly AnalysisRun[]
}> = {}) {
  const groups: EventGroup[] = []
  const repository = {
    listEventGroups: () => groups,
    appendEventGroup: (group: EventGroup) => groups.push(group),
    listRuns: () => overrides.runs ?? []
  }
  const ensureGroup = createManualMacroGroupEnsurer({ repository, now: () => '2026-12-07T00:00:00.000Z', idFactory: () => 'mi-eg-manual' })
  const requestGroupCorrection = vi.fn(async (eventGroupId: string) => ({ eventGroupId, queued: true as const }))
  const sendConclusion = vi.fn(async () => ({ kind: 'accepted' as const, recordId: 'rec-1', levels: ['push'], deliveries: [] })) as never
  const reads = createManualMacroReads({
    repository, ensureGroup,
    macroRatesAvailable: () => overrides.rates ?? true,
    policyPathAvailable: async () => overrides.path ?? true,
    requestGroupCorrection,
    sendConclusion
  })
  return { groups, reads, requestGroupCorrection, sendConclusion }
}

describe('手动宏观解读的常驻组与前置', () => {
  it('连点两次只建一条「宏观手动」组（幂等），且它没有条目', async () => {
    const fixture = setup()
    await fixture.reads.start()
    await fixture.reads.start()
    expect(fixture.groups).toHaveLength(1)
    const group = fixture.groups[0]!
    expect(group).toMatchObject({ groupType: 'macro', eventRefs: [], mergeKey: manualMacroReadPolicy.groupMergeKey })
    // 两次都冻到同一组，且带着 ust-rates 的模块身份。
    expect(fixture.requestGroupCorrection).toHaveBeenCalledTimes(2)
    expect(fixture.requestGroupCorrection).toHaveBeenCalledWith(group.id, 'manual.refresh', 'ust-rates')
  })

  it('两路读数都不可用：入队前拒，码是 macro-input-unavailable，且不建组', async () => {
    const fixture = setup({ rates: false, path: false })
    await expect(fixture.reads.start()).rejects.toThrow('macro-input-unavailable')
    expect(fixture.groups).toHaveLength(0)
    expect(fixture.requestGroupCorrection).not.toHaveBeenCalled()
  })

  it('只有一路可用照跑（缺的那条由那一问写缺口）', async () => {
    const ratesOnly = setup({ rates: true, path: false })
    await expect(ratesOnly.reads.start()).resolves.toMatchObject({ queued: true })
    const pathOnly = setup({ rates: false, path: true })
    await expect(pathOnly.reads.start()).resolves.toMatchObject({ queued: true })
  })

  it('推送发给该组最近一条已完成；一条都没有就具名拒绝', async () => {
    const empty = setup()
    await expect(empty.reads.push()).rejects.toThrow('analysis-not-available')
    const withRun = setup({ runs: [run({ id: 'mi-ar-old', completedAt: '2026-12-06T00:00:00.000Z' }), run({ id: 'mi-ar-new' })] })
    await expect(withRun.reads.push()).resolves.toMatchObject({ runId: 'mi-ar-new' })
    expect(withRun.sendConclusion).toHaveBeenCalledWith({ analysisRunId: 'mi-ar-new' })
  })

  it('状态：进行中为忙，推送目标取最近一条已完成', async () => {
    const busy = setup({ runs: [run({ id: 'mi-ar-1', status: 'running', completedAt: null })] })
    await expect(busy.reads.state()).resolves.toEqual({ busy: true, pushableRunId: null })
    const done = setup({ runs: [run({ id: 'mi-ar-1' })] })
    await expect(done.reads.state()).resolves.toEqual({ busy: false, pushableRunId: 'mi-ar-1' })
  })
})

/**
 * 真机回归（2026-12-07）：常驻组的 id 必须以 `mi-eg-` 开头——存储层当场拒收裸 UUID
 * （`analysis-event-group-invalid`），那一天界面只能显示通用句，谁也不知道是哪一步。
 * 这条走**真的 repository 与真的校验**，不是替身。
 */
describe('常驻组的 id 形状（真库校验）', () => {
  it('writes the anchor group through the real repository with an mi-eg- id', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    try {
      const ensure = createManualMacroGroupEnsurer({ repository, now: () => '2026-12-07T00:00:00.000Z', idFactory: () => `mi-eg-manual-${crypto.randomUUID()}` })
      const group = ensure()
      expect(group.id.startsWith('mi-eg-')).toBe(true)
      expect(repository.getEventGroup(group.id)).toMatchObject({ groupType: 'macro', eventRefs: [] })
      // 再点一次还是同一条（幂等）。
      expect(ensure().id).toBe(group.id)
      expect(repository.listEventGroups()).toHaveLength(1)
    } finally { repository.close() }
  })

  it('a bare uuid is refused by the store — the exact 2026-12-07 failure', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    try {
      const ensure = createManualMacroGroupEnsurer({ repository, now: () => '2026-12-07T00:00:00.000Z', idFactory: () => crypto.randomUUID() })
      expect(() => ensure()).toThrow('analysis-event-group-invalid')
    } finally { repository.close() }
  })
})

/**
 * 装配那条路（真机 2026-12-07 的复发点）：调用方给的是裸 UUID，`createManualMacroReadsFor`
 * 必须自己补成 `mi-eg-` 再落库——否则 start() 在 ensureGroup 那一步抛，按钮永远失败。
 * 这条走真的 repository、真的校验，并断言 start() 真的把组 id 交给了入队那一步。
 */
describe('装配层：start() 建组并入队（真库）', () => {
  it('turns a bare uuid into a stored group and hands its id to the enqueue step', async () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    const requestGroupCorrection = vi.fn(async (eventGroupId: string) => ({ eventGroupId, queued: true as const }))
    try {
      const reads = createManualMacroReadsFor({
        runtime: { repository, requestGroupCorrection, sendConclusion: vi.fn() as never },
        queryMacroRatesSnapshot: () => ({ ok: true }),
        queryPolicyPath: async () => ({ state: 'available' }),
        now: () => '2026-12-07T10:00:00.000Z',
        idFactory: () => crypto.randomUUID()
      })
      await expect(reads.start()).resolves.toMatchObject({ queued: true })
      const groups = repository.listEventGroups()
      expect(groups).toHaveLength(1)
      expect(groups[0]!.id.startsWith('mi-eg-')).toBe(true)
      expect(requestGroupCorrection).toHaveBeenCalledWith(groups[0]!.id, 'manual.refresh', 'ust-rates')
    } finally { repository.close() }
  })

  it('keeps an already-prefixed id as it is', () => {
    expect(manualMacroGroupIdOf('mi-eg-manual-x')).toBe('mi-eg-manual-x')
    expect(manualMacroGroupIdOf('uuid-x')).toBe('mi-eg-manual-uuid-x')
  })
})
