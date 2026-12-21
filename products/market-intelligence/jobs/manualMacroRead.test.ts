import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { describe, expect, it, vi } from 'vitest'

import { createMarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import {
  createManualMacroGroupEnsurer,
  createManualMacroReadsFor
} from '@capabilities/macro-research'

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
})
