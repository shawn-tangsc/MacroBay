import type { IntelligenceItem } from '../schema/intelligenceRecord'
import type { IntelligencePipelineSnapshot } from './intelligencePipelineStateStorage'

/**
 * 按 itemId 读**持久化的完整条目**（架构师 2026-12-02 审的落点）。
 *
 * 手动按条解读原来按 `pipeline.listItems()`（内存 Map）取条目，而界面读的是库：重启后没被
 * 重新采集的新闻，库里在、内存里没有 → 条目找不到 → 建组失败 → 读者看到「这条新闻的引用
 * 建不出来」。**内存 Map 只能当缓存，不进判据**——所以这里读持久化快照，不读内存。
 *
 * 为什么必须有索引：`intelligence-pipeline-state.json` 是 35 MB / 4600+ 条，一条一读就是
 * 每次全量解析。索引只建一次，`invalidate()` 给「快照刚被重写过」的那一处用。
 *
 * 为什么字段必须完整：`resolveChange` 要用 `sourceTrust`（`confirmed` 与 `sourceKind`）、
 * `severityHint`（严重度）、`processingLabelsJson`（域）、`detectedAt`（`observedAt`）、
 * `summary`（changeHash）。拿为界面裁剪过的 `NewsSentimentItemView` 喂进去**不报错，只会
 * 静默降级**——confirmed 恒 false、severityHint 丢掉、observedAt 变 undefined。
 *
 * 标题：优先条目自己的；没有就用落库标题（`news_sentiment.title`，v5 起有，旧行 NULL）。
 * 两者都没有时返回 `title-not-recorded`——**不拼一个空标题**，那是把「缺少」写成「有」，
 * 而身份行 `…… 收到 来源：` 少一半读者读不懂。
 */
export type PersistedNewsItemRead =
  | Readonly<{ state: 'found'; item: IntelligenceItem }>
  | Readonly<{ state: 'title-not-recorded'; item: IntelligenceItem }>
  | Readonly<{ state: 'not-found' }>

export type PersistedNewsItemReader = Readonly<{
  read: (itemId: string) => PersistedNewsItemRead
  /** 快照被重写后调用：下一次 `read` 重建索引。 */
  invalidate: () => void
  /** 只为诊断与用例：索引里有多少条。 */
  indexedCount: () => number
}>

export function createPersistedNewsItemReader(deps: Readonly<{
  readSnapshot: () => IntelligencePipelineSnapshot
  /**
   * 快照的版本标记（生产给文件 `mtime+size`）。
   *
   * 为什么要有它：快照是**边采边写**的，启动时建的索引到中午就旧了——新采到的条目会被读成
   * 「没有这条新闻」，手动解读又回到「引用建不出来」。每次读一次 `stat` 很便宜，重建 35 MB
   * 的索引很贵，所以只在版本变了才重建。
   */
  snapshotVersion?: () => string
  /**
   * 快照里**没有这一条**时的补位（内存里那份条目）。
   *
   * 两种情形都会走到这里：① 全新安装、一版快照都没写过；② 快照是**边采边写**的，刚采集的
   * 条目还没写进去（2026-12-04：读者点一条十几分钟前采集的新闻，快照是重启时写的、不含它，
   * 于是读到 not-found、界面说「引用建不出来」）。只补单条、不覆盖快照。
   */
  readColdStartItem?: (itemId: string) => IntelligenceItem | undefined
  /** 快照是否还不存在；不给就按「存在」处理（从严）。 */
  snapshotMissing?: () => boolean
  /** 落库标题（`news_sentiment.title`）；旧行没有这一列时返回 `undefined`。 */
  readStoredTitle?: (itemId: string) => string | undefined
}>): PersistedNewsItemReader {
  let index: Map<string, IntelligenceItem> | undefined
  let indexedVersion: string | undefined
  const indexed = (): Map<string, IntelligenceItem> => {
    const version = deps.snapshotVersion?.()
    if (index !== undefined && version === indexedVersion) return index
    index = new Map(deps.readSnapshot().items.map(item => [item.itemId, item]))
    indexedVersion = version
    return index
  }
  return Object.freeze({
    read(itemId: string): PersistedNewsItemRead {
      // 快照 miss 时回退内存：刚采集的条目还没进快照，这时内存是它的唯一副本。
      // 快照命中就用快照——内存只补单条，不当第二份判据。
      const item = indexed().get(itemId) ?? deps.readColdStartItem?.(itemId)
      if (!item) return { state: 'not-found' }
      const fromItem = (item.title ?? '').trim()
      if (fromItem.length > 0) return { state: 'found', item }
      const fromStore = (deps.readStoredTitle?.(itemId) ?? '').trim()
      if (fromStore.length > 0) return { state: 'found', item: { ...item, title: fromStore } }
      return { state: 'title-not-recorded', item }
    },
    invalidate(): void {
      index = undefined
      indexedVersion = undefined
    },
    indexedCount(): number {
      return indexed().size
    }
  })
}
