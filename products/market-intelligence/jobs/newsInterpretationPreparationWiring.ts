import { newsInterpretationPreparationPorts as capabilityNewsInterpretationPreparationPorts } from '@capabilities/intelligence'
import { prepareMarketAnalysisSnapshot, type PreparationDependencies } from '../service/intelligence/analysis-runtime/analysisSnapshotPreparation'
import { productSourceCatalogReader } from '../service/intelligence/application/sourceRegistryPorts'

/**
 * 产品注册接线：能力包只认 `prepareSnapshot`/`catalog` 端口，这里交产品的冻结预计算与来源目录读口。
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
