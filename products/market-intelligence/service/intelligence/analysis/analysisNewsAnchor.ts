import type { AnalysisNewsAnchor } from './analysisValidationRules'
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
  repository: Readonly<{ triggerOf?: (runId: string) => Readonly<{ changeHash: string; reasonCode: string }> | undefined }>,
  run: Readonly<{ id: string; moduleId?: string | null }>
): AnalysisNewsAnchorResolution {
  // 只有舆情档需要锚点；别的线不读账本。
  if (run.moduleId !== 'news-sentiment') return { state: 'resolved', anchor: undefined }
  try {
    const entry = repository.triggerOf?.(run.id)
    if (entry === undefined) return { state: 'resolved', anchor: { state: 'absent', reasonCode: 'trigger-ledger-entry-absent' } }
    const anchoredItem = itemIdOfStoryKey(entry.changeHash)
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
