/**
 * 产品侧对 data-sources 通用采集执行器的绑定：把产品自己的源定义、适配器、配置读口与
 * 下游作业 id 注入进去。执行逻辑只在 `@capabilities/data-sources`，这里不重写判据。
 */
import {
  collectSourceOnce as collectSourceOnceBase,
  EMPTY_SOURCE_COLLECTION_COUNTS,
  type SourceCollectionDeps as SourceCollectionDepsBase,
  type SourceCollectionResult
} from '@capabilities/data-sources'
import { getIntelligenceAdapter } from '../adapters/adapterRegistry'
import { getIntelligenceSourceDefinition } from './sourceCatalog'
import { productSourceItemReader } from './sourceRegistryPorts'

export type { SourceCollectionCounts, SourceCollectionResult } from '@capabilities/data-sources'
export { EMPTY_SOURCE_COLLECTION_COUNTS }

/** 产品侧注入的采集回调；源定义/适配器/配置读口/下游作业由本包装补齐。 */
export type SourceCollectionDeps = Readonly<
  Omit<SourceCollectionDepsBase, 'resolveDefinition' | 'getAdapter' | 'sourceItems' | 'queuedJobsForNewItems'>
>

export function collectSourceOnce(
  deps: SourceCollectionDeps,
  input: Readonly<{ sourceId: string; runId: string; fixtureText?: string }>
): Promise<SourceCollectionResult> {
  return collectSourceOnceBase({
    ...deps,
    resolveDefinition: getIntelligenceSourceDefinition,
    getAdapter: getIntelligenceAdapter,
    sourceItems: productSourceItemReader,
    queuedJobsForNewItems: ['market-intelligence.normalizeRawRecords']
  }, input)
}
