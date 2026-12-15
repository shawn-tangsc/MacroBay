import type { NewsSentimentStore } from '../news-sentiment/newsSentimentStore'
import type { NewsSentimentRecord } from '../schema/newsSentiment'
import type { NewsSentimentEscalationRow } from '../analysis/newsSentimentTriggerPolicy'

/**
 * 新闻线信号的两个读口：判定行与待升级行。
 *
 * 从装配文件里抽出来的原因只有一个——那份文件贴着 500 行门禁，而这两个口各自都是三行且成对出现
 * （同一张库、同一条「库打不开就抛」的规矩）。抽出来之后，装配处只写一次 store 取值，
 * 两条腿的失败口径也不会各写一遍。
 *
 * 为什么都不许返回空数组顶替失败：静默返回空会把「读失败」画成「市场很安静 / 没有待升级」，
 * 那是这两个口最危险的一种错法。库打不开就抛，挂载点会把它记成 `unavailable`。
 */
export function newsSentimentSignalReaders(
  resolveStore: () => NewsSentimentStore | undefined
): Readonly<{
  readRecent: (input: Readonly<{ from: string; to: string; limit: number }>) => readonly NewsSentimentRecord[]
  readEscalations: (limit: number) => readonly NewsSentimentEscalationRow[]
}> {
  const requireStore = (): NewsSentimentStore => {
    const store = resolveStore()
    if (store === undefined) throw new Error('news-sentiment-storage-unavailable')
    return store
  }
  return {
    readRecent: (input) => requireStore().listLatestSentiment(input),
    readEscalations: (limit) => requireStore().escalations.listPending(limit)
  }
}
