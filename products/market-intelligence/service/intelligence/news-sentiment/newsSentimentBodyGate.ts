import type { NewsDocumentRecord } from '../schema/newsSentiment'
import { isNewsBodyUsable } from './newsDocumentExtractor'
import { logNewsSentimentScoring } from './newsSentimentScoringLog'

/**
 * 评分前的正文闸（用户 2026-12-10）。
 *
 * 口径变过两次，最后定的是：**正文抓不到就直接升级给申猴**（它有 web_fetch / web_search 能取正文），
 * 不在本地拿标题硬猜方向/强度——「只用标题吗？不准啊」。
 *
 * 抽成单独一层的原因有两个：评分服务贴着 500 行门禁；更要紧的是这里是「第三种状态」的判定点，
 * 与 `unscored`（确实评不了）必须分开，写在一处才不会被后来的分支改回「当成未评分丢掉」。
 */
export type NewsBodyGate =
  | Readonly<{ kind: 'ok'; body: string }>
  | Readonly<{ kind: 'escalate'; reason: 'body-missing'; bodyChars: number; bodyState: string }>

export function bodyGateFor(document: NewsDocumentRecord | undefined, itemId: string, sourceId: string): NewsBodyGate {
  if (isNewsBodyUsable(document)) return { kind: 'ok', body: document!.bodyText! }
  const bodyChars = document?.bodyChars ?? 0
  const bodyState = document?.state ?? 'missing'
  // 留一行具名日志：复盘时要能看出「这条判断没做，是因为正文压根不在」。
  logNewsSentimentScoring({
    marker: 'mi.news-sentiment.scoring.escalated',
    reason: 'body-missing',
    itemId,
    sourceId,
    bodyChars,
    bodyState
  })
  return { kind: 'escalate', reason: 'body-missing', bodyChars, bodyState }
}
