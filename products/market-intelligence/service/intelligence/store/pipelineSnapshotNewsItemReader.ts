import { statSync } from 'node:fs'
import { join } from 'node:path'

import type { IntelligenceItem } from '../schema/intelligenceRecord'
import type { IntelligencePipeline } from '../application/intelligencePipeline'
import { readIntelligencePipelineSnapshotSync } from './intelligencePipelineStateStorage'
import { createPersistedNewsItemReader, type PersistedNewsItemReader } from './persistedNewsItemReader'

/**
 * 生产装配：按 itemId 读**持久化完整条目**的读口。
 *
 * 为什么单独成文件：`registerMarketAnalysisRuntime` 已经贴着体积门禁，而「快照路径 + 版本标记 +
 * 冷启动回退」这三件事有自己的判据（快照重写后必须看得见新条目、文件还没有时内存是唯一副本），
 * 放在运行时里既读不出重点，也让它继续变长。
 *
 * 两条口径：
 * - 快照按 `mtime+size` 失效——它是边采边写的，启动时建一次到中午就旧了；
 * - **文件存在就只认文件**：内存里没有只说明「没灌回来」，库里那条新闻还在。只有一版快照
 *   都没写过（全新安装）时，内存才是唯一副本。
 */
export function createPipelineSnapshotNewsItemReader(deps: Readonly<{
  dataDir: string
  /** 一版快照都没写过时的兜底：内存里的那份条目。 */
  readColdStartItem: (itemId: string) => IntelligenceItem | undefined
  /** 落库标题（`news_sentiment.title`，v5 起有）；旧行没有这一列。 */
  readStoredTitle?: (itemId: string) => string | undefined
}>): PersistedNewsItemReader {
  const snapshotPath = join(deps.dataDir, 'intelligence-pipeline-state.json')
  const statOf = () => {
    try {
      return statSync(snapshotPath)
    } catch {
      return undefined
    }
  }
  return createPersistedNewsItemReader({
    readSnapshot: () => readIntelligencePipelineSnapshotSync(snapshotPath),
    snapshotVersion: () => {
      const stat = statOf()
      return stat === undefined ? 'missing' : `${stat.mtimeMs}:${stat.size}`
    },
    snapshotMissing: () => statOf() === undefined,
    readColdStartItem: deps.readColdStartItem,
    ...(deps.readStoredTitle === undefined ? {} : { readStoredTitle: deps.readStoredTitle })
  })
}

/**
 * 运行时装配用的那一份：快照读口 + 冷启动回退 + 落库标题兜底。
 *
 * 抽成一个函数是为了让 `registerMarketAnalysisRuntime` 只留一行——它贴着体积门禁，
 * 而这三件事的判据都在本文件与 `persistedNewsItemReader` 里。
 */
export function createRuntimeNewsItemReader(input: Readonly<{
  dataDir: string
  now: () => string
  pipeline: Pick<IntelligencePipeline, 'listItems'>
  /** 落库标题（`news_sentiment.title`，v5 起有）；旧行读不到标题。 */
  latestNewsSentiment?: (itemId: string, asOf: string) => unknown
}>): PersistedNewsItemReader {
  return createPipelineSnapshotNewsItemReader({
    dataDir: input.dataDir,
    readColdStartItem: (itemId: string) => input.pipeline.listItems().find(candidate => candidate.itemId === itemId),
    ...(input.latestNewsSentiment === undefined
      ? {}
      : {
          readStoredTitle: (itemId: string) => {
            const row = input.latestNewsSentiment?.(itemId, input.now()) as { title?: unknown } | undefined
            return typeof row?.title === 'string' ? row.title : undefined
          }
        })
  })
}
