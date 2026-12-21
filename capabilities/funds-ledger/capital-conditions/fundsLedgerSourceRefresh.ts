import { join } from 'node:path'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import { allSources } from '@capabilities/data-sources/browser'
import {
  createSourceRequestGovernanceQueue,
  projectJobRegistration,
  zeroXRouterSourcePolicy,
  type DataSourcesReadPorts
} from '@capabilities/data-sources'

import { createEtfCurrentStateRefreshService, type EtfSourceResolution } from '../etf/etfCurrentStateRefreshService'
import { createCryptoEtfFlowClient } from '../etf/cryptoEtfFlowClient'
import { createZeroXRouterEtfFlowHistoryClient } from '../etf/zeroXRouterEtfFlowHistoryClient'
import { etfMergePrecedence, readMergedEtfRows, tagEtfSourceRows } from '../etf/etfSourceMerge'
import type { EtfFlowHistoryRow } from '../etf/etfFlowHistoryParser'
import { createEtfCurrentStateSqliteStorage, createEtfCurrentStateStore } from '../store/etfCurrentStateStore'
import { createCapitalConditionsRefreshService } from './capitalConditionsRefreshService'
import { createCapitalConditionsHttpClient } from './capitalConditionsHttpClient'
import {
  createCapitalConditionsCurrentStateStore,
  createCapitalConditionsStateJsonStorage
} from './stablecoinCapitalCurrentStateStore'
import { notifyStablecoinCapitalUpdate } from './stablecoinCapitalUpdateNotifier'
import { readStablecoinRefreshState, stablecoinRefreshLogMessage } from './stablecoinRefreshLog'
import { etfFlowAnomalyHandoff } from '../signals/etfFlowAnomalyHandoff'
import { notifyEtfCapitalFlowUpdates } from '../signals/capitalFlowUpdateNotifier'

export type FundsLedgerSourceRefreshPort = Readonly<{
  capitalConditions?: Readonly<{
    refresh: () => Promise<unknown>
    describeRefresh: (refreshed: unknown) => Readonly<{ level: 'info' | 'warn'; message: string }>
  }>
  etfFlowHistory?: Readonly<{ refresh: () => Promise<Readonly<{ state: string; reason?: string }>> }>
}>

export type FundsLedgerSourceRefreshPorts = Readonly<{
  dataDir: CapabilityRuntimePorts['dataDir']
  platformFetch: CapabilityRuntimePorts['platformFetch']
  jobRuntime: CapabilityRuntimePorts['jobRuntime']
  readPorts: CapabilityRuntimePorts['readPorts']
  notifications?: CapabilityRuntimePorts['notifications']
  getTimeZone?: CapabilityRuntimePorts['getTimeZone']
  log?: CapabilityRuntimePorts['log']
}>

export function createFundsLedgerSourceRefresh(ports: FundsLedgerSourceRefreshPorts): FundsLedgerSourceRefreshPort {
  const dataDir = ports.dataDir
  const platformFetch = ports.platformFetch
  const timeZone = () => ports.getTimeZone?.() ?? 'UTC'
  const submit = ports.notifications?.submit
  const fallbackQueue = createSourceRequestGovernanceQueue({ now: () => Date.now() })
  const dataSources = (): Partial<DataSourcesReadPorts> | undefined => {
    try {
      const port = ports.readPorts.get<DataSourcesReadPorts>('data-sources')
      if (port === undefined) return undefined
      return {
        crossAssetProfiles: port.crossAssetProfiles,
        sourceCredentials: port.sourceCredentials,
        requestGovernanceQueue: port.requestGovernanceQueue
      }
    } catch {
      return undefined
    }
  }
  const resolveProfile = async (sourceId: string) => {
    const store = dataSources()?.crossAssetProfiles
    if (store === undefined) throw new Error('funds-ledger:source-profile-store-unavailable')
    return store.resolveProfile(sourceId)
  }
  const credential = async (sourceId: string) => {
    const profile = await resolveProfile(sourceId)
    if (profile.credentialRef === undefined) return null
    return dataSources()?.sourceCredentials?.getByRef(profile.credentialRef) ?? null
  }
  const etfApiKey = async (sourceId: string): Promise<string | undefined> => {
    const record = await credential(sourceId)
    return record?.apiKey
  }
  const requestGovernanceQueue = () => dataSources()?.requestGovernanceQueue ?? fallbackQueue
  const etfCurrentStateStore = createEtfCurrentStateStore({
    storage: createEtfCurrentStateSqliteStorage(join(dataDir, 'etf-current-state.sqlite'))
  })
  const capitalConditionsStore = createCapitalConditionsCurrentStateStore({
    storage: createCapitalConditionsStateJsonStorage(join(dataDir, 'capital-conditions-state.json')),
    ...(ports.log === undefined ? {} : { log: ports.log })
  })
  const resolveEtfFactSource = async (): Promise<EtfSourceResolution> => {
    const scheduled = new Set(ports.jobRuntime.listSchedules().map(definition => definition.id))
    const registration = projectJobRegistration(allSources(), scheduled)
    const declared = allSources().filter(source => source.provides?.includes('etf-net-flow') === true)
    const candidates = []
    for (const source of declared) {
      const profile = await resolveProfile(source.sourceId)
      candidates.push({
        sourceId: source.sourceId,
        provides: source.provides ?? [],
        enabled: profile.enabled,
        jobRegistered: registration[source.sourceId] === true,
        readiness: source.readiness
      })
    }
    const byId = new Map(candidates.map(candidate => [candidate.sourceId, candidate]))
    for (const sourceId of etfMergePrecedence) {
      const candidate = byId.get(sourceId)
      if (candidate && candidate.enabled && candidate.jobRegistered && candidate.readiness === 'live') {
        return Object.freeze({ kind: 'resolved' as const, sourceId })
      }
    }
    return Object.freeze({ kind: 'none' as const })
  }
  const cryptoEtfFlowClient = createCryptoEtfFlowClient({ platformFetch })
  const zeroXRouterEtfFlowClient = createZeroXRouterEtfFlowHistoryClient({ requestGovernanceQueue: requestGovernanceQueue() })
  const etfCurrentStateRefresh = createEtfCurrentStateRefreshService({
    resolveFactSource: resolveEtfFactSource,
    isEnabled: async sourceId => (await resolveProfile(sourceId)).enabled,
    hasCredential: async sourceId => Boolean(await etfApiKey(sourceId)),
    requestWindow: async () => {
      const toRows = (
        days: readonly Readonly<{ tradingDate: string; netFlowUsd: number }>[],
        id: string
      ): readonly EtfFlowHistoryRow[] | undefined =>
        tagEtfSourceRows(days.map(day => ({
          date: Date.parse(`${day.tradingDate}T00:00:00.000Z`),
          changeUsd: day.netFlowUsd
        })), id)
      const read = async (
        id: string | undefined
      ): Promise<Readonly<{ btc?: readonly EtfFlowHistoryRow[]; eth?: readonly EtfFlowHistoryRow[] }>> => {
        if (id === undefined) return Object.freeze({})
        const profile = await resolveProfile(id)
        const apiKey = profile.enabled ? await etfApiKey(id) : undefined
        if (!apiKey) return Object.freeze({})
        if (id === zeroXRouterSourcePolicy.sourceId) {
          const zero = await zeroXRouterEtfFlowClient.requestWindow(apiKey, diagnostic => {
            console.log(JSON.stringify({ marker: 'MI_ETF_STANDBY_DIAGNOSTIC', sourceId: id, ...diagnostic }))
          })
          if (zero.state === 'unavailable') return Object.freeze({})
          const btc = zero.btc ? tagEtfSourceRows(zero.btc, id) : undefined
          const eth = zero.eth ? tagEtfSourceRows(zero.eth, id) : undefined
          return Object.freeze({ ...(btc ? { btc } : {}), ...(eth ? { eth } : {}) })
        }
        const result = await cryptoEtfFlowClient.readSettledWindow(apiKey)
        if (result.state === 'available') {
          const btc = toRows(result.btc.days, id)
          const eth = toRows(result.eth.days, id)
          if (!btc || !eth) return Object.freeze({})
          return Object.freeze({ btc, eth })
        }
        if (result.state === 'partial') {
          return Object.freeze({
            ...(result.btc?.state === 'available' ? { btc: toRows(result.btc.days, id) } : {}),
            ...(result.eth?.state === 'available' ? { eth: toRows(result.eth.days, id) } : {})
          })
        }
        return Object.freeze({})
      }
      return readMergedEtfRows({
        read,
        onMerged: info => { console.log(JSON.stringify({ marker: 'MI_ETF_MERGE', ...info })) }
      })
    },
    store: etfCurrentStateStore,
    now: () => new Date().toISOString(),
    ...etfFlowAnomalyHandoff(submit),
    handOffUpdates: async updates => { await notifyEtfCapitalFlowUpdates(submit, updates, timeZone()) }
  })
  const capitalConditionsRefresh = createCapitalConditionsRefreshService({
    isEnabled: async () => (await resolveProfile('defillama-stablecoins')).enabled,
    http: createCapitalConditionsHttpClient({ platformFetch }),
    store: capitalConditionsStore,
    now: () => new Date().toISOString()
  })
  const capitalConditionsRefreshWithNotice = {
    probe: () => capitalConditionsRefresh.probe(),
    refresh: async () => {
      const before = await capitalConditionsStore.read().catch(() => null)
      const result = await capitalConditionsRefresh.refresh()
      if (result.state === 'updated' && before?.snapshot) {
        const after = await capitalConditionsStore.read().catch(() => null)
        const snapshot = after?.snapshot
        if (snapshot && snapshot.change1dUsd !== undefined) {
          await notifyStablecoinCapitalUpdate(submit, {
            totalSupplyUsd: snapshot.coreCurrentUsd,
            change1dUsd: snapshot.change1dUsd
          }, snapshot.verifiedAt, timeZone())
        }
      }
      return result
    }
  }
  return {
    capitalConditions: {
      refresh: () => capitalConditionsRefreshWithNotice.refresh(),
      describeRefresh: refreshed => ({
        level: readStablecoinRefreshState(refreshed) === 'unavailable' ? 'warn' : 'info',
        message: stablecoinRefreshLogMessage(refreshed)
      })
    },
    etfFlowHistory: { refresh: () => etfCurrentStateRefresh.refresh() }
  }
}
