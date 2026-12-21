import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { describe, expect, it, vi } from 'vitest'

import type { EventGroup } from '@capabilities/briefing/browser'
import { createMarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'

/**
 * 空组清扫的门槛（2026-12-14 真机）。
 *
 * 周档 11:02:12.676Z 建组、11:02:12.939Z 启动清扫跑了一遍，4 秒后组就没了：清扫的「无人引用」
 * 判据没有年龄门槛，刚建的空组（还没运行、没有摘要）当场被删。这里钉住两条：新建的空组留下，
 * 老于结论截止时刻的空组照旧收走；删除时留一行可查的日志。
 */
function emptyGroup(id: string, createdAt: string): EventGroup {
  return {
    id, schemaVersion: 1, status: 'open', groupType: 'cross-asset', mergeKey: `cross-asset|weekly|${id}`,
    firstObservedAt: createdAt, lastObservedAt: createdAt, reviewDeadlineAt: createdAt,
    eventRefs: [], triggerCount: 0, reviewCount: 0, currentSummaryId: null,
    supersededByGroupId: null, revision: 1, createdAt, updatedAt: createdAt
  }
}

describe('empty event group retention', () => {
  it('keeps a freshly created empty group and collects it only once it is old enough', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    try {
      repository.appendEventGroup(emptyGroup('mi-eg-fresh', '2026-12-14T11:02:12.676Z'))
      // The sweep runs while the group is minutes old: nothing names it yet, and that is why the
      // old predicate deleted it. It must survive until a conclusion's lifetime has passed.
      repository.retention({
        conclusionCutoffIso: '2026-11-30T11:02:16.000Z',
        ledgerCutoffIso: '2000-01-01T00:00:00.000Z',
        triggerLedgerCutoffIso: '2000-01-01T00:00:00.000Z'
      })
      expect(repository.getEventGroup('mi-eg-fresh')).toBeDefined()
      expect(log.mock.calls.some(args => String(args[0]).includes('MI_ANALYSIS_EMPTY_GROUPS_PRUNED'))).toBe(false)

      // A later pass whose cutoff has passed the group's creation time collects it, and says so.
      repository.retention({
        conclusionCutoffIso: '2026-12-20T00:00:00.000Z',
        ledgerCutoffIso: '2000-01-01T00:00:00.000Z',
        triggerLedgerCutoffIso: '2000-01-01T00:00:00.000Z'
      })
      expect(repository.getEventGroup('mi-eg-fresh')).toBeUndefined()
      const pruned = log.mock.calls.map(args => String(args[0])).find(line => line.includes('MI_ANALYSIS_EMPTY_GROUPS_PRUNED'))
      expect(pruned).toBeDefined()
      expect(JSON.parse(pruned!)).toMatchObject({ marker: 'MI_ANALYSIS_EMPTY_GROUPS_PRUNED', deleted: 1 })
    } finally {
      log.mockRestore()
      repository.close()
    }
  })
})
