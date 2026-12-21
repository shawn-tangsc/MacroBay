/**
 * 产品薄装配：连接探测实现已迁入 `@capabilities/data-sources`
 * （`application/sourceConnectivity`）。这里只注入产品侧端口——适配器查找、源目录读口、
 * 宏观源判定与探测目标解析——函数签名与读口结果保持不变。
 */
import {
  probeSourceConnection,
  type IntelligenceSourceConfig,
  type SourceConnectionProbeDeps,
  type SourceConnectionTestResult
} from '@capabilities/data-sources'
import { resolveMacroProbeTarget } from '@capabilities/macro-research'

import { getIntelligenceAdapter } from '../service/intelligence/adapters/adapterRegistry'
import { isMacroSourceId } from '@capabilities/macro-research/browser'
import { productSourceCatalogReader } from '../service/intelligence/application/sourceRegistryPorts'

export type { SourceConnectionTestResult, SourceConnectionProbeDeps }

export async function probeIntelligenceSourceConnection(
  config: IntelligenceSourceConfig,
  deps?: SourceConnectionProbeDeps
): Promise<SourceConnectionTestResult> {
  return probeSourceConnection(
    config,
    {
      getAdapter: getIntelligenceAdapter,
      catalog: productSourceCatalogReader,
      isMacroSource: isMacroSourceId,
      resolveMacroProbeTarget
    },
    deps
  )
}
