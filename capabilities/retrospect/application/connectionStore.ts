/**
 * `connections.json` 连接配置存储（技术设计 §3.2 / §6.1）：
 * 只存元数据与平台 secrets 引用，不存密钥；原子写；损坏文件留 `.corrupt-*` 并 fail-closed。
 */
import { createJsonFileStorage } from '@platform/storage/jsonFileStorage'

import { SYNC_POLICY_VALUES, type SyncPolicy } from '../contracts/states'

export type CredentialOwnerRef = Readonly<{
  ownerType: 'platform'
  ownerId: 'retrospect'
  namespace: 'exchange-credentials'
}>

export const RETROSPECT_CREDENTIAL_OWNER: CredentialOwnerRef = Object.freeze({
  ownerType: 'platform',
  ownerId: 'retrospect',
  namespace: 'exchange-credentials'
})

export type ConnectionRecord = Readonly<{
  connectionId: string
  exchangeId: string
  displayName: string
  enabled: boolean
  credentialRef: CredentialOwnerRef
  syncPolicy: SyncPolicy | null
  tradeSyncEnabled: boolean
  createdAt: string
  updatedAt: string
}>

export type ConnectionsDocument = Readonly<{
  schemaVersion: 1
  syncDefaults: Readonly<{ policy: SyncPolicy }>
  connections: readonly ConnectionRecord[]
}>

export const CONNECTIONS_SCHEMA_VERSION = 1

export function defaultConnectionsDocument(): ConnectionsDocument {
  return Object.freeze({
    schemaVersion: CONNECTIONS_SCHEMA_VERSION,
    syncDefaults: Object.freeze({ policy: 'balanced' as const }),
    connections: Object.freeze([])
  })
}

function isSyncPolicy(value: unknown): value is SyncPolicy {
  return typeof value === 'string' && (SYNC_POLICY_VALUES as readonly string[]).includes(value)
}

function isConnectionRecord(value: unknown): value is ConnectionRecord {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record.connectionId === 'string'
    && typeof record.exchangeId === 'string'
    && typeof record.displayName === 'string'
    && typeof record.enabled === 'boolean'
    && typeof record.tradeSyncEnabled === 'boolean'
    && typeof record.createdAt === 'string'
    && typeof record.updatedAt === 'string'
    && (record.syncPolicy === null || isSyncPolicy(record.syncPolicy))
    && typeof record.credentialRef === 'object' && record.credentialRef !== null
}

export function isConnectionsDocument(value: unknown): value is ConnectionsDocument {
  if (typeof value !== 'object' || value === null) return false
  const doc = value as Record<string, unknown>
  if (doc.schemaVersion !== CONNECTIONS_SCHEMA_VERSION) return false
  if (typeof doc.syncDefaults !== 'object' || doc.syncDefaults === null) return false
  if (!isSyncPolicy((doc.syncDefaults as Record<string, unknown>).policy)) return false
  return Array.isArray(doc.connections) && doc.connections.every(isConnectionRecord)
}

export type ConnectionStore = Readonly<{
  read: () => Promise<ConnectionsDocument>
  write: (document: ConnectionsDocument) => Promise<void>
}>

export function createConnectionStore(filePath: string): ConnectionStore {
  const storage = createJsonFileStorage<ConnectionsDocument>(filePath, defaultConnectionsDocument())
  return {
    async read() {
      try {
        const document = await storage.read()
        if (!isConnectionsDocument(document)) throw new Error('retrospect-connections-document-invalid')
        return document
      } catch (error) {
        await storage.preserveCorruptCopy?.(error).catch(() => undefined)
        throw error
      }
    },
    async write(document) {
      if (!isConnectionsDocument(document)) throw new Error('retrospect-connections-document-invalid')
      await storage.write(document)
    }
  }
}
