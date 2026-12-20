/**
 * 产品装配壳：工作台状态/层台读模型已迁入
 * `capabilities/intelligence/application/intelligenceWorkspaceStatus.ts`；
 * 这里只注入产品源目录读口，旧导出形状不变。
 */
import type { IntelligenceSourceProfile } from '@capabilities/data-sources'
import {
  buildLayerDesk as buildCapabilityLayerDesk,
  buildWorkspaceStatus as buildCapabilityWorkspaceStatus,
  type IntelligenceLayerDeskColumn,
  type IntelligenceWorkspaceSourceCatalog,
  type IntelligenceWorkspaceStatusView
} from '@capabilities/intelligence'
import type { IntelligencePipeline } from './intelligencePipeline'
import type {
  IntelligenceSentimentAggregateRow,
  IntelligenceTimelineRow,
  IntelligenceWorkspaceFilters
} from './intelligenceWorkspaceQueries'
import { getIntelligenceSourceDefinition, listIntelligenceSourceDefinitions } from './sourceCatalog'

export type {
  IntelligenceFearGreedBucket,
  IntelligenceFearGreedState,
  IntelligenceLayerDeskColumn,
  IntelligenceLayerDeskSourceRow,
  IntelligenceWorkspaceAttentionAction,
  IntelligenceWorkspaceAttentionKind,
  IntelligenceWorkspaceEmptyReason,
  IntelligenceWorkspaceStatusView
} from '@capabilities/intelligence'
export { resolveFearGreedBucket } from '@capabilities/intelligence'

const productSourceCatalog: IntelligenceWorkspaceSourceCatalog = {
  list: listIntelligenceSourceDefinitions,
  get: getIntelligenceSourceDefinition
}

export function buildWorkspaceStatus(input: {
  filters: IntelligenceWorkspaceFilters
  timelineRows: IntelligenceTimelineRow[]
  sentimentRows: IntelligenceSentimentAggregateRow[]
  profileById: Map<string, IntelligenceSourceProfile>
  pipeline: IntelligencePipeline
  totalTimelineCount: number
}): IntelligenceWorkspaceStatusView {
  return buildCapabilityWorkspaceStatus({ ...input, sourceCatalog: productSourceCatalog })
}

export function buildLayerDesk(input: {
  timelineRows: IntelligenceTimelineRow[]
  profileById: Map<string, IntelligenceSourceProfile>
  pipeline: IntelligencePipeline
}): IntelligenceLayerDeskColumn[] {
  return buildCapabilityLayerDesk({ ...input, sourceCatalog: productSourceCatalog })
}
