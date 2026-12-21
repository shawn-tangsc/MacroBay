import { sourceServices } from '@capabilities/data-sources'
const { createIntelligenceFetchText, executeIntelligenceFetchTarget, createSourceProfileStore } = sourceServices
import { mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

import type { EventBusRuntime } from '@platform/message-bus'
import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import {
  createCredentialedProviderProbes,
  createIntelligencePipeline as createIntelligencePipelineBase,
  createIntelligenceSourcesService as createIntelligenceSourcesServiceBase,
  createSourceRequestGovernanceQueue,
  probeSourceConnection,
  projectJobRegistration,
  type CredentialedProviderProbeSource,
  type IntelligencePipelineBindings,
  type IntelligenceSourcesService as BaseSourcesService,
  type IntelligenceSourcesServiceDeps as BaseSourcesServiceDeps,
  type IntelligenceSourceConfig,
  type SourceConnectionProbeDeps,
  type SourceConnectionTestResult
} from '@capabilities/data-sources'
import { createSourceIssueWiring } from '@capabilities/data-sources'
import {
  aggregateSentimentSignals,
  buildAssessmentFromImpacts,
  buildNeutralAssessment,
  buildSentimentSignalFromAssessment,
  buildSentimentSignalFromImpact,
  classifyParsedIntelligence,
  createEmptyIntelligencePipelineSnapshot,
  createIntelligenceEventPublisher,
  DEFAULT_AGGREGATE_SCOPES,
  enrichDraftWithClassification,
  evaluateImpact,
  getIntelligenceAdapter,
  mapImpactHorizonToSentimentHorizon,
  mergeProcessingLabels,
  NEWS_SENTIMENT_SOURCE_IDS,
  parseProcessingLabels,
  resolveCluster,
  resolveIsBackfillLabel,
  serializeProcessingLabels,
  SOURCE_CLASSIFIER_VERSION
} from '@capabilities/intelligence'
import {createRawRecordStore } from '@capabilities/data-sources'
import {createProfileJsonStorage } from '@capabilities/data-sources'
import {
  getIntelligenceSourceDefinition,
  sourceCatalogReader as productSourceCatalogReader,
  sourceItemReader as productSourceItemReader
} from '@capabilities/data-sources/browser'
import {
  DEFAULT_SOURCE_FRESHNESS_MS,
  fredRatesConnectionProbePolicy,
  isSafeFredRatesApiKey,
  probeFredRatesConnection,
  resolveMacroFreshnessWindowMs,
  resolveMacroProbeTarget
} from '@capabilities/macro-research'
import { isMacroSourceId } from '@capabilities/macro-research/browser'
import {createIntelligenceCredentialJsonStorage, createIntelligenceCredentialStore } from '@capabilities/data-sources'
import { createIntelligencePipelineJsonStorage, readIntelligencePipelineSnapshotSync } from '@capabilities/intelligence'
import {createIntelligenceRuntimeStateJsonStorage, readIntelligenceRuntimeStateSync } from '@capabilities/data-sources'
import {createIntelligenceRuntimeStateHistoryJsonStorage, readIntelligenceRuntimeStateHistorySync } from '@capabilities/data-sources'
import {createIntelligenceTranslationJsonStorage } from '@capabilities/data-sources'
import { createMacroCalendarEvidenceArchive } from '@capabilities/event-watch'
import {
  createMacroMarketStore,
  isSafeRealMarketApiKey,
  isSafeTwelveDataApiKey,
  macroMarketPolicy,
  macroMarketStoragePolicy,
  probeRealMarketApiConnection,
  probeTwelveDataConnection,
  realMarketApiConnectionProbePolicy,
  syncSourceOwnedJobSchedules
} from '@capabilities/market-watch'
import { createMacroMarketMetricWindowSink } from '@capabilities/macro-research'
import {createRawRecordJsonStorage, readRawRecordSnapshotSync } from '@capabilities/data-sources'
import {contentAddressedPayloadPolicy, readPayload as readContentAddressedPayload, resolvePayloadDirectory, writeVerifiedPayload } from '@capabilities/data-sources'
import { configureDataSourcesRuntime, SOURCE_REGISTRY_READ_PORT } from '@capabilities/data-sources'
import { providerSourceItems, sourceCatalogEntries } from '@capabilities/generated/sourceRegistry'
import { installDerivativesDataSourcePorts } from '@capabilities/derivatives'
import { calendarOfficialFeedsProjectionPort, installLegacyCalendarPorts } from '@capabilities/event-watch'
import {
  cryptoEtfSourcePolicy,
  installFundsLedgerDataSourcePorts,
  probeCryptoEtfConnection
} from '@capabilities/funds-ledger'
import { installMacroResearchDataSourcePorts } from '@capabilities/macro-research'
import { installMarketWatchDataSourcePorts } from '@capabilities/market-watch'
import { installSentimentDataSourcePorts } from '@capabilities/sentiment'

/**
 * 数据源底座运行时装配（原 `application/providerRegistry` / `sourceRegistryConfiguration` /
 * `sourceRegistryPorts` / `sourceProjectionInput` / `sourceServices` / `dataSourcePortBindings` /
 * `sourceJobRegistration` 七件产品壳的调用点）：生成的源注册表与日历端口在这里显式注入能力公开入口，
 * 各能力自带采集端口绑定随后装好。平台自动装配接管后这一块随平台装配迁走。
 */
configureDataSourcesRuntime({
  productId: 'market-intelligence',
  readPorts: Object.freeze({
    get: <T = unknown>(capabilityId: string): T | undefined => (
      capabilityId === SOURCE_REGISTRY_READ_PORT
        ? { sourceCatalogEntries, providerSourceItems } as T
        : capabilityId === 'event-watch'
          ? { calendarOfficialFeeds: calendarOfficialFeedsProjectionPort() } as T
          : undefined
    )
  })
})
installDerivativesDataSourcePorts()
installFundsLedgerDataSourcePorts()
installMacroResearchDataSourcePorts()
installMarketWatchDataSourcePorts()
installSentimentDataSourcePorts()
installLegacyCalendarPorts()

const INTELLIGENCE_PRODUCT_IDENTITY = 'market-intelligence'

const intelligencePipelineBindings: IntelligencePipelineBindings = {
  productId: INTELLIGENCE_PRODUCT_IDENTITY,
  judgement: {
    newsSentimentSourceIds: NEWS_SENTIMENT_SOURCE_IDS,
    sourceClassifierVersion: SOURCE_CLASSIFIER_VERSION,
    defaultAggregateScopes: DEFAULT_AGGREGATE_SCOPES,
    parseProcessingLabels,
    serializeProcessingLabels,
    mergeProcessingLabels,
    resolveIsBackfillLabel,
    classifyParsedIntelligence,
    enrichDraftWithClassification,
    resolveCluster,
    evaluateImpact,
    buildAssessmentFromImpacts,
    buildNeutralAssessment,
    mapImpactHorizonToSentimentHorizon,
    buildSentimentSignalFromImpact,
    buildSentimentSignalFromAssessment,
    aggregateSentimentSignals,
    createEmptySnapshot: createEmptyIntelligencePipelineSnapshot
  },
  resolveSourceDefinition: getIntelligenceSourceDefinition,
  getAdapter: getIntelligenceAdapter,
  catalogReader: productSourceCatalogReader,
  sourceItems: productSourceItemReader,
  queuedJobsForNewItems: ['market-intelligence.normalizeRawRecords']
}

/**
 * `intelligenceModule` 的本地存储与采集底座（拆分 M2，2026-11-15，**只搬不改**）。
 *
 * 这一段是「所有下游之前」：一份 profile / 原始记录 / 证据归档 / 运行态 / 翻译 / 凭据，
 * 加上取文通道与采集 pipeline。工厂只收显式入参、只返回下游真正要用的那些值——
 * 三个存储句柄（pipeline / 运行态 / 运行态历史）留在函数内，因为只有 pipeline 用它们。
 *
 * 与搬出来之前相比，**唯一差异是入参解构**：原先读闭包里的 `hooks?.x` 与模块级 `shellTimeZone`，
 * 现在由调用方传进来（`eventBusRuntime` / `submitNotification` / `log` / `timeZone`）。
 */
export function createIntelligenceStores(input: {
  dataDir: string
  getAppLanguage: () => Promise<'zh-CN' | 'en-US'>
  /** 读者时区：与装配根读同一个提供者（传 thunk，读的时候才取值）。 */
  timeZone: () => string
  eventBusRuntime?: EventBusRuntime
  submitNotification?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  /** 平台报警清位：停更恢复时由采集链路调（见 `createIntelligencePipeline` 的同名依赖）。 */
  clearAlarmByIdentity?: (input: Readonly<{ eventTypeId: string; dedupeVars: Readonly<Record<string, string>> }>) => Promise<unknown>
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}) {
  const { dataDir, getAppLanguage, timeZone, eventBusRuntime, submitNotification, clearAlarmByIdentity, log } = input
  const profileStore = createSourceProfileStore(
    createProfileJsonStorage(join(dataDir, 'intelligence-source-profiles.json')),
    productSourceCatalogReader
  )
  const rawRecordStorage = createRawRecordJsonStorage(join(dataDir, 'intelligence-raw-records.json'))
  /* 原文外置（用户 2026-11-20）：**生产必须接上**——「可选注入」只对测试有意义，
     不接就是静默回退到内联，JSON 照旧涨而没有任何报错。所以这里既注入，也把启用状态打一行盘点。 */
  const payloadDirectory = resolvePayloadDirectory('generic-intelligence', dataDir)
  /* 原语只写不建目录：目录不存在时写入会失败（`verify-failed`），整条记录随之不落库。
     所以在这里建一次，失败也要留痕——那是「外置没生效」的类型，不是默认。 */
  if (payloadDirectory !== undefined) {
    try { mkdirSync(payloadDirectory, { recursive: true }) } catch (error) {
      console.log(JSON.stringify({ marker: 'RAW_RECORD_PAYLOAD_DIRECTORY_FAILED',
        directory: payloadDirectory, message: error instanceof Error ? error.message : String(error) }))
    }
  }
  console.log(JSON.stringify({
    marker: 'RAW_RECORD_PAYLOAD_EXTERNALIZATION',
    enabled: payloadDirectory !== undefined,
    directory: payloadDirectory ?? null
  }))
  const rawRecordStore = createRawRecordStore({
    storage: rawRecordStorage,
    snapshot: readRawRecordSnapshotSync(join(dataDir, 'intelligence-raw-records.json')),
    ...(payloadDirectory === undefined ? {} : { payloadDirectory, writeVerifiedPayload }),
    // 读回原文（归一化用）：与写入同一套内容寻址原语，missing / hash-mismatch 分开报。
    ...(payloadDirectory === undefined ? {} : {
      readPayload: ({ fileRef, expectedHash }: Readonly<{ fileRef: string; expectedHash?: string }>) => {
        const read = readContentAddressedPayload({
          directory: payloadDirectory,
          fileRef,
          ...(expectedHash === undefined ? {} : { expectedHash })
        })
        return read.state === 'found' ? { state: 'found' as const, body: read.body } : read
      }
    }),
    /* 保留期回收原文（缺陷③）：只在「内容寻址目录」里删，删前由 store 重新核对引用。 */
    ...(payloadDirectory === undefined ? {} : {
      deletePayload: (fileRef: string) => {
        try {
          const target = join(payloadDirectory, fileRef)
          const bytes = statSync(target).size
          unlinkSync(target)
          return bytes
        } catch {
          return undefined
        }
      },
      listPayloadFiles: () => {
        try { return readdirSync(payloadDirectory).filter((name) => contentAddressedPayloadPolicy.filePattern.test(name)) }
        catch { return undefined }
      }
    })
  })
  /* 存量原文外置（0.4.5 缺陷②）：升级前就 inline 的正文不会自己搬出去，启动时幂等跑一次。
     报数分三格（搬了多少 / 还剩多少 / 失败多少），第二遍必然 `inlineToFile: 0`。 */
  const rawRecordPayloadMigration = rawRecordStore.migrateInlinePayloads()
  console.log(JSON.stringify({
    marker: 'RAW_RECORD_PAYLOAD_MIGRATION',
    state: rawRecordPayloadMigration.state,
    ...(rawRecordPayloadMigration.state === 'unavailable'
      ? { reason: rawRecordPayloadMigration.reason }
      : {
          inlineToFile: rawRecordPayloadMigration.inlineToFile,
          relocatedFromOldLayout: rawRecordPayloadMigration.relocatedFromOldLayout,
          untouched: rawRecordPayloadMigration.untouched,
          alreadyContentAddressed: rawRecordPayloadMigration.alreadyContentAddressed,
          remainingInline: rawRecordPayloadMigration.remainingInline
        })
  }))
  const macroCalendarEvidenceArchive = createMacroCalendarEvidenceArchive({
    rawRecords: rawRecordStore,
    archiveDirectory: join(dataDir, 'macro-calendar-evidence')
  })
  const macroCalendarEvidenceMigration = macroCalendarEvidenceArchive.migrateInlineBodies()
  const pipelineStateStorage = createIntelligencePipelineJsonStorage(
    join(dataDir, 'intelligence-pipeline-state.json')
  )
  const runtimeStateStorage = createIntelligenceRuntimeStateJsonStorage(
    join(dataDir, 'intelligence-runtime-state.json')
  )
  const runtimeStateHistoryStorage = createIntelligenceRuntimeStateHistoryJsonStorage(
    join(dataDir, 'intelligence-runtime-state-history.json')
  )
  const translationStorage = createIntelligenceTranslationJsonStorage({
    settingsPath: join(dataDir, 'intelligence-translation-settings.json'),
    recordsPath: join(dataDir, 'intelligence-translation-records.json'),
    appLanguage: getAppLanguage
  })
  const credentialStore = createIntelligenceCredentialStore(
    createIntelligenceCredentialJsonStorage(join(dataDir, 'intelligence-credentials.json'))
  )
  const fetchText = createIntelligenceFetchText({ profileStore, credentialStore })
  const fetchMetricTarget = (target: Parameters<typeof executeIntelligenceFetchTarget>[0], sourceId: string) =>
    executeIntelligenceFetchTarget(target, sourceId, { profileStore, credentialStore, catalog: productSourceCatalogReader })
  const eventPublisher = eventBusRuntime === undefined
    ? undefined
    : createIntelligenceEventPublisher(eventBusRuntime, 'market-intelligence')
  const sourceIssues = createSourceIssueWiring({ productId: 'market-intelligence', defaultFreshnessMs: DEFAULT_SOURCE_FRESHNESS_MS, timeZone,
    resolveFreshnessWindowMs: (sourceId, adapterConfig) =>
      resolveMacroFreshnessWindowMs(sourceId, adapterConfig as Record<string, unknown> | undefined),
    ...(submitNotification === undefined ? {} : { submit: submitNotification }),
    ...(log === undefined ? {} : { log }) })
  /**
   * 宏观市场历史表在这里建，不在下游的市场运行时里：日频国债收盘由 pipeline 的整窗出口写进来，
   * 与 DXY / 金价共用同一张表、同一套读法，所以只能有一个写入口和一份连接。
   */
  const macroMarketStore = createMacroMarketStore(join(dataDir, macroMarketStoragePolicy.fileName))
  const pipeline = createIntelligencePipelineBase({
    bindings: intelligencePipelineBindings,
    profileStore,
    rawRecordStore,
    fetchText,
    fetchMetricTarget,
    snapshot: readIntelligencePipelineSnapshotSync(join(dataDir, 'intelligence-pipeline-state.json')),
    stateStorage: pipelineStateStorage,
    runtimeStateSnapshot: readIntelligenceRuntimeStateSync(join(dataDir, 'intelligence-runtime-state.json')),
    runtimeStateStorage,
    runtimeStateHistorySnapshot: readIntelligenceRuntimeStateHistorySync(
      join(dataDir, 'intelligence-runtime-state-history.json')
    ),
    runtimeStateHistoryStorage,
    eventPublisher,
    ...(sourceIssues.notifier === undefined ? {} : { sourceIssueNotifier: sourceIssues.notifier }),
    ...(clearAlarmByIdentity === undefined ? {} : { clearAlarmByIdentity }),
    onMetricWindow: createMacroMarketMetricWindowSink({ store: macroMarketStore })
  })
  sourceIssues.bindRuntimeStates(() => pipeline.listRuntimeStates())
  sourceIssues.bindRuntimeStates(() => pipeline.listRuntimeStates())
  return {
    profileStore,
    rawRecordStore,
    macroCalendarEvidenceArchive,
    macroCalendarEvidenceMigration,
    translationStorage,
    credentialStore,
    fetchText,
    pipeline,
    macroMarketStore
  }
}

export type IntelligenceSourcesService = BaseSourcesService & Readonly<{
  /** 期权偏斜采集器的探针：`bootstrap` 在装配完采集运行时后绑定。 */
  setOptionSkewProbe(probe?: () => Promise<Readonly<{ state: 'available' } | { state: 'unavailable'; failureCode: string }>>): void
}>

export type IntelligenceSourcesServiceDeps = Omit<
  BaseSourcesServiceDeps,
  'productId' | 'probeConnection' | 'credentialedProviderProbes' | 'syncSourceOwnedSchedules' | 'sourceConnectionProbes' | 'hasAdapter' | 'projectJobRegistration'
> & Readonly<{
  requestGovernanceQueue?: ReturnType<typeof createSourceRequestGovernanceQueue>
  /** Proxy-aware platform transport for credentialed-provider probes; defaults to the platform fetch. */
  platformFetch?: typeof fetch
}>

/** 其他能力公开入口提供的带凭据供应商探针（站点底座只留自有 0xRouter/Narwhal）。 */
function productCredentialedProviderSources(): readonly CredentialedProviderProbeSource[] {
  return [
    {
      sourceId: macroMarketPolicy.sourceId,
      isValidCredentialShape: isSafeTwelveDataApiKey,
      probe: (apiKey, deps) => probeTwelveDataConnection(apiKey, deps.platformFetch === undefined ? {} : { platformFetch: deps.platformFetch })
    },
    {
      sourceId: realMarketApiConnectionProbePolicy.sourceId,
      isValidCredentialShape: isSafeRealMarketApiKey,
      probe: (apiKey, deps) => probeRealMarketApiConnection(apiKey, deps.platformFetch === undefined ? {} : { platformFetch: deps.platformFetch })
    },
    {
      sourceId: fredRatesConnectionProbePolicy.sourceId,
      isValidCredentialShape: isSafeFredRatesApiKey,
      probe: (apiKey, deps) => probeFredRatesConnection(apiKey, {
        ...(deps.platformFetch === undefined ? {} : { platformFetch: deps.platformFetch }),
        maxBodyBytes: deps.maxBodyBytes
      })
    },
    {
      sourceId: cryptoEtfSourcePolicy.sourceId,
      isValidCredentialShape: (credentialDraft) => {
        const trimmed = credentialDraft.trim()
        return trimmed.length > 0 && trimmed.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(trimmed)
      },
      probe: (apiKey, deps) => probeCryptoEtfConnection(apiKey, deps.platformFetch === undefined ? {} : { platformFetch: deps.platformFetch }),
      requestGovernancePolicy: cryptoEtfSourcePolicy.requestGovernance
    }
  ]
}

function probeIntelligenceSourceConnection(
  config: IntelligenceSourceConfig,
  deps?: SourceConnectionProbeDeps
): Promise<SourceConnectionTestResult> {
  return probeSourceConnection(
    config,
    {
      getAdapter: getIntelligenceAdapter,
      catalog: productSourceCatalogReader,
      isMacroSource: isMacroSourceId,
      resolveMacroProbeTarget
    },
    deps
  )
}

export function createIntelligenceSourcesService(deps: IntelligenceSourcesServiceDeps): IntelligenceSourcesService {
  const sourceConnectionProbes = new Map<string, () => Promise<Readonly<{ ok: boolean }>>>()
  if (deps.capitalConditions !== undefined) {
    const probe = deps.capitalConditions.probe
    sourceConnectionProbes.set('defillama-stablecoins', async () => ({ ok: (await probe())?.ok === true }))
  }
  const base = createIntelligenceSourcesServiceBase({
    ...deps,
    productId: INTELLIGENCE_PRODUCT_IDENTITY,
    probeConnection: (config, probeDeps?: SourceConnectionProbeDeps): Promise<SourceConnectionTestResult> =>
      probeIntelligenceSourceConnection(config, probeDeps),
    credentialedProviderProbes: createCredentialedProviderProbes({
      ...(deps.requestGovernanceQueue === undefined ? {} : { requestGovernanceQueue: deps.requestGovernanceQueue }),
      ...(deps.platformFetch === undefined ? {} : { platformFetch: deps.platformFetch }),
      providers: productCredentialedProviderSources()
    }),
    syncSourceOwnedSchedules: input => syncSourceOwnedJobSchedules(input),
    sourceConnectionProbes,
    hasAdapter: sourceId => Boolean(getIntelligenceAdapter(sourceId)),
    projectJobRegistration
  })
  return {
    ...base,
    setOptionSkewProbe(probe) {
      base.setSourceConnectionProbe('deribit-options', async () => {
        const outcome = probe === undefined ? undefined : await probe()
        return { ok: outcome?.state === 'available' }
      })
    }
  }
}
