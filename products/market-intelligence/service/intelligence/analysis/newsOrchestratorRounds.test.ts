import { describe, expect, it, vi } from 'vitest'

import type { EvidenceSnapshot } from '@capabilities/briefing/browser'
import { createAnalysisOrchestrator } from './analysisOrchestrator'
import { resetAnalysisDiagnosticLog, setAnalysisDiagnosticLog } from '@platform/ai/analysis-run/run/diagnosticLog'

/**
 * 编排器级证据（用户 2026-12-09）：「一次新闻解读 = 4 次 invokeText，全程不解析 JSON」。
 *
 * 这条用例走真编排器 + 真新闻线 persist，只把模型调用换掉：四问各一次纯文本，
 * 代码拼段后走既有发布路径。
 */
const asOf = '2026-12-09T02:00:00.000Z'
const itemId = 'item-binance-square-news:1'
const snapshot = {
  id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf,
  snapshotHash: 'h', profileId: 'crypto-market-analysis-v1',
  facts: [
    {
      factId: `triggered-news:${itemId}`, evidenceRefId: `news:${itemId}`, metric: 'news-sentiment', domain: 'sentiment',
      subject: 'BTC', subjectLabel: '币安把 24.8 万枚比特币转入新钱包', sourceId: 'binance-square-news',
      sourceUrl: 'https://example.com/a', value: 'bearish · strength 4/5｜标题｜引句', observedAt: '2026-12-09T01:40:00.000Z'
    },
    { factId: 'f1', evidenceRefId: 'ev-1', metric: 'etf-net-flow-usd', domain: 'capital', subject: 'BTC', value: -2.92, unit: 'percent', observedAt: '2026-12-09T00:00:00.000Z' },
    { factId: 'f2', evidenceRefId: 'ev-2', metric: 'funding-rate-percent', domain: 'funding', subject: 'BTC', value: 0.01, unit: 'percent', observedAt: '2026-12-09T01:00:00.000Z' }
  ],
  evidenceRefs: [{ evidenceRefId: `news:${itemId}` }, { evidenceRefId: 'ev-1' }, { evidenceRefId: 'ev-2' }],
  sourceHealth: [], createdAt: asOf, policyVersion: 'p',
  trigger: { source: 'intelligence-item', itemId, factId: `triggered-news:${itemId}`, evidenceRefId: `news:${itemId}` }
} as unknown as EvidenceSnapshot

const run = {
  id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'news' as const, eventGroupId: 'mi-eg-1',
  snapshotId: snapshot.id, snapshotHash: snapshot.snapshotHash, analysisPhase: 'initial' as const,
  triggerKey: 'news.manual', idempotencyKey: 'k', status: 'queued' as const, attempt: 1,
  retryOfRunId: null, modelProviderId: null, modelId: null, policyVersion: 'p',
  promptVersion: 'news-analysis-v4', skillVersion: 'news-analysis-v1', outputSchemaVersion: 1,
  jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: 'strict',
  queuedAt: asOf, startedAt: null, completedAt: null
}

const SCORE_ANSWER = ['S1=3 | 金额', 'S2=3 | 跨市场', 'S3=2 | 改规则', 'S4=2 | 首次', 'S5=3 | 近期', 'systemic=是', 'sensitivity=高'].join('\n')
const answerFor = (question: string): string => {
  if (question.includes('权重评分')) return SCORE_ANSWER
  if (question.includes('发生了什么')) return '币安因公钥暴露，把约 24.86 万枚比特币转入新钱包。'
  if (question.includes('印证')) return 'A：印证，价格没跟涨\nB：否证，ETF 还在净流出'
  if (question.includes('影响哪个资产')) return '影响现货与托管信心，经 ETF 净流传导。'
  if (question.includes('这个判断就不成立')) return '若 ETF 净流转正，这个判断不成立。'
  if (question.includes('值不值得转成深评')) return '是：关键数字与我们读数对不上'
  return '做 ETH 合约的短线交易者'
}

describe('编排器：新闻线走四轮问答', () => {
  it('calls invokeText four times over plain text and publishes through the existing path', async () => {
    const sent: string[] = []
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      for (const message of request.messages) sent.push(message.content)
      return { ok: true as const, text: answerFor(question) }
    })
    const commitSuccessfulAnalysis = vi.fn()
    const updateRunStatus = vi.fn()
    const orchestrator = createAnalysisOrchestrator({
      repository: {
        getRun: () => run, claimRun: () => true, getSnapshot: () => snapshot, listSnapshots: () => [snapshot],
        listRuns: () => [run], latestSummaryVersion: () => 0, getEventGroup: () => undefined,
        commitSuccessfulAnalysis, updateRunStatus
      } as never,
      structuredModelInvocation: { invoke: vi.fn(async () => ({ ok: false as const, errorCode: 'provider-error', trace: { taskId: run.id, durationMs: 1 } })) } as never,
      authorInvocationFor: () => ({ invokeText } as never),
      now: () => asOf, timeZone: () => 'Asia/Shanghai', idFactory: () => 'x'
    })

    await expect(orchestrator.run({ analysisRunId: run.id })).resolves.toEqual({ status: 'succeeded' })

    // 一问一次：六问正文（含 2026-12-09 独立出来的「受众」那一问）+ 一问答「转深评」= 七次纯文本调用；
    // 结构化调用一次都没发生。
    expect(invokeText).toHaveBeenCalledTimes(8)
    // 题面里不再要求任何 JSON 结构。
    for (const text of sent) {
      expect(text).not.toContain('字段结构')
      expect(text).not.toContain('"what"')
    }
    const committed = commitSuccessfulAnalysis.mock.calls[0]![0] as Record<string, unknown>
    const summary = committed.summary as Record<string, unknown>
    const conclusion = summary.conclusion as Record<string, unknown>
    expect(String(conclusion.summary)).toContain('币安')
    expect(String(conclusion.change)).toContain('印证')
    expect(String(conclusion.causalChain)).toContain('不成立')
    // 发布形状不变：不写预测、不挂组指针。
    expect(committed).toMatchObject({ predictions: [], recordGroupPointer: false })
    // 转深评的判断随判读一起落库（深评选题包靠这一格）。
    expect((summary.newsInterpretation as Record<string, unknown>).deepReview).toMatchObject({ transfer: true })
  })

  /**
   * 2026-12-11：31 条失败运行的 io 全是 0 行——四问这条新路径从来没写过 io，也没有逐问日志，
   * 「四问发出去没有」只能靠时间戳猜。这一条钉住「每一问都有调用记录、都有逐问日志」。
   */
  it('records every question as an io row and logs its sizes', async () => {
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      return { ok: true as const, text: answerFor(request.messages.at(-1)!.content) }
    })
    const begin = vi.fn((input: { analysisRunId: string; callIndex: number; callKind: string }) => {
      void input
      return { id: `io-${begin.mock.calls.length}` }
    })
    const complete = vi.fn((input: { outputStatus: string; output?: string; id: string }) => { void input })
    const sink: Array<{ event: string; fields?: Record<string, unknown> }> = []
    setAnalysisDiagnosticLog((_level, event, fields) => sink.push({ event, ...(fields === undefined ? {} : { fields }) }))
    const orchestrator = createAnalysisOrchestrator({
      repository: {
        getRun: () => run, claimRun: () => true, getSnapshot: () => snapshot, listSnapshots: () => [snapshot],
        listRuns: () => [run], latestSummaryVersion: () => 0, getEventGroup: () => undefined,
        commitSuccessfulAnalysis: vi.fn(), updateRunStatus: vi.fn(),
        analysisIo: { begin, complete }
      } as never,
      structuredModelInvocation: { invoke: vi.fn() } as never,
      authorInvocationFor: () => ({ invokeText } as never),
      now: () => asOf, timeZone: () => 'Asia/Shanghai', idFactory: () => 'x'
    })
    try {
      await expect(orchestrator.run({ analysisRunId: run.id })).resolves.toEqual({ status: 'succeeded' })
    } finally {
      resetAnalysisDiagnosticLog()
    }
    // 六问 = 六行 io，序号连续，回填的是真实回答。
    expect(begin).toHaveBeenCalledTimes(8)
    expect(begin.mock.calls.map(call => (call[0] as { callIndex: number }).callIndex)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(begin.mock.calls[0]![0]).toMatchObject({ analysisRunId: run.id, callKind: 'dialogue' })
    expect(complete).toHaveBeenCalledTimes(8)
    expect(complete.mock.calls[0]![0]).toMatchObject({ outputStatus: 'answered', output: SCORE_ANSWER })
    // 逐问日志：序号 + 提问字符数 + 回答字符数，走平台诊断口（app.log 只收这一路）。
    const rounds = sink.filter(entry => entry.event === 'news-round')
    expect(rounds).toHaveLength(8)
    const first = JSON.parse(String((rounds[0]!.fields as { line: string }).line)) as Record<string, unknown>
    expect(first.marker).toBe('MI_NEWS_ROUND')
    expect(first.q).toBe(1)
    expect(Number(first.promptChars)).toBeGreaterThan(0)
    expect(first.answerChars).toBe(SCORE_ANSWER.length)
  })

  /** 四问全空 = 没有输出可发：闭集码是「模型这次没有回答」，不是「写库失败」。 */
  it('reports an empty answer as a named empty answer, never as a storage failure', async () => {
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      return { ok: true as const, text: question.includes('权重评分') ? SCORE_ANSWER : '   ' }
    })
    const updateRunStatus = vi.fn()
    const orchestrator = createAnalysisOrchestrator({
      repository: {
        getRun: () => run, claimRun: () => true, getSnapshot: () => snapshot, listSnapshots: () => [snapshot],
        listRuns: () => [run], latestSummaryVersion: () => 0, getEventGroup: () => undefined,
        commitSuccessfulAnalysis: vi.fn(), updateRunStatus
      } as never,
      structuredModelInvocation: { invoke: vi.fn() } as never,
      authorInvocationFor: () => ({ invokeText } as never),
      now: () => asOf, timeZone: () => 'Asia/Shanghai', idFactory: () => 'x'
    })
    await expect(orchestrator.run({ analysisRunId: run.id })).resolves.toEqual({ status: 'failed', errorCode: 'analysis-empty-answer' })
    expect(updateRunStatus).toHaveBeenCalledWith(expect.objectContaining({
      failureCode: 'analysis-empty-answer', failureDetailCode: 'news-no-output'
    }))
  })
})
