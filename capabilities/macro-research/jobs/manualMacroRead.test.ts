import { describe, expect, it, vi } from 'vitest'

import type { AnalysisRun, EventGroup } from '@capabilities/briefing/browser'
import {
  createManualMacroGroupEnsurer,
  createManualMacroReads,
  latestMacroConclusionOf,
  manualMacroGroupIdOf,
  manualMacroReadPolicy
} from '@capabilities/macro-research'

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
  latestConclusion?: () => Readonly<{ runId: string; paragraphs: readonly string[] }> | null
  latestMacroRead?: () => Readonly<{ runId: string; paragraphs: readonly string[] }> | null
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
    sendConclusion,
    ...(overrides.latestConclusion === undefined ? {} : { latestConclusion: overrides.latestConclusion }),
    ...(overrides.latestMacroRead === undefined ? {} : { latestMacroRead: overrides.latestMacroRead })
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

  it('状态带上最新一份已发布解读的四段正文（页面右上角按钮用）', async () => {
    const fixture = setup({
      runs: [run({ id: 'mi-ar-1' })],
      latestConclusion: () => ({ runId: 'mi-ar-1', paragraphs: ['结论一句', '为什么', '已定价与推翻', '接下来怎么做'] })
    })
    await expect(fixture.reads.state()).resolves.toEqual({
      busy: false,
      pushableRunId: 'mi-ar-1',
      conclusion: { runId: 'mi-ar-1', paragraphs: ['结论一句', '为什么', '已定价与推翻', '接下来怎么做'] }
    })
  })

  it('状态带上最新一份已发布的宏观解读（不限来源）', async () => {
    const fixture = setup({
      runs: [run({ id: 'mi-ar-daily', moduleId: 'ust-rates' })],
      latestMacroRead: () => ({ runId: 'mi-ar-daily', paragraphs: ['结论', '为什么', '定价与推翻', '接下来'] })
    })
    await expect(fixture.reads.state()).resolves.toEqual({
      busy: false,
      pushableRunId: 'mi-ar-daily',
      latest: { runId: 'mi-ar-daily', paragraphs: ['结论', '为什么', '定价与推翻', '接下来'] }
    })
  })
})

describe('最新宏观解读（工作台卡片）', () => {
  const narrative = { sessionNarrative: { previous: '结论', judgement: '为什么', expectation: '定价与推翻', plan: '接下来' } }

  it('只取 ust-rates 档已完成的运行里最新一条，跳过失败与其他模块', () => {
    const latest = latestMacroConclusionOf({
      listRuns: () => [
        run({ id: 'mi-ar-old', moduleId: 'ust-rates', completedAt: '2026-12-24T06:15:00.000Z' }),
        run({ id: 'mi-ar-failed', moduleId: 'ust-rates', status: 'failed', completedAt: '2026-12-24T18:00:00.000Z' }),
        run({ id: 'mi-ar-news', moduleId: 'news-sentiment', completedAt: '2026-12-24T19:00:00.000Z' }),
        run({ id: 'mi-ar-new', moduleId: 'ust-rates', completedAt: '2026-12-24T19:18:53.306Z' })
      ],
      getSummaryForRun: (runId) => runId === 'mi-ar-new' || runId === 'mi-ar-old' ? narrative : undefined
    })
    expect(latest).toEqual({
      runId: 'mi-ar-new',
      paragraphs: ['结论', '为什么', '定价与推翻', '接下来'],
      generatedAt: '2026-12-24T19:18:53.306Z'
    })
  })

  it('最新一条读不到正文时回到更早一条；都读不到返回 null', () => {
    expect(latestMacroConclusionOf({
      listRuns: () => [
        run({ id: 'mi-ar-new', moduleId: 'ust-rates', completedAt: '2026-12-24T19:18:53.306Z' }),
        run({ id: 'mi-ar-old', moduleId: 'ust-rates', completedAt: '2026-12-24T06:15:00.000Z' })
      ],
      getSummaryForRun: (runId) => runId === 'mi-ar-old' ? narrative : undefined
    })).toEqual({
      runId: 'mi-ar-old',
      paragraphs: ['结论', '为什么', '定价与推翻', '接下来'],
      generatedAt: '2026-12-24T06:15:00.000Z'
    })
    expect(latestMacroConclusionOf({
      listRuns: () => [run({ id: 'mi-ar-1', moduleId: 'ust-rates' })],
      getSummaryForRun: () => undefined
    })).toBeNull()
  })
})

describe('常驻组 id 前缀', () => {
  it('keeps an already-prefixed id as it is', () => {
    expect(manualMacroGroupIdOf('mi-eg-manual-x')).toBe('mi-eg-manual-x')
    expect(manualMacroGroupIdOf('uuid-x')).toBe('mi-eg-manual-uuid-x')
  })
})
