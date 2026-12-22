import type { IntelligenceSourceDefinition, IntelligenceSourceProfile } from '../schema/intelligenceSource'
import type {
  SafeIntelligenceSourceDetailView, SafeIntelligenceSourceDefinition
} from '../schema/intelligenceSourcesContracts'
import { sanitizeSafeView } from '../schema/intelligenceSourcesContracts'
import type { SourceWriteFailureViewLike } from './intelligenceSourcesTypes'
import type { PanelId } from './providerRegistryTypes'
import type { SourceCatalogReader, SourceItemReader } from './sourceRegistryPorts'
import { isExactProfile } from './sourceProfileGuards'
import type { SourceProfileStore } from './sourceProfileStore'
import type { SourceConfigFact, SourceHealthFact } from './sourceProjection'
import { sourceConfigSurface } from './sourceProjection'
import { readHealth, type SourceHealthReaderDeps, type SourceHealthView } from './sourceHealthReader'
import { resolveSafeDashboardSourceScheduleRule } from './sourceRuntimeConfig'
import { intelligenceWorkerId } from './sourceRuntimeOrchestrator'
import { requireSourceServiceDefaults, sourceServices } from './sourceServices'
import { sourceSupportsCredentials } from '../schema/intelligenceSource'
import type { ManagedWorkerRuntime } from '@platform/jobs'

/** 把四态摊成投影要的两张表：失败一张、`never-written`/`unreadable` 一张（后者互斥）。 */
export function writeFailureStateMap(view: SourceWriteFailureViewLike): Readonly<Record<string, 'never-written' | 'unreadable'>> {
  const states: Record<string, 'never-written' | 'unreadable'> = {}
  for (const sourceId of Object.keys(view.unreadable)) states[sourceId] = 'unreadable'
  for (const sourceId of Object.keys(view.neverWritten)) {
    if (states[sourceId] === undefined) states[sourceId] = 'never-written'
  }
  return states
}

export function safeScheduleRuleInput(sourceId: string, profile: unknown): { sourceId: string; collectionPreset: unknown } | undefined {
  try {
    if (!isExactProfile(profile)) return undefined
    const profileSourceId = Object.getOwnPropertyDescriptor(profile, 'sourceId')?.value
    const collectionPreset = Object.getOwnPropertyDescriptor(profile, 'collectionPreset')?.value
    return profileSourceId === sourceId ? { sourceId, collectionPreset } : undefined
  } catch {
    return undefined
  }
}

export function toSafeDefinition(definition: IntelligenceSourceDefinition): SafeIntelligenceSourceDefinition {
  const { requestGovernance: _requestGovernance, ...safeDefinition } = definition
  return safeDefinition
}

export function requireSourceDefinition(catalog: SourceCatalogReader, sourceId: string): IntelligenceSourceDefinition {
  const definition = catalog.get(sourceId)
  if (!definition) throw new Error(`Unknown intelligence source "${sourceId}".`)
  return definition
}

export type SourceConfigSurfaceReaderDeps = Readonly<{
  profileStore: SourceProfileStore
  catalog: SourceCatalogReader
  sourceItems: SourceItemReader
  healthDeps: SourceHealthReaderDeps
  readStandardWriteFailures?: () => SourceWriteFailureViewLike | undefined
  jobRegistration: () => Record<string, boolean>
  credentialStatusOf: (
    sourceId: string,
    credentialRef?: string
  ) => Promise<Readonly<{ hasCredential: boolean; maskedPreview?: string; lastValidatedAt?: string }>>
}>

export async function readSourceConfigSurface(
  deps: SourceConfigSurfaceReaderDeps,
  filter: { panelId?: PanelId; sourceId?: string } = {}
) {
  const registrySources = deps.sourceItems.all().filter((source) => source.visibility !== 'hidden')
  const catalogDefinitions = deps.catalog.list().filter((definition) => definition.visibility !== 'hidden')
  const catalogById = new Map(catalogDefinitions.map((definition) => [definition.sourceId, definition]))

  const profileById: Record<string, IntelligenceSourceProfile> = {}
  for (const source of registrySources) {
    const stored = await deps.profileStore.getProfile(source.sourceId)
    if (stored !== undefined) {
      profileById[source.sourceId] = stored
      continue
    }
    if (catalogById.has(source.sourceId)) {
      profileById[source.sourceId] = await deps.profileStore.resolveProfile(source.sourceId)
    }
  }

  const healthViewById: Record<string, SourceHealthView> = {}
  const healthById: Record<string, Readonly<{ runtimeStatus: 'healthy' | 'degraded' | 'failed' | 'paused'; consecutiveFailures: number }>> = {}
  const staleById: Record<string, Readonly<{
    staleReasons?: SourceHealthView['staleReasons']
    staleMeasurements?: SourceHealthView['staleMeasurements']
  }>> = {}
  const credentialStatusById: Record<string, Readonly<{ hasCredential: boolean; maskedPreview?: string; lastValidatedAt?: string }>> = {}
  for (const definition of catalogDefinitions) {
    const profile = profileById[definition.sourceId]
    if (profile === undefined) continue
    const health = await readHealth(deps.healthDeps, definition.sourceId, profile)
    healthViewById[definition.sourceId] = health
    healthById[definition.sourceId] = {
      runtimeStatus: health.runtimeStatus,
      consecutiveFailures: health.consecutiveFailures
    }
    const stale = {
      ...(health.staleReasons === undefined ? {} : { staleReasons: health.staleReasons }),
      ...(health.staleMeasurements === undefined ? {} : { staleMeasurements: health.staleMeasurements })
    }
    if (Object.keys(stale).length > 0) staleById[definition.sourceId] = stale
    if (sourceSupportsCredentials(definition.authMode)) {
      credentialStatusById[definition.sourceId] = await deps.credentialStatusOf(definition.sourceId, profile.credentialRef)
    }
  }
  const writeFailureView = deps.readStandardWriteFailures === undefined
    ? undefined
    : (() => { try { return deps.readStandardWriteFailures() } catch { return undefined } })()
  return {
    rawDefinitions: catalogDefinitions,
    profileById,
    healthViewById,
    surface: sourceConfigSurface({
      definitions: registrySources,
      profileById,
      healthById,
      ...(writeFailureView === undefined ? {}
        : { writeFailureById: writeFailureView.failures, writeFailureStateById: writeFailureStateMap(writeFailureView) }),
      jobRegisteredById: deps.jobRegistration(),
      credentialStatusById,
      staleById,
      ...(filter.panelId === undefined ? {} : { panelId: filter.panelId }),
      ...(filter.sourceId === undefined ? {} : { sourceId: filter.sourceId })
    })
  }
}

export function buildSourceDetailView(input: Readonly<{
  fact: SourceConfigFact
  health: SourceHealthView
  catalog: SourceCatalogReader
  workerRuntime?: ManagedWorkerRuntime
  requestBudgetFor: (policy: import('../schema/intelligenceSource').SourceRequestGovernancePolicy | undefined) =>
    Readonly<{ maxRequests: number; windowSeconds: number }> | undefined
}>): SafeIntelligenceSourceDetailView {
  const definition = requireSourceDefinition(input.catalog, input.fact.sourceId)
  const runtimeConfig = sourceServices.resolveRuntimeConfig({
    definition,
    profile: input.fact.profile,
    hasCredential: Boolean(input.fact.profile.credentialRef)
  })
  const worker = input.workerRuntime?.getWorker(intelligenceWorkerId(input.fact.sourceId))
  const scheduleInput = safeScheduleRuleInput(input.fact.sourceId, input.fact.profile)
  const scheduleRule = scheduleInput ? resolveSafeDashboardSourceScheduleRule(scheduleInput) : undefined
  const requestBudget = input.requestBudgetFor(definition.requestGovernance)
  return sanitizeSafeView({
    definition: toSafeDefinition(definition),
    profile: input.fact.profile,
    runtimeConfig,
    ...(scheduleRule ? { scheduleRule } : {}),
    ...(requestBudget ? { requestBudget } : {}),
    health: { ...input.health, workerStatus: worker?.status },
    credentialStatus: input.fact.credentialStatus
  })
}

export async function readHealthFacts(input: Readonly<{
  catalog: SourceCatalogReader
  readHealthOf: (sourceId: string) => Promise<SourceHealthView>
}>): Promise<Record<string, SourceHealthFact>> {
  const definitions = input.catalog.list()
    .filter((definition) => definition.visibility !== 'hidden')
    .map(toSafeDefinition)
  const facts = await Promise.all(definitions.map(async (definition) => {
    const health = await input.readHealthOf(definition.sourceId)
    return [definition.sourceId, { runtimeStatus: health.runtimeStatus, consecutiveFailures: health.consecutiveFailures }] as const
  }))
  return Object.fromEntries(facts)
}

export function createDefaultProfileForDefinition(sourceId: string) {
  const definition = requireSourceServiceDefaults().catalog.get(sourceId)
  if (!definition) throw new Error(`Unknown intelligence source "${sourceId}".`)
  return sourceServices.createDefaultSourceProfile(definition)
}
