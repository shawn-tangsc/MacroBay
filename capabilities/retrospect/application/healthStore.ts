/**
 * `health.json` 每连接最近一次校验结果与健康摘要（技术设计 §6.1）；无密钥。
 */
import { createJsonFileStorage } from '@platform/storage/jsonFileStorage'

import type { ExchangePermissionCheckId, InstrumentMarketKind } from '../contracts/exchangeDefinition'
import { STREAM_STATUS_VALUES, type ConnectionFailureCode, type PermissionItemStatus, type ReasonCode, type StreamStatus } from '../contracts/states'

export type HealthPermissionItem = Readonly<{
  id: ExchangePermissionCheckId
  status: PermissionItemStatus
  checkedAt: string | null
}>

export type StreamHealthRecord = Readonly<{
  accountScope: string
  marketKind: InstrumentMarketKind
  status: StreamStatus
  lastChangedAt: string
  lastErrorCode: string | null
}>

export type ConnectionHealthRecord = Readonly<{
  exchangeId: string
  permissionChecks: readonly HealthPermissionItem[]
  lastTestAt: string | null
  lastTestOutcome: 'passed' | 'failed' | null
  failureCode: ConnectionFailureCode | null
  writeFlags: readonly string[]
  lastSuccessAt: string | null
  lastError: Readonly<{ code: ReasonCode; at: string }> | null
  lastSnapshotAt: string | null
  lastResyncAt: string | null
  /** 最近一次交易同步成功时刻（不限模式）；旧 health 缺该字段按 null 读。 */
  lastTradeSyncAt?: string | null
  /** 交易回补队列是否已全部走完（true=完成，false=仍有未完成回补，null=未知/旧文件）。 */
  tradeSyncComplete?: boolean | null
  /** 实时用户数据流状态（每市场一条）；旧 health 缺该字段按无流/disabled 读。 */
  streams?: readonly StreamHealthRecord[]
}>

export type HealthDocument = Readonly<{
  schemaVersion: 1
  connections: Readonly<Record<string, ConnectionHealthRecord>>
}>

export const HEALTH_SCHEMA_VERSION = 1

export function defaultHealthDocument(): HealthDocument {
  return Object.freeze({ schemaVersion: HEALTH_SCHEMA_VERSION, connections: Object.freeze({}) })
}

export function isHealthDocument(value: unknown): value is HealthDocument {
  if (typeof value !== 'object' || value === null) return false
  const doc = value as Record<string, unknown>
  if (doc.schemaVersion !== HEALTH_SCHEMA_VERSION) return false
  if (typeof doc.connections !== 'object' || doc.connections === null || Array.isArray(doc.connections)) return false
  return Object.values(doc.connections as Record<string, unknown>).every((item) => {
    if (typeof item !== 'object' || item === null) return false
    const record = item as Record<string, unknown>
    if (typeof record.exchangeId !== 'string' || !Array.isArray(record.permissionChecks)
      || !Array.isArray(record.writeFlags)) return false
    if (record.lastTradeSyncAt !== undefined && record.lastTradeSyncAt !== null
      && typeof record.lastTradeSyncAt !== 'string') return false
    if (record.tradeSyncComplete !== undefined && record.tradeSyncComplete !== null
      && typeof record.tradeSyncComplete !== 'boolean') return false
    if (record.streams === undefined) return true
    if (!Array.isArray(record.streams)) return false
    return record.streams.every((entry) => {
      if (typeof entry !== 'object' || entry === null) return false
      const stream = entry as Record<string, unknown>
      return typeof stream.accountScope === 'string'
        && (stream.marketKind === 'spot' || stream.marketKind === 'derivative')
        && typeof stream.status === 'string'
        && (STREAM_STATUS_VALUES as readonly string[]).includes(stream.status)
        && typeof stream.lastChangedAt === 'string'
        && (stream.lastErrorCode === undefined || stream.lastErrorCode === null
          || typeof stream.lastErrorCode === 'string')
    })
  })
}

export type HealthStore = Readonly<{
  read: () => Promise<HealthDocument>
  write: (document: HealthDocument) => Promise<void>
}>

export function createHealthStore(filePath: string): HealthStore {
  const storage = createJsonFileStorage<HealthDocument>(filePath, defaultHealthDocument())
  return {
    async read() {
      try {
        const document = await storage.read()
        if (!isHealthDocument(document)) throw new Error('retrospect-health-document-invalid')
        return document
      } catch (error) {
        await storage.preserveCorruptCopy?.(error).catch(() => undefined)
        throw error
      }
    },
    async write(document) {
      if (!isHealthDocument(document)) throw new Error('retrospect-health-document-invalid')
      await storage.write(document)
    }
  }
}

export function emptyConnectionHealth(exchangeId: string, permissionIds: readonly ExchangePermissionCheckId[]): ConnectionHealthRecord {
  return Object.freeze({
    exchangeId,
    permissionChecks: Object.freeze(permissionIds.map((id) => Object.freeze({ id, status: 'unchecked' as const, checkedAt: null }))),
    lastTestAt: null,
    lastTestOutcome: null,
    failureCode: null,
    writeFlags: Object.freeze([]),
    lastSuccessAt: null,
    lastError: null,
    lastSnapshotAt: null,
    lastResyncAt: null,
    lastTradeSyncAt: null,
    tradeSyncComplete: null
  })
}
