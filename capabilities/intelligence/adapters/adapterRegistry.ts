import { htmlPagePollerAdapter } from '@capabilities/data-sources'
import { binanceSquareNewsAdapter } from '../square-hot-topics/binanceSquareNews'
import { xArticlesAdapter } from '../x-articles/xArticlesAdapter'
import { xBloggersAdapter } from '../x-bloggers/xBloggersAdapter'
import { metricRestApiAdapter } from '@capabilities/data-sources'
import { restApiPollerAdapter } from '@capabilities/data-sources'
import { rssPollerAdapter } from '@capabilities/data-sources'
import { statuspagePollerAdapter } from '@capabilities/data-sources'
import type { IntelligenceSourceAdapter } from '@capabilities/data-sources'

export function listIntelligenceAdapters(): IntelligenceSourceAdapter[] {
  return [htmlPagePollerAdapter, rssPollerAdapter, statuspagePollerAdapter, restApiPollerAdapter, metricRestApiAdapter, binanceSquareNewsAdapter, xArticlesAdapter, xBloggersAdapter]
}

export function getIntelligenceAdapter(sourceId: string): IntelligenceSourceAdapter | undefined {
  return listIntelligenceAdapters().find((adapter) => adapter.supportedSourceIds.includes(sourceId))
}
