/**
 * 判读侧的事件簇与条目形状（intelligence 能力包）。
 *
 * G11-5（2026-12-19）按符号从 `capabilities/data-sources/schema/intelligenceRecord.ts` 切出：
 * 采集层产出的是原始记录与条目修订（`AppendRawRecordInput`、`IntelligenceItemRevision` 仍在
 * data-sources，见那边的注释），聚类与条目形状属于判读，随本包走。
 */
export type IntelligenceEventClusterStatus = 'open' | 'updated' | 'resolved' | 'archived'

export type IntelligenceEventClusterType =
  | 'announcement'
  | 'incident'
  | 'macro-event'
  | 'regulatory-event'
  | 'news-event'

export type IntelligenceEventCluster = {
  clusterId: string
  clusterKey: string
  clusterType: IntelligenceEventClusterType
  title: string
  primaryItemId: string
  primarySourceId: string
  status: IntelligenceEventClusterStatus
  firstPublishedAt?: string
  lastPublishedAt?: string
  lastDetectedAt: string
  relatedSymbolsJson?: string
  relatedSourceIdsJson?: string
  clusterVersion: string
}

export type IntelligenceItemTimelineStatus = 'new' | 'evaluated' | 'alerted' | 'suppressed' | 'archived'

export type IntelligenceItem = {
  itemId: string
  clusterId?: string
  primaryRawRecordId: string
  canonicalDedupeKey: string
  sourceId: string
  eventType: string
  title: string
  summary?: string
  url?: string
  sourceCategory: string
  sourceTrust: string
  publishedAt?: string
  detectedAt: string
  language?: string
  entitiesJson?: string
  symbolsJson?: string
  severityHint?: 'info' | 'warning' | 'critical'
  processingLabelsJson?: string
  timelineStatus: IntelligenceItemTimelineStatus
  normalizerVersion: string
}
