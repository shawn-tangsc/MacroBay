import { newsInterpretationPreparationPorts as capabilityNewsInterpretationPreparationPorts } from '@capabilities/intelligence'
import { prepareMarketAnalysisSnapshot, type PreparationDependencies } from '../analysis/analysisSnapshotPreparation'
import { productSourceCatalogReader } from '../application/sourceRegistryPorts'

/**
 * 产品侧薄适配（§4.1.10）：能力包已接管端口装配；这里只交产品快照预计算与来源目录读口。
 */
export function newsInterpretationPreparationPorts(
  deps: PreparationDependencies & Readonly<{ now: () => string }>
) {
  return capabilityNewsInterpretationPreparationPorts({
    prepareSnapshot: input => prepareMarketAnalysisSnapshot(deps, input),
    pipeline: deps.pipeline,
    ...(deps.readItem === undefined ? {} : { readItem: deps.readItem }),
    repository: deps.repository,
    ...(deps.latestNewsSentiment === undefined ? {} : { latestNewsSentiment: deps.latestNewsSentiment }),
    catalog: productSourceCatalogReader,
    now: deps.now
  })
}
