import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createJobRuntime } from '@platform/jobs'
import type { EventGroup } from '@capabilities/briefing/browser'
import { createMarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { createAnalysisRunService } from '../analysis-runtime/analysisLines'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { analysisRunJobIds } from '@platform/ai/analysis-run/run/jobIds'
const { freezeSnapshot: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB } = analysisRunJobIds('market-intelligence')
import { createGroupCorrectionRequestForProduct } from '@platform/desktop/main/analysisRunCapabilityWiring'
import { marketAnalysisInitialRequestIdentity } from '../contracts/analysisRunRequestIdentity'

const createGroupCorrectionRequest = (deps: Record<string, unknown>) =>
  createGroupCorrectionRequestForProduct(deps as never, marketAnalysisInitialRequestIdentity)

/**
 * 读者点「重新生成」时的按组入口。
 *
 * 这里钉的是**这一类组为什么必须有一条自己的路**：模块信号与定时盘口建的组 `eventRefs` 是空的，
 * 条目入口必然挑不到条目、只会在门口被拒（2026-11-29 用户点的就是这颗按钮）。所以这些用例
 * 不测「按钮画出来了」，测的是「点下去真的排了一次纠正运行，且旧记录不动」。
 */
const asOf = '2026-10-04T00:00:00.000Z'
const cleanups: (() => void)[] = []

afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.restoreAllMocks() })

function signalGroup(): EventGroup {
  // 信号不是条目：`eventRefs` 留空，与生产者建组时的形状一致。
  return {
    id: 'mi-eg-signal', schemaVersion: 1, status: 'open', groupType: 'funding', mergeKey: 'signal|market-state|2026-10-04',
    firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: '2026-10-04T02:00:00.000Z',
    eventRefs: [], triggerCount: 1, reviewCount: 0, currentSummaryId: null,
    supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf
  }
}

function setup(overrides: Readonly<{ isEnabled?: () => Promise<boolean> }> = {}) {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  const jobRuntime = createJobRuntime()
  cleanups.push(() => { jobRuntime.stopAll(); repository.close() })
  const group = signalGroup()
  repository.appendEventGroup(group)
  const frozen: Record<string, unknown>[] = []
  jobRuntime.registerHandler(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB, async payload => { frozen.push(payload as Record<string, unknown>) })
  const request = createGroupCorrectionRequest({
    repository, jobRuntime, now: () => asOf,
    ...(overrides.isEnabled ? { isEnabled: overrides.isEnabled } : {}),
  })
  return { repository, jobRuntime, group, frozen, request }
}

/** 一条还在排队的纠正运行：对这次点击来说就是「你要的那一份正在路上」。 */
function inFlightRun(repository: ReturnType<typeof createMarketAnalysisRepository>, group: EventGroup): void {
  const snapshot = { id: 'mi-es-inflight', schemaVersion: 1 as const, eventGroupId: group.id, asOf, dataCutoff: asOf,
    profileId: 'crypto-market-analysis-v1' as const, facts: [], missingDomains: [], caveats: [], evidenceRefs: [],
    sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1' as const }
  const snapshotHash = buildAnalysisSnapshotHash(snapshot)
  repository.appendSnapshot({ ...snapshot, snapshotHash })
  createAnalysisRunService({ repository, now: () => asOf, idFactory: () => 'mi-ar-inflight' })
    .enqueue({ analysisKind: 'market', eventGroupId: group.id, snapshotId: snapshot.id, snapshotHash, analysisPhase: 'correction', triggerKey: 'manual.refresh' })
}

describe('createGroupCorrectionRequest', () => {
  it('按组排一次纠正运行：没有条目也能重跑，且旧组不改、不建假条目', async () => {
    const fixture = setup()
    await expect(fixture.request(fixture.group.id)).resolves.toEqual({ eventGroupId: fixture.group.id, queued: true })
    expect(fixture.frozen).toHaveLength(1)
    // 载荷逐项钉住：纠正语义、读者手动、市场线、且**没有**条目指针（这一类组本来就没有条目）。
    expect(fixture.frozen[0]).toMatchObject({
      eventGroupId: fixture.group.id, triggerKey: 'manual.refresh', analysisPhase: 'correction', analysisKind: 'market'
    })
    expect(fixture.frozen[0]).not.toHaveProperty('triggeredItemId')
    // 组本身一处不改：`eventRefs` 仍是空的，组指针不动（新记录由冻结那一步产，旧记录原样留着）。
    expect(fixture.repository.getEventGroup(fixture.group.id)).toMatchObject({ eventRefs: [], currentSummaryId: null })
  })

  /** 宏观页「叫辰龙解读」（Chief 2026-12-07）：模块身份随载荷进冻结，署名与来源都按它取。 */
  it('手动宏观解读：把 ust-rates 这个模块身份带进冻结载荷', async () => {
    const fixture = setup()
    await expect(fixture.request(fixture.group.id, 'manual.refresh', 'ust-rates'))
      .resolves.toEqual({ eventGroupId: fixture.group.id, queued: true })
    expect(fixture.frozen[0]).toMatchObject({ triggerKey: 'manual.refresh', moduleId: 'ust-rates' })
    // 不带模块时载荷里也没有这一项（旧行为一字不改）。
    const plain = setup()
    await plain.request(plain.group.id)
    expect(plain.frozen[0]).not.toHaveProperty('moduleId')
  })

  it('组不存在时给具名拒绝，不去猜一个条目', async () => {
    const fixture = setup()
    await expect(fixture.request('mi-eg-missing')).rejects.toThrow('analysis-event-group-not-found')
    expect(fixture.frozen).toHaveLength(0)
  })

  it('能力关闭时不排冻结、不留痕', async () => {
    const fixture = setup({ isEnabled: async () => false })
    await expect(fixture.request(fixture.group.id)).rejects.toThrow('analysis-not-enabled')
    expect(fixture.frozen).toHaveLength(0)
  })

  it('同一组已有在跑的纠正时报 queued，不再排第二条', async () => {
    const fixture = setup()
    inFlightRun(fixture.repository, fixture.group)
    await expect(fixture.request(fixture.group.id)).resolves.toEqual({ eventGroupId: fixture.group.id, queued: true })
    // 读者点的是「重出一份」，而那份正在路上：不再排第二条冻结，费用与记录都不翻倍。
    expect(fixture.frozen).toHaveLength(0)
  })
})

describe('失败之后再跑一次（2026-12-02 用户：失败要能手动再触发）', () => {
  /** 一条已经失败的舆情运行：串成「事件驱动排上的那条跑挂了」。 */
  function failedNewsRun(repository: ReturnType<typeof createMarketAnalysisRepository>, group: EventGroup): string {
    const snapshot = { id: 'mi-es-failed', schemaVersion: 1 as const, eventGroupId: group.id, asOf, dataCutoff: asOf,
      profileId: 'crypto-market-analysis-v1' as const, facts: [], missingDomains: [], caveats: [], evidenceRefs: [],
      sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1' as const }
    const snapshotHash = buildAnalysisSnapshotHash(snapshot)
    repository.appendSnapshot({ ...snapshot, snapshotHash })
    const runId = 'mi-ar-failed'
    createAnalysisRunService({ repository, now: () => asOf, idFactory: () => runId })
      .enqueue({ analysisKind: 'market', eventGroupId: group.id, snapshotId: snapshot.id, snapshotHash,
        analysisPhase: 'correction', triggerKey: 'signal.news-sentiment.strong-story', moduleId: 'news-sentiment' })
    repository.updateRunStatus({ id: runId, status: 'failed', completedAt: asOf,
      failureCode: 'analysis-missing-evidence', failureDetailCode: 'news-trigger-evidence-missing:excerpt-missing' })
    return runId
  }

  it('失败行点「重新分析」真的新排一条运行，旧运行原样保留', async () => {
    const fixture = setup()
    const failedRunId = failedNewsRun(fixture.repository, fixture.group)
    const before = fixture.repository.listRuns().length

    await expect(fixture.request(fixture.group.id)).resolves.toEqual({ eventGroupId: fixture.group.id, queued: true })

    const runs = fixture.repository.listRuns()
    // 运行行是**冻结那一步**才建的（enqueue 先排冻结作业），所以这里看的是两件事：
    // ① 旧运行原样还在、不覆盖历史；② 这次点击确实排了一次新的冻结。
    expect(runs.length).toBe(before)
    expect(runs.some(run => run.id === failedRunId && run.status === 'failed')).toBe(true)
    expect(fixture.frozen).toHaveLength(1)
    // 这次点击排的是读者手动那一次纠正，不是又走一遍新闻信号（去重键那条线不该被占用）。
    expect(fixture.frozen).toHaveLength(1)
    expect(fixture.frozen[0]).toMatchObject({ eventGroupId: fixture.group.id, triggerKey: 'manual.refresh', analysisPhase: 'correction' })
  })

  it('同一条新闻再排队一次不会因为「只分析一次」被拦掉：按组重跑不看故事去重', async () => {
    // 去重是「自动那条路只跑一次」，读者显式重跑是另一条路；这里钉住它没有被去重挡住。
    const fixture = setup()
    failedNewsRun(fixture.repository, fixture.group)
    await fixture.request(fixture.group.id)
    await fixture.request(fixture.group.id)
    expect(fixture.frozen).toHaveLength(2)
  })
})

/** 重跑身份（用户 2026-12-09）：调用方点名被重跑的那一条 → 载荷带 retryOfRunId 且 attempt 递增。 */
it('carries the retry origin and the next attempt when the caller names the run it re-runs', async () => {
  const fixture = setup()
  await fixture.request(fixture.group.id, 'manual.refresh', 'ust-rates', 'mi-ar-original')
  expect(fixture.frozen[0]).toMatchObject({ retryOfRunId: 'mi-ar-original', attempt: 2 })
  // 不点名就还是普通一次纠正（载荷里没有这两个键，运行行落 null/1）。
  const plain = setup()
  await plain.request(plain.group.id)
  expect(plain.frozen[0]).not.toHaveProperty('retryOfRunId')
  expect(plain.frozen[0]).not.toHaveProperty('attempt')
})
