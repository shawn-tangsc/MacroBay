import type { JobRuntime } from '@platform/jobs'

import type { IntelligenceModule } from '../intelligenceModule'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import type { CapabilityDomain } from './capabilityTypes'
import type { PriceCandlesAccess } from '../market-candles/priceCandlesAccess'
import type { CrossAssetOps, MacroCalendarOps } from './operationFacades'
import type { NewsMaterials } from '../store/newsMaterialStore'

export type ReadHandlerDeps = {
  /** 按需取一段 K 线：唯一实现，handler 不自己拼请求。装配处必给；测试里的其他 handler 可不给。 */
  priceCandles?: PriceCandlesAccess
  jobRuntime: JobRuntime
  /** Built once by the composition root; handlers never reach for the singleton themselves. */
  intelligenceModule: IntelligenceModule
  getAppLanguage: () => Promise<AppLanguage>
  macroCalendarOps: MacroCalendarOps
  crossAssetOps: CrossAssetOps
  /** The panel's own read, so a tool answer and the card can never disagree. */
  policyPath?: { read: (input: { asOf: string }) => unknown | undefined }
  /**
   * 新闻素材读口（2026-12-13）：**现取现用**——评分库会重建换实例，不缓存 store 本身。
   * 没接线就是 undefined，工具如实回「没有这条素材」。
   */
  newsMaterials?: (itemId: string) => NewsMaterials | undefined
}

export const DOMAIN_ORDER: readonly CapabilityDomain[] = [
  'query',
  'source-config',
  'calendar',
  'translation',
  'cross-asset',
  'operations'
]

export type ListSourcesInput = { domain?: 'all' | 'dashboard' | 'calendar'; includeDisabled?: boolean }
export type SourceDetailInput = { sourceId: string }
export type TimelineInput = {
  view?: 'timeline' | 'workspace'
  limit?: number
  filters?: Record<string, unknown>
}
export type MacroCalendarInput = { month: string; asOf: string; from?: string; to?: string; maxEvents?: number }
export type NewsSentimentInput = {
  asOf: string
  window: '1h' | '4h' | '24h' | '7d' | 'all'
  scope?: 'market' | 'BTC' | 'ETH'
  direction?: 'all' | 'bullish' | 'bearish' | 'neutral' | 'mixed'
  sourceId?: string
  limit?: number
}
export type NewsSentimentItemInput = { itemId: string; asOf: string }
export type NewsMaterialInput = { itemId: string }
export type CrossAssetInput = { range: '1h' | '24h' | '7d'; asOf?: string }
export type DescribeCapabilitiesInput = {
  domain?: 'all' | CapabilityDomain
}
