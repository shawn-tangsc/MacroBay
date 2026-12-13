import { describe, expect, it, vi } from 'vitest'

import { analysisManualEntryWiring } from './marketAnalysisIpc'
import { marketStateWeeklyTriggerKey } from '../jobs/marketStateWeeklyRegimeJob'
import { sessionProfileIdForRun } from '../analysis/analysisSessionProfiles'

/**
 * 「立即分析」下拉里的**子鼠 · 市场状态（每周）**（用户 2026-12-13 拍板；Chief 定口径）。
 *
 * 四条判据，都在这一层：
 * ① 与定时周档**逐字同一组入参**：触发键 `market-state.weekly.<ISO周>`、模块 `market-state`；
 * ② 同一周跑两次不再新增一次运行（那正是「同一周不会出现两条预测」的唯一防线）；
 * ③ 走的是**周档题面**（`market-state-weekly`），不是盘中六问；
 * ④ 这一项落在一个真组上（`cross-asset|weekly|<周>`），复用定时那一跳，不另造一条分析路径。
 */
const AT = new Date('2026-12-13T04:00:00.000Z')
const WEEK_KEY = marketStateWeeklyTriggerKey(AT)

function runtimeOf(): Readonly<{
  wiring: ReturnType<typeof analysisManualEntryWiring>
  groups: Array<{ id: string; mergeKey: string }>
  runs: Array<{ triggerKey: string; moduleId?: string }>
  enqueue: ReturnType<typeof vi.fn>
}> {
  const groups: Array<{ id: string; mergeKey: string }> = []
  const runs: Array<{ triggerKey: string; moduleId?: string }> = []
  const enqueue = vi.fn(async (eventGroupId: string, triggerKey?: string, moduleId?: string) => {
    // 入队就是「这一周有一次运行」：`not-due` 判据读的正是这张表。
    runs.push({ triggerKey: String(triggerKey), moduleId })
    return { eventGroupId, queued: true as const }
  })
  const runtime = {
    readNewsInterpretation: vi.fn(),
    requestNewsInterpretation: vi.fn(),
    requestGroupCorrection: enqueue,
    repository: {
      listEventGroups: () => groups,
      appendEventGroup: (group: { id: string; mergeKey: string }) => { groups.push({ id: group.id, mergeKey: group.mergeKey }) },
      listRuns: () => runs
    }
  }
  return { wiring: analysisManualEntryWiring(runtime as never), groups, runs, enqueue }
}

describe('立即分析 · 子鼠（每周）', () => {
  it('runs this week\'s weekly regime: same trigger key, same module, own group', async () => {
    const { wiring, groups, runs, enqueue } = runtimeOf()
    const outcome = await wiring.requestWeeklyRegime!()

    expect(outcome).toEqual({ state: 'queued', eventGroupId: expect.any(String) })
    expect(groups).toHaveLength(1)
    // 组按周分：上一周的组不会被这一周复用。
    expect(groups[0]!.mergeKey).toBe(`cross-asset|weekly|${WEEK_KEY.slice('market-state.weekly.'.length)}`)
    // ① 触发键是本周的周档键、模块仍是 market-state（与定时周档逐字同一组入参）。
    expect(enqueue).toHaveBeenCalledWith(groups[0]!.id, WEEK_KEY, 'market-state')
    expect(runs).toEqual([{ triggerKey: WEEK_KEY, moduleId: 'market-state' }])
    // ③ 它落在周档题面上，不是盘中六问。
    expect(sessionProfileIdForRun({ triggerKey: runs[0]!.triggerKey, zodiacKey: 'market-state' })).toBe('market-state-weekly')
  })

  it('refuses a second run in the same week instead of queueing another one', async () => {
    const { wiring, groups, runs, enqueue } = runtimeOf()
    await wiring.requestWeeklyRegime!()
    const second = await wiring.requestWeeklyRegime!()

    // ② 本周那一次就是这份判断：第二次点不再排运行，因此也不会有第二条预测。
    expect(second).toEqual({ state: 'not-due' })
    expect(enqueue).toHaveBeenCalledTimes(1)
    expect(runs).toHaveLength(1)
    expect(groups).toHaveLength(1)
  })
})
