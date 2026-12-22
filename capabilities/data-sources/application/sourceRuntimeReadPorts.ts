import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'

import type { IntelligencePipeline } from './intelligencePipeline'
import type { IntelligenceSourcesService } from './intelligenceSourcesService'
import type { IntelligenceTranslationService } from './intelligenceTranslationService'
import type { RawRecordStore } from './rawRecordStore'
import type { SourceProfileStore } from './sourceProfileStore'
import type { IntelligenceSourcesIpcService } from '../ipc/registerIntelligenceSourcesIpc'
import type { IntelligenceTranslationIpcService } from '../ipc/registerIntelligenceTranslationIpc'

type ReadPortLookup = CapabilityRuntimePorts['readPorts']
export type SourceRuntimeReadPortLookup = () => ReadPortLookup | undefined

export type IntelligenceSourceRuntimeReadPort = Readonly<{
  pipeline?: IntelligencePipeline
  rawRecordStore?: RawRecordStore
  sourceProfileStore?: SourceProfileStore
  sourcesService?: IntelligenceSourcesService
  translationService?: IntelligenceTranslationService
  retryItemAssessment?: (input: Readonly<{ itemId: string }>) => Promise<Readonly<Record<string, unknown>>>
  onSourceEnabledChanged?: (sourceId: string) => void | Promise<void>
}>

type EventWatchSourceWatchReadPort = Readonly<{
  sourceWatch?: Readonly<{
    refreshSourceToggles?: () => void
    onSourceEnabledChanged?: (sourceId: string) => void
    syncCalendarSchedules?: () => Promise<void>
  }>
}>

type MacroResearchSourceWatchReadPort = Readonly<{
  sourceWatch?: Readonly<{
    onSourceEnabledChanged?: (sourceId: string) => void | Promise<void>
    syncPolicyPathSchedules?: () => Promise<void>
  }>
}>

type AgentRolesReadPort = Readonly<{
  roles?: readonly Readonly<{ agentId?: string; zh?: string; en?: string }>[]
}>

export type DataSourcesSourceRefreshReadPort = Readonly<{
  capitalConditions?: Readonly<{
    refresh: () => Promise<unknown>
    describeRefresh?: (refreshed: unknown) => Readonly<{ level: 'info' | 'warn'; message: string }>
  }>
  etfFlowHistory?: Readonly<{ refresh: () => Promise<Readonly<{ state: string; reason?: string }>> }>
}>

export type DataSourcesDerivativesRefreshReadPort = Readonly<{
  fundingRateHistory?: Readonly<{ refresh: () => Promise<unknown> }>
  openInterest?: Readonly<{
    refresh: (input?: Readonly<{ log?: (entry: Readonly<{ level: 'warn'; message: string }>) => void | Promise<void> }>) => Promise<unknown>
  }>
}>

function readIntelligence(lookup: SourceRuntimeReadPortLookup): IntelligenceSourceRuntimeReadPort | undefined {
  return lookup()?.get<IntelligenceSourceRuntimeReadPort>('intelligence')
}

function deferredProxy<T extends object>(resolve: () => T | undefined, unavailable: string): T {
  return new Proxy({} as T, {
    get(_target, property) {
      const target = resolve()
      if (target === undefined) throw new Error(unavailable)
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
}

export function deferredIntelligencePipeline(lookup: SourceRuntimeReadPortLookup): IntelligencePipeline {
  return deferredProxy(() => readIntelligence(lookup)?.pipeline, 'data-sources:intelligence-pipeline-unavailable')
}

export function deferredRawRecordStore(lookup: SourceRuntimeReadPortLookup): RawRecordStore {
  return deferredProxy(() => readIntelligence(lookup)?.rawRecordStore, 'data-sources:raw-record-store-unavailable')
}

export function deferredTranslationService(lookup: SourceRuntimeReadPortLookup): IntelligenceTranslationService {
  return deferredProxy(() => readIntelligence(lookup)?.translationService, 'data-sources:translation-service-unavailable')
}

export function retryItemAssessmentReader(
  lookup: SourceRuntimeReadPortLookup
): (input: Readonly<{ itemId: string }>) => Promise<Readonly<Record<string, unknown>>> {
  return async (input) => {
    const read = readIntelligence(lookup)?.retryItemAssessment
    if (read === undefined) throw new Error('data-sources:retry-item-assessment-unavailable')
    return read(input)
  }
}

export type SourceRuntimeToggleHooks = Readonly<{
  onSourceEnabledChanged: (sourceId: string) => void | Promise<void>
  onCalendarEnabledChanged: () => void | Promise<void>
}>

export function notifyProfilesChanged(lookup: SourceRuntimeReadPortLookup): Promise<void> {
  const ports = lookup()
  const eventWatch = ports?.get<EventWatchSourceWatchReadPort>('event-watch')?.sourceWatch
  const macroResearch = ports?.get<MacroResearchSourceWatchReadPort>('macro-research')?.sourceWatch
  return (async () => {
    eventWatch?.refreshSourceToggles?.()
    await eventWatch?.syncCalendarSchedules?.()
    await macroResearch?.syncPolicyPathSchedules?.()
  })()
}

export function notifyCalendarEnabledChanged(lookup: SourceRuntimeReadPortLookup): Promise<void> {
  const eventWatch = lookup()?.get<EventWatchSourceWatchReadPort>('event-watch')?.sourceWatch
  return eventWatch?.syncCalendarSchedules?.() ?? Promise.resolve()
}

export async function notifySourceEnabledChanged(
  lookup: SourceRuntimeReadPortLookup,
  sourceId: string
): Promise<void> {
  const ports = lookup()
  ports?.get<EventWatchSourceWatchReadPort>('event-watch')?.sourceWatch?.onSourceEnabledChanged?.(sourceId)
  await ports?.get<MacroResearchSourceWatchReadPort>('macro-research')?.sourceWatch?.onSourceEnabledChanged?.(sourceId)
  await readIntelligence(lookup)?.onSourceEnabledChanged?.(sourceId)
}

export function createDeferredSourcesService(
  lookup: SourceRuntimeReadPortLookup,
  hooks: SourceRuntimeToggleHooks
): IntelligenceSourcesIpcService {
  const resolve = (): IntelligenceSourcesService | undefined => readIntelligence(lookup)?.sourcesService
  return new Proxy({} as IntelligenceSourcesIpcService, {
    get(_target, property) {
      if (property === 'saveProfile') {
        return async (input: Parameters<IntelligenceSourcesIpcService['saveProfile']>[0]) => {
          const service = resolve()
          if (service === undefined) throw new Error('data-sources:sources-service-unavailable')
          const result = await service.saveProfile(input)
          await hooks.onSourceEnabledChanged(input.sourceId)
          return result
        }
      }
      if (property === 'setEnabled') {
        return async (input: Parameters<IntelligenceSourcesIpcService['setEnabled']>[0]) => {
          const service = resolve()
          if (service === undefined) throw new Error('data-sources:sources-service-unavailable')
          const result = await service.setEnabled(input)
          if (result.state === 'saved') await hooks.onSourceEnabledChanged(input.sourceId)
          return result
        }
      }
      if (property === 'setCalendarEnabled') {
        return async (input: Parameters<IntelligenceSourcesIpcService['setCalendarEnabled']>[0]) => {
          const service = resolve()
          if (service === undefined) throw new Error('data-sources:sources-service-unavailable')
          const result = await service.setCalendarEnabled(input)
          if (result.ok) await hooks.onCalendarEnabledChanged()
          return result
        }
      }
      return (...args: unknown[]) => {
        const service = resolve()
        if (service === undefined) throw new Error('data-sources:sources-service-unavailable')
        const value = Reflect.get(service, property, service)
        if (typeof value !== 'function') return value
        return value.apply(service, args)
      }
    }
  })
}

export function createDeferredTranslationService(lookup: SourceRuntimeReadPortLookup): IntelligenceTranslationIpcService {
  return deferredProxy(
    () => readIntelligence(lookup)?.translationService as IntelligenceTranslationIpcService | undefined,
    'data-sources:translation-service-unavailable'
  )
}

export function readAgentRoleName(
  lookup: SourceRuntimeReadPortLookup,
  actorKey: string,
  language: 'zh-CN' | 'en-US'
): string | undefined {
  const roles = lookup()?.get<AgentRolesReadPort>('platform.agentRoles')?.roles
  const role = roles?.find((candidate) => candidate.agentId === actorKey)
  return role === undefined ? undefined : language === 'en-US' ? role.en : role.zh
}

type FundsLedgerReadPortWithRefresh = Readonly<{
  sourceRefresh?: DataSourcesSourceRefreshReadPort
}>

type DerivativesReadPortWithRefresh = Readonly<{
  sourceRefresh?: DataSourcesDerivativesRefreshReadPort
}>

export function fundsLedgerSourceRefresh(lookup: SourceRuntimeReadPortLookup): DataSourcesSourceRefreshReadPort | undefined {
  return lookup()?.get<FundsLedgerReadPortWithRefresh>('funds-ledger')?.sourceRefresh
}

export function derivativesSourceRefresh(lookup: SourceRuntimeReadPortLookup): DataSourcesDerivativesRefreshReadPort | undefined {
  return lookup()?.get<DerivativesReadPortWithRefresh>('derivatives')?.sourceRefresh
}
