import { buildSourceCoverageAsOf, type SourceCoveragePolicy } from '@capabilities/shared-contracts'
import { isDefillamaStablecoinRetiredPath } from '@capabilities/data-sources'
import {
  createConfiguredProviderRegistry,
  createSourceRegistryReaders,
  getIntelligenceSourceDefinition,
  listIntelligenceSourceDefinitions
} from '@capabilities/data-sources/browser'

import type { SourceItemReader } from '@capabilities/data-sources'
import type {
  AnalysisRunPort,
  SignalLedgerPort,
  SourceCoveragePort,
  SourceInjectionPort
} from '../contracts/newsSentimentPorts'
import { createNewsSentimentNotificationEvent } from './newsSentimentIdentity'

/**
 * 舆情的端口适配（2026-12-21，§4.1.19 ②）。
 *
 * 本体从产品 `application/newsSentimentPortAdapters.ts` 搬进能力包：它只依赖 data-sources 的
 * 站点级读口（源目录、源项、退市策略）、共享的覆盖投影（`shared-contracts`）与本包的端口契约，
 * 不再 import 产品类型，也不再由产品薄装配注入产品身份。
 */

/**
 * 新闻源没有 per-source 的新鲜度窗口：原产品适配器传的是数据源覆盖的缺省窗口 6 小时
 * （`macro-research` 的同值常量；宏观专有的 `freshnessWindowMs` 覆盖对新闻源不生效）。
 * 这里保留同一判据：`lastSuccessAt` 距 `asOf` 超过窗口算陈旧。
 */
const NEWS_SOURCE_FRESHNESS_MS = 6 * 60 * 60 * 1000

const newsSourceCoveragePolicy: SourceCoveragePolicy = {
  isSourceStale: (input) => {
    const configured = Number(input.adapterConfig?.freshnessWindowMs)
    const freshnessMs = Number.isFinite(configured) && configured > 0 ? configured : NEWS_SOURCE_FRESHNESS_MS
    return Date.parse(input.asOf) - Date.parse(input.lastSuccessAt) > freshnessMs
  },
  isRetiredSource: isDefillamaStablecoinRetiredPath
}

/**
 * P1 源端口：源目录读口（data-sources 已配置的源注册表）与来源覆盖构建。
 *
 * `registry` 惰性构造：源注册表由装配启动时 `configureSourceRegistry` 注入这份数据，模块求值
 * 阶段就建会在测试/启动早期抛 `source-registry-not-configured`。
 */
export function createNewsSentimentSourcePorts(
  overrides: Readonly<{ sourceItems?: SourceItemReader }> = {}
): Readonly<{ injection: SourceInjectionPort; coverage: SourceCoveragePort }> {
  let registry: ReturnType<typeof createConfiguredProviderRegistry> | undefined
  const registryOf = (): ReturnType<typeof createConfiguredProviderRegistry> => {
    registry ??= createConfiguredProviderRegistry()
    return registry
  }
  const readers = createSourceRegistryReaders({
    catalog: {
      get: getIntelligenceSourceDefinition,
      list: listIntelligenceSourceDefinitions
    },
    sourceItems: overrides.sourceItems ?? {
      get: (sourceId) => registryOf().getSource(sourceId),
      all: () => registryOf().allSources()
    }
  })
  return {
    injection: {
      catalog: readers.catalog,
      sourceItems: readers.sourceItems
    },
    coverage: (input) =>
      buildSourceCoverageAsOf({
        // `SourceCoverageInput` 要可变容器；端口给的是只读视图，这里的复制是刻意的。
        definitions: [...input.definitions],
        runtimeStates: [...input.runtimeStates],
        items: [...input.items],
        asOf: input.asOf,
        ...(input.enabledSourceIds === undefined ? {} : { enabledSourceIds: new Set(input.enabledSourceIds) })
      }, newsSourceCoveragePolicy)
  }
}

/**
 * P2 账本/运行读口：只做形状收窄，不引入产品类型。
 *
 * `listLatestSignalLedgerStates` 的参数实际是归并键/条目键与 `#backoff`/`#cooldown` 后缀变体
 * （平台 `signalLedgerKeyVariants` 生成）——**不许规范化**成纯 hash，带后缀的账本行只按键 + 后缀能查到
 * （2026-12-08 老缺陷）。
 * `getRun` 只放行 `status`，不把整条运行记录递给能力包。
 */
export function createNewsSentimentAnalysisPorts(repository: Readonly<{
  listLatestSignalLedgerStates: SignalLedgerPort['listLatestSignalLedgerStates']
  getRun: (runId: string) => Readonly<{
    status: string
    failureCode?: string | null
    assignedAuthorAgentId?: string | null
    authorBotId?: string | null
  }> | undefined
}>): Readonly<{ ledger: SignalLedgerPort; runs: AnalysisRunPort }> {
  return {
    ledger: {
      listLatestSignalLedgerStates: (changeHashes) => repository.listLatestSignalLedgerStates(changeHashes)
    },
    runs: {
      getRun: (runId) => {
        const run = repository.getRun(runId)
        if (run === undefined) return undefined
        return {
          status: run.status,
          ...(run.failureCode === undefined ? {} : { failureCode: run.failureCode }),
          ...(run.assignedAuthorAgentId === undefined ? {} : { assignedAuthorAgentId: run.assignedAuthorAgentId }),
          ...(run.authorBotId === undefined ? {} : { authorBotId: run.authorBotId })
        }
      }
    }
  }
}

export { createNewsSentimentNotificationEvent }
