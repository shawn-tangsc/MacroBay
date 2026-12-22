import type { CollectionPolicyLabels, SourceCategory } from '@capabilities/data-sources'

import type { SourceConfigText } from './SourceConfigSurface'

/**
 * 数据源配置页从产品挂载处收到的文案形状。
 * 句子仍住在产品文案表；能力层只声明它要读哪些字段。
 */
export type SourcesSettingsText = SourceConfigText & Readonly<{
  loading: string
  title: string
  sourceCategories: Readonly<Record<SourceCategory, string>>
  providerNames: Readonly<Record<string, string>>
  unavailableCountOne: string
  unavailableCountOther: string
  collectionPolicy: CollectionPolicyLabels
  loadFailed: string
  saveFailed: string
  saved: string
  disabledSaved: string
  enabledManualHint: string
  enabledAutoCollectQueued: string
  runFailed: string
  runQueued: string
  runSucceeded: string
  testFailed: string
  replayFailed: string
  focusGroups: Readonly<Record<
    'globalMacro' | 'digitalAssets' | 'aggregateProviders' | 'multiMarketDynamic' | 'plannedMarkets' | 'pending',
    string
  >>
}>
