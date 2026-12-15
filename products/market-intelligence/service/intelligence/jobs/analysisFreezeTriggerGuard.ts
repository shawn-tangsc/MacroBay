/**
 * 冻结载荷能不能带「新闻触发指针」——R39 的那道闸，收成一个纯函数。
 *
 * 只有两条来路允许带 `triggeredItemId`：
 * 1. **手动按条解读**：显式带 `analysisKind: 'news'`；
 * 2. **重点舆情的模块信号**（2026-12-02 起）：`moduleId: 'news-sentiment'`，条目 id 由信号侧从
 *    story 键解出来带进载荷——解读必须围绕那条新闻，模型得先看到它。
 *
 * 其它模块带 itemId 一律挡掉：那不是「以后都能带」，是**精确条件**。旧队列里由自动评分排下的
 * 新闻作业两样都没有，仍在这里止步，不产出市场运行。
 */
export function acceptsNewsTriggerPointer(input: Readonly<{
  triggeredItemId?: string
  analysisKind?: string
  moduleId?: string
}>): boolean {
  if (input.triggeredItemId === undefined) return true
  return input.analysisKind === 'news' || input.moduleId === 'news-sentiment'
}
