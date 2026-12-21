/**
 * 产品薄装配：首次分析 / 重新分析的请求编排已迁入
 * `@platform/ai/analysis-run/run/requestInitialMarketAnalysis`；这里只注入本产品的
 * 仓储端口、触发键解析、条目资格、能力闸与冻结作业身份。
 */
import { randomUUID } from 'node:crypto'

import type { EventGroup, EventGroupType } from '@capabilities/briefing/browser'
import type { IntelligenceItem } from '@capabilities/intelligence'
import { isNewsSeveritySource } from '@capabilities/intelligence'
import type { AnalysisSessionSlot } from '@capabilities/shared-contracts'
import type { JobRuntime } from '@platform/jobs'
import type { AnalysisManualModuleId } from '@platform/ai/analysis-run/contracts/analysisRunTargets'
import {
  createGroupCorrectionRequest as platformCreateGroupCorrectionRequest,
  createInitialMarketAnalysisRequest as platformCreateInitialMarketAnalysisRequest,
  initialMarketAnalysisRequestPolicy,
  type AnalysisDiagnosticLog,
  type InitialAnalysisRequestRepository
} from '@platform/ai/analysis-run/run/requestInitialMarketAnalysis'

import { resolveTriggerKey, type AnalysisTriggerSource } from '../analysis-runtime/analysisTriggerSourcePolicy'
import type { MarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { analysisRunJobIds } from '@platform/ai/analysis-run/run/jobIds'
const { freezeSnapshot: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB } = analysisRunJobIds('market-intelligence')
import { createAnalysisRunEnqueuerForProduct } from '@platform/ai/analysis-run/run/analysisRunEnqueue'

/** 冻结作业身份：handler id 由 platform 的 productId 派生，前缀与标题是产品口径。 */
const freezeEnqueuerWiring = {
  productId: 'market-intelligence',
  definitionIdPrefix: 'market-analysis:manual-freeze:',
  titleOf: (phase: Readonly<{ analysisPhase: string }>) => phase.analysisPhase === 'correction'
    ? 'Refresh market analysis snapshot'
    : 'Freeze first market analysis snapshot'
}

export { initialMarketAnalysisRequestPolicy }
export type { AnalysisDiagnosticLog }

function eligible(item: IntelligenceItem): boolean {
  // 新闻条目**不是市场分析的候选**，这一条是判据、不是运气：它们的解读归按条那条线，
  // 市场线一条都不选。以前挡住的只是新闻源的 sourceTrust 恰好不是 high（聚合源）；
  // 一个高信任新闻源进了候选，盘口定时就会拿一条新闻去跑市场分析。
  if (isNewsSeveritySource(item.sourceId)) return false
  if (item.sourceTrust !== 'high' || !item.publishedAt) return false
  try {
    const labels = JSON.parse(item.processingLabelsJson ?? '{}')
    return labels.relevanceOutcome === 'full-intelligence' && labels.sentimentEligible === true
  } catch { return false }
}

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
  return platformCreateInitialMarketAnalysisRequest<IntelligenceItem, EventGroupType>({
    repository: deps.repository as unknown as InitialAnalysisRequestRepository<EventGroupType>,
    jobRuntime: deps.jobRuntime,
    listItems: deps.listItems,
    isEligible: eligible,
    ...(deps.log === undefined ? {} : { log: deps.log }),
    createGroup: deps.createGroup,
    now: deps.now,
    ...(deps.isEnabled === undefined ? {} : { isEnabled: deps.isEnabled }),
    resolveTriggerKey,
    enqueue: createAnalysisRunEnqueuerForProduct({ jobRuntime: deps.jobRuntime, repository: deps.repository, now: deps.now, ...freezeEnqueuerWiring }),
    freezeSnapshotJobId: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB,
    familyGroupType: 'macro',
    newEventGroupId: () => `mi-eg-${randomUUID()}`,
    newRefusalId: () => `mi-rr-${randomUUID()}`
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
  return platformCreateGroupCorrectionRequest<EventGroupType>({
    repository: deps.repository as unknown as InitialAnalysisRequestRepository<EventGroupType>,
    jobRuntime: deps.jobRuntime,
    now: deps.now,
    ...(deps.log === undefined ? {} : { log: deps.log }),
    ...(deps.isEnabled === undefined ? {} : { isEnabled: deps.isEnabled }),
    enqueue: createAnalysisRunEnqueuerForProduct({ jobRuntime: deps.jobRuntime, repository: deps.repository, now: deps.now, ...freezeEnqueuerWiring }),
    freezeSnapshotJobId: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB,
    newRefusalId: () => `mi-rr-${randomUUID()}`
  })
}
