import { describe, expect, it, vi } from 'vitest'

import { analysisManualEntryWiring } from './marketAnalysisIpc'
import { marketStateWeeklyTriggerKey } from '@capabilities/market-watch'
import { sessionProfileIdForRun } from '../../../analysis-runtime/analysisSessionProfiles'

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

/**
 * 时钟固定在 `AT`：这一项按**现在**算本周周键，不固定的话测试一到周日/周一交界就会换周
 * （2026-12-14 就是这样红的：夹具按 12-13 算 W50，实现按真实时间算 W51）。
 */
function fixedClock<T>(run: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(AT)
  return run().finally(() => vi.useRealTimers())
}

function runtimeOf(): Readonly<{
  wiring: ReturnType<typeof analysisManualEntryWiring>
  groups: Array<{ id: string; mergeKey: string }>
  runs: Array<{ id: string; triggerKey: string; moduleId?: string; status: string; queuedAt: string }>
  enqueue: ReturnType<typeof vi.fn>
  /** 本周上一份的「结论里写了什么」：给了才读得到，没给就是读不到。 */
  conclusions: Map<string, { summary?: string }>
}> {
  const groups: Array<{ id: string; mergeKey: string }> = []
  const runs: Array<{ id: string; triggerKey: string; moduleId?: string; status: string; queuedAt: string }> = []
  const conclusions = new Map<string, { summary?: string }>()
  const enqueue = vi.fn(async (eventGroupId: string, triggerKey?: string, moduleId?: string, retryOfRunId?: string) => {
    // 入队就是「这一周有一次运行」：`not-due` 判据读的正是这张表。
    runs.push({
      id: `mi-ar-${runs.length + 1}`, triggerKey: String(triggerKey), moduleId,
      status: 'queued', queuedAt: AT.toISOString(), ...(retryOfRunId === undefined ? {} : { retryOfRunId })
    } as never)
    return { eventGroupId, queued: true as const }
  })
  const runtime = {
    readNewsInterpretation: vi.fn(),
    requestNewsInterpretation: vi.fn(),
    requestGroupCorrection: enqueue,
    repository: {
      listEventGroups: () => groups,
      appendEventGroup: (group: { id: string; mergeKey: string }) => { groups.push({ id: group.id, mergeKey: group.mergeKey }) },
      listRuns: () => runs,
      getSummaryForRun: (runId: string) => {
        const conclusion = conclusions.get(runId)
        return conclusion === undefined ? undefined : { conclusion }
      }
    }
  }
  return { wiring: analysisManualEntryWiring(runtime as never), groups, runs, enqueue, conclusions }
}

describe('立即分析 · 子鼠（每周）', () => {
  it('runs this week\'s weekly regime: same trigger key, same module, own group', async () => {
    const { wiring, groups, runs, enqueue } = runtimeOf()
    const outcome = await fixedClock(() => wiring.requestWeeklyRegime!())

    expect(outcome).toEqual({ state: 'queued', eventGroupId: expect.any(String) })
    expect(groups).toHaveLength(1)
    // 组按周分：上一周的组不会被这一周复用。
    expect(groups[0]!.mergeKey).toBe(`cross-asset|weekly|${WEEK_KEY.slice('market-state.weekly.'.length)}`)
    // ① 触发键是本周的周档键、模块仍是 market-state（与定时周档逐字同一组入参）。
    expect(enqueue).toHaveBeenCalledWith(groups[0]!.id, WEEK_KEY, 'market-state')
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ triggerKey: WEEK_KEY, moduleId: 'market-state' })
    // ③ 它落在周档题面上，不是盘中六问。
    expect(sessionProfileIdForRun({ triggerKey: runs[0]!.triggerKey, zodiacKey: 'market-state' })).toBe('market-state-weekly')
  })

  it('refuses a second run in the same week instead of queueing another one', async () => {
    const { wiring, groups, runs, enqueue } = runtimeOf()
    await fixedClock(async () => {
      await wiring.requestWeeklyRegime!()
      const second = await wiring.requestWeeklyRegime!()

      // ② 本周那一次就是这份判断：第二次点不再排运行，因此也不会有第二条预测。
      expect(second).toEqual({ state: 'not-due' })
      expect(enqueue).toHaveBeenCalledTimes(1)
      expect(runs).toHaveLength(1)
      expect(groups).toHaveLength(1)
    })
  })

  it('lets the reader run it again when this week\'s conclusion named no environment', async () => {
    // 2026-12-14 真机：「判不出」那份挡住了之后所有重跑，修好的读数没处用。
    const { wiring, runs, enqueue, conclusions } = runtimeOf()
    await fixedClock(async () => {
      await wiring.requestWeeklyRegime!()
      const first = runs[0]!
      first.status = 'succeeded'
      conclusions.set(first.id, { summary: '判不出——过去三天只有加密的两条腿有数据。' })

      const again = await wiring.requestWeeklyRegime!()
      expect(again).toEqual({ state: 'queued', eventGroupId: expect.any(String) })
      // 同一个键、同一个模块，重跑指针指向上一次（attempt 由按组入队那一侧递增）。
      expect(enqueue).toHaveBeenLastCalledWith(expect.any(String), WEEK_KEY, 'market-state', first.id)
    })
  })

  it('still refuses when this week\'s conclusion did name an environment', async () => {
    const { wiring, runs, enqueue, conclusions } = runtimeOf()
    await fixedClock(async () => {
      await wiring.requestWeeklyRegime!()
      const first = runs[0]!
      first.status = 'succeeded'
      conclusions.set(first.id, { summary: '风险规避——美元走强、纳指与黄金同向回落。' })

      expect(await wiring.requestWeeklyRegime!()).toEqual({ state: 'not-due' })
      expect(enqueue).toHaveBeenCalledTimes(1)
    })
  })
})
