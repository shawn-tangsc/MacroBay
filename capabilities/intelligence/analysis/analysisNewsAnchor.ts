import type { AnalysisNewsAnchor } from '@platform/ai/analysis-run'
import { itemIdOfStoryKey } from '../news-sentiment/newsSentimentStoryKey'

/**
 * 舆情档的触发锚点：从**这一次运行自己的**账本行取（R44）。
 *
 * 从 `analysisOrchestrator` 抽出来只为一件事：那个文件贴着体积上限，而这段是自包含的三分支——
 * 取到锚点 / 账本那条在但没有条目锚点 / 账本读不到。三种结果分开，是这一段的全部职责。
 */
export type AnalysisNewsAnchorResolution =
  | Readonly<{ state: 'resolved'; anchor: AnalysisNewsAnchor | undefined }>
  /** 账本读不到：基础设施读失败，调用方按运行失败的具名原因处理，不许当成「输出不合规」。 */
  | Readonly<{ state: 'unreadable' }>

export function resolveAnalysisNewsAnchor(
  repository: Readonly<{
    triggerOf?: (runId: string) => Readonly<{ changeHash: string; reasonCode: string }> | undefined
    /**
     * 这个故事的**最新判定**（架构师 2026-12-02 阻断 1）。
     *
     * 故事键里带的是**故事创建者**的 itemId——那是这个故事的第一条，不是触发这次运行的强稿。
     * 闸门判的是故事里最新发布那条，若这里还按创建者取，身份行、事实、极性都可能来自旧稿，
     * 而真正的强稿从没被读到。所以优先用「按 storyKey 取最新判定」得到的 itemId，与闸门同一读法。
     */
    latestNewsSentimentByStoryKey?: (storyKey: string, asOf: string) => Readonly<{ itemId: string }> | undefined
  }>,
  run: Readonly<{ id: string; moduleId?: string | null; asOf?: string }>
): AnalysisNewsAnchorResolution {
  // 只有舆情档需要锚点；别的线不读账本。
  if (run.moduleId !== 'news-sentiment') return { state: 'resolved', anchor: undefined }
  try {
    const entry = repository.triggerOf?.(run.id)
    if (entry === undefined) return { state: 'resolved', anchor: { state: 'absent', reasonCode: 'trigger-ledger-entry-absent' } }
    // 先按 story 键取最新判定（与闸门同一读法）；取不到才退回从故事键反解——
    // 那是**退路**，不是正常路径，写在这里是为了让「读不到判定」不至于连身份都没有。
    const latest = repository.latestNewsSentimentByStoryKey?.(entry.changeHash, run.asOf ?? '')
    const anchoredItem = latest?.itemId ?? itemIdOfStoryKey(entry.changeHash)
    return {
      state: 'resolved',
      anchor: anchoredItem === undefined
        ? { state: 'absent', reasonCode: 'trigger-ledger-without-story-anchor' }
        : { state: 'anchor', itemId: anchoredItem }
    }
  } catch {
    return { state: 'unreadable' }
  }
}
