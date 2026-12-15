import { createNewsSentimentJudgementReader } from './newsSentimentJudgementReader'
import type { NewsWorkLogJudgement } from '../../../contracts/newsWorkLogContent'
import type { NewsSentimentRecord } from '../schema/newsSentiment'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

/**
 * 把「殿行要的新闻判定」读口接到装配处（Chief 2026-12-11）。
 *
 * 殿行的「结果」那半句在**评分库**里，而写点只有分析库的句柄，所以读口在装配处构造、把值递进去。
 * 给读口的是一个「每次现取当前 store」的门面，不是构造那一刻的实例：库重建会换掉 store，
 * 缓存旧实例会让殿行在这一轮之后永远只剩标题。
 *
 * 读失败传 `undefined`：不抛、不阻塞分析仓库启动，也不写「内容读不到」这种话
 * （行由殿的判据决定显不显示）。抽成模块只为让装配文件守 500 行门禁。
 */
export function createWorkLogNewsJudgement(input: Readonly<{
  storeOf: () => { getNewestSentiment: (itemId: string) => NewsSentimentRecord | undefined } | undefined
  log?: LogFn
}>): (itemId: string) => NewsWorkLogJudgement | undefined {
  return createNewsSentimentJudgementReader({
    openStore: () => ({
      getNewestSentiment: (itemId: string) => {
        const store = input.storeOf()
        if (store === undefined) throw new Error('news-sentiment-storage-unavailable')
        return store.getNewestSentiment(itemId)
      }
    }),
    ...(input.log === undefined ? {} : {
      onReadFailure: (itemId: string, error: unknown) =>
        input.log?.('warn', 'MI_WORKLOG_NEWS_JUDGEMENT_UNREADABLE', { itemId, reason: String(error).slice(0, 200) })
    })
  })
}
