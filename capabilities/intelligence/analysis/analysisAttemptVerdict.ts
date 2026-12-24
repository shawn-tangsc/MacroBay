import type { NewsSentimentRecord } from '../schema/newsSentiment'
import { signalLedgerBaseKey } from '@platform/ai/analysis-run/run/signalLedgerKeys'
import { itemIdOfStoryKey } from '../news-sentiment/newsSentimentStoryKey'
import type { NewsSentimentTriggerInput } from '../news-sentiment/newsSentimentTriggerPolicy'

/**
 * 「这次尝试那条新闻的最新判定」：按**归并键**（storyKey）读，与模块闸同一条链。
 *
 * 从 `registerMarketAnalysisRuntime` 抽出来的原因只有体积（那份文件贴着行数门禁），
 * 判据与注释原样搬过来。
 *
 * 为什么不能按 itemId 取：那条读法是 `scored_at <= asOf`，而评分总晚于发布——闸门说有判定、
 * 冻结说没有，同一次运行两种答案（架构师 2026-12-02 实测）。
 */
/**
 * 冻结侧该带哪一份判定读口：挂上了 story 键读口就用它（与模块闸同一读法），否则回退 itemId 读口。
 *
 * 返回要展开进 `prepareMarketAnalysisSnapshot` 的 deps，所以形状是 `{ latestNewsSentiment? }`。
 */
export function latestNewsSentimentForFreeze(deps: Readonly<{
  attemptLedgerId?: string
  getRow: (id: string) => { changeHash: string } | undefined
  byStoryKey?: (storyKey: string, asOf: string) => NewsSentimentRecord | undefined
  fallback?: (itemId: string, asOf: string) => NewsSentimentRecord | undefined
  now: () => string
}>): { latestNewsSentiment?: (itemId: string, asOf: string) => NewsSentimentRecord | undefined } {
  if (deps.byStoryKey === undefined) return deps.fallback === undefined ? {} : { latestNewsSentiment: deps.fallback }
  const byStoryKey = deps.byStoryKey
  return {
    latestNewsSentiment: (itemId: string, asOf: string) => {
      // 手动按条解读**没有账本行**：读者的点击不走信号闸，也就不写 trigger ledger。
      // 没有账本行不是「没有判定」——按 storyKey 取不到时回落到条目级读取器，否则冻结拿到
      // `verdict-missing`，读者看到的是「这条新闻的引用建不出来」（2026-12-07 定位）。
      if (deps.attemptLedgerId === undefined) return deps.fallback?.(itemId, asOf)
      const row = deps.getRow(deps.attemptLedgerId)
      // 账本行在但查不到：自动那条路的装配错，保持 undefined（闸门会炸，那是对的）；
      // 只有「本来就没有账本行」的手动路径回落到条目级读取器。
      if (row === undefined) return undefined
      // 没有归并键的新闻用条目级去重键（`item:<itemId>`）：读判定也得走条目级读口，
      // 按 story_key 查必然落空（2026-12-16）。
      const baseKey = signalLedgerBaseKey(row.changeHash)
      if (baseKey.startsWith('item:')) {
        const itemId = itemIdOfStoryKey(baseKey)
        return itemId === undefined ? undefined : deps.fallback?.(itemId, deps.now())
      }
      return byStoryKey(baseKey, deps.now())
    }
  }
}

/**
 * 模块闸读的那一份：按账本行的归并键取这条新闻的最新判定，三种返回值**不许合并**。
 *
 * 原样搬自 `registerMarketAnalysisRuntime`（体积原因），判据与注释不变：
 * - 记录：查到了；
 * - `'missing'`：装配正常、账本行在，但库里没有这条判定——闸门记一行可见的
 *   `sentiment-no-judgment` 并跳过，不让冻结作业失败；
 * - `undefined`：装配错（没注入读取器、没有账本行）——闸门炸，那是**对的**。
 */
export function newsSentimentForAttempt(deps: Readonly<{
  attemptLedgerId: string
  at: string
  getRow: (id: string) => { changeHash: string } | undefined
  byStoryKey?: (storyKey: string, asOf: string) => NewsSentimentRecord | undefined
  /** 条目级读口：没有归并键的新闻用 `item:<itemId>` 去重键，按它取最新判定。 */
  byItemId?: (itemId: string, asOf: string) => NewsSentimentRecord | undefined
}>): NewsSentimentTriggerInput | 'missing' | undefined {
  const row = deps.getRow(deps.attemptLedgerId)
  if (row === undefined) return undefined
  let record: NewsSentimentRecord | undefined
  // 账本行的 change_hash 可能带 `#backoff`/`#cooldown`/`#batch-refused`/`:retry1` 后缀：
  // 先剥回基底键再判 item:/取 storyKey，否则会查不到判定（sentiment-no-judgment）。
  const baseKey = signalLedgerBaseKey(row.changeHash)
  if (baseKey.startsWith('item:')) {
    if (deps.byItemId === undefined) return undefined
    const itemId = itemIdOfStoryKey(baseKey)
    record = itemId === undefined ? undefined : deps.byItemId(itemId, deps.at)
  } else {
    if (deps.byStoryKey === undefined) return undefined
    record = deps.byStoryKey(baseKey, deps.at)
  }
  if (record === undefined) return 'missing'
  return {
    engine: record.engine,
    itemId: record.itemId,
    publishedAt: record.publishedAt,
    ...(record.storyKey === undefined ? {} : { storyKey: record.storyKey })
  }
}
