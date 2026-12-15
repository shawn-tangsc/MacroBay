import type { NewsSentimentRecord } from '../schema/newsSentiment'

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
      return byStoryKey(row.changeHash, deps.now())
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
}>): Readonly<Pick<NewsSentimentRecord, 'engine' | 'impactGrade' | 'publishedAt' | 'storyKey' | 'deepRead'>> | 'missing' | undefined {
  if (deps.byStoryKey === undefined) return undefined
  const row = deps.getRow(deps.attemptLedgerId)
  if (row === undefined) return undefined
  const record = deps.byStoryKey(row.changeHash, deps.at)
  if (record === undefined) return 'missing'
  return {
    engine: record.engine,
    // 判据是 GDELT 三字段的进列表门槛（用户 2026-12-13）；旧的 strength 三档已作废，不再往下传。
    ...(record.impactGrade === undefined ? {} : { impactGrade: record.impactGrade }),
    publishedAt: record.publishedAt,
    ...(record.storyKey === undefined ? {} : { storyKey: record.storyKey }),
    // 升级闸的判据必须在投影里：少了它，闸门只能看见强度，把「模型说值得深读」的路全部退回强度判据
    // （2026-12-11 真库：deep_read=yes、strength=3 的记录被判 sentiment-below-strength）。
    ...(record.deepRead === undefined ? {} : { deepRead: record.deepRead })
  }
}
