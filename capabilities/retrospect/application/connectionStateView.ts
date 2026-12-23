/**
 * 连接状态视图与健康记录投影（从 connectionService 抽出的纯投影层，便于控制在单文件 500 行内）。
 */
import type { ExchangeCatalogEntry } from '../contracts/exchangeCatalog'
import type { ExchangeDefinition } from '../contracts/exchangeDefinition'
import type {
  ExchangeSlotView,
  PermissionCheckView,
  RetrospectStateView
} from '../contracts/connectionState'
import type { ConnectionFailureCode, ConnectionStatus } from '../contracts/states'
import type { CredentialStore } from './credentialStore'
import type { ConnectionHealthRecord, HealthDocument } from './healthStore'
import type { ConnectionsDocument } from './connectionStore'
import { implementedExchanges } from '../domain/exchangeCatalog'
import { resolveEffectivePolicy } from '../domain/syncPolicy'
import type { ConnectionProbeResult } from './exchangeProbe'

export function permissionViews(
  definition: ExchangeDefinition,
  health: ConnectionHealthRecord | undefined
): readonly PermissionCheckView[] {
  return definition.permissionChecks.map((check) => {
    const item = health?.permissionChecks.find((candidate) => candidate.id === check.id)
    return Object.freeze({
      id: check.id,
      title: check.title,
      status: item?.status ?? 'unchecked' as const,
      checkedAt: item?.checkedAt ?? null
    })
  })
}

export function healthFromProbe(
  exchangeId: string,
  definition: ExchangeDefinition,
  probe: ConnectionProbeResult,
  previous: ConnectionHealthRecord | undefined
): ConnectionHealthRecord {
  return Object.freeze({
    exchangeId,
    permissionChecks: definition.permissionChecks.map((check) => {
      const item = probe.permissions.find((candidate) => candidate.id === check.id)
      return Object.freeze({
        id: check.id,
        status: item?.status ?? 'unchecked' as const,
        checkedAt: item?.checkedAt ?? probe.checkedAt
      })
    }),
    lastTestAt: probe.checkedAt,
    lastTestOutcome: probe.passed ? 'passed' as const : 'failed' as const,
    failureCode: probe.failureCode,
    writeFlags: probe.writeFlags,
    lastSuccessAt: previous?.lastSuccessAt ?? null,
    lastError: probe.passed ? null : previous?.lastError ?? null,
    lastSnapshotAt: previous?.lastSnapshotAt ?? null,
    lastResyncAt: previous?.lastResyncAt ?? null,
    ...(previous?.lastTradeSyncAt === undefined ? {} : { lastTradeSyncAt: previous.lastTradeSyncAt }),
    ...(previous?.tradeSyncComplete === undefined ? {} : { tradeSyncComplete: previous.tradeSyncComplete }),
    ...(previous?.streams === undefined ? {} : { streams: previous.streams })
  })
}

export async function buildConnectionState(input: Readonly<{
  catalog: readonly ExchangeCatalogEntry[]
  document: ConnectionsDocument
  healthDocument: HealthDocument
  credentialStore: CredentialStore
  testingIds: ReadonlySet<string>
  readAt: string
}>): Promise<RetrospectStateView> {
  const slots: ExchangeSlotView[] = []
  for (const entry of implementedExchanges(input.catalog)) {
    const definition = entry.definition
    const record = input.document.connections.find((connection) => connection.exchangeId === entry.exchangeId)
    const health = record === undefined ? undefined : input.healthDocument.connections[record.connectionId]
    const summaries = record === undefined
      ? {}
      : await input.credentialStore.describeFields(record.connectionId, definition)
    const credentialFields = definition.credentialFields.map((field) => {
      const summary = summaries[field.id]
      return Object.freeze({
        id: field.id,
        kind: field.kind,
        required: field.required,
        label: field.label,
        filled: summary?.filled === true,
        preview: summary?.preview ?? null
      })
    })
    const hasCredentials = record !== undefined && credentialFields.every((field) => !field.required || field.filled)
    const permissions = permissionViews(definition, health)
    const allAvailable = health !== undefined
      && health.lastTestOutcome === 'passed'
      && permissions.every((item) => item.status === 'available')
    const healthStreams = health?.streams ?? []
    const streams = (definition.sync.stream?.channels ?? []).map((channel) => {
      const recorded = healthStreams.find((item) =>
        item.accountScope === channel.accountScope && item.marketKind === channel.marketKind)
      return Object.freeze({
        accountScope: channel.accountScope,
        marketKind: channel.marketKind,
        status: recorded?.status ?? 'disabled' as const,
        lastChangedAt: recorded?.lastChangedAt ?? null,
        lastErrorCode: recorded?.lastErrorCode ?? null
      })
    })
    let status: ConnectionStatus
    if (record === undefined || !hasCredentials) status = 'not-configured'
    else if (input.testingIds.has(record.connectionId)) status = 'testing'
    else if (allAvailable) status = record.enabled ? 'ready' : 'disabled'
    else if (health?.lastTestOutcome === 'failed') status = 'failed'
    else if (record.enabled) status = 'failed'
    else status = 'disabled'
    const failureCode: ConnectionFailureCode | null = status === 'failed' ? health?.failureCode ?? null : null
    slots.push(Object.freeze({
      exchangeId: entry.exchangeId,
      displayName: entry.displayName,
      connectionId: record?.connectionId ?? null,
      status,
      enabled: record?.enabled ?? false,
      hasCredentials,
      credentialFields: Object.freeze(credentialFields),
      permissions: Object.freeze(permissions),
      failureCode,
      writeFlags: Object.freeze([...(health?.writeFlags ?? [])]),
      syncPolicy: record?.syncPolicy ?? null,
      effectivePolicy: resolveEffectivePolicy(input.document.syncDefaults.policy, record?.syncPolicy ?? null),
      tradeSyncEnabled: record?.tradeSyncEnabled ?? false,
      lastTestAt: health?.lastTestAt ?? null,
      lastSuccessAt: health?.lastSuccessAt ?? null,
      lastError: health?.lastError ?? null,
      lastSnapshotAt: health?.lastSnapshotAt ?? null,
      lastResyncAt: health?.lastResyncAt ?? null,
      lastTradeSyncAt: health?.lastTradeSyncAt ?? null,
      tradeSyncComplete: health?.tradeSyncComplete ?? null,
      streams: Object.freeze(streams)
    }))
  }
  return Object.freeze({
    syncDefaults: Object.freeze({ policy: input.document.syncDefaults.policy }),
    slots: Object.freeze(slots),
    readAt: input.readAt
  })
}
