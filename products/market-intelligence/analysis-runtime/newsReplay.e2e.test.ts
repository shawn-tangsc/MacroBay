import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

import { describe, expect, it, vi } from 'vitest'

import type { EvidenceSnapshot } from '@capabilities/briefing/browser'
import { buildAnalysisReferenceMap } from '@platform/ai/analysis-run/prompt/referenceHandles'
import { createAnalysisRuntime } from './analysisRuntime'
import { isCalendarFact } from '@capabilities/intelligence'
import { selectNewsPromptFacts } from '@capabilities/intelligence'
import { newsInterpretationRules, validateNewsInterpretation } from '@capabilities/intelligence'
import { sourceCatalogReader as productSourceCatalogReader } from '@capabilities/data-sources/browser'

/**
 * 离线端到端回放（Chief 2026-12-07 派工）。
 *
 * 为什么要有它：这几天一直是「改一层、用户重启、露下一层」——因为我们只能在真机上看到结果。
 * 这份用例用**真库里的真实样本**（一次自动运行的快照 163 条事实 + 模型当次的三次真实输出）
 * 把「一条新闻 → 三段正文」在测试里跑完整条链：切片 → 句柄映射 → 校验 → 落库。
 *
 * 夹具来自 `market-analysis.sqlite`：运行 `mi-ar-a64ec6d7…`（2026-12-07 04:40，
 * `signal.news-sentiment.strong-story`，失败码 `analysis-missing-evidence`、
 * detail `query:policy-path-market:…:96`）。gzip 存放、只作测试用，不参与打包。
 */
function loadFixture(): {
  asOf: string
  trigger: EvidenceSnapshot['trigger']
  facts: EvidenceSnapshot['facts']
  evidenceRefs: EvidenceSnapshot['evidenceRefs']
  outputs: Record<string, unknown>[]
} {
  const raw = gunzipSync(readFileSync(new URL('./fixtures/newsReplay.auto-run.json.gz', import.meta.url))).toString('utf8')
  return JSON.parse(raw) as never
}

const fixture = loadFixture()
const asOf = fixture.asOf
const snapshot = {
  id: 'mi-es-replay', schemaVersion: 1, eventGroupId: 'mi-eg-replay', asOf, dataCutoff: asOf,
  snapshotHash: 'replay-hash', profileId: 'crypto-market-analysis-v1',
  facts: fixture.facts, missingDomains: [], caveats: [], evidenceRefs: fixture.evidenceRefs,
  sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
  trigger: fixture.trigger
} as unknown as EvidenceSnapshot

/** 切片 + 句柄映射：这就是修好之后的申猴任务消息会给模型看的那些句柄。 */
function handlesForModel() {
  const slice = selectNewsPromptFacts({
    facts: snapshot.facts, asOf, trigger: snapshot.trigger,
    citableEvidenceRefIds: snapshot.evidenceRefs.map(ref => ref.evidenceRefId)
  })
  sliceFacts = slice.facts
  // 句柄按**整份快照事实**编号（校验也是这么编的），只发切片里那几条。
  return buildAnalysisReferenceMap({ facts: snapshot.facts, evidenceRefs: snapshot.evidenceRefs })
}

let sliceFacts: EvidenceSnapshot['facts'] = []

/** 把模型输出里的**长 id** 换成句柄——模拟「模型看到的是句柄」时的写法，正文一个字不动。 */
function withHandles<T>(value: T, handles: ReturnType<typeof handlesForModel>): T {
  const ev = (id: unknown): unknown => typeof id === 'string' ? handles.evidenceHandleById.get(id) ?? id : id
  // `watchFor` / `invalidation` 要的是**事实**句柄；真样本里模型写的是证据 id，这里按
  // 「这条证据属于哪条事实」还原成事实句柄——模型看到每条事实同时带 factRef 与 evidenceRef 时
  // 也该这么选（提示词里已写明 watchFor 用 factRef）。
  const fact = (id: unknown): unknown => {
    if (typeof id !== 'string') return id
    const direct = handles.factHandleById.get(id)
    if (direct !== undefined) return direct
    const owner = sliceFacts.find(candidate => candidate.evidenceRefId === id)
    return owner === undefined ? id : handles.factHandleById.get(owner.factId) ?? id
  }
  const copy = JSON.parse(JSON.stringify(value)) as Record<string, unknown>
  const what = copy.what as Record<string, unknown> | undefined
  if (what !== undefined) what.evidenceRef = ev(what.evidenceRef)
  const reading = copy.reading as { checks?: Record<string, unknown>[] } | undefined
  for (const check of reading?.checks ?? []) check.evidenceRef = ev(check.evidenceRef)
  const outlook = copy.outlook as Record<string, unknown> | undefined
  if (outlook !== undefined) {
    const watch = (outlook.watchFor as Record<string, unknown>[] | undefined) ?? []
    // 两种 refKind 都要还原成**事实**句柄：真样本里模型连 calendar 那条写的也是证据 id。
    for (const entry of watch) entry.ref = fact(entry.ref)
    const invalidation = outlook.invalidation as Record<string, unknown> | undefined
    if (invalidation?.refKind === 'fact') invalidation.factRef = fact(invalidation.factRef)
  }
  if (Array.isArray(copy.evidenceRefs)) copy.evidenceRefs = (copy.evidenceRefs as unknown[]).map(ev)
  return copy as T
}

/**
 * 历史的模型输出会引用**这次没发给它的**事实（当时还没切片）。模型只能写它看见的东西，
 * 所以回放前把引用收进切片：同一指标优先，找不到就落到切片里第一条盘面读数。
 * 正文一个字不动——这一步只模拟「模型在句柄清单里选」。
 */
function confineToSlice<T>(value: T, sliceFacts: EvidenceSnapshot['facts']): T {
  const byEvidence = new Map(sliceFacts.map(fact => [fact.evidenceRefId, fact]))
  const byMetric = new Map(sliceFacts.map(fact => [fact.metric, fact]))
  const pick = (id: unknown): unknown => {
    if (typeof id !== 'string') return id
    const exact = byEvidence.get(id)
    if (exact !== undefined) return exact.evidenceRefId
    const metric = id.split(':')[4]
    const same = sliceFacts.find(fact => fact.metric === metric) ?? byMetric.get(metric)
    if (same !== undefined) return same.evidenceRefId
    return sliceFacts[0]?.evidenceRefId ?? id
  }
  const copy = JSON.parse(JSON.stringify(value)) as Record<string, unknown>
  const what = copy.what as Record<string, unknown> | undefined
  if (what !== undefined) what.evidenceRef = pick(what.evidenceRef)
  const reading = copy.reading as { checks?: Record<string, unknown>[] } | undefined
  for (const check of reading?.checks ?? []) check.evidenceRef = pick(check.evidenceRef)
  const outlook = copy.outlook as Record<string, unknown> | undefined
  if (outlook !== undefined) {
    for (const entry of (outlook.watchFor as Record<string, unknown>[] | undefined) ?? []) {
      entry.ref = pick(entry.ref)
      // 一条事实算不算「日历事实」由它的指标决定：模型把政策路径写成 calendar 会被校验拒，
      // 回放按事实本身的类型写 refKind（这正是校验在读的东西）。
      const fact = sliceFacts.find(candidate => candidate.evidenceRefId === entry.ref)
      if (fact !== undefined) entry.refKind = isCalendarFact(fact) ? 'calendar' : 'fact'
    }
    const invalidation = outlook.invalidation as Record<string, unknown> | undefined
    if (invalidation !== undefined) invalidation.factRef = pick(invalidation.factRef)
  }
  return copy as T
}

function runWith(output: Record<string, unknown>) {
  const commitSuccessfulAnalysis = vi.fn()
  const updateRunStatus = vi.fn()
  const run = {
    id: 'mi-ar-replay', schemaVersion: 1, analysisKind: 'news' as const, eventGroupId: 'mi-eg-replay',
    snapshotId: snapshot.id, snapshotHash: snapshot.snapshotHash, analysisPhase: 'initial' as const,
    triggerKey: 'signal.news-sentiment.strong-story', idempotencyKey: 'k', status: 'queued' as const, attempt: 1,
    retryOfRunId: null, modelProviderId: null, modelId: null, policyVersion: 'p',
    promptVersion: 'news-analysis-v3', skillVersion: 'news-analysis-v1', outputSchemaVersion: 1,
    jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: 'strict',
    queuedAt: asOf, startedAt: null, completedAt: null
  }
  const orchestrator = createAnalysisRuntime({
    repository: {
      getRun: () => run, claimRun: () => true, getSnapshot: () => snapshot, listSnapshots: () => [snapshot],
      listRuns: () => [run], latestSummaryVersion: () => 0, getEventGroup: () => undefined,
      commitSuccessfulAnalysis, updateRunStatus
    } as never,
    structuredModelInvocation: {
      invoke: vi.fn(async () => ({ ok: true as const, output, providerId: 'provider-1', modelId: 'model-1', trace: { taskId: run.id, durationMs: 2 } }))
    } as never,
    now: () => asOf, timeZone: () => 'Asia/Shanghai', idFactory: () => 'x'
  })
  return { orchestrator, commitSuccessfulAnalysis, updateRunStatus, run }
}

describe('离线回放：真实失败样本跑一遍（2026-12-07）', () => {
  it('as the model really wrote it (long ids), the run publishes instead of being rejected', async () => {
    // 2026-12-15 之前这条是「现状复现：长 id 校验还原不到 → 拒整条解读」。内容判定改成
    // 「问一次→照发」后，同一份真实输出会发布，读者看到模型原文（问过的那一次由编排器记账）。
    //
    // 已知缺口（另报）：注记文案目前只并进 `conclusion.dataGaps`，新闻线的输出没有 conclusion，
    // 所以这一条只能断言「发布」，断不到「读者看到一句没核对到」。要么给新闻线的 `gaps` 也并，
    // 要么在记录上留一处，别当成已经有了。
    const real = fixture.outputs[fixture.outputs.length - 1]!
    const { orchestrator, commitSuccessfulAnalysis } = runWith(real)
    await expect(orchestrator.run({ analysisRunId: 'mi-ar-replay' })).resolves.toMatchObject({ status: 'succeeded' })
    expect(commitSuccessfulAnalysis).toHaveBeenCalled()
  })

  it('with handles (what the fixed task message hands the model), it publishes three paragraphs with the identity line', async () => {
    const handles = handlesForModel() // 先跑一次：它同时填好 `sliceFacts`
    const confined = confineToSlice(fixture.outputs[fixture.outputs.length - 1]!, sliceFacts)
    const replayed = withHandles(confined, handles)
    const { orchestrator, commitSuccessfulAnalysis } = runWith(replayed)
    await expect(orchestrator.run({ analysisRunId: 'mi-ar-replay' })).resolves.toEqual({ status: 'succeeded' })

    const committed = commitSuccessfulAnalysis.mock.calls[0]![0] as Record<string, unknown>
    const summary = committed.summary as Record<string, unknown>
    const conclusion = summary.conclusion as Record<string, unknown>
    // 三段都在，且第一段以代码拼的身份行开头（同一份事实、同一个格式化函数）。
    expect(String(conclusion.summary).length).toBeGreaterThan(0)
    expect(String(conclusion.change).length).toBeGreaterThan(0)
    expect(String(conclusion.causalChain).length).toBeGreaterThan(0)
    expect(String(conclusion.summary)).toMatch(/收到 .+：/)
    // 新闻线的副作用仍然没有：不写预测、不写时间轴。
    expect(committed).toMatchObject({ predictions: [], recordGroupPointer: false })
  })

  it('records, instead of rejecting, an invalidation that points at nothing in the snapshot', async () => {
    const handles = handlesForModel()
    const replayed = withHandles(confineToSlice(fixture.outputs[fixture.outputs.length - 1]!, sliceFacts), handles) as {
      outlook: { invalidation: Record<string, unknown> }
    }
    replayed.outlook.invalidation = { refKind: 'fact', factRef: '注意风险' }
    const result = validateNewsInterpretation(JSON.stringify(replayed), snapshot as never, {
      catalog: productSourceCatalogReader, timeZone: 'Asia/Shanghai', proseLanguage: 'zh-CN'
    })
    if (!result.ok) throw new Error(`expected ok, got ${result.rule}`)
    expect(result.unchecked.map(note => note.rule)).toContain(newsInterpretationRules.invalidationUnresolvable)
  })

  it('drops the unmatched reading and records it, instead of rejecting the whole interpretation', async () => {
    const handles = handlesForModel()
    const replayed = withHandles(confineToSlice(fixture.outputs[fixture.outputs.length - 1]!, sliceFacts), handles) as {
      reading: { checks: Record<string, unknown>[] }
    }
    replayed.reading.checks[0]!.evidenceRef = 'query:not-in-this-snapshot:macro:x:y:z:1'
    const result = validateNewsInterpretation(JSON.stringify(replayed), snapshot as never, {
      catalog: productSourceCatalogReader, timeZone: 'Asia/Shanghai', proseLanguage: 'zh-CN'
    })
    if (!result.ok) throw new Error(`expected ok, got ${result.rule}`)
    // 丢掉那一条读数（照发的正文里不再包含它）+ 记一条，供对账。
    expect(result.droppedReadings.map(entry => entry.evidenceRefId)).toContain('query:not-in-this-snapshot:macro:x:y:z:1')
    expect(result.unchecked.map(note => note.rule)).toContain(newsInterpretationRules.checkNotInSnapshot)
  })
})
