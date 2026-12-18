import { buildSourceCoverageAsOf } from '../public-query/sourceCoverageAsOf'
import { productSourceCatalogReader, productSourceItemReader } from '../application/sourceRegistryPorts'

import type { AnalysisRunPort, SignalLedgerPort } from '@capabilities/intelligence'
import type { SourceCoveragePort, SourceInjectionPort } from '@capabilities/intelligence'
import type { MarketAnalysisRepository } from '../store/marketAnalysisRepository'

/**
 * 舆情能力的 P1 适配器：把产品侧真实的源目录与覆盖构建交给能力包。
 *
 * 生产调用点（搬移后仍在产品侧的那几处）：
 * - `newsSentimentServices.ts:195-205`（`listIntelligenceSourceDefinitions` + `buildSourceCoverageAsOf`）
 * - `newsSentimentServices.ts:210`（`resolveRuntimeConfig` 的 `pollingIntervalSec`）
 * - `newsSentimentQuery.ts:187`/`:346`、`newsSentimentScoringService.ts:398`（取源显示名）
 *
 * 形状说明（架构师终审）：
 * - `productSourceCatalogReader` / `productSourceItemReader` 本来就是 data-sources 的公开类型，
 *   这里只做装配，不再造第二份形状。
 * - 真实 `SourceCoverageInput` 要**可变容器**（`IntelligenceSourceDefinition[]`、
 *   `RuntimeStateRecord[]`、`IntelligenceItem[]`、`Set<string>`），端口给的是 readonly 视图，
 *   所以这里复制。看到适配器里 `[...]` / `new Set(…)` 是刻意的，别去改端口形状。
 * - 返回值类型受 `SourceCoveragePort` 约束（`readonly NewsSentimentCoverageRow[]`），
 *   形状漂了在这一行编译红，不靠人看。
 * - `collectionIntervalMs` 不在这里填：它要用 `resolveRuntimeConfig` 的轮询周期，
 *   由调用方（`newsSentimentServices`）按源定义补上，与今天的行为一致。
 */
export function createNewsSentimentSourcePorts(
  overrides: Readonly<{ sourceItems?: typeof productSourceItemReader }> = {}
): Readonly<{ injection: SourceInjectionPort; coverage: SourceCoveragePort }> {
  return {
    injection: {
      catalog: productSourceCatalogReader,
      sourceItems: overrides.sourceItems ?? productSourceItemReader
    },
    coverage: (input) =>
      buildSourceCoverageAsOf({
        definitions: [...input.definitions],
        runtimeStates: [...input.runtimeStates],
        items: [...input.items],
        asOf: input.asOf,
        ...(input.enabledSourceIds === undefined
          ? {}
          : { enabledSourceIds: new Set(input.enabledSourceIds) })
      })
  }
}

/**
 * 舆情能力的 P2 适配器：账本读口与运行状态读口。
 *
 * 生产调用点：`newsSentimentAutoAnalysisReader.ts:26`（`listLatestSignalLedgerStates`，
 * 参数是故事键与 `storyKey + '#backoff'`，**不许规范化**成纯 hash）与 `:39`（`getRun`，
 * 只读 `status`）。
 *
 * 两个口分开：账本属分析信号库、运行状态属分析 repository；合并会让「这条为什么没自动分析」
 * 少掉一半解释。`getRun` 这里只放行 `status`，不把整条运行记录递给能力包。
 */
export function createNewsSentimentAnalysisPorts(repository: MarketAnalysisRepository): Readonly<{
  ledger: SignalLedgerPort
  runs: AnalysisRunPort
}> {
  return {
    ledger: {
      listLatestSignalLedgerStates: (changeHashes) => repository.listLatestSignalLedgerStates(changeHashes)
    },
    runs: {
      getRun: (runId) => {
        const run = repository.getRun(runId)
        return run === undefined ? undefined : { status: run.status }
      }
    }
  }
}
