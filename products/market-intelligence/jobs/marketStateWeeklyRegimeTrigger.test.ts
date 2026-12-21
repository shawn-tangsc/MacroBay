import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { describe, expect, it, vi } from 'vitest'

import { dshAnalysisRoleForTrigger } from '@products/market-intelligence/analysis-runtime/analysisDshRoles'
import { analysisConclusionPushEligible } from '@capabilities/briefing'
import { createAnalysisSignificanceGate } from '../analysis-runtime/analysisSignificanceGate'
import { analysisSignificancePolicy } from '../analysis-runtime/analysisSignificanceGate'
import { sessionProfileIdForRun } from '../analysis-runtime/analysisSessionProfiles'
import { startScheduledWeeklyRegime, weeklyRegimeMergeKeyOf, type WeeklyRegimeRequest } from '@capabilities/market-watch'
import { createMarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'

/**
 * 周档的入队一跳（技术方案 184 §1.2）。
 *
 * 这一档最容易出的不是「判据错」，而是「跑起来了但谁也看不见」：不带 `moduleId` 就没有作者
 * （跑成 `text-invoker-missing`），账本里没有原因码就永不进推送。两条都在这里钉住。
 */
const request = (week = '2026-W50'): WeeklyRegimeRequest => ({
  triggerKey: `market-state.weekly.${week}`,
  moduleId: 'market-state',
  reasonCode: 'market-state-weekly',
  requestedAt: '2026-12-14T00:00:00.000Z'
})

function repository() {
  const groups: any[] = []
  const runs: any[] = []
  return {
    groups,
    runs,
    listEventGroups: () => groups,
    appendEventGroup: (group: any) => groups.push(group),
    listRuns: () => runs
  }
}

describe('周档真的造组入队，而且带对模块', () => {
  it('creates this week\'s own group and enqueues with moduleId market-state', async () => {
    const repo = repository()
    const enqueue = vi.fn(async (eventGroupId: string) => ({ eventGroupId, queued: true as const }))
    const deps = { repository: repo, requestGroupCorrection: () => enqueue, now: () => '2026-12-14T00:00:00.000Z' }

    await expect(startScheduledWeeklyRegime(deps, request())).resolves.toBe('queued')
    expect(repo.groups).toHaveLength(1)
    expect(repo.groups[0]!.mergeKey).toBe('cross-asset|weekly|2026-W50')
    expect(repo.groups[0]!.id.startsWith('mi-eg-weekly-')).toBe(true)
    // 去掉这个 moduleId，作者就认不出来（下一条用例说清后果）。
    expect(enqueue).toHaveBeenCalledWith(repo.groups[0]!.id, 'market-state.weekly.2026-W50', 'market-state')
  })

  it('does not spend a second run when this week already has one', async () => {
    const repo = repository()
    const enqueue = vi.fn(async (eventGroupId: string) => ({ eventGroupId, queued: true as const }))
    const deps = { repository: repo, requestGroupCorrection: () => enqueue, now: () => '2026-12-14T00:00:00.000Z' }
    repo.runs.push({ triggerKey: 'market-state.weekly.2026-W50', queuedAt: '2026-12-14T00:00:00.000Z' })
    await expect(startScheduledWeeklyRegime(deps, request())).resolves.toBe('not-due')
    expect(enqueue).not.toHaveBeenCalled()
    expect(repo.groups).toHaveLength(0)
  })

  it('gives each week its own group instead of reusing last week\'s', async () => {
    const repo = repository()
    const enqueue = vi.fn(async (eventGroupId: string) => ({ eventGroupId, queued: true as const }))
    const deps = { repository: repo, requestGroupCorrection: () => enqueue, now: () => '2026-12-21T00:00:00.000Z' }
    await startScheduledWeeklyRegime(deps, request('2026-W50'))
    await startScheduledWeeklyRegime(deps, request('2026-W51'))
    expect(repo.groups.map(group => group.mergeKey)).toEqual([
      'cross-asset|weekly|2026-W50',
      'cross-asset|weekly|2026-W51'
    ])
    expect(weeklyRegimeMergeKeyOf('market-state.weekly.2026-W51')).toBe('cross-asset|weekly|2026-W51')
  })

  it('refuses a key that is not a weekly key instead of queueing something nobody can explain', async () => {
    const repo = repository()
    const enqueue = vi.fn()
    const deps = { repository: repo, requestGroupCorrection: () => enqueue as never, now: () => '2026-12-14T00:00:00.000Z' }
    await expect(startScheduledWeeklyRegime(deps, { ...request(), triggerKey: 'signal.market-state.range-break' }))
      .resolves.toBe('invalid-trigger-key')
    expect(enqueue).not.toHaveBeenCalled()
    expect(repo.groups).toHaveLength(0)
  })

  it('keeps the freshly created group when the startup sweep runs before the enqueue', async () => {
    // 2026-12-14 真机复现：11:02:12.676Z 建组（日志 groupsInRepository: 819），11:02:12.939Z 保留期
    // 启动清扫跑了一遍，11:02:16.848Z 按 id 回查就只剩 analysis-event-group-not-found。新组恰好是
    // 空的，清扫的「无人引用」判据当场把它删掉。这里在建组与入队之间真的跑一次清扫，组必须还在、
    // 周档仍能排出去。
    const real = createMarketAnalysisRepository({ filePath: ':memory:' })
    try {
      const enqueue = vi.fn(async (eventGroupId: string) => {
        real.retention({
          conclusionCutoffIso: '2026-11-30T11:02:16.000Z',
          ledgerCutoffIso: '2026-11-29T11:02:16.000Z',
          triggerLedgerCutoffIso: '2026-11-29T11:02:16.000Z'
        })
        if (!real.getEventGroup(eventGroupId)) throw new Error('analysis-event-group-not-found')
        return { eventGroupId, queued: true as const }
      })
      const deps = { repository: real, requestGroupCorrection: () => enqueue, now: () => '2026-12-14T11:02:12.676Z' }
      await expect(startScheduledWeeklyRegime(deps, request('2026-W51'))).resolves.toBe('queued')
      expect(enqueue).toHaveBeenCalledTimes(1)
      expect(real.listEventGroups().map(group => group.mergeKey)).toEqual(['cross-asset|weekly|2026-W51'])
    } finally {
      real.close()
    }
  })
})

describe('这条运行落到谁手里、拿哪套题面', () => {

  /**
   * 本周那份「判不出」→ 读者手动点一次要能再跑（2026-12-14 用户真机：「我看你，还是没生成呀」）。
   *
   * 19:46 那份是「判不出」，之后自动补跑与手动都被「同一周只跑一次」挡住，修好的 3d 读数没处用。
   * 放宽只给手动入口（`allowUnjudgedRerun`），自动补跑照旧一周一次。
   */
  const rerunCase = (conclusion: string | undefined, options: Readonly<{ allow?: true; status?: string; runId?: string }> = {}) => {
    const repo = repository()
    repo.groups.push({ id: 'mi-eg-weekly-w51', mergeKey: 'cross-asset|weekly|2026-W51', status: 'open', eventRefs: [], revision: 1 })
    repo.runs.push({
      id: options.runId ?? 'mi-ar-prev', triggerKey: 'market-state.weekly.2026-W51',
      queuedAt: '2026-12-14T11:46:05.000Z', status: options.status ?? 'succeeded'
    })
    const enqueue = vi.fn(async (eventGroupId: string) => ({ eventGroupId, queued: true as const }))
    const deps = {
      repository: repo,
      requestGroupCorrection: () => enqueue,
      conclusionTextOf: (runId: string) => (runId === (options.runId ?? 'mi-ar-prev') && conclusion !== undefined ? { summary: conclusion } : undefined),
      now: () => '2026-12-14T14:42:00.000Z'
    }
    const weeklyRequest = { ...request(), triggerKey: 'market-state.weekly.2026-W51', ...(options.allow === true ? { allowUnjudgedRerun: true as const } : {}) }
    return { deps, enqueue, request: weeklyRequest }
  }

  it('queues one more run from the manual entry when this week\'s call named no environment', async () => {
    const { deps, enqueue, request: weeklyRequest } = rerunCase(
      '判不出——过去三天只有加密的两条腿有数据，纳指代理、黄金、美元这三条腿都没有覆盖过去三天的变化读数。',
      { allow: true }
    )
    await expect(startScheduledWeeklyRegime(deps, weeklyRequest)).resolves.toBe('queued')
    // 同一个键、同一个模块、同一个原因码；重跑指针指向上一次（attempt 在按组入队那一侧递增）。
    expect(enqueue).toHaveBeenCalledWith('mi-eg-weekly-w51', 'market-state.weekly.2026-W51', 'market-state', 'mi-ar-prev')
  })

  it('keeps not-due when this week\'s call did name an environment', async () => {
    const { deps, enqueue, request: weeklyRequest } = rerunCase(
      '风险规避——美元走强、纳指与黄金同向回落，加密跟随下跌。',
      { allow: true }
    )
    await expect(startScheduledWeeklyRegime(deps, weeklyRequest)).resolves.toBe('not-due')
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('keeps not-due for the automatic catch-up even when the call named no environment', async () => {
    // 自动补跑不带这个标记：一次重启不许替读者多花一次模型调用。
    const { deps, enqueue, request: weeklyRequest } = rerunCase('判不出——三条腿没有覆盖过去三天的变化读数。')
    await expect(startScheduledWeeklyRegime(deps, weeklyRequest)).resolves.toBe('not-due')
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('does not guess when the previous conclusion cannot be read, and waits while a run is in flight', async () => {
    const unreadable = rerunCase(undefined, { allow: true })
    await expect(startScheduledWeeklyRegime(unreadable.deps, unreadable.request)).resolves.toBe('not-due')
    expect(unreadable.enqueue).not.toHaveBeenCalled()

    const inFlight = rerunCase('判不出——三条腿没有读数。', { allow: true, status: 'running' })
    await expect(startScheduledWeeklyRegime(inFlight.deps, inFlight.request)).resolves.toBe('not-due')
    expect(inFlight.enqueue).not.toHaveBeenCalled()
  })

  it('is written by 子鼠 once moduleId is passed — and by nobody without it', () => {
    // 红证的另一半：去掉 moduleId 这一句立刻是 undefined，生产上就回落到产品侧作者、
    // 跑成 `text-invoker-missing`（2026-12-07 真机出现过一次）。
    expect(dshAnalysisRoleForTrigger('market-state.weekly.2026-W50', 'market-state')?.zodiacKey).toBe('market-state')
    expect(dshAnalysisRoleForTrigger('market-state.weekly.2026-W50')).toBeUndefined()
  })

  it('gets the weekly questions, not the intraday six', () => {
    expect(sessionProfileIdForRun({ triggerKey: 'market-state.weekly.2026-W50' })).toBe('market-state-weekly')
  })
})

describe('账本里必须有原因码，否则「跑了但永远不推」', () => {
  const gate = () => {
    const recordDecision = vi.fn(() => 'mi-tl-weekly-1')
    const instance = createAnalysisSignificanceGate({
      now: () => '2026-12-14T00:00:00.000Z',
      queryMacroRoute: vi.fn(async () => ({ official: { state: 'available', facts: [] }, provider: { state: 'available', facts: [] }, months: [], asOf: '2026-12-14T00:00:00.000Z' })),
      recordDecision,
      updateDecision: vi.fn(),
      countRuns: () => ({ hourRuns: 0, dayRuns: 0, eventRunsToday: 0, eventRunsThisHour: 0, eventRunsTodayByModule: {}, calendarRunsToday: 0, calendarRunsThisHour: 0, scheduledRunsToday: 0 }),
      lastAutoRunAt: () => null
    } as never)
    return { instance, recordDecision }
  }

  it('records a queued decision with the weekly reason code, and that code does push', async () => {
    const { instance, recordDecision } = gate()
    const outcome = await instance.evaluate({
      eventGroupId: 'mi-eg-weekly-1', triggerKey: 'market-state.weekly.2026-W50', asOf: '2026-12-14T00:00:00.000Z'
    } as never)
    expect(outcome).toMatchObject({
      decision: 'queued',
      reasonCode: analysisSignificancePolicy.reasonCodes.weeklyRegime,
      decisionRowId: 'mi-tl-weekly-1'
    })
    expect(recordDecision).toHaveBeenCalledWith(expect.objectContaining({
      triggerKey: 'market-state.weekly.2026-W50',
      decision: 'queued',
      reasonCode: 'market-state-weekly'
    }))
    // 端到端那一条：闸门给的原因码，正是推送白名单认的那一个。
    expect(analysisConclusionPushEligible({
      triggerKey: 'market-state.weekly.2026-W50',
      reasonCode: outcome.reasonCode ?? undefined
    })).toBe(true)
  })

  it('stays silent without that row — which is exactly why the gate writes it', () => {
    // 没有原因码时（老写法 / 没走闸门），判定回落到触发键形状，而周档键不是 `signal.` 形状：
    // 它不推。这一条不是「期望的安静」，是「缺那一行时的后果」。
    expect(analysisConclusionPushEligible({ triggerKey: 'market-state.weekly.2026-W50' })).toBe(false)
  })
})
