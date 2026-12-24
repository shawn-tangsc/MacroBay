import type { NewsSentimentRecord } from '../schema/newsSentiment'
import type { NewsSentimentStore } from './newsSentimentStore'

/**
 * 「补判未判条目（仅窗口内）」的后端实现（r57 P0，2026-12-25）。
 *
 * 只选：`news-admission-v1`、发布在窗口内（默认 3h）、dispatch 非 terminal/succeeded 的条目；
 * 逐条重提同一条信号（幂等、不本地重评、不重做翻译准入）。旧 2115 已 terminal，永不命中。
 * 无候选返回 considered=0 / queuedCount=0，不假报「已重新评分」。
 */
export type NewsRequeueUnjudgedResult = Readonly<{
  queued: true
  considered: number
  queuedCount: number
  skipped: number
}>

export async function requeueUnjudgedNews(input: Readonly<{
  store: Pick<NewsSentimentStore, 'listAdmissionItemIds' | 'getLatestSentiment' | 'getDispatch'>
  now: () => string
  windowMs: number
  trigger: (record: NewsSentimentRecord) => Promise<Readonly<{ state: string }> | undefined>
}>): Promise<NewsRequeueUnjudgedResult> {
  const nowIso = input.now()
  const nowMs = Date.parse(nowIso)
  const from = new Date(nowMs - input.windowMs).toISOString()
  const ids = input.store.listAdmissionItemIds({ from, to: nowIso })
  let queuedCount = 0
  let skipped = 0
  for (const itemId of ids) {
    const dispatch = input.store.getDispatch(itemId)
    if (dispatch !== undefined && (dispatch.state === 'terminal' || dispatch.state === 'succeeded')) {
      skipped += 1
      continue
    }
    const record = input.store.getLatestSentiment(itemId, nowIso)
    if (record === undefined || record.promptVersion !== 'news-admission-v1') {
      skipped += 1
      continue
    }
    try {
      const outcome = await input.trigger(record)
      if (outcome !== undefined && outcome.state !== 'disabled') queuedCount += 1
      else skipped += 1
    } catch {
      skipped += 1
    }
  }
  return { queued: true, considered: ids.length, queuedCount, skipped }
}
