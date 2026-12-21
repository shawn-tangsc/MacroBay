import { afterEach, describe, expect, it, vi } from 'vitest'

import { conversationLane } from '@platform/ai/conversation-lane/conversationLane'
import { resetNewsRunContextForTest } from '@platform/ai/agent/capabilities/runtime'
import { resetAnalysisDiagnosticLog } from '@platform/ai/analysis-run/run/diagnosticLog'

/**
 * 2026-12-15 真库串台的回放与修复判据。
 *
 * 真库（market-analysis.sqlite）三条新闻推送里，q1–q4 属于本条、q5–q7 属于另一条：
 * - mi-ar-490c41fd（BTC 现货 ETF 周净流入）q5–q7 写成 XRP ETF；
 * - mi-ar-6c4bbe8f（AntPool 980,072 块）q5–q7 写成 Hinton「银行很可能被攻破」；
 * - mi-ar-cf77f905（付鹏 AI 商业化）q5–q7 写成 James Wynn 余额 $6.64。
 *
 * 三条的 io 时间戳都落在「本条 q4 还没回来、另一条的 q1 已经发出」这一段：cf77 的 q4
 * 10:07:03.345 发出、10:07:16.929 回来，而 mi-ar-354a9fbf 的 q1 10:07:15.854 发出；
 * 490c 与 6c4b 那两条外来 q1 的行不在这三条里，插入位置由 q5–q7 的内容判出。
 * 第一段按这个次序回放（模型只会答最后一条 q1 的新闻），第二段走生产接线，
 * 证明整条链在车道上不再被插队。
 */
vi.mock('@capabilities/intelligence/analysis/newsInterpretationRoundsRun', () => ({
  runNewsInterpretationRounds: async (input: {
    runId: string
    snapshot: { subject: string }
    invokeText: (request: { taskId: string; messages: Array<{ role: string; content: string }> }) => Promise<
      { ok: true; text: string } | { ok: false; errorCode: string }
    >
  }) => {
    const answers: string[] = []
    for (let question = 1; question <= 4; question += 1) {
      const result = await input.invokeText({
        taskId: `${input.runId}:q${question}`,
        messages: [{
          role: 'user',
          content: question === 1 ? `SUBJECT:${input.snapshot.subject}` : `question ${question}`
        }]
      })
      if (!result.ok) return { ok: false, errorCode: result.errorCode, calls: question }
      answers.push(result.text)
    }
    return {
      ok: true,
      paragraphs: { summary: answers[0], change: answers[1], causalChain: answers[2] },
      body: {}, calls: 4
    }
  }
}))

import { createAnalysisInvocation } from '@platform/ai/analysis-run/run/invocation'
import { newsRoundsWiringOf } from '@capabilities/intelligence'
import { sourceCatalogReader as productSourceCatalogReader } from '@capabilities/data-sources/browser'

type RecordedCall = Readonly<{ runId: string; question: number; subject: string }>

/** 真库里的调用次序：q1 决定「当前会话最后一条新闻」，q>1 沿用。 */
function replaySession(calls: readonly RecordedCall[]): ReadonlyMap<string, readonly string[]> {
  let subject = ''
  const answers = new Map<string, string[]>()
  for (const call of calls) {
    if (call.question === 1) subject = call.subject
    const list = answers.get(call.runId) ?? []
    list.push(subject)
    answers.set(call.runId, list)
  }
  return answers
}

const questions = (runId: string, subject: string, from: number, to: number): RecordedCall[] =>
  Array.from({ length: to - from + 1 }, (_, index) => ({ runId, question: from + index, subject }))

describe('真库串台回放：q1 插进别人的 q4/q5 之间', () => {
  it('按 12-14～12-15 真库记录的次序回放，三条的后三问都答成另一条新闻', () => {
    const answers = replaySession([
      // 490c（BTC ETF）q1–q4，随后 XRP ETF 那条的 q1 插进来，490c 的 q5–q7 落在他后面。
      ...questions('mi-ar-490c41fd', 'BTC-ETF', 1, 4),
      { runId: 'mi-ar-xrp', question: 1, subject: 'XRP-ETF' },
      ...questions('mi-ar-490c41fd', 'BTC-ETF', 5, 7),
      // 6c4b（AntPool 区块）同样被 Hinton 那条的 q1 插队。
      ...questions('mi-ar-6c4bbe8f', 'AntPool-block', 1, 4),
      { runId: 'mi-ar-hinton', question: 1, subject: 'Hinton-banks' },
      ...questions('mi-ar-6c4bbe8f', 'AntPool-block', 5, 7),
      // cf77（付鹏）q1–q4 之后，354a（James Wynn）的 q1 在 10:07:15.854 插进来。
      ...questions('mi-ar-cf77f905', 'Fupeng-AI', 1, 4),
      { runId: 'mi-ar-354a9fbf', question: 1, subject: 'JamesWynn-balance' },
      ...questions('mi-ar-cf77f905', 'Fupeng-AI', 5, 7)
    ])

    expect(answers.get('mi-ar-490c41fd')?.slice(0, 4)).toEqual(['BTC-ETF', 'BTC-ETF', 'BTC-ETF', 'BTC-ETF'])
    expect(answers.get('mi-ar-490c41fd')?.slice(4)).toEqual(['XRP-ETF', 'XRP-ETF', 'XRP-ETF'])
    expect(answers.get('mi-ar-6c4bbe8f')?.slice(4)).toEqual(['Hinton-banks', 'Hinton-banks', 'Hinton-banks'])
    expect(answers.get('mi-ar-cf77f905')?.slice(4)).toEqual(['JamesWynn-balance', 'JamesWynn-balance', 'JamesWynn-balance'])
  })

  it('每条新闻的 q1–q7 在自己车道里连续时，后三问只答本条', () => {
    const answers = replaySession([
      ...questions('mi-ar-490c41fd', 'BTC-ETF', 1, 7),
      ...questions('mi-ar-6c4bbe8f', 'AntPool-block', 1, 7),
      ...questions('mi-ar-cf77f905', 'Fupeng-AI', 1, 7)
    ])

    expect(new Set(answers.get('mi-ar-490c41fd'))).toEqual(new Set(['BTC-ETF']))
    expect(new Set(answers.get('mi-ar-6c4bbe8f'))).toEqual(new Set(['AntPool-block']))
    expect(new Set(answers.get('mi-ar-cf77f905'))).toEqual(new Set(['Fupeng-AI']))
  })
})

/** 模拟 DSH 同一会话：q1 把「当前新闻」换掉；回答按**发问时**的当前新闻给。 */
function fakeSession() {
  const state = { subject: 'none', order: [] as string[] }
  const invoke = vi.fn(async (request: { idempotencyKey: string; text: string }) => {
    const subject = /SUBJECT:([\w-]+)/u.exec(request.text)?.[1]
    if (subject !== undefined) state.subject = subject
    const answerSubject = state.subject
    state.order.push(`${answerSubject}:${request.idempotencyKey}`)
    await new Promise<void>((resolve) => { setTimeout(resolve, 2) })
    return {
      outcome: { state: 'completed' as const, runId: 'run-1', text: `answer:${answerSubject}` },
      runId: 'run-1', replayed: false, mode: 'terminal' as const, fieldNames: []
    }
  })
  return { state, invoke }
}

const newsRun = (id: string) => ({ id, analysisKind: 'news' as const })
const snapshotOf = (subject: string) => ({ asOf: '2026-12-15T10:06:00.000Z', facts: [], evidenceRefs: [], subject } as never)

afterEach(() => {
  resetNewsRunContextForTest()
  resetAnalysisDiagnosticLog()
})

describe('新闻多问链走会话车道', () => {
  it('同一条会话上两单并发：每一单的四问连续，回答只含本条新闻', async () => {
    const session = fakeSession()
    const author = createAnalysisInvocation({
      resolveRuntime: async () => ({
        botId: 'session-monkey',
        port: { invoke: session.invoke } as never
      }),
      timeoutMs: 1_000,
      buildTaskMessages: () => []
    })

    const [first, second] = await Promise.all([
      newsRoundsWiringOf({
        run: newsRun('mi-ar-fupeng'), catalog: productSourceCatalogReader, authorInvocation: author,
        snapshot: snapshotOf('Fupeng-AI'), timeoutMs: 1_000
      }),
      newsRoundsWiringOf({
        run: newsRun('mi-ar-james'), catalog: productSourceCatalogReader, authorInvocation: author,
        snapshot: snapshotOf('JamesWynn-balance'), timeoutMs: 1_000
      })
    ])

    expect(first).toMatchObject({ ok: true })
    expect(second).toMatchObject({ ok: true })
    if (first === undefined || second === undefined || !first.ok || !second.ok) throw new Error('expected both runs to publish')
    expect(new Set([first.paragraphs.summary, first.paragraphs.change, first.paragraphs.causalChain]))
      .toEqual(new Set(['answer:Fupeng-AI']))
    expect(new Set([second.paragraphs.summary, second.paragraphs.change, second.paragraphs.causalChain]))
      .toEqual(new Set(['answer:JamesWynn-balance']))

    // 四问连续：前四问同属一单、后四问同属另一单，各自都是 q1→q4，中途没有别的单插进来。
    const runOf = (entry: string) => (entry.includes('mi-ar-fupeng') ? 'fupeng' : 'james')
    const halves = [session.state.order.slice(0, 4), session.state.order.slice(4)]
    expect(session.state.order).toHaveLength(8)
    for (const half of halves) {
      expect(new Set(half.map(runOf)).size).toBe(1)
      expect(half.map((entry) => /:(q\d+):/u.exec(entry)?.[1])).toEqual(['q1', 'q2', 'q3', 'q4'])
    }
    expect(runOf(halves[0]![0]!)).not.toBe(runOf(halves[1]![0]!))
    expect(conversationLane.status()).toEqual([])
  })
})
