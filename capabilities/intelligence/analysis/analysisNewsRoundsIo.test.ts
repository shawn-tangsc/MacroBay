import { describe, expect, it } from 'vitest'

import { MARKET_ANALYSIS_ERROR_CODES } from '@capabilities/briefing/browser'
import { newsRoundsFailureCodeOf, newsRoundsInvocationWithIo } from './analysisNewsRoundsIo'

/**
 * 判读那几问是**唯一照旧存原文的一档**（用户 2026-12-13）：详情页的「原始问答」折叠读的就是它们。
 *
 * 这个用例钉住「这一档没有被同一条口径一起收掉」：成功时把答复交出去、且**不带** `retainBodies`
 * ——带上的话，那一块会变空，而界面上没有第二个地方能补。
 */
type Completion = Readonly<{ id: string; outputStatus: string; output?: string; failureDetailCode?: string; retainBodies?: boolean }>

function harness(answer: Readonly<{ ok: true; text: string }> | Readonly<{ ok: false; errorCode: string; detailCode?: string }>) {
  const begun: Array<Record<string, unknown>> = []
  const completed: Completion[] = []
  const io = {
    begin: (input: Record<string, unknown>) => { begun.push(input); return { id: `io-${begun.length}` } },
    complete: (input: Completion) => { completed.push(input) }
  }
  const invocation = newsRoundsInvocationWithIo(
    { invokeText: async () => answer },
    { runId: 'mi-ar-news', io, model: { providerId: 'p', modelId: 'm' }, timeoutMs: 1_000 }
  ) as { invokeText: (request: { taskId: string; messages: Array<{ role: string; content: string }> }) => Promise<unknown> }
  return { begun, completed, invocation }
}

describe('判读问答的留痕：成功也要存原文', () => {
  it('成功那一问：先落一行、回来把答复原文交出去，且不标记丢弃正文', async () => {
    const { begun, completed, invocation } = harness({ ok: true, text: '因为审计方承认误判。' })
    await invocation.invokeText({ taskId: 'mi-ar-news', messages: [{ role: 'user', content: '这一条新闻是什么？' }] })
    expect(begun).toHaveLength(1)
    expect(begun[0]).toMatchObject({ analysisRunId: 'mi-ar-news', callIndex: 1, callKind: 'dialogue' })
    expect(completed).toEqual([{ id: 'io-1', outputStatus: 'answered', output: '因为审计方承认误判。' }])
    // 关键：没有 `retainBodies: false` —— 判读问答是唯一不被收掉正文的一档。
    expect(completed[0]).not.toHaveProperty('retainBodies')
  })

  it('失败那一问也落行，带具名原因（`news-round:` 前缀）', async () => {
    const { completed, invocation } = harness({ ok: false, errorCode: 'timeout', detailCode: 'dsh-send-timeout' })
    await invocation.invokeText({ taskId: 'mi-ar-news', messages: [{ role: 'user', content: '问' }] })
    expect(completed).toEqual([{ id: 'io-1', outputStatus: 'transport-error', failureDetailCode: 'news-round:dsh-send-timeout' }])
  })

  it('每问一行、序号递增：六问就是六行', async () => {
    const { begun, invocation } = harness({ ok: true, text: '答' })
    for (let index = 0; index < 6; index += 1) {
      await invocation.invokeText({ taskId: 'mi-ar-news', messages: [{ role: 'user', content: `问 ${index}` }] })
    }
    expect(begun.map(entry => entry.callIndex)).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('news-output-shape-invalid 对外映射为既有 emptyAnswer（模型没给出可用输出），其余映射不变', () => {
    expect(newsRoundsFailureCodeOf('news-output-shape-invalid')).toBe(MARKET_ANALYSIS_ERROR_CODES.emptyAnswer)
    expect(newsRoundsFailureCodeOf('news-no-output')).toBe(MARKET_ANALYSIS_ERROR_CODES.emptyAnswer)
    expect(newsRoundsFailureCodeOf('news-score-below-threshold')).toBe(MARKET_ANALYSIS_ERROR_CODES.newsScoreBelowThreshold)
    expect(newsRoundsFailureCodeOf('event-stale')).toBe(MARKET_ANALYSIS_ERROR_CODES.eventStale)
    expect(newsRoundsFailureCodeOf('news-input-missing')).toBe(MARKET_ANALYSIS_ERROR_CODES.newsInputMissing)
    expect(newsRoundsFailureCodeOf('provider-error')).toBe(MARKET_ANALYSIS_ERROR_CODES.providerError)
  })
})
