/**
 * 产品侧薄装配（application 第七批）：源运行时编排机制已迁入
 * `capabilities/data-sources/application/sourceRuntimeOrchestrator.ts`；
 * 这里只注入本产品的 `productId`（作业/worker 归属）。
 */
import type { JobRuntime, ManagedWorkerRuntime } from '@platform/jobs'
import {
  createSourceRuntimeOrchestrator as createBase,
  intelligenceCollectJobId,
  intelligenceWorkerId,
  type SourceRuntimeOrchestrator
} from '@capabilities/data-sources'

export { intelligenceCollectJobId, intelligenceWorkerId, type SourceRuntimeOrchestrator }

const PRODUCT_ID = 'market-intelligence'

export function createSourceRuntimeOrchestrator(deps: {
  jobRuntime: JobRuntime
  workerRuntime?: ManagedWorkerRuntime
}): SourceRuntimeOrchestrator {
  return createBase({ ...deps, productId: PRODUCT_ID })
}
