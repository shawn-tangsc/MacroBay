import { newsInterpretationPreparationPorts as capabilityNewsInterpretationPreparationPorts } from '@capabilities/intelligence'
import { prepareMarketAnalysisSnapshot, type PreparationDependencies } from '../analysis-runtime/analysisSnapshotPreparation'
import { sourceCatalogReader as productSourceCatalogReader } from '@capabilities/data-sources/browser'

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
