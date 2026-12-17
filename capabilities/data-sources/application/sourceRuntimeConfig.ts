import type { IntelligenceCollectionPreset, IntelligenceRuntimeValidationIssue, IntelligenceSourceAdapterType, IntelligenceSourceConfig, IntelligenceSourceDefinition, IntelligenceSourceProfile } from '../schema/intelligenceSource'
import { sourceRequiresCredential } from '../schema/intelligenceSource'
import { sourceItemReaderFromRegistries, type SourceItemReader } from './sourceRegistryPorts'
import { isMacroSourceId } from './macroSourceCatalogMetadata'
import { isDefillamaStablecoinRetiredPath } from './sourceCatalog'
import { cryptoEtfRefreshSchedulePolicy } from './cryptoEtfRefreshSchedule'
import { isZeroXRouterSource } from './zeroXRouterSourcePolicy'
import type { SafeSourceScheduleRule } from '../schema/intelligenceSourcesContracts'
import { dashboardSourceSurfacePolicy } from '../schema/intelligenceSourcesContracts'

export type ResolveRuntimeConfigInput = {
  definition: IntelligenceSourceDefinition
  profile?: IntelligenceSourceProfile
  hasCredential?: boolean
}

const POLLING_INTERVAL_SEC: Record<
  IntelligenceSourceAdapterType,
  Record<IntelligenceCollectionPreset, number | undefined>
> = {
  'html-page-poller': { manual: undefined, balanced: 30 * 60, frequent: 10 * 60 },
  'rss-poller': { manual: undefined, balanced: 15 * 60, frequent: 5 * 60 },
  'rest-api-poller': { manual: undefined, balanced: 10 * 60, frequent: 3 * 60 },
  'statuspage-poller': { manual: undefined, balanced: 2 * 60, frequent: 60 },
  'websocket-stream-consumer': { manual: undefined, balanced: undefined, frequent: undefined }
}

export const dashboardSourceSchedulePolicy = {
  sourceIds: dashboardSourceSurfacePolicy.scheduleProjectionSourceIds,
  adapterType: 'rest-api-poller',
  anchor: 'last-complete' as const,
  initialRunOnEnable: true as const
} as const

const MACRO_POLLING_INTERVAL_SEC: Record<IntelligenceCollectionPreset, number | undefined> = {
  manual: undefined,
  balanced: 6 * 60 * 60,
  frequent: 2 * 60 * 60
}

/**
 * 默认启用 = 免钥匙 **且** 已就绪（live）**且** 不是「维护备用」（今天没有读者可见产出）。
 *
 * 用户 2026-11-12 分两句话定的口径：先说「除了要 API Key 的、还没接的，其余默认开」，
 * 看到「系统与状态」那一组（Coinbase / Kraken / Solana / GitHub）、以太坊基金会、CFTC 之后补了
 * 「这几个还没用上的，默认不启动」。判据不另造清单：`purposes` 为空且 `maintenanceOnly` 的源，
 * 注册表已经声明了它们今天没有任何读者可见产出；只供 AI 分析用的源（`binance-spot-market`、
 * `coingecko-market`、`defillama-tvl`）有 `purposes`，仍然默认开。
 *
 * 2026-11-11 那版要求「还要被看板模块用到」，会把上面这类分析用源也关掉（读者反馈「数据未被启用」）；
 * 现在这条只排除真正没产出的源。源清单仍只来自注册表，没有 id 白名单。
 */
export function isDefaultEnabledDefinition(
  definition: IntelligenceSourceDefinition,
  sourceItems: SourceItemReader = sourceItemReaderFromRegistries()
): boolean {
  /* 显式声明优先：密钥已在库里、数据已回填的源不能因为「需要密钥」就被默认关掉（会突然停采）。 */
  if (definition.defaultEnabled === true) return true
  if (sourceRequiresCredential(definition.authMode)) return false
  if ((definition.readiness ?? 'live') !== 'live') return false
  // `maintenanceOnly` 只声明在 `providerRegistry`（catalog 没有这个字段），按 id 反查一次。
  return sourceItems.get(definition.sourceId)?.maintenanceOnly !== true
}

export function createDefaultSourceProfile(
  definition: IntelligenceSourceDefinition,
  now = new Date().toISOString(),
  sourceItems: SourceItemReader = sourceItemReaderFromRegistries()
): IntelligenceSourceProfile {
  return {
    profileId: `${definition.sourceId}-profile`,
    sourceId: definition.sourceId,
    // 默认值**只在这里定一次**：免钥匙 + 已就绪的源首次运行即启用；需要 API Key 的、
    // 还没接入的源默认关着。读者显式存过的 profile 一律以存量为准。
    enabled: isDefaultEnabledDefinition(definition, sourceItems),
    collectionPreset: definition.defaultCollectionPreset,
    scopePolicy: definition.defaultScopePolicy,
    rawArchiveEnabled: true,
    retentionMode: definition.defaultRetentionMode,
    autoReplayAfterParserUpgrade: true,
    updatedAt: now
  }
}

export function isPlannedIntelligenceSource(definition: IntelligenceSourceDefinition): boolean {
  return definition.readiness === 'planned'
}

export function isFixtureReadyIntelligenceSource(definition: IntelligenceSourceDefinition): boolean {
  return definition.readiness === 'fixture-ready'
}

export function blocksProductionCollection(definition: IntelligenceSourceDefinition): boolean {
  return isPlannedIntelligenceSource(definition) || isFixtureReadyIntelligenceSource(definition)
}

/**
 * True when a product job or runtime collects this source instead of the generic adapter runtime.
 *
 * Such a source may keep the reader's enable preference on its profile even while it is `planned`
 * (the dedicated runtime reads `resolveProfile(sourceId).enabled`), but `resolveRuntimeConfig` still
 * forces `enabled: false`, so the generic runtime never schedules an adapter it does not have.
 */
export function hasProductOwnedCollection(definition: IntelligenceSourceDefinition): boolean {
  return definition.collectionOwner === 'product'
}

/**
 * 通用运行时**采不采**这个源：`collection: 'none'` 的语义就是「不是通用适配器采」，与
 * `readiness` 无关——`twelve-data-market` / `policy-path-market` 这类源改成 live 之后由产品侧供数，
 * 通用运行时仍不该排期。
 *
 * 只看注册表的 `collection`，不按 `collectionOwner: 'product'` 一刀切：0xRouter 的 ETF 现况是
 * 产品自有刷新，但它走的是**受治理的采集任务**（`etfFlowHistory.refresh`），仍需要通用运行时给它
 * 排期与 reconcile；按 owner 一刀切会把那条真链路停掉（启动恢复用例抓到的）。
 */
export function genericRuntimeCollects(
  definition: IntelligenceSourceDefinition,
  sourceItems: SourceItemReader = sourceItemReaderFromRegistries()
): boolean {
  return sourceItems.get(definition.sourceId)?.collection !== 'none'
}

export function resolveRuntimeConfig(
  input: ResolveRuntimeConfigInput,
  sourceItems: SourceItemReader = sourceItemReaderFromRegistries()
): IntelligenceSourceConfig {
  const profile = input.profile ?? createDefaultSourceProfile(input.definition, undefined, sourceItems)
  const hasCredential = input.hasCredential ?? Boolean(profile.credentialRef)
  /* Both ids, while the switch is in flight: the old schedule must not drift to the preset interval
     in the intermediate state. The old branch goes away with its collection flag. */
  const usesFixedEtfRefreshSchedule = (input.definition.sourceId === cryptoEtfRefreshSchedulePolicy.sourceId
    || isZeroXRouterSource(input.definition.sourceId)) && profile.enabled && hasCredential
  const collectionPreset = usesFixedEtfRefreshSchedule
    ? cryptoEtfRefreshSchedulePolicy.collectionPreset
    : profile.collectionPreset ?? input.definition.defaultCollectionPreset
  // 通用运行时只采「不是 none、也不是产品自有」的源；ready 与否另有一条（`blocksProductionCollection`）。
  const enabled = blocksProductionCollection(input.definition) || !genericRuntimeCollects(input.definition, sourceItems)
    ? false
    : profile.enabled
  const isStream = input.definition.executionMode === 'websocket'
  const isCapitalConditionsCollector = isDefillamaStablecoinRetiredPath(input.definition.sourceId)

  const pollingIntervalSec = isStream
    ? undefined
    : isMacroSourceId(input.definition.sourceId)
      ? MACRO_POLLING_INTERVAL_SEC[collectionPreset]
      : usesFixedEtfRefreshSchedule
        ? cryptoEtfRefreshSchedulePolicy.intervalSeconds
        : POLLING_INTERVAL_SEC[input.definition.adapterType][collectionPreset]

  const desiredRuntimeState = !enabled ? 'paused' : isStream ? 'live' : 'polling'

  return {
    sourceId: input.definition.sourceId,
    sourceName: input.definition.displayName,
    sourceGroup: input.definition.sourceGroup,
    adapterType: input.definition.adapterType,
    executionMode: input.definition.executionMode,
    enabled,
    credentialRef: profile.credentialRef,
    category: input.definition.category,
    trustLevel: input.definition.trustLevel,
    language: input.definition.language,
    collectionPreset,
    pollingIntervalSec,
    desiredRuntimeState,
    parserStrategy: input.definition.parserStrategy,
    noisePolicy: 'balanced',
    scopePolicy: profile.scopePolicy,
    rawArchiveEnabled: isCapitalConditionsCollector ? false : profile.rawArchiveEnabled,
    retentionMode: profile.retentionMode,
    autoReplayAfterParserUpgrade: isCapitalConditionsCollector ? false : profile.autoReplayAfterParserUpgrade,
    adapterConfig: resolveAdapterConfig(input.definition, profile)
  }
}

const METRIC_SYMBOL_SOURCE_IDS = new Set(['binance-spot-market', 'binance-futures-positioning'])

function resolveAdapterConfig(
  definition: IntelligenceSourceDefinition,
  profile: IntelligenceSourceProfile
): Record<string, unknown> {
  const adapterConfig = { ...definition.adapterConfig }
  if (!METRIC_SYMBOL_SOURCE_IDS.has(definition.sourceId)) {
    return adapterConfig
  }

  const configuredSymbols = resolveMonitoredSymbols(profile, adapterConfig)
  return {
    ...adapterConfig,
    symbolParam: adapterConfig.symbolParam ?? 'symbol',
    symbols: configuredSymbols
  }
}

export function resolveMonitoredSymbols(
  profile: IntelligenceSourceProfile,
  adapterConfig: Record<string, unknown>
): string[] {
  const fromProfile = (profile.monitoredSymbols ?? [])
    .map((symbol) => symbol.trim().toUpperCase())
    .filter(Boolean)
  const fromAdapter = Array.isArray(adapterConfig.symbols)
    ? adapterConfig.symbols.map((symbol) => String(symbol).trim().toUpperCase()).filter(Boolean)
    : []
  const fallback = adapterConfig.symbol ? [String(adapterConfig.symbol).trim().toUpperCase()] : []
  return [...new Set([...fromProfile, ...fromAdapter, ...fallback])].slice(0, 20)
}

/** Converts the existing runtime preset policy into the compact Drawer-safe rule. */
export function resolveSafeDashboardSourceScheduleRule(input: unknown): SafeSourceScheduleRule | undefined {
  const sourcePreset = readDashboardSourceScheduleInput(input)
  if (!sourcePreset) return undefined
  if (sourcePreset.collectionPreset === 'manual') return Object.freeze({ mode: 'manual' })
  const intervalSeconds = POLLING_INTERVAL_SEC[dashboardSourceSchedulePolicy.adapterType][sourcePreset.collectionPreset]
  return typeof intervalSeconds === 'number'
    ? Object.freeze({
        mode: 'interval',
        intervalSeconds,
        anchor: dashboardSourceSchedulePolicy.anchor,
        initialRunOnEnable: dashboardSourceSchedulePolicy.initialRunOnEnable
      })
    : undefined
}

export function validateRuntimeConfig(
  definition: IntelligenceSourceDefinition,
  config: IntelligenceSourceConfig,
  hasCredential = Boolean(config.credentialRef),
  profileEnabled = config.enabled
): IntelligenceRuntimeValidationIssue[] {
  const issues: IntelligenceRuntimeValidationIssue[] = []

  if (blocksProductionCollection(definition) && profileEnabled) {
    issues.push({
      code: 'source-not-ready',
      field: 'enabled',
      message: isFixtureReadyIntelligenceSource(definition)
        ? 'This source is fixture-ready only. Use replay to validate; production collection is disabled.'
        : 'This source is not ready for collection yet.'
    })
  }

  if (!config.enabled) return issues

  if (sourceRequiresCredential(definition.authMode) && !hasCredential) {
    issues.push({
      code: 'missing-credential',
      field: 'credentialRef',
      message: 'An API credential is required before this source can run.'
    })
  }

  return issues
}

export function resolveAndValidateRuntimeConfig(
  input: ResolveRuntimeConfigInput,
  sourceItems: SourceItemReader = sourceItemReaderFromRegistries()
): {
  config: IntelligenceSourceConfig
  issues: IntelligenceRuntimeValidationIssue[]
} {
  const profile = input.profile ?? createDefaultSourceProfile(input.definition, undefined, sourceItems)
  const config = resolveRuntimeConfig(input, sourceItems)
  const issues = validateRuntimeConfig(
    input.definition,
    config,
    input.hasCredential ?? Boolean(input.profile?.credentialRef),
    profile.enabled
  )
  return { config, issues }
}

function readDashboardSourceScheduleInput(value: unknown): { sourceId: typeof dashboardSourceSchedulePolicy.sourceIds[number]; collectionPreset: IntelligenceCollectionPreset } | undefined {
  if (!isExactDataRecord(value, ['sourceId', 'collectionPreset'])) return undefined
  const sourceId = Object.getOwnPropertyDescriptor(value, 'sourceId')?.value
  const collectionPreset = Object.getOwnPropertyDescriptor(value, 'collectionPreset')?.value
  return isDashboardSourceId(sourceId) && isCollectionPreset(collectionPreset)
    ? { sourceId, collectionPreset }
    : undefined
}

function isDashboardSourceId(value: unknown): value is typeof dashboardSourceSchedulePolicy.sourceIds[number] {
  return typeof value === 'string' && dashboardSourceSchedulePolicy.sourceIds.includes(value as typeof dashboardSourceSchedulePolicy.sourceIds[number])
}

function isCollectionPreset(value: unknown): value is IntelligenceCollectionPreset {
  return value === 'manual' || value === 'balanced' || value === 'frequent'
}

function isExactDataRecord(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return false
    const names = Object.getOwnPropertyNames(value)
    if (names.length !== fields.length || !fields.every((field) => Object.hasOwn(value, field)) || Object.getOwnPropertySymbols(value).length !== 0) return false
    if (!names.every((field) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, field)
      return Boolean(descriptor && 'value' in descriptor)
    })) return false
    structuredClone(value)
    return true
  } catch {
    return false
  }
}
