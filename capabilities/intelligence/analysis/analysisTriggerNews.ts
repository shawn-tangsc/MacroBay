import { itemIdOfStoryKey } from '../news-sentiment/newsSentimentStoryKey'
import { signalLedgerBaseKey } from '@platform/ai/analysis-run/run/signalLedgerKeys'

/**
 * 舆情解读「对应哪条新闻」——**身份早就在库里，只是没投影到界面**（用户 2026-12-02 第三次发火）。
 *
 * 链条：运行 → 账本行的 `change_hash`（就是 story 键）→ `itemIdOfStoryKey` → 条目 id →
 * 新闻文档（标题、url）＋情绪判定（发布时间）＋来源注册表（显示名）。
 *
 * 三种结果分开，不合并：
 * - `resolved`：认得出是哪条，且拿到了四项；
 * - `absent`：**认不出**——账本没有这条、或键不是 story 键。界面写「这条没记录是哪条新闻」，不猜；
 * - `unreadable`：读库失败。界面按「读不到」说，不写成「没有」。
 */
export type AnalysisTriggerNews = Readonly<{
  itemId: string
  title: string
  /** 标题取不到时用正文首行顶上，并且**要说出来**这是顶的。 */
  titleMissing?: true
  sourceId: string
  sourceLabel: string
  publishedAt: string
  url?: string
}>

export type AnalysisTriggerNewsResolution =
  | Readonly<{ state: 'resolved'; news: AnalysisTriggerNews }>
  | Readonly<{ state: 'absent' }>
  | Readonly<{ state: 'unreadable' }>

/** 新闻侧要读的四项＋标题（标题可能要从正文首行截）。 */
export type AnalysisNewsIdentity = Readonly<{
  title?: string
  bodyFirstLine?: string
  sourceId: string
  publishedAt: string
  url?: string
}>

export function resolveAnalysisTriggerNews(
  deps: Readonly<{
    triggerOf?: (runId: string) => Readonly<{ changeHash: string }> | undefined
    readNews?: (itemId: string) => AnalysisNewsIdentity | undefined
    sourceLabelOf: (sourceId: string) => string
  }>,
  run: Readonly<{ id: string; moduleId?: string | null }>
): AnalysisTriggerNewsResolution {
  // 只有舆情档需要这条身份；别的线不读账本。
  if (run.moduleId !== 'news-sentiment') return { state: 'absent' }
  let itemId: string | undefined
  try {
    itemId = itemIdOfStoryKey(signalLedgerBaseKey(deps.triggerOf?.(run.id)?.changeHash ?? ''))
  } catch {
    return { state: 'unreadable' }
  }
  if (itemId === undefined) return { state: 'absent' }
  let identity: AnalysisNewsIdentity | undefined
  try {
    identity = deps.readNews?.(itemId)
  } catch {
    return { state: 'unreadable' }
  }
  if (identity === undefined) return { state: 'absent' }
  const title = (identity.title ?? '').trim()
  const firstLine = (identity.bodyFirstLine ?? '').trim()
  const picked = title.length > 0 ? title : firstLine
  return {
    state: 'resolved',
    news: {
      itemId,
      // 标题取不到就用正文首行，并且标注这是顶的——「没取到标题」与「标题就是这个」不能混。
      title: picked.length > 0 ? picked : identity.sourceId,
      ...(title.length === 0 ? { titleMissing: true as const } : {}),
      sourceId: identity.sourceId,
      sourceLabel: deps.sourceLabelOf(identity.sourceId),
      publishedAt: identity.publishedAt,
      ...(identity.url === undefined || identity.url.length === 0 ? {} : { url: identity.url })
    }
  }
}
