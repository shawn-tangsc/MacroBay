import type { AnalysisRun } from '../../../contracts/marketAnalysisContracts'
import type { EvidenceSnapshot } from '../../../contracts/marketAnalysisContracts'
import { newsSourceLabelOf } from './analysisNewsIdentityLine'
import { runNewsInterpretationRounds, type NewsRoundInvokeText } from './newsInterpretationRoundsRun'

/**
 * 编排器把新闻运行接到四轮问答的那一小段（用户 2026-12-09）：抽出来只为体积，
 * 判据不在这一层——四问怎么问、怎么解析、怎么拼都在 `newsInterpretationRoundsRun`。
 *
 * 触发条件只有一条：这条运行是 `news` 线，且作者提供了纯文本调用面（`invokeText`）。
 * 没有就返回 `undefined`，编排器照旧走原来的结构化路径（历史回放、产品侧作者）。
 */
export type NewsRoundsWiring = Readonly<{
  ok: true
  /** 直接交给 persist 的三段（已由代码拼好，含身份行）。 */
  paragraphs: Readonly<{ summary: string; change: string; causalChain: string }>
  body: unknown
  audienceText?: string
  /** 这次运行实际用了几次模型调用（= 问数）。 */
  calls: number
}> | Readonly<{ ok: false; errorCode: string; detailCode?: string }>

export async function newsRoundsWiringOf(input: Readonly<{
  run: Pick<AnalysisRun, 'id' | 'analysisKind'>
  authorInvocation: unknown
  snapshot: EvidenceSnapshot & { trigger?: Readonly<{ factId?: string }> }
  proseLanguage?: 'zh-CN' | 'en-US'
  timeoutMs: number
  signal?: AbortSignal
}>): Promise<NewsRoundsWiring | undefined> {
  if (input.run.analysisKind !== 'news') return undefined
  const invokeText = (input.authorInvocation as { invokeText?: NewsRoundInvokeText } | undefined)?.invokeText
  if (invokeText === undefined) return undefined
  const facts = input.snapshot.facts ?? []
  const triggerFact = facts.find(fact => fact.factId === input.snapshot.trigger?.factId)
  const rounds = await runNewsInterpretationRounds({
    runId: input.run.id,
    snapshot: input.snapshot,
    invokeText,
    language: input.proseLanguage ?? 'zh-CN',
    ...(typeof triggerFact?.sourceId === 'string' ? { sourceLabel: newsSourceLabelOf(triggerFact.sourceId) } : {}),
    ...(typeof triggerFact?.sourceUrl === 'string' ? { sourceUrl: triggerFact.sourceUrl } : {}),
    timeoutMs: input.timeoutMs,
    ...(input.signal === undefined ? {} : { signal: input.signal })
  })
  if (!rounds.ok) {
    return { ok: false, errorCode: rounds.errorCode, ...(rounds.detailCode === undefined ? {} : { detailCode: rounds.detailCode }) }
  }
  return {
    ok: true, paragraphs: rounds.paragraphs, body: rounds.body, calls: rounds.calls,
    ...(rounds.audienceText === undefined ? {} : { audienceText: rounds.audienceText })
  }
}
