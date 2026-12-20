import {
  sourceRequiresCredential, sourceSupportsCredentials, type IntelligenceSourceDefinition,
  type SourceRequestGovernancePolicy
} from '../schema/intelligenceSource'
import type {
  SafeConnectionTestResult, SafeCredentialProviderConnectionResult, SafeCredentialSaveResult,
  SafeCredentialTestResult, SafeIntelligenceSourceDefinition, SafeIntelligenceSourceDetailView,
  SafeIntelligenceSourceHealthView, SafeIntelligenceSourcesPageState, SafeReplayWindowResult,
  SafeRunNowResult, SaveIntelligenceSourceProfileInput
} from '../schema/intelligenceSourcesContracts'
import { sanitizeSafeView } from '../schema/intelligenceSourcesContracts'
import {
  createInMemoryIntelligenceCredentialStorage, createIntelligenceCredentialStore,
  defaultIntelligenceCredentialRef, type IntelligenceCredentialStore
} from '../store/intelligenceCredentialStore'
import { isZeroXRouterSource } from './zeroXRouterSourcePolicy'
import { isCollectionPresetValue, isExactProfile, isOptionalString, isOptionalStringArray } from './sourceProfileGuards'
import type { AgentId, PanelId } from './providerRegistryTypes'
import type { AgentView, PanelView, SettingsView } from './sourceViewTypes'
import type { SourceConfigFact, SourceHealthFact } from './sourceProjection'
import { readHealth, type SourceHealthReaderDeps, type SourceHealthView } from './sourceHealthReader'
import type { SourceProfileStore } from './sourceProfileStore'
import { createSourceRuntimeOrchestrator, intelligenceWorkerId } from './sourceRuntimeOrchestrator'
import { canonicalRuntimeFingerprint, sourceRuntimeEligibilityParityPolicy } from './runtimeFingerprint'
import { blocksProductionCollection, hasProductOwnedCollection, resolveSafeDashboardSourceScheduleRule } from './sourceRuntimeConfig'
import { requireSourceServiceDefaults, sourceServices } from './sourceServices'
import { intelligenceSourceStartupRecoveryPolicy, startupRecoveryFailureIsolationPolicy } from './sourceStartupRecoveryPolicies'

const intelligenceSourcesSafeRequestBudgetPolicy = {
  millisecondsPerSecond: 1_000
} as const
import type {
  CredentialedProviderProbe, IntelligenceSourcesPipelinePort, IntelligenceSourcesServiceDeps,
  SourceWriteFailureViewLike
} from './intelligenceSourcesTypes'
import {
  buildSourceDetailView, createDefaultProfileForDefinition as createDefaultProfileForDefinitionBase,
  readSourceConfigSurface, requireSourceDefinition, toSafeDefinition
} from './intelligenceSourcesConfigSurface'

export type IntelligenceSourcesService = ReturnType<typeof createIntelligenceSourcesService>
export function createIntelligenceSourcesService(deps: IntelligenceSourcesServiceDeps) {
  const defaults = requireSourceServiceDefaults()
  const catalog = defaults.catalog
  const sourceItems = defaults.sourceItems
  const orchestrator = createSourceRuntimeOrchestrator({
    jobRuntime: deps.jobRuntime,
    workerRuntime: deps.workerRuntime,
    productId: deps.productId
  })
  const credentialStore = deps.credentialStore ?? createIntelligenceCredentialStore(createInMemoryIntelligenceCredentialStorage())

  /** 健康读数的依赖面：只给它真正用到的两样（流水线健康 + 资金条件投影）。 */
  const healthDeps: SourceHealthReaderDeps = {
    pipeline: deps.pipeline,
    ...(deps.capitalConditions ? { capitalConditions: deps.capitalConditions } : {})
  }
  const validateCredential = deps.validateCredential ?? ((input: { sourceId: string; apiKey: string }) => sourceServices.validateIntelligenceCredential(input, catalog))
  // Every credentialed provider that owns a real probe registers here; the service keeps only the
  // store/profile/apply steps they share.
  const credentialedProviderProbes = deps.credentialedProviderProbes
  const sourceConnectionProbes = new Map(deps.sourceConnectionProbes ?? [])
  const requireDefinition = (sourceId: string): IntelligenceSourceDefinition => {
    const definition = catalog.get(sourceId)
    if (!definition) throw new Error(`Unknown intelligence source "${sourceId}".`)
    return definition
  }
  const validatedAtBySource = new Map<string, string>()
  const appliedRuntimeFingerprintBySource = new Map<string, string>()
  let initialization: Promise<void> | undefined
  let initialized = false

  function requestBudgetFor(policy: SourceRequestGovernancePolicy | undefined) {
    return policy?.settingVisibility === 'visible'
      ? { maxRequests: policy.rollingWindow.maxRequests, windowSeconds: policy.rollingWindow.windowMs / intelligenceSourcesSafeRequestBudgetPolicy.millisecondsPerSecond }
      : undefined
  }

  async function buildCredentialStatus(sourceId: string, credentialRef?: string) {
    if (!credentialRef) {
      return { hasCredential: false }
    }

    const safeView = await credentialStore.getSafeView(credentialRef, validatedAtBySource.get(sourceId))
    if (isZeroXRouterSource(sourceId)) {
      return {
        hasCredential: safeView.hasCredential,
        maskedPreview: safeView.maskedPreview
      }
    }
    return {
      hasCredential: safeView.hasCredential,
      maskedPreview: safeView.maskedPreview,
      lastValidatedAt: safeView.lastValidatedAt
    }
  }

  async function recoverSavedProfiles(): Promise<void> {
    const profiles = await deps.profileStore.listProfiles()
    const sourceIds = intelligenceSourceStartupRecoveryPolicy.distinctSourceIds(profiles)
    for (const sourceId of sourceIds) {
      await startupRecoveryFailureIsolationPolicy.recoverSource(async () => {
        const definition = catalog.get(sourceId)
        if (!definition) return
        const profile = await deps.profileStore.resolveProfile(sourceId)
        applyRuntimeEligibility(definition, profile)
      })
    }
  }

  async function initializeRuntime(): Promise<void> {
    if (initialized) return
    if (initialization) return initialization

    // 先把「默认开」的源落成 profile，再恢复：恢复只认存过的 profile，没存过的源既不排期也不采集，
    // 而界面按默认 profile 画成「开着」——新装会表现为「开关都开着、一条都采不到」。
    const run = sourceServices.materializeDefaultSourceProfiles(deps.profileStore, catalog)
      .then(() => recoverSavedProfiles())
      .then(() => {
        initialized = true
      })
      .catch(() => undefined)
    initialization = run.finally(() => {
      initialization = undefined
    })
    return initialization
  }

  function applyRuntimeEligibility(
    definition: IntelligenceSourceDefinition,
    profile: Awaited<ReturnType<SourceProfileStore['resolveProfile']>>
  ): void {
    const { config, issues } = sourceServices.resolveAndValidateRuntimeConfig({
      definition,
      profile,
      hasCredential: Boolean(sourceRuntimeEligibilityParityPolicy.normalizeCredentialReference(profile.credentialRef))
    })
    const fingerprint = canonicalRuntimeFingerprint({ sourceId: definition.sourceId, profile, config, issues })
    if (appliedRuntimeFingerprintBySource.get(profile.sourceId) === fingerprint) return

    if (sourceRuntimeEligibilityParityPolicy.isEligible(config, issues)) {
      orchestrator.reconcile(config)
    } else {
      orchestrator.remove(profile.sourceId)
    }
    // 产品自有作业（宏观市场、DXY、Nasdaq 100…）不归通用编排管，但「没启用就不注册」同一条规则：
    // 它们的启用口径是「读者开着」+「真的能采」，与上面 `config.enabled` 不同，闸仍只有这一处——
    // 装配时不再无条件排期，开或关都从这里走。
    deps.syncSourceOwnedSchedules({
      jobRuntime: deps.jobRuntime,
      sourceId: profile.sourceId,
      enabled: hasProductOwnedCollection(definition)
        && !blocksProductionCollection(definition)
        && profile.enabled === true
    })
    appliedRuntimeFingerprintBySource.set(profile.sourceId, fingerprint)
  }

  const projectionInput = defaults.projectionInput()

  function jobRegistration(): Record<string, boolean> {
    // 只认真实排期：`listSchedules()` 里没有这个源的作业，它就是「未安排」——不从启用开关反推。
    const scheduled = new Set(deps.jobRuntime.listSchedules().map((definition) => definition.id))
    return deps.projectJobRegistration(sourceItems.all(), scheduled)
  }

  /**
   * C4-S0：**一份事实的唯一计算点**。
   *
   * 三个读命令（全量 / 按面板 / 按源）都从这里拿事实，差异只剩「筛了哪些源」与「带不带详情」。
   * 这里把 profile、健康读数、任务注册、凭据状态各读一次，交给 `sourceProjection.sourceConfigSurface`
   * 做纯计算——旧实现里 `getPageState` 对选中源读两次健康，正是「三条命令各算一遍」的口子。
   */
  const readConfigSurface = (filter: { panelId?: PanelId; sourceId?: string } = {}) => readSourceConfigSurface({
    profileStore: deps.profileStore,
    catalog,
    sourceItems,
    healthDeps,
    ...(deps.readStandardWriteFailures === undefined ? {} : { readStandardWriteFailures: deps.readStandardWriteFailures }),
    jobRegistration,
    credentialStatusOf: buildCredentialStatus
  }, filter)
  const buildDetailFromFact = (fact: SourceConfigFact, health: SourceHealthView) => buildSourceDetailView({
    fact,
    health,
    catalog,
    ...(deps.workerRuntime === undefined ? {} : { workerRuntime: deps.workerRuntime }),
    requestBudgetFor
  })

  return {
    initializeRuntime,

    /** 装配层为某个源项注入自定义连接探针（如产品自有作业的采集器探针）；未绑定时走通用探测或如实报不可用。 */
    setSourceConnectionProbe(sourceId: string, probe: () => Promise<Readonly<{ ok: boolean }>>): void {
      sourceConnectionProbes.set(sourceId, probe)
    },

    listDefinitions(): SafeIntelligenceSourceDefinition[] {
      return catalog.list()
        .filter((definition) => definition.visibility !== 'hidden')
        .map(toSafeDefinition)
    },

    hasAdapter(sourceId: string) {
      return deps.hasAdapter(sourceId)
    },

    async listProfiles() {
      return deps.profileStore.listProfiles()
    },

    /**
     * Explicit reveal for the credential editor. This is the only method that
     * returns a raw key; it must never be logged or included in list/detail
     * projections.
     */
    async setCalendarEnabled(input: { sourceId: string; enabled: boolean }): Promise<{ ok: boolean; failureCode?: string }> {
      if (!input.sourceId.startsWith('macro-calendar-')) return { ok: false, failureCode: 'source-not-calendar' }
      await deps.profileStore.saveProfile({ sourceId: input.sourceId, enabled: input.enabled === true })
      await deps.onCalendarEnabledChanged?.()
      return { ok: true }
    },

    async revealCredential(input: { sourceId: string }): Promise<{ apiKey: string | null }> {
      requireDefinition(input.sourceId)
      const profile = await deps.profileStore.resolveProfile(input.sourceId)
      if (!profile.credentialRef) return { apiKey: null }
      const credential = await credentialStore.getByRef(profile.credentialRef as never)
      return { apiKey: credential?.apiKey ?? null }
    },

    /**
     * 每个源的健康读数，只作为五态派生的输入（`sourceProjection` 一处判五态）。
     * 与 `getPageState` 同一份 `getHealth`，不给两头各读一套。
     */
    async healthFacts(): Promise<Record<string, SourceHealthFact>> {
      const definitions = this.listDefinitions()
      const facts = await Promise.all(definitions.map(async (definition) => {
        const health = await this.getHealth({ sourceId: definition.sourceId })
        return [definition.sourceId, { runtimeStatus: health.runtimeStatus, consecutiveFailures: health.consecutiveFailures }] as const
      }))
      return Object.fromEntries(facts)
    },

    async getSettingsView(): Promise<SettingsView> {
      // 全量：事实只算一次（`readConfigSurface`），这里只把它摊成设置视图。
      return sourceServices.settingsView((await readConfigSurface()).surface.state, projectionInput)
    },

    /** C4-S0：一份事实的唯一计算点在 `sourceProjection.sourceConfigSurface`（见本文件 `readConfigSurface`）。 */
    async sourceConfigSurface(filter: { panelId?: PanelId; sourceId?: string } = {}) {
      const read = await readConfigSurface(filter)
      // 投影对外只给事实本身（定义换成安全形状）；筛过的集合由参数决定，形状不另开一套。
      return {
        facts: read.surface.facts.map((fact) => ({
          ...fact,
          definition: toSafeDefinition(requireDefinition(fact.sourceId))
        }))
      }
    },

    async getAgentView(input: { agentId: string }): Promise<AgentView | undefined> {
      const profiles = await deps.profileStore.listProfiles()
      const enabledById: Record<string, boolean> = {}
      for (const profile of profiles) enabledById[profile.sourceId] = profile.enabled === true
      return sourceServices.agentView(input.agentId as AgentId, { enabledById, jobRegisteredById: jobRegistration() }, projectionInput)
    },

    async getPanelView(input: { panelId: string }): Promise<PanelView | undefined> {
      // 面板：同一份事实，只按 `panelId` 筛源；形状还是那一个。
      return sourceServices.panelView(input.panelId as PanelId, (await readConfigSurface({ panelId: input.panelId as PanelId })).surface.state, projectionInput)
    },

    async getPageState(input?: { sourceId?: string }) {
      // 分页读：同一份事实，只按 `sourceId` 取详情。健康读数每个源**只读一次**——旧实现里选中的
      // 那个源会被读两次（一次进 `sourceHealthById`、一次进详情），那就是「三条命令各算一遍」的入口。
      const read = await readConfigSurface()
      const definitions = read.rawDefinitions.map(toSafeDefinition)
      const selectedSourceId = input?.sourceId ?? definitions[0]?.sourceId
      const selectedFact = selectedSourceId === undefined ? undefined : read.surface.byId[selectedSourceId]
      const detail = selectedSourceId === undefined || selectedFact === undefined
        ? undefined
        : buildDetailFromFact(selectedFact, read.healthViewById[selectedSourceId])
      const sourceHealthById = read.healthViewById
      return sanitizeSafeView({
        definitions,
        selectedSourceId,
        detail,
        sourceHealthById
      } satisfies SafeIntelligenceSourcesPageState)
    },

    async getDetail(sourceId: string): Promise<SafeIntelligenceSourceDetailView> {
      requireDefinition(sourceId)
      const read = await readConfigSurface({ sourceId })
      const fact = read.surface.byId[sourceId]
      if (fact === undefined) throw new Error(`Unknown intelligence source "${sourceId}".`)
      return buildDetailFromFact(fact, read.healthViewById[sourceId])
    },

    async saveProfile(input: SaveIntelligenceSourceProfileInput) {
      const definition = requireDefinition(input.sourceId)
      if (blocksProductionCollection(definition) && !hasProductOwnedCollection(definition) && input.enabled === true) {
        throw new Error(`Source "${input.sourceId}" is not ready for production collection.`)
      }

      const saved = await deps.profileStore.saveProfile(input)
      applyRuntimeEligibility(definition, saved)
      // A product-owned job arms or drops its own schedule from this signal; failing to notify must
      // not fail the save the reader just made.
      try {
        await deps.onSourceEnabledChanged?.(saved.sourceId)
      } catch {
        // The switch is saved; the next boot re-syncs the job registry anyway.
      }
      return this.getDetail(saved.sourceId)
    },

    async setEnabled(input: { sourceId: string; enabled: boolean }) {
      // 需要 API Key 的源：钥匙没配好之前，**任何启用请求都由后端拒绝**（不靠界面灰掉）。
      // 关闭永远允许；不需要钥匙的源不受影响。
      if (input.enabled) {
        const definition = requireDefinition(input.sourceId)
        if (sourceRequiresCredential(definition.authMode)) {
          const profile = await deps.profileStore.resolveProfile(input.sourceId)
          if (!profile.credentialRef) {
            return Object.freeze({ state: 'rejected' as const, reasonCode: 'credential-required' as const })
          }
        }
      }
      const detail = await this.saveProfile({ sourceId: input.sourceId, enabled: input.enabled })
      return Object.freeze({ state: 'saved' as const, detail })
    },

    async testCredentials(input: { sourceId: string; credentialDraft?: string }) {
      const definition = requireDefinition(input.sourceId)
      if (!sourceSupportsCredentials(definition.authMode)) {
        throw new Error(`Source "${input.sourceId}" does not require credentials.`)
      }

      const registered = credentialedProviderProbes.get(input.sourceId)
      if (registered) {
        const credentialDraft = input.credentialDraft?.trim() ?? ''
        if (!registered.isValidCredentialShape(credentialDraft)) {
          return sanitizeSafeView({
            sourceId: input.sourceId,
            state: 'failed' as const,
            failureCode: 'credential-invalid' as const
          } satisfies SafeCredentialSaveResult)
        }

        const credentialRef = defaultIntelligenceCredentialRef(input.sourceId)
        await credentialStore.save({ credentialRef, sourceId: input.sourceId, apiKey: credentialDraft })
        const saved = await deps.profileStore.saveProfile({ sourceId: input.sourceId, credentialRef })
        validatedAtBySource.delete(input.sourceId)
        applyRuntimeEligibility(definition, saved)
        return sanitizeSafeView({
          sourceId: input.sourceId,
          state: 'unverified' as const
        } satisfies SafeCredentialSaveResult)
      }

      const apiKey = input.credentialDraft?.trim()
      if (!apiKey) {
        return sanitizeSafeView({
          sourceId: input.sourceId,
          ok: false,
          message: 'Credential is required.',
          testedAt: new Date().toISOString()
        })
      }
      const verification = await validateCredential({ sourceId: input.sourceId, apiKey })
      const result: SafeCredentialTestResult = sanitizeSafeView({
        sourceId: input.sourceId,
        ok: verification.ok,
        message: verification.message,
        testedAt: new Date().toISOString()
      })

      if (!verification.ok) {
        return result
      }

      const credentialRef = defaultIntelligenceCredentialRef(input.sourceId)
      await credentialStore.save({ credentialRef, sourceId: input.sourceId, apiKey })
      const saved = await deps.profileStore.saveProfile({ sourceId: input.sourceId, credentialRef })
      validatedAtBySource.set(input.sourceId, result.testedAt)
      applyRuntimeEligibility(definition, saved)

      return result
    },

    async testConnection(input: { sourceId: string }) {
      const definition = requireDefinition(input.sourceId)
      const registered = credentialedProviderProbes.get(definition.sourceId)
      if (registered) {
        const profile = await deps.profileStore.resolveProfile(input.sourceId)
        const credential = profile.credentialRef ? await credentialStore.getByRef(profile.credentialRef) : undefined
        if (!credential?.apiKey) {
          return sanitizeSafeView({
            sourceId: input.sourceId,
            state: 'failed' as const,
            failureCode: 'credential-not-configured' as const
          } satisfies SafeCredentialProviderConnectionResult)
        }
        const outcome = await registered.probe(credential.apiKey)
        return sanitizeSafeView({
          sourceId: input.sourceId,
          ...outcome
        } satisfies SafeCredentialProviderConnectionResult)
      }
      const sourceProbe = sourceConnectionProbes.get(definition.sourceId)
      if (sourceProbe !== undefined) {
        const outcome = await sourceProbe()
        const ok = outcome.ok === true
        return sanitizeSafeView({
          sourceId: input.sourceId,
          ok,
          message: ok ? 'Connection verified.' : 'Connection unavailable.',
          testedAt: new Date().toISOString()
        } satisfies SafeConnectionTestResult)
      }
      const profile = await deps.profileStore.resolveProfile(input.sourceId)
      const config = sourceServices.resolveRuntimeConfig({
        definition,
        profile,
        hasCredential: Boolean(profile.credentialRef)
      })
      const result = await deps.probeConnection(config, {
        profileStore: deps.profileStore,
        credentialStore
      })
      deps.pipeline.reportConnectivityProbe(input.sourceId, {
        ok: result.ok,
        message: result.message
      })
      return sanitizeSafeView({
        sourceId: input.sourceId,
        ok: result.ok,
        message: result.message,
        testedAt: result.testedAt
      } satisfies SafeConnectionTestResult)
    },

    async runNow(input: { sourceId: string }) {
      const definition = requireDefinition(input.sourceId)
      if (blocksProductionCollection(definition) || !definition.supportsRunNow) {
        throw new Error(`Source "${input.sourceId}" is not available for production collection.`)
      }

      const profile = await deps.profileStore.resolveProfile(input.sourceId)
      const { config, issues } = sourceServices.resolveAndValidateRuntimeConfig({
        definition,
        profile,
        hasCredential: Boolean(profile.credentialRef)
      })
      if (issues.length > 0) {
        throw new Error(issues[0]?.message ?? 'Source is not ready to run.')
      }

      const action = await orchestrator.runNow(config)
      return sanitizeSafeView({
        sourceId: input.sourceId,
        action: action.action,
        queuedAt: new Date().toISOString()
      } satisfies SafeRunNowResult)
    },

    async replayWindow(input: { sourceId: string; from?: string; to?: string }) {
      const definition = requireDefinition(input.sourceId)
      if (definition.supportsReplay === false) {
        return sanitizeSafeView({
          sourceId: input.sourceId,
          queuedAt: new Date().toISOString(),
          summary: 'Replay is unavailable.'
        } satisfies SafeReplayWindowResult)
      }
      if (!deps.replayService) {
        return sanitizeSafeView({
          sourceId: input.sourceId,
          queuedAt: new Date().toISOString(),
          summary: 'Replay is unavailable.'
        } satisfies SafeReplayWindowResult)
      }

      const result = await deps.replayService.queueReplayWindow(input)
      return sanitizeSafeView({
        sourceId: result.sourceId,
        queuedAt: result.queuedAt,
        summary: result.summary
      } satisfies SafeReplayWindowResult)
    },

    async getHealth(input: { sourceId: string }) {
      const profile = await deps.profileStore.resolveProfile(input.sourceId)
      return readHealth(healthDeps, input.sourceId, profile)
    }
  }
}
