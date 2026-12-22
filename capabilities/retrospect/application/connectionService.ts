/**
 * 午马连接服务（B1）：连接元数据、凭据、只读连接测试与配置命令的唯一写入者。
 *
 * - 所有命令串行执行，写 `connections.json` / `health.json` 走原子写；
 * - 所有写命令先过 `resolveWriteTarget`（pending/未知交易所一律 `exchange-not-implemented`）；
 * - 密钥只进 `platform/secrets`，状态/错误/日志 0 明文；凭据变更作废旧测试；
 * - 连接测试只调只读端点（适配器定义表），不写账户状态。
 */
import { join } from 'node:path'

import type { SecretVault } from '@platform/secrets/secretVaultTypes'

import type { ExchangeCatalogEntry, ExchangeCatalogViewEntry } from '../contracts/exchangeCatalog'
import type { ExchangeDefinition } from '../contracts/exchangeDefinition'
import type {
  ClearCredentialsInput,
  ConnectionTestView,
  PermissionCheckView,
  RetrospectStateView,
  RevealCredentialInput,
  SaveConnectionInput,
  ServiceResult,
  SetConnectionEnabledInput,
  SetCredentialsInput,
  SetSyncPolicyInput,
  SetTradeSyncEnabledInput,
  TestConnectionInput
} from '../contracts/connectionState'
import type { ConnectionFailureCode, ReasonCode, SyncPolicy } from '../contracts/states'
import { SYNC_POLICY_VALUES } from '../contracts/states'
import { exchangeCatalog } from '../sources/exchanges/catalog'
import { implementedExchanges, resolveWriteTarget, toExchangeCatalogView } from '../domain/exchangeCatalog'
import { probeExchangeConnection, runReadOnlyEndpoints, type ConnectionProbeResult } from './exchangeProbe'
import {
  credentialsFingerprint,
  createCredentialStore
} from './credentialStore'
import {
  createConnectionStore,
  RETROSPECT_CREDENTIAL_OWNER,
  type ConnectionRecord,
  type ConnectionsDocument
} from './connectionStore'
import {
  createHealthStore,
  emptyConnectionHealth,
  type ConnectionHealthRecord,
  type HealthDocument
} from './healthStore'
import { buildConnectionState, healthFromProbe } from './connectionStateView'

export type RetrospectServiceDeps = Readonly<{
  dataDir: string
  secretVault?: SecretVault
  /** 平台注入的 `platformFetch`（或测试夹具）；能力不直连网络。 */
  fetch: typeof fetch
  now?: () => string
  catalog?: readonly ExchangeCatalogEntry[]
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void
}>

export type RetrospectService = Readonly<{
  getState: () => Promise<RetrospectStateView>
  getExchangeCatalog: () => Promise<readonly ExchangeCatalogViewEntry[]>
  saveConnection: (input: SaveConnectionInput) => Promise<ServiceResult<RetrospectStateView>>
  setCredentials: (input: SetCredentialsInput) => Promise<ServiceResult<RetrospectStateView>>
  revealCredential: (input: RevealCredentialInput) => Promise<ServiceResult<Readonly<{ value: string }>>>
  testConnection: (input: TestConnectionInput) => Promise<ServiceResult<ConnectionTestView>>
  setConnectionEnabled: (input: SetConnectionEnabledInput) => Promise<ServiceResult<RetrospectStateView>>
  setSyncPolicy: (input: SetSyncPolicyInput) => Promise<ServiceResult<RetrospectStateView>>
  setTradeSyncEnabled: (input: SetTradeSyncEnabledInput) => Promise<ServiceResult<RetrospectStateView>>
  refreshSnapshot: (input: Readonly<{ connectionId: string }>) => Promise<ServiceResult<RetrospectStateView>>
  resyncTrades: (input: Readonly<{ connectionId: string }>) => Promise<ServiceResult<RetrospectStateView>>
  clearCredentials: (input: ClearCredentialsInput) => Promise<ServiceResult<RetrospectStateView>>
}>

type PendingTest = Readonly<{ digest: string; probe: ConnectionProbeResult; exchangeId: string }>

function defaultConnectionId(exchangeId: string): string {
  return `${exchangeId}-primary`
}

function isSyncPolicy(value: unknown): value is SyncPolicy {
  return typeof value === 'string' && (SYNC_POLICY_VALUES as readonly string[]).includes(value)
}

export function createRetrospectService(deps: RetrospectServiceDeps): RetrospectService {
  const catalog = deps.catalog ?? exchangeCatalog
  const now = deps.now ?? (() => new Date().toISOString())
  const log = deps.log ?? (() => undefined)
  const connectionStore = createConnectionStore(join(deps.dataDir, 'connections.json'))
  const healthStore = createHealthStore(join(deps.dataDir, 'health.json'))
  const credentialStore = createCredentialStore(deps.secretVault)
  const pendingTests = new Map<string, PendingTest>()
  const testingIds = new Set<string>()

  let chain: Promise<unknown> = Promise.resolve()
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = chain.then(task, task)
    chain = run.then(() => undefined, () => undefined)
    return run
  }

  const definitionOf = (exchangeId: string): ExchangeDefinition | undefined =>
    implementedExchanges(catalog).find((entry) => entry.exchangeId === exchangeId)?.definition

  const findRecord = (document: ConnectionsDocument, connectionId: string): ConnectionRecord | undefined =>
    document.connections.find((connection) => connection.connectionId === connectionId)

  async function buildState(): Promise<RetrospectStateView> {
    const [document, healthDocument] = await Promise.all([connectionStore.read(), healthStore.read()])
    return buildConnectionState({
      catalog,
      document,
      healthDocument,
      credentialStore,
      testingIds,
      readAt: now()
    })
  }

  const writeHealth = async (
    connectionId: string,
    mutate: (previous: ConnectionHealthRecord | undefined, healthDocument: HealthDocument) => ConnectionHealthRecord
  ): Promise<void> => {
    const healthDocument = await healthStore.read()
    const previous = healthDocument.connections[connectionId]
    const next = mutate(previous, healthDocument)
    const connections: Record<string, ConnectionHealthRecord> = { ...healthDocument.connections, [connectionId]: next }
    await healthStore.write({ schemaVersion: 1, connections: Object.freeze(connections) })
  }

  const stateResult = async (): Promise<ServiceResult<RetrospectStateView>> =>
    ({ ok: true, value: await buildState() })

  return {
    getState: () => serial(buildState),

    getExchangeCatalog: () => serial(async () => toExchangeCatalogView([...catalog].sort((left, right) =>
      left.order - right.order || left.exchangeId.localeCompare(right.exchangeId)))),

    saveConnection: (input) => serial(async () => {
      const resolved = resolveWriteTarget(catalog, input.exchangeId)
      if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode }
      const document = await connectionStore.read()
      const existing = document.connections.find((connection) => connection.exchangeId === input.exchangeId)
      const timestamp = now()
      if (existing !== undefined) {
        const displayName = input.displayName !== undefined && input.displayName.trim() !== ''
          ? input.displayName.trim()
          : existing.displayName
        const updated: ConnectionRecord = Object.freeze({ ...existing, displayName, updatedAt: timestamp })
        const connections = document.connections.map((connection) =>
          connection.connectionId === existing.connectionId ? updated : connection)
        await connectionStore.write({ ...document, connections: Object.freeze(connections) })
        log('info', 'retrospect.connection.saved', { connectionId: existing.connectionId, exchangeId: input.exchangeId })
        return stateResult()
      }
      if (document.connections.length >= 2) {
        return { ok: false, errorCode: 'connection-limit-reached' as const }
      }
      const connectionId = defaultConnectionId(input.exchangeId)
      if (document.connections.some((connection) => connection.connectionId === connectionId)) {
        return { ok: false, errorCode: 'connection-limit-reached' as const }
      }
      const displayName = input.displayName !== undefined && input.displayName.trim() !== ''
        ? input.displayName.trim()
        : resolved.entry.displayName['zh-CN']
      const record: ConnectionRecord = Object.freeze({
        connectionId,
        exchangeId: input.exchangeId,
        displayName,
        enabled: false,
        credentialRef: RETROSPECT_CREDENTIAL_OWNER,
        syncPolicy: null,
        tradeSyncEnabled: false,
        createdAt: timestamp,
        updatedAt: timestamp
      })
      await connectionStore.write({ ...document, connections: Object.freeze([...document.connections, record]) })
      log('info', 'retrospect.connection.saved', { connectionId, exchangeId: input.exchangeId })
      return stateResult()
    }),

    setCredentials: (input) => serial(async () => {
      const document = await connectionStore.read()
      const record = findRecord(document, input.connectionId)
      if (record === undefined) return { ok: false, errorCode: 'connection-not-found' as const }
      const resolved = resolveWriteTarget(catalog, record.exchangeId)
      if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode }
      const definition = resolved.entry.definition
      const saved = await credentialStore.saveFields(record.connectionId, definition, input.fields)
      if (!saved.ok) {
        return saved.missingFields === undefined
          ? { ok: false, errorCode: saved.errorCode as typeof saved.errorCode }
          : { ok: false, errorCode: saved.errorCode as typeof saved.errorCode, missingFields: saved.missingFields }
      }
      const timestamp = now()
      const pending = pendingTests.get(record.connectionId)
      const fingerprint = credentialsFingerprint(definition, input.fields)
      if (pending !== undefined && pending.digest === fingerprint && pending.exchangeId === record.exchangeId) {
        pendingTests.delete(record.connectionId)
        await writeHealth(record.connectionId, (previous) =>
          healthFromProbe(record.exchangeId, definition, pending.probe, previous))
      } else {
        pendingTests.delete(record.connectionId)
        const empty = emptyConnectionHealth(record.exchangeId, definition.permissionChecks.map((check) => check.id))
        await writeHealth(record.connectionId, () => empty)
      }
      const updated: ConnectionRecord = Object.freeze({ ...record, enabled: false, updatedAt: timestamp })
      const connections = document.connections.map((connection) =>
        connection.connectionId === record.connectionId ? updated : connection)
      await connectionStore.write({ ...document, connections: Object.freeze(connections) })
      log('info', 'retrospect.connection.credentials-saved', { connectionId: record.connectionId, exchangeId: record.exchangeId })
      return stateResult()
    }),

    revealCredential: (input) => serial(async () => {
      const document = await connectionStore.read()
      const record = findRecord(document, input.connectionId)
      if (record === undefined) return { ok: false, errorCode: 'connection-not-found' as const }
      const definition = definitionOf(record.exchangeId)
      if (definition === undefined) return { ok: false, errorCode: 'exchange-not-implemented' as const }
      const revealed = await credentialStore.revealField(record.connectionId, definition, input.fieldId)
      if (!revealed.ok) return { ok: false, errorCode: revealed.errorCode }
      return { ok: true, value: Object.freeze({ value: revealed.value }) }
    }),

    testConnection: (input) => serial(async () => {
      const document = await connectionStore.read()
      const healthDocument = await healthStore.read()
      let record: ConnectionRecord | undefined
      let exchangeId: string | undefined
      if (input.connectionId !== undefined) {
        record = findRecord(document, input.connectionId)
        if (record === undefined) return { ok: false, errorCode: 'connection-not-found' as const }
        exchangeId = record.exchangeId
      } else if (input.exchangeId !== undefined) {
        const existing = document.connections.find((connection) => connection.exchangeId === input.exchangeId)
        record = existing
        exchangeId = input.exchangeId
      }
      if (exchangeId === undefined) return { ok: false, errorCode: 'connection-not-found' as const }
      const resolved = resolveWriteTarget(catalog, exchangeId)
      if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode }
      const definition = resolved.entry.definition
      const targetConnectionId = record?.connectionId ?? defaultConnectionId(exchangeId)
      if (!(await credentialStore.isVaultAvailable())) {
        return { ok: false, errorCode: 'secret-vault-unavailable' as const }
      }
      let credentials: Readonly<Record<string, string>>
      const draft = input.fields !== undefined
      if (draft) {
        credentials = input.fields!
        const missing = definition.credentialFields
          .filter((field) => field.required && (typeof credentials[field.id] !== 'string' || credentials[field.id]!.trim() === ''))
          .map((field) => field.id)
        if (missing.length > 0) return { ok: false, errorCode: 'missing-field' as const, missingFields: Object.freeze(missing) }
      } else {
        if (record === undefined) return { ok: false, errorCode: 'connection-not-found' as const }
        const read = await credentialStore.readFields(record.connectionId, definition)
        if (!read.ok) {
          return read.missingFields === undefined
            ? { ok: false, errorCode: read.errorCode }
            : { ok: false, errorCode: read.errorCode, missingFields: read.missingFields }
        }
        credentials = read.fields
      }
      const checkedAt = now()
      const nowMs = Number.isFinite(Date.parse(checkedAt)) ? Date.parse(checkedAt) : Date.now()
      testingIds.add(targetConnectionId)
      let probe: ConnectionProbeResult
      try {
        probe = await probeExchangeConnection({
          definition,
          credentials,
          fetchImpl: deps.fetch,
          nowMs,
          checkedAt
        })
      } finally {
        testingIds.delete(targetConnectionId)
      }
      log('info', 'retrospect.connection.tested', {
        connectionId: targetConnectionId,
        exchangeId,
        passed: probe.passed,
        failureCode: probe.failureCode
      })
      const permissions: PermissionCheckView[] = definition.permissionChecks.map((check) => {
        const item = probe.permissions.find((candidate) => candidate.id === check.id)
        return Object.freeze({
          id: check.id,
          title: check.title,
          status: item?.status ?? 'unchecked' as const,
          checkedAt: item?.checkedAt ?? checkedAt
        })
      })
      const canSave = probe.passed || probe.failureCode === 'permission-insufficient'
      if (!draft) {
        await writeHealth(record!.connectionId, (previous) =>
          healthFromProbe(exchangeId!, definition, probe, previous ?? healthDocument.connections[record!.connectionId]))
      } else {
        pendingTests.set(targetConnectionId, Object.freeze({
          digest: credentialsFingerprint(definition, credentials),
          probe,
          exchangeId
        }))
      }
      return {
        ok: true,
        value: Object.freeze({
          connectionId: targetConnectionId,
          exchangeId,
          passed: probe.passed,
          failureCode: probe.failureCode,
          permissions: Object.freeze(permissions),
          writeFlags: probe.writeFlags,
          checkedAt,
          canSave,
          persisted: !draft
        })
      }
    }),

    setConnectionEnabled: (input) => serial(async () => {
      const document = await connectionStore.read()
      const record = findRecord(document, input.connectionId)
      if (record === undefined) return { ok: false, errorCode: 'connection-not-found' as const }
      const resolved = resolveWriteTarget(catalog, record.exchangeId)
      if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode }
      if (input.enabled) {
        const definition = resolved.entry.definition
        const summaries = await credentialStore.describeFields(record.connectionId, definition)
        const hasCredentials = definition.credentialFields.every((field) => !field.required || summaries[field.id]?.filled === true)
        if (!hasCredentials) return { ok: false, errorCode: 'not-ready' as const }
        const healthDocument = await healthStore.read()
        const health = healthDocument.connections[record.connectionId]
        const passed = health?.lastTestOutcome === 'passed'
          && definition.permissionChecks.every((check) =>
            health.permissionChecks.find((item) => item.id === check.id)?.status === 'available')
        if (!passed) {
          return { ok: false, errorCode: health?.failureCode ?? 'not-ready' as const }
        }
      }
      const updated: ConnectionRecord = Object.freeze({ ...record, enabled: input.enabled, updatedAt: now() })
      const connections = document.connections.map((connection) =>
        connection.connectionId === record.connectionId ? updated : connection)
      await connectionStore.write({ ...document, connections: Object.freeze(connections) })
      log('info', 'retrospect.connection.enabled-changed', { connectionId: record.connectionId, exchangeId: record.exchangeId, enabled: input.enabled })
      return stateResult()
    }),

    setSyncPolicy: (input) => serial(async () => {
      const policy = input.policy
      if (policy !== null && !isSyncPolicy(policy)) return { ok: false, errorCode: 'invalid-sync-policy' as const }
      const document = await connectionStore.read()
      if (input.connectionId === undefined) {
        if (policy === null) return { ok: false, errorCode: 'invalid-sync-policy' as const }
        await connectionStore.write({ ...document, syncDefaults: Object.freeze({ policy }) })
        log('info', 'retrospect.sync-policy.global-changed', { policy })
        return stateResult()
      }
      const record = findRecord(document, input.connectionId)
      if (record === undefined) return { ok: false, errorCode: 'connection-not-found' as const }
      const resolved = resolveWriteTarget(catalog, record.exchangeId)
      if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode }
      const updated: ConnectionRecord = Object.freeze({ ...record, syncPolicy: policy, updatedAt: now() })
      const connections = document.connections.map((connection) =>
        connection.connectionId === record.connectionId ? updated : connection)
      await connectionStore.write({ ...document, connections: Object.freeze(connections) })
      log('info', 'retrospect.sync-policy.connection-changed', { connectionId: record.connectionId, policy })
      return stateResult()
    }),

    setTradeSyncEnabled: (input) => serial(async () => {
      const document = await connectionStore.read()
      const record = findRecord(document, input.connectionId)
      if (record === undefined) return { ok: false, errorCode: 'connection-not-found' as const }
      const resolved = resolveWriteTarget(catalog, record.exchangeId)
      if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode }
      if (!record.enabled) return { ok: false, errorCode: 'not-enabled' as const }
      const updated: ConnectionRecord = Object.freeze({ ...record, tradeSyncEnabled: input.enabled, updatedAt: now() })
      const connections = document.connections.map((connection) =>
        connection.connectionId === record.connectionId ? updated : connection)
      await connectionStore.write({ ...document, connections: Object.freeze(connections) })
      log('info', 'retrospect.trade-sync.toggled', { connectionId: record.connectionId, enabled: input.enabled })
      return stateResult()
    }),

    refreshSnapshot: (input) => serial(async () => {
      const document = await connectionStore.read()
      const record = findRecord(document, input.connectionId)
      if (record === undefined) return { ok: false, errorCode: 'connection-not-found' as const }
      const resolved = resolveWriteTarget(catalog, record.exchangeId)
      if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode }
      if (!record.enabled) return { ok: false, errorCode: 'not-enabled' as const }
      const definition = resolved.entry.definition
      const read = await credentialStore.readFields(record.connectionId, definition)
      if (!read.ok) {
        return read.missingFields === undefined
          ? { ok: false, errorCode: read.errorCode }
          : { ok: false, errorCode: read.errorCode, missingFields: read.missingFields }
      }
      const checkedAt = now()
      const nowMs = Number.isFinite(Date.parse(checkedAt)) ? Date.parse(checkedAt) : Date.now()
      const failure = await runReadOnlyEndpoints({
        definition,
        endpoints: definition.permissionChecks
          .filter((item) => item.id === 'spot-account' || item.id === 'derivative-account')
          .flatMap((check) => [...check.endpoints]),
        credentials: read.fields,
        nowMs,
        fetchImpl: deps.fetch
      })
      if (failure !== null) {
        await writeHealth(record.connectionId, (previous) => Object.freeze({
          ...(previous ?? emptyConnectionHealth(record.exchangeId, definition.permissionChecks.map((check) => check.id))),
          lastError: Object.freeze({ code: failure as ReasonCode, at: checkedAt })
        }))
        return { ok: false, errorCode: failure }
      }
      await writeHealth(record.connectionId, (previous) => Object.freeze({
        ...(previous ?? emptyConnectionHealth(record.exchangeId, definition.permissionChecks.map((check) => check.id))),
        lastSnapshotAt: checkedAt,
        lastError: null
      }))
      log('info', 'retrospect.snapshot.read-check-passed', { connectionId: record.connectionId, exchangeId: record.exchangeId })
      return stateResult()
    }),

    resyncTrades: (input) => serial(async () => {
      const document = await connectionStore.read()
      const record = findRecord(document, input.connectionId)
      if (record === undefined) return { ok: false, errorCode: 'connection-not-found' as const }
      const resolved = resolveWriteTarget(catalog, record.exchangeId)
      if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode }
      if (!record.enabled) return { ok: false, errorCode: 'not-enabled' as const }
      if (!record.tradeSyncEnabled) return { ok: false, errorCode: 'not-enabled' as const }
      const definition = resolved.entry.definition
      const read = await credentialStore.readFields(record.connectionId, definition)
      if (!read.ok) {
        return read.missingFields === undefined
          ? { ok: false, errorCode: read.errorCode }
          : { ok: false, errorCode: read.errorCode, missingFields: read.missingFields }
      }
      const checkedAt = now()
      const nowMs = Number.isFinite(Date.parse(checkedAt)) ? Date.parse(checkedAt) : Date.now()
      const failure = await runReadOnlyEndpoints({
        definition,
        endpoints: [...definition.sync.endpoints.fills, ...definition.sync.endpoints.income],
        credentials: read.fields,
        nowMs,
        fetchImpl: deps.fetch
      })
      if (failure !== null) {
        await writeHealth(record.connectionId, (previous) => Object.freeze({
          ...(previous ?? emptyConnectionHealth(record.exchangeId, definition.permissionChecks.map((check) => check.id))),
          lastError: Object.freeze({ code: failure as ReasonCode, at: checkedAt })
        }))
        return { ok: false, errorCode: failure }
      }
      await writeHealth(record.connectionId, (previous) => Object.freeze({
        ...(previous ?? emptyConnectionHealth(record.exchangeId, definition.permissionChecks.map((check) => check.id))),
        lastResyncAt: checkedAt,
        lastError: null
      }))
      log('info', 'retrospect.trades.read-check-passed', { connectionId: record.connectionId, exchangeId: record.exchangeId })
      return stateResult()
    }),

    clearCredentials: (input) => serial(async () => {
      const document = await connectionStore.read()
      const record = findRecord(document, input.connectionId)
      if (record === undefined) return { ok: false, errorCode: 'connection-not-found' as const }
      const resolved = resolveWriteTarget(catalog, record.exchangeId)
      if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode }
      const definition = resolved.entry.definition
      const cleared = await credentialStore.clearFields(record.connectionId, definition)
      if (!cleared.ok) return { ok: false, errorCode: cleared.errorCode }
      pendingTests.delete(record.connectionId)
      const updated: ConnectionRecord = Object.freeze({
        ...record,
        enabled: false,
        tradeSyncEnabled: false,
        updatedAt: now()
      })
      const connections = document.connections.map((connection) =>
        connection.connectionId === record.connectionId ? updated : connection)
      await connectionStore.write({ ...document, connections: Object.freeze(connections) })
      const empty = emptyConnectionHealth(record.exchangeId, definition.permissionChecks.map((check) => check.id))
      const healthDocument = await healthStore.read()
      const nextHealth: Record<string, ConnectionHealthRecord> = { ...healthDocument.connections, [record.connectionId]: empty }
      await healthStore.write({ schemaVersion: 1, connections: Object.freeze(nextHealth) })
      log('info', 'retrospect.connection.credentials-cleared', { connectionId: record.connectionId, exchangeId: record.exchangeId })
      return stateResult()
    })
  }
}
