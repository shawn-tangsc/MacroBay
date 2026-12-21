/**
 * 产品薄装配：首次分析 / 重新分析 / 按组重新生成的请求编排已迁入平台装配
 * `platform/desktop/main/analysisRunCapabilityWiring`；这里只绑定本产品的请求身份与触发键解析。
 */
import type { EventGroup, EventGroupType } from '@capabilities/briefing/browser'
import type { IntelligenceItem } from '@capabilities/intelligence'
import type { AnalysisSessionSlot } from '@capabilities/shared-contracts'
import type { JobRuntime } from '@platform/jobs'
import type { AnalysisManualModuleId } from '@platform/ai/analysis-run/contracts/analysisRunTargets'
import {
  initialMarketAnalysisRequestPolicy,
  type AnalysisDiagnosticLog
} from '@platform/ai/analysis-run/run/requestInitialMarketAnalysis'
import {
  createGroupCorrectionRequestForProduct,
  createInitialAnalysisRequestForProduct
} from '@platform/desktop/main/analysisRunCapabilityWiring'
import { resolveTriggerKey, type AnalysisTriggerSource } from '../analysis-runtime/analysisTriggerSourcePolicy'
import type { MarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { marketAnalysisInitialRequestIdentity } from '../contracts/analysisRunRequestIdentity'

export { initialMarketAnalysisRequestPolicy }
export type { AnalysisDiagnosticLog }

export function createInitialMarketAnalysisRequest(deps: {
  repository: MarketAnalysisRepository
  jobRuntime: JobRuntime
  listItems: () => IntelligenceItem[]
  /**
   * 平台的落盘日志（`app.log`）。拒绝事实必须写进这里；缺席（headless / 窄测试）才退回 stdout。
   */
  log?: AnalysisDiagnosticLog
  /** 建组读当刻的判定，所以允许异步；同步实现（测试与无判定装配）照样能用。 */
  createGroup: (itemId: string) => EventGroup | Promise<EventGroup>
  now: () => string
  /** The capability's switch. Absent (headless/test wiring) leaves the request ungated. */
  isEnabled?: () => Promise<boolean>
}): (
  itemId: string | undefined,
  retryRunId: string | undefined,
  mode: 'initial' | 'refresh',
  source: AnalysisTriggerSource,
  options?: Readonly<{ slot?: AnalysisSessionSlot; moduleId?: AnalysisManualModuleId }>
) => Promise<{ itemId: string; queued: true; preparing?: true } | { eventGroupId: string; queued: true; preparing?: true }> {
  return createInitialAnalysisRequestForProduct<IntelligenceItem, EventGroupType>(deps as never, {
    identity: marketAnalysisInitialRequestIdentity,
    resolveTriggerKey
  })
}

export function createGroupCorrectionRequest(deps: Readonly<{
  repository: MarketAnalysisRepository
  jobRuntime: JobRuntime
  now: () => string
  /** 平台的落盘日志；与条目入口同一个理由。 */
  log?: AnalysisDiagnosticLog
  /** 能力开关。缺席（headless / 测试装配）表示不设这道门。 */
  isEnabled?: () => Promise<boolean>
}>): (eventGroupId: string, triggerKey?: string, moduleId?: string, retryOfRunId?: string) => Promise<{ eventGroupId: string; queued: true }> {
  return createGroupCorrectionRequestForProduct<EventGroupType>(deps as never, marketAnalysisInitialRequestIdentity)
}
