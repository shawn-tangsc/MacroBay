import type { NewsDocumentRecord } from '@capabilities/intelligence'
import type { NewsSentimentStore } from '@capabilities/intelligence'
import { isNewsBodyUsable } from '@capabilities/intelligence'
import { logNewsSentimentScoring } from '@capabilities/intelligence'
import { triggerNewsSentimentEscalation } from './newsSentimentAutoAnalysisReader'

/**
 * 评分前的正文闸（用户 2026-12-10）。
 *
 * 口径定的是：**正文抓不到就直接升级给申猴**（它有 web_fetch / web_search 能取正文），
 * 不在本地拿标题硬猜方向/强度——「只用标题吗？不准啊」。
 *
 * 抽成单独一层的理由有两个：评分服务贴着 500 行门禁；更要紧的是这里是「第三种状态」的判定点，
 * 与 `unscored`（确实评不了）必须分开，写在一处才不会被后来的分支悄悄改回「当成未评分丢掉」。
 */
export type NewsBodyGate =
  | Readonly<{ kind: 'ok'; body: string }>
  | Readonly<{ kind: 'escalate'; reason: 'body-missing'; bodyChars: number; bodyState: string }>

export function bodyGateFor(
  store: Pick<NewsSentimentStore, 'escalations'>,
  item: Readonly<{ itemId: string; sourceId: string; publishedAt?: string }>,
  document: NewsDocumentRecord | undefined,
  now: string
): NewsBodyGate {
  if (isNewsBodyUsable(document)) return { kind: 'ok', body: document!.bodyText! }
  const bodyChars = document?.bodyChars ?? 0
  const bodyState = document?.state ?? 'missing'
  // 落一行待升级记录：这是「有东西可读」的凭证——只说「升级了」而库里没有行，等于没升级。
  store.escalations.record({
    itemId: item.itemId,
    reason: 'body-missing',
    // 升级行必须带发布时间：时新窗用的是它，不是升级时刻。拿不到就不传（写 NULL）。
    ...(item.publishedAt === undefined ? {} : { publishedAt: item.publishedAt }),
    bodyChars,
    bodyState,
    ...(document?.failureCode === undefined ? {} : { failureCode: document.failureCode }),
    now
  })
  // 事件驱动：行写下来就排一次（扫描挂在盘口节拍上、且真机没在跑，只靠它会等到时新窗过期）。
  // 不 await：评分这一轮不因排队失败而失败；失败由 trigger 自己落具名日志。
  void triggerNewsSentimentEscalation({
    itemId: item.itemId,
    ...(item.publishedAt === undefined ? {} : { publishedAt: item.publishedAt }),
    createdAt: now
  })
  // 三步埋点的第一步：行确实写下来了（后面两步在触发入口与账本）。
  logNewsSentimentScoring({
    marker: 'mi.news-sentiment.escalation.row',
    itemId: item.itemId,
    sourceId: item.sourceId,
    publishedAt: item.publishedAt,
    bodyChars,
    bodyState
  })
  // 具名日志留着：复盘时要能一眼看出「这条判断没做，是因为正文压根不在」。
  logNewsSentimentScoring({
    marker: 'mi.news-sentiment.scoring.escalated',
    reason: 'body-missing',
    itemId: item.itemId,
    sourceId: item.sourceId,
    bodyChars,
    bodyState
  })
  return { kind: 'escalate', reason: 'body-missing', bodyChars, bodyState }
}
