import type { NewsInterpretationEndpointDependencies } from '@capabilities/intelligence'
import { prepareMarketAnalysisSnapshot, type PreparationDependencies } from '../analysis/analysisSnapshotPreparation'
import { productSourceCatalogReader } from '../application/sourceRegistryPorts'

/**
 * 产品侧把冻结预计算装配进能力包读/写端点：能力只要 `prepareSnapshot` 端口与目录读口，
 * 具体依赖仍是产品快照准备那一套（同一处实现，读写共用）。
 */
export function newsInterpretationPreparationPorts(
  deps: PreparationDependencies & Readonly<{ now: () => string }>
): Pick<NewsInterpretationEndpointDependencies, 'prepareSnapshot' | 'pipeline' | 'readItem' | 'repository' | 'latestNewsSentiment' | 'catalog' | 'now'> {
  return {
    prepareSnapshot: input => prepareMarketAnalysisSnapshot(deps, input),
    pipeline: deps.pipeline,
    ...(deps.readItem === undefined ? {} : { readItem: deps.readItem }),
    repository: deps.repository,
    ...(deps.latestNewsSentiment === undefined ? {} : { latestNewsSentiment: deps.latestNewsSentiment }),
    catalog: productSourceCatalogReader,
    now: deps.now
  }
}
