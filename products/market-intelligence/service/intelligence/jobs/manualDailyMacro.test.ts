import { describe, expect, it, vi } from 'vitest'

import { isDailyMacroDue } from '@capabilities/market-watch/browser'
import { analysisRunLineOf } from '../analysis-runtime/analysisTriggerSourcePolicy'
import { dshAnalysisRoleForTrigger } from '@products/market-intelligence/service/intelligence/analysis-runtime/analysisDshRoles'
import { triggerOriginOf } from '@capabilities/briefing/browser'
import { startScheduledDailyMacro } from '@capabilities/macro-research'

/**
 * 每日兜底（用户 2026-12-08「宁可每天一条，也不要两天静默」）：
 * 一天一次、UTC 日桶、22:15Z 之后、辰龙写、记日历线额度、分类叫「每日宏观」。
 */
describe('每日兜底：一天一次、22:15Z 之后', () => {
  it('is not due before 22:15Z, due after it, and only once per UTC day', () => {
    expect(isDailyMacroDue({ now: '2026-12-09T22:14:00.000Z', lastRunAt: null })).toBe(false)
    expect(isDailyMacroDue({ now: '2026-12-09T22:15:00.000Z', lastRunAt: null })).toBe(true)
    // 今天已经跑过 → 不再跑（UTC 日桶）。
    expect(isDailyMacroDue({ now: '2026-12-09T23:50:00.000Z', lastRunAt: '2026-12-09T22:16:00.000Z' })).toBe(false)
    // 跨过 UTC 日界线 → 又是新的一天。
    expect(isDailyMacroDue({ now: '2026-12-10T22:16:00.000Z', lastRunAt: '2026-12-09T22:16:00.000Z' })).toBe(true)
  })

  it('is written by 辰龙 and lands on the calendar line, not the event line', () => {
    expect(dshAnalysisRoleForTrigger('schedule.macro.daily', 'ust-rates')?.agentId).toBe('zodiac-dragon')
    expect(analysisRunLineOf('schedule.macro.daily')).toBe('calendar')
  })

  it('shows a reader-readable category instead of an unknown source', () => {
    expect(triggerOriginOf({ triggerKey: 'schedule.macro.daily' }))
      .toEqual({ kind: 'schedule', category: 'macroDaily' })
  })
})

describe('每日兜底的入队一跳', () => {
  const repository = () => {
    const groups: any[] = []
    const runs: any[] = []
    return {
      groups, runs,
      listEventGroups: () => groups,
      appendEventGroup: (group: any) => groups.push(group),
      listRuns: () => runs
    }
  }

  it('enqueues once, with its own常驻组 and the daily trigger key', async () => {
    const repo = repository()
    const enqueue = vi.fn(async (eventGroupId: string) => ({ eventGroupId, queued: true as const }))
    const deps = { repository: repo, requestGroupCorrection: () => enqueue, now: () => '2026-12-09T22:16:00.000Z' }
    await expect(startScheduledDailyMacro(deps)).resolves.toBe('queued')
    expect(repo.groups).toHaveLength(1)
    expect(repo.groups[0]!.id.startsWith('mi-eg-')).toBe(true)
    expect(enqueue).toHaveBeenCalledWith(repo.groups[0]!.id, 'schedule.macro.daily', 'ust-rates')
    // 记一条「今天跑过了」，再跳一次就不跑（防重启后重复）。
    repo.runs.push({ triggerKey: 'schedule.macro.daily', queuedAt: '2026-12-09T22:16:00.000Z' })
    await expect(startScheduledDailyMacro(deps)).resolves.toBe('not-due')
    expect(enqueue).toHaveBeenCalledTimes(1)
  })

  it('does nothing before the due time', async () => {
    const repo = repository()
    const enqueue = vi.fn()
    await expect(startScheduledDailyMacro({ repository: repo, requestGroupCorrection: () => enqueue as never, now: () => '2026-12-09T12:00:00.000Z' }))
      .resolves.toBe('not-due')
    expect(enqueue).not.toHaveBeenCalled()
    expect(repo.groups).toHaveLength(0)
  })
})
