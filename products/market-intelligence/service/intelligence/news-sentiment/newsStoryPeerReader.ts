import type { NewsSentimentRecord } from '../schema/newsSentiment'
import { utcDayBucket, type StoryKeyCandidate } from './newsSentimentStoryKey'

/**
 * 归并键的「同一天同一簇」靠 peers 才成立。这里管 peer 集的两半，别处不再各读一遍库。
 *
 * 两半缺一不可（架构师 2026-12-02 审计阻断 3）：
 * - **已落库**：同一天里已经有判断的条目，按日缓存——一轮 pass 里同一天的几十条只读一次库；
 * - **本轮已评未落库**：一次补采 20 条里若有两三条讲同一件事，它们在库里还看不见彼此，
 *   各自拿各自的键，于是同一件事出两三条解读。这不是概率问题，是批量路径的必然结果。
 *
 * 缓存只存库那半；本轮那半每次现拼，所以写库之后不会出现「缓存过期」的第二份状态。
 */
export type NewsStoryPeerReader = Readonly<{
  /** 与这条新闻同一个 UTC 日的候选（库 + 本轮），顺序无关。 */
  read: (publishedAt: string) => readonly StoryKeyCandidate[]
  /** 判完一条就记进来：本轮后面的条目要能看见它。 */
  recordScored: (candidate: StoryKeyCandidate) => void
}>

export function createNewsStoryPeerReader(deps: Readonly<{
  /** 按发布时间窗口读最近判定；读不到就让它抛（挂载点会把这条腿记成读取失败）。 */
  listLatestSentiment: (input: { from: string; to: string; limit: number }) => readonly NewsSentimentRecord[]
}>): NewsStoryPeerReader {
  const byDay = new Map<string, StoryKeyCandidate[]>()
  const scoredThisRun: StoryKeyCandidate[] = []
  return {
    read(publishedAt) {
      const day = utcDayBucket(publishedAt)
      if (!day) return []
      let stored = byDay.get(day)
      if (stored === undefined) {
        stored = deps.listLatestSentiment({ from: `${day}T00:00:00.000Z`, to: `${day}T23:59:59.999Z`, limit: 500 })
          .map((row) => ({
            itemId: row.itemId,
            publishedAt: row.publishedAt,
            entities: row.entities ?? [],
            // 同源优先要用它：同一来源写的同一件事先并进同源那条（架构师 2026-12-02 §2 ③）。
            sourceId: row.sourceId,
            ...(row.eventKind ? { eventKind: row.eventKind } : {}),
            ...(row.storyKey ? { storyKey: row.storyKey } : {})
          }))
        byDay.set(day, stored)
      }
      return [...stored, ...scoredThisRun.filter((entry) => utcDayBucket(entry.publishedAt) === day)]
    },
    recordScored(candidate) {
      scoredThisRun.push(candidate)
    }
  }
}
