/**
 * 交易所目录契约（技术设计 §3.1）：一张目录、两个固定分类。
 *
 * `implemented`（已接入）与 `pending`（待接入清单）走同一个目录类型与同一个读口；
 * 待接入条目只有展示元数据，不携带定义、凭据字段、能力集或端点。
 * 已接入的完整 `ExchangeDefinition`（凭据字段、只读端点、权限探针、解析器）随 B1 接入适配器时补入。
 */
import type { LocalizedText } from '@platform/product-manifest'
import type { ExchangeDefinition } from './exchangeDefinition'
import type { ExchangeListCategory } from './states'

export type ExchangeCatalogEntryBase = Readonly<{
  exchangeId: string
  displayName: LocalizedText
  /** 目录内展示顺序（升序）。 */
  order: number
}>

export type ImplementedExchangeCatalogEntry = Readonly<ExchangeCatalogEntryBase & {
  listCategory: 'implemented'
  /** 已接入条目必须带完整定义（凭据字段、只读端点、权限探针、解析器）。 */
  definition: ExchangeDefinition
}>

export type PendingExchangeCatalogEntry = Readonly<ExchangeCatalogEntryBase & {
  listCategory: 'pending'
}>

export type ExchangeCatalogEntry = ImplementedExchangeCatalogEntry | PendingExchangeCatalogEntry

export type ImplementedExchangeId = ImplementedExchangeCatalogEntry['exchangeId']

export type WriteTargetResolution =
  | Readonly<{ ok: true; entry: ImplementedExchangeCatalogEntry }>
  | Readonly<{ ok: false; errorCode: 'exchange-not-implemented' }>

export type { ExchangeListCategory }

/** 渲染层可序列化视图：去掉函数与端点，只留配置面需要的字段/检查/节奏。 */
export type ExchangeCatalogViewEntry =
  | Readonly<{
    exchangeId: string
    displayName: LocalizedText
    listCategory: 'implemented'
    order: number
    credentialFields: ExchangeDefinition['credentialFields']
    accountScopes: ExchangeDefinition['accountScopes']
    capabilities: ExchangeDefinition['capabilities']
    permissionChecks: readonly Readonly<{
      id: ExchangeDefinition['permissionChecks'][number]['id']
      title: LocalizedText
    }>[]
    sync: Readonly<{ realtime: 'stream' | 'polling'; backfillWindowDays: number; pollIntervalMs?: number }>
  }>
  | Readonly<{
    exchangeId: string
    displayName: LocalizedText
    listCategory: 'pending'
    order: number
  }>
