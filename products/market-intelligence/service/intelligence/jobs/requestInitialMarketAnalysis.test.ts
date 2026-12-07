import { afterEach, describe, expect, it, vi } from 'vitest'
import { createJobRuntime } from '@platform/jobs'
import type { EventGroup } from '../../../contracts/marketAnalysisContracts'
import type { IntelligenceItem } from '../schema/intelligenceRecord'
import { createMarketAnalysisRepository } from '../store/marketAnalysisRepository'
import { createAnalysisRunService } from '../analysis/analysisRunService'
import { buildAnalysisSnapshotHash } from '../analysis/analysisHash'
import { FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB } from './marketAnalysisJobIds'
import { createInitialMarketAnalysisRequest } from './requestInitialMarketAnalysis'

const asOf = '2026-10-04T00:00:00.000Z'
const cleanups: (() => void)[] = []

/** A promise with its resolver kept out of the executor, the shape `Promise.withResolvers` would give. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.restoreAllMocks() })

function setup() {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  const jobRuntime = createJobRuntime()
  cleanups.push(() => { jobRuntime.stopAll(); repository.close() })
  const items: IntelligenceItem[] = [{
    itemId: 'item-original', primaryRawRecordId: 'raw-1', canonicalDedupeKey: 'dedupe-1', sourceId: 'source-1',
    eventType: 'news', title: '市场消息', sourceCategory: 'news', sourceTrust: 'high', detectedAt: asOf,
    publishedAt: asOf, timelineStatus: 'evaluated', normalizerVersion: 'v1',
    processingLabelsJson: JSON.stringify({ relevanceOutcome: 'full-intelligence', sentimentEligible: true })
  }]
  const group: EventGroup = {
    // 这条用例测的是市场线的旧命令：组不是消息面（sentiment 组会分流到 news 线，见下面单独用例）。
    id: 'mi-eg-original', schemaVersion: 1, status: 'open', groupType: 'macro', mergeKey: 'macro|original',
    firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: '2026-10-04T02:00:00.000Z',
    eventRefs: ['item-original'], triggerCount: 0, reviewCount: 0, currentSummaryId: null,
    supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf
  }
  repository.appendEventGroup(group)
  const deps = { repository, jobRuntime, listItems: () => items, now: () => asOf, hasModel: async () => true,
    createGroup: (itemId: string) => {
      const created = { ...group, id: `mi-eg-${itemId}`, mergeKey: itemId, eventRefs: [itemId] }
      repository.appendEventGroup(created)
      return created
    }
  }
  const freeze = vi.fn(async () => {})
  jobRuntime.registerHandler(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB, () => freeze())
  const failedRun = () => {
    const snapshot = { id: 'mi-es-original', schemaVersion: 1 as const, eventGroupId: group.id, asOf, dataCutoff: asOf,
      profileId: 'crypto-market-analysis-v1' as const, facts: [], missingDomains: [], caveats: [], evidenceRefs: [],
      sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1' as const }
    const snapshotHash = buildAnalysisSnapshotHash(snapshot)
    repository.appendSnapshot({ ...snapshot, snapshotHash })
    const { run } = createAnalysisRunService({ repository, now: () => asOf, idFactory: () => 'mi-ar-original' })
      .enqueue({ analysisKind: 'market', eventGroupId: group.id, snapshotId: snapshot.id, snapshotHash, analysisPhase: 'initial', triggerKey: 'manual.initial' })
    repository.updateRunStatus({ id: run.id, status: 'failed', failureCode: 'analysis-provider-error' })
    return run.id
  }
  const request = createInitialMarketAnalysisRequest(deps)
  return { ...deps, items, group, failedRun, freeze, request, queuedRun }

  /** A correction run left in `queued`: from the gate's point of view, work already on its way. */
  function queuedRun() {
    const snapshot = { id: 'mi-es-inflight', schemaVersion: 1 as const, eventGroupId: group.id, asOf, dataCutoff: asOf,
      profileId: 'crypto-market-analysis-v1' as const, facts: [], missingDomains: [], caveats: [], evidenceRefs: [],
      sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1' as const }
    const snapshotHash = buildAnalysisSnapshotHash(snapshot)
    repository.appendSnapshot({ ...snapshot, snapshotHash })
    return createAnalysisRunService({ repository, now: () => asOf, idFactory: () => 'mi-ar-inflight' })
      .enqueue({ analysisKind: 'market', eventGroupId: group.id, snapshotId: snapshot.id, snapshotHash, analysisPhase: 'correction', triggerKey: 'manual.refresh' }).run.id
  }
}

describe('createInitialMarketAnalysisRequest', () => {
  it('keeps retries bound to the failed event when a newer item arrives', async () => {
    const fixture = setup()
    const runId = fixture.failedRun()
    fixture.items.push({ ...fixture.items[0]!, itemId: 'item-newer', detectedAt: '2026-10-04T00:01:00.000Z' })
    await expect(fixture.request(undefined, runId, 'initial', 'manual')).resolves.toEqual({ itemId: 'item-original', queued: true })
    expect(fixture.jobRuntime.listRuns()).toEqual([expect.objectContaining({ payload: expect.objectContaining({ eventGroupId: fixture.group.id }) })])
    expect(fixture.repository.listEventGroups()).toHaveLength(1)
  })

  it('rejects a retry whose event group cannot be resolved instead of choosing a new item', async () => {
    const fixture = setup()
    const runId = fixture.failedRun()
    vi.spyOn(fixture.repository, 'getEventGroup').mockReturnValue(undefined)
    await expect(fixture.request(undefined, runId, 'initial', 'manual')).rejects.toThrow('analysis-invalid-request')
    expect(fixture.jobRuntime.listRuns()).toHaveLength(0)
  })

  it('rejects an unknown retry run without creating jobs', async () => {
    const fixture = setup()
    await expect(fixture.request(undefined, 'missing', 'initial', 'manual')).rejects.toThrow('analysis-invalid-request')
    expect(fixture.jobRuntime.listRuns()).toHaveLength(0)
  })

  it('answers a concurrent manual request with the in-flight run instead of refusing the click', async () => {
    const fixture = setup()
    const gate = deferred()
    fixture.freeze.mockImplementation(() => gate.promise)
    const first = fixture.request(undefined, undefined, 'initial', 'manual')
    try {
      // The single-flight guard still holds: one freeze job, not two.
      await expect(fixture.request(undefined, undefined, 'initial', 'manual')).resolves.toEqual({ itemId: 'item-original', queued: true })
      expect(fixture.jobRuntime.listRuns()).toHaveLength(1)
    } finally { gate.resolve(); await first }
  })

  it('does not report queued for a failed freeze and permits an explicit retry', async () => {
    // 冻结真的失败了：作业的 `lastError` 原样交出去（`query-unavailable` 是上游码，不是通用句）。
    const fixture = setup()
    fixture.freeze.mockRejectedValueOnce(new Error('query-unavailable'))
    await expect(fixture.request(undefined, undefined, 'initial', 'manual')).rejects.toThrow('query-unavailable')
    await expect(fixture.request(undefined, undefined, 'initial', 'manual')).resolves.toEqual({ itemId: 'item-original', queued: true })
    expect(fixture.jobRuntime.listRuns().map(run => run.status).sort()).toEqual(['completed', 'failed'])
  })

  /**
   * 2026-12-07 10:0x 真机：下拉选档全部失败，界面一句「原因已记进诊断日志」，而 `app.log` 里
   * `MI_ANALYSIS_REQUEST_REFUSED` 一条都没有——`console.log` 只落在跑 dev 的终端里，事后查不到。
   *
   * 判据：拒绝事实走**注入的产品日志**，而且带原码与读者选的那一档（少一样都定位不到）。
   */
  it('writes the run-level code through the product logger, with the chain the reader picked', async () => {
    const fixture = setup()
    const log = vi.fn()
    const request = createInitialMarketAnalysisRequest({
      repository: fixture.repository, jobRuntime: fixture.jobRuntime, listItems: fixture.listItems,
      now: fixture.now, hasModel: fixture.hasModel, createGroup: fixture.createGroup, log
    })
    fixture.freeze.mockRejectedValueOnce(new Error('analysis-invalid-output-schema'))
    await expect(request(undefined, undefined, 'refresh', 'manual', { moduleId: 'market-state' }))
      .rejects.toThrow('analysis-run-rejected')
    // 选了链路之后走的是**这一族自己的组**（manual|<模块>|<UTC 日>），不再是最近那个组的 id。
    const written = log.mock.calls.find(call => call[1] === 'MI_ANALYSIS_REQUEST_REFUSED')?.[2] as { eventGroupId: string }
    expect(log).toHaveBeenCalledWith('warn', 'MI_ANALYSIS_REQUEST_REFUSED', expect.objectContaining({
      reason: 'run-rejected',
      errorCode: 'analysis-invalid-output-schema',
      moduleId: 'market-state',
      triggerKey: 'manual.refresh'
    }))
    const group = fixture.repository.getEventGroup(written.eventGroupId)
    expect(group?.mergeKey).toBe(`manual|market-state|${asOf.slice(0, 10)}`)
  })

  it('falls back to stdout only when no product logger is wired', async () => {
    const fixture = setup()
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    fixture.freeze.mockRejectedValueOnce(new Error('analysis-invalid-output-schema'))
    await expect(fixture.request(undefined, undefined, 'refresh', 'manual')).rejects.toThrow('analysis-run-rejected')
    const written = stdout.mock.calls.map(call => String(call[0])).join('\n')
    expect(written).toContain('MI_ANALYSIS_REQUEST_REFUSED')
    expect(written).toContain('analysis-invalid-output-schema')
  })

  /**
   * 反向（Chief 2026-12-07）：把族键改回「最近那个 open 组」→ 这条红。
   * 造一个「当天只有新闻组」的场景：盘口运行必须**自己新建** `schedule|<slot>|<UTC 日>`，
   * 不许挂到那条新闻组上（挂上去时间轴就会给盘口行挂「背景新闻」）。
   */
  it('never reuses the newest sentiment group for a session-slot run', async () => {
    const fixture = setup()
    fixture.repository.appendEventGroup({ ...fixture.group, id: 'mi-eg-news', groupType: 'sentiment', mergeKey: 'sentiment|official|qantas', eventRefs: ['item-original'] })
    await expect(fixture.request(undefined, undefined, 'refresh', 'session-slot', { slot: 'europe' })).resolves.toMatchObject({ queued: true })
    const family = fixture.repository.listEventGroups().find(group => group.mergeKey === `schedule|europe|${asOf.slice(0, 10)}`)
    expect(family, '盘口运行没有自己的组（说明它借用了别的组）').toBeDefined()
    expect(family!.id).not.toBe('mi-eg-news')
    expect(family!.groupType).not.toBe('sentiment')
  })

  it('refuses a request before creating a freeze when no model is selected', async () => {
    // 用户 2026-11-20 点「重新生成分析」：入队那一步被拒，界面只说「这次没能排上分析」。
    // 没有可用模型时必须在排冻结之前就回答，而且原因要说得出来。
    const fixture = setup()
    const request = createInitialMarketAnalysisRequest({ ...fixture, hasModel: async () => false })
    await expect(request(undefined, undefined, 'initial', 'manual')).rejects.toThrow('analysis-provider-not-ready')
    // 一次冻结都没排、也没建新组：这是一个「没开始」，不是「排不上」。
    expect(fixture.jobRuntime.listRuns()).toHaveLength(0)
    expect(fixture.repository.listEventGroups()).toHaveLength(1)
  })

  it('surfaces a missing trigger evidence code instead of the generic queued refusal', async () => {
    // 2026-11-20：新闻线冻结回的是 `analysis-missing-evidence:news-trigger-evidence-missing`，
    // 它不在闭集里，界面只能显示「重新分析未成功」。现在这条码有明确出口。
    const fixture = setup()
    fixture.freeze.mockRejectedValueOnce(new Error('analysis-missing-evidence:news-trigger-evidence-missing'))
    await expect(fixture.request(undefined, undefined, 'initial', 'manual')).rejects.toThrow('analysis-missing-evidence')
  })

  it('surfaces the freeze refusal reason instead of folding it into a generic code', async () => {
    const fixture = setup()
    fixture.freeze.mockRejectedValueOnce(new Error('analysis-insufficient-data: fewer than two market readings'))
    await expect(fixture.request(undefined, undefined, 'initial', 'manual')).rejects.toThrow('analysis-insufficient-data')
  })

  it('keeps a freeze failure reason that is not in the closed set instead of saying only "try again later"', async () => {
    // 表外的上游码仍然原样抛出去：界面按「内部校验没过」说，原始码留在渲染层日志里。
    // 折成 `analysis-initial-request-failed` 会把「哪一步没过」丢在这一层（2026-12-01 用户看到的红条）。
    const fixture = setup()
    fixture.freeze.mockRejectedValueOnce(new Error('analysis-snapshot-version-unsupported'))
    await expect(fixture.request(undefined, undefined, 'initial', 'manual')).rejects.toThrow('analysis-snapshot-version-unsupported')
  })

  it('reports a request whose freeze is still running as preparing, never as a failure', async () => {
    // 2026-12-01 用户点「立即分析」看到「重新分析请求未成功」：冻结作业还在跑（那次跑了 3 分半，
    // 最后是被重启判死的），只是没在 45 秒观察窗里结束。作业没死就不能按失败报——读者会再点一次。
    const fixture = setup()
    const gate = deferred()
    fixture.freeze.mockImplementation(() => gate.promise)
    const wait = vi.spyOn(fixture.jobRuntime, 'waitForRunTerminal').mockResolvedValue({ state: 'timeout' })
    try {
      await expect(fixture.request(undefined, undefined, 'initial', 'manual'))
        .resolves.toEqual({ itemId: 'item-original', queued: true, preparing: true })
      // A new requester has no local pending state; the job runtime remains authoritative,
      // and the job still running is the answer it gets.
      const secondRequest = createInitialMarketAnalysisRequest(fixture)
      await expect(secondRequest(undefined, undefined, 'initial', 'manual')).resolves.toEqual({ itemId: 'item-original', queued: true })
      expect(fixture.jobRuntime.listRuns()).toHaveLength(1)
    } finally {
      wait.mockRestore()
      gate.resolve()
      await Promise.all(fixture.jobRuntime.listRuns().map(run => fixture.jobRuntime.waitForRunTerminal(run.id)))
    }
    await expect(fixture.request(undefined, undefined, 'initial', 'manual')).resolves.toEqual({ itemId: 'item-original', queued: true })
  })

  it('allows an explicit refresh to create a new correction run while preserving the current summary', async () => {
    const fixture = setup()
    vi.spyOn(fixture.repository, 'listEventGroups').mockReturnValue([{ ...fixture.group, currentSummaryId: 'mi-as-existing' }])

    await expect(fixture.request(undefined, undefined, 'refresh', 'manual')).resolves.toEqual({ itemId: 'item-original', queued: true })
    expect(fixture.jobRuntime.listRuns()).toEqual([
      expect.objectContaining({
        payload: expect.objectContaining({
          eventGroupId: fixture.group.id,
          analysisPhase: 'correction',
          triggerKey: 'manual.refresh'
        })
      })
    ])
  })

  it('never lets a published conclusion block 重新分析', async () => {
    // The whole point of the button: replace the conclusion that is already on screen.
    const fixture = setup()
    vi.spyOn(fixture.repository, 'listEventGroups').mockReturnValue([{ ...fixture.group, currentSummaryId: 'mi-as-existing' }])
    vi.spyOn(fixture.repository, 'listRuns').mockReturnValue([
      { id: 'mi-ar-published', eventGroupId: fixture.group.id, status: 'succeeded', triggerKey: 'manual.refresh' } as never
    ])
    await expect(fixture.request(undefined, undefined, 'refresh', 'manual')).resolves.toEqual({ itemId: 'item-original', queued: true })
    expect(fixture.jobRuntime.listRuns()).toEqual([
      expect.objectContaining({ payload: expect.objectContaining({ analysisPhase: 'correction', triggerKey: 'manual.refresh' }) })
    ])
  })

  /**
   * 2026-12-07 真机：点「立即分析」只看到「请求未成功」，日志里却是 `analysis-invalid-output-schema`。
   * 那是**运行内**失败码：冻结作业把分析跑起来了、运行自己失败。请求级只能给请求级的理由，
   * 原码进日志（否则前端认不出、只能说一句空话）。
   */
  it('folds a run-level failure into a request-level reason instead of leaking the run code', async () => {
    const fixture = setup()
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    try {
      fixture.freeze.mockRejectedValueOnce(new Error('analysis-invalid-output-schema'))
      await expect(fixture.request(undefined, undefined, 'refresh', 'manual')).rejects.toThrow('analysis-run-rejected')
      const lines = log.mock.calls.map(call => String(call[0])).join('\n')
      expect(lines).toContain('MI_ANALYSIS_REQUEST_REFUSED')
      expect(lines).toContain('analysis-invalid-output-schema')
    } finally {
      log.mockRestore()
    }
  })

  it('reports an in-flight correction as queued and starts nothing new', async () => {
    const fixture = setup()
    const queuedRunId = fixture.queuedRun()
    await expect(fixture.request(undefined, undefined, 'refresh', 'manual')).resolves.toEqual({ itemId: 'item-original', queued: true })
    expect(fixture.jobRuntime.listRuns()).toHaveLength(0)
    expect(fixture.repository.getRun(queuedRunId)?.status).toBe('queued')
  })

  /**
   * 定时盘口现在有自己的组（`schedule|<slot>|<UTC 日>`，用户 2026-12-07）：别的组在跑不再挡住它，
   * 但同一场开场在飞时仍然拒绝——拒绝的判据是**这一族自己的组**在不在飞。
   */
  it('scopes the in-flight refusal to the trigger family, not to whatever group is newest', async () => {
    const fixture = setup()
    fixture.queuedRun()
    await expect(fixture.request(undefined, undefined, 'refresh', 'session-slot', { slot: 'asia' })).resolves.toMatchObject({ queued: true })
    const familyGroup = fixture.repository.listEventGroups().find(group => group.mergeKey === `schedule|asia|${asOf.slice(0, 10)}`)
    expect(familyGroup).toBeDefined()
    // 别的组里有在飞运行不影响它：拒绝的判据是**这一族自己的组**（同组在飞的拒绝另有既有用例）。
    expect(fixture.repository.listRuns().some(run => run.eventGroupId === familyGroup!.id)).toBe(false)
  })

  it('keeps a manual refresh on a sentiment group on the market line', async () => {
    // 2026-11-20：市场分析页的「立即分析」被改道到新闻解读线，而那条新闻的原始记录已不在
    // 保留期，冻结第一步就失败。手动入口的意图是「按当前数据做一次市场分析」，不再改道。
    const fixture = setup()
    const messageItem: IntelligenceItem = {
      ...fixture.items[0]!, itemId: 'item-message', sourceId: 'alternative-fear-greed', eventType: 'metric',
      processingLabelsJson: JSON.stringify({ dataDomain: 'sentiment', relevanceOutcome: 'full-intelligence', sentimentEligible: true })
    }
    fixture.items.push(messageItem)
    fixture.repository.appendEventGroup({
      ...fixture.group, id: 'mi-eg-message', groupType: 'sentiment', mergeKey: 'sentiment|item-message', eventRefs: ['item-message']
    })
    const enqueueSpy = vi.spyOn(fixture.jobRuntime, 'enqueueDefinition')

    await expect(fixture.request('item-message', undefined, 'refresh', 'manual')).resolves.toEqual({ itemId: 'item-message', queued: true })
    expect(enqueueSpy).toHaveBeenCalledWith(expect.objectContaining({
      handlerId: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB,
      payload: expect.objectContaining({ analysisKind: 'market', triggerKey: 'manual.refresh', eventGroupId: 'mi-eg-message' })
    }))
    // 市场线不带触发指针：那条新闻的原始记录没了，也不该再被它卡住。
    expect((enqueueSpy.mock.calls[0]?.[0] as { payload?: Record<string, unknown> } | undefined)?.payload ?? {}).not.toHaveProperty('triggeredItemId')
  })

  it('市场入口不选新闻条目：信任度与标签都够，新闻来源仍然不是市场分析的候选', async () => {
    // 今天挡住广场新闻的只是 `sourceTrust` 恰好不是 high（聚合源）——那是运气，不是判据：
    // 一个高信任新闻源进了候选，盘口定时就会拿一条新闻去跑市场分析。新闻条目由按条解读那条线
    // 负责（`requestNewsInterpretation`），市场线一条都不选。
    const fixture = setup()
    const newsItem: IntelligenceItem = {
      ...fixture.items[0]!, itemId: 'item-binance-square-news:394501017809241', sourceId: 'binance-square-news'
    }
    fixture.items.push(newsItem)
    await expect(fixture.request(newsItem.itemId, undefined, 'initial', 'manual')).rejects.toThrow('analysis-not-eligible')
    // 不建组、不排冻结：这是一次「不是市场分析的候选」，不是「排不上队」。
    expect(fixture.jobRuntime.listRuns()).toHaveLength(0)
    expect(fixture.repository.listEventGroups()).toHaveLength(1)
  })

  it('still resolves a manual first-analysis request only after its freeze completes', async () => {
    const fixture = setup()
    fixture.freeze.mockRejectedValueOnce(new Error('query-unavailable'))
    // `initial` needs no in-flight exemption, but a reader who clicks twice must still be told
    // that work is on its way rather than shown nothing at all.
    await expect(fixture.request(undefined, undefined, 'initial', 'manual')).rejects.toThrow('query-unavailable')
    const running = fixture.request(undefined, undefined, 'initial', 'manual')
    await expect(fixture.request(undefined, undefined, 'initial', 'manual')).resolves.toEqual({ itemId: 'item-original', queued: true })
    await expect(running).resolves.toEqual({ itemId: 'item-original', queued: true })
  })
})
