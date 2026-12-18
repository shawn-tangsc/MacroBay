import '../application/dataSourcePortBindings'
import { htmlPagePollerAdapter } from '@capabilities/data-sources'
import { binanceSquareNewsAdapter } from '@capabilities/intelligence'
import { metricRestApiAdapter } from '@capabilities/data-sources'
import { restApiPollerAdapter } from '@capabilities/data-sources'
import { rssPollerAdapter } from '@capabilities/data-sources'
import { statuspagePollerAdapter } from '@capabilities/data-sources'
import type { IntelligenceSourceAdapter } from '@capabilities/data-sources'

export function listIntelligenceAdapters(): IntelligenceSourceAdapter[] {
  return [htmlPagePollerAdapter, rssPollerAdapter, statuspagePollerAdapter, restApiPollerAdapter, metricRestApiAdapter, binanceSquareNewsAdapter]
}

export function getIntelligenceAdapter(sourceId: string): IntelligenceSourceAdapter | undefined {
  return listIntelligenceAdapters().find((adapter) => adapter.supportedSourceIds.includes(sourceId))
}
