import { getIntelligenceService } from '../ipc/registerIntelligenceIpc'
import { allIntelligenceAgentCapabilities } from './capabilityToolCatalog'
import {
  handleGetCrossAssetSnapshot as handleCapabilityGetCrossAssetSnapshot,
  readCrossAssetFailure,
  setCrossAssetSnapshotToolPort
} from '@capabilities/market-watch'
import { getIntelligenceProductDataDir } from '../service/intelligence/intelligenceModule'
import { allSources } from '@capabilities/data-sources/browser'
import {
  DOMAIN_ORDER,
  type DescribeCapabilitiesInput,
  type ReadHandlerDeps
} from './readHandlerContracts'

export type { ReadHandlerDeps } from './readHandlerContracts'
import {
  handleGetOperationsHealth as handleGetOperationsHealthCapability,
  handleGetSourceDetail as handleGetSourceDetailCapability,
  handleListIntelligenceSources as handleListIntelligenceSourcesCapability,
  type ReadSourceHandlerDeps
} from '@capabilities/data-sources'
import {
  handleGetCalendarState as handleCapabilityGetCalendarState,
  handleQueryMacroCalendar as handleCapabilityQueryMacroCalendar
} from '@capabilities/event-watch'
import {
  handleGetDailyPulseWithDeps,
  handleGetIntelligenceTimelineWithDeps,
  handleGetLatestConclusionWithDeps,
  handleGetNewsMaterialWithDeps,
  handleGetNewsSentimentItemWithDeps,
  handleQueryNewsSentimentWithDeps
} from '@capabilities/intelligence'

function calendarDepsOf(deps: ReadHandlerDeps) {
  return {
    getAppLanguage: deps.getAppLanguage,
    macroCalendarOps: deps.macroCalendarOps,
    intelligenceModule: { publicQueryService: deps.intelligenceModule.publicQueryService }
  }
}

function sourceReadDepsOf(deps: ReadHandlerDeps): ReadSourceHandlerDeps {
  return {
    productId: 'market-intelligence',
    jobRuntime: deps.jobRuntime,
    sources: {
      getOperationsHealth: () => getIntelligenceService(deps.intelligenceModule).getOperationsHealth(),
      listDefinitions: () => deps.intelligenceModule.sourcesService.listDefinitions(),
      listProfiles: () => deps.intelligenceModule.sourcesService.listProfiles(),
      getDetail: (sourceId) => deps.intelligenceModule.sourcesService.getDetail(sourceId)
    }
  }
}

export function handleGetOperationsHealth(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleGetOperationsHealthCapability(input, sourceReadDepsOf(deps))
}

export function handleListIntelligenceSources(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleListIntelligenceSourcesCapability(input, sourceReadDepsOf(deps))
}

export function handleGetSourceDetail(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleGetSourceDetailCapability(input, sourceReadDepsOf(deps))
}

export function handleQueryMacroCalendar(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleCapabilityQueryMacroCalendar(input, calendarDepsOf(deps))
}

export function handleGetCalendarState(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleCapabilityGetCalendarState(input, calendarDepsOf(deps))
}

export function handleQueryNewsSentiment(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleQueryNewsSentimentWithDeps(input, deps)
}

export function handleGetNewsSentimentItem(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleGetNewsSentimentItemWithDeps(input, deps)
}

export function handleGetNewsMaterial(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleGetNewsMaterialWithDeps(input, {
    ...deps,
    newsMaterialsDataDir: getIntelligenceProductDataDir
  })
}

export function handleGetIntelligenceTimeline(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleGetIntelligenceTimelineWithDeps(input, { service: getIntelligenceService(deps.intelligenceModule) })
}

/**
 * One month, two calendars.
 *
 * The month view has always drawn official releases (BLS/Fed/BEA) and the market calendar (0xRouter)
 * side by side. The agent tool must answer from both: a month whose only scheduled events come from
 * the market provider must not read as "nothing planned". Each side keeps its own envelope under
 * `official` / `market`, and `events` is the merged, source-tagged view.
 */

export async function handleGetTranslationStatus(
  _input: unknown,
  deps: ReadHandlerDeps
): Promise<unknown> {
  const translationService = deps.intelligenceModule.translationService
  const [module, settings, queue] = await Promise.all([
    translationService.getModuleStatus(),
    translationService.getSettings(),
    translationService.getStatus()
  ])
  return {
    state: 'available',
    module,
    settings: {
      autoTranslateEnabled: settings.autoTranslateEnabled,
      targetLocale: settings.targetLocale,
      resolvedTargetLocale: settings.resolvedTargetLocale,
      providerId: settings.providerId,
      modelId: settings.modelId,
      translateTitle: settings.translateTitle,
      translateSummary: settings.translateSummary,
      translateEvidenceExcerpt: settings.translateEvidenceExcerpt
    },
    queue,
    caveats: []
  }
}

function crossAssetPortOf(deps: ReadHandlerDeps) {
  return {
    queryCrossAssetSnapshot: (input: Readonly<{ range: '1h' | '24h' | '7d'; asOf: string; knowledgeAt: string }>) =>
      deps.intelligenceModule.publicQueryService.queryCrossAssetSnapshot(input),
    readConfiguration: async () => {
      const configuration = await deps.crossAssetOps.readConfiguration()
      return configuration.state === 'unknown'
        ? { state: 'unknown' as const, enabled: null }
        : configuration
    },
    readLeaseState: () => deps.crossAssetOps.readLeaseState(),
    readFailure: () => readCrossAssetFailure()
  }
}

export async function handleGetCrossAssetSnapshot(
  input: unknown,
  deps: ReadHandlerDeps
): Promise<unknown> {
  setCrossAssetSnapshotToolPort(crossAssetPortOf(deps))
  return handleCapabilityGetCrossAssetSnapshot(input)
}

/** The newest published judgement at or before `asOf`; no analysis run, no briefing write. */
export function handleGetLatestConclusion(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleGetLatestConclusionWithDeps(input, {
    repository: deps.intelligenceModule.marketAnalysisRuntime.repository
  })
}

export { dailyPulseFailureOf } from '@capabilities/intelligence'

/**
 * The agent's view of today's readings. It is deliberately not the document service: this tool
 * never generates, writes or fetches; it reads what the existing queries can answer at `asOf`.
 */
export function handleGetDailyPulse(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleGetDailyPulseWithDeps(input, {
    publicQueryService: deps.intelligenceModule.publicQueryService,
    newsSentiment: deps.intelligenceModule.newsSentiment,
    ...(deps.intelligenceModule.sourceProfileStore === undefined
      ? {}
      : { sourceProfileStore: deps.intelligenceModule.sourceProfileStore }),
    sourceDeclarations: () => allSources()
  })
}

export async function handleDescribeIntelligenceCapabilities(
  input: unknown,
  deps: ReadHandlerDeps
): Promise<unknown> {
  const { domain = 'all' } = (input ?? {}) as DescribeCapabilitiesInput
  const language = await deps.getAppLanguage()
  const domains = DOMAIN_ORDER
    .filter((candidate) => domain === 'all' || domain === candidate)
    .map((candidate) => ({
      domain: candidate,
      capabilities: allIntelligenceAgentCapabilities
        .filter((capability) => capability.domain === candidate)
        .map((capability) => ({
          id: capability.id,
          kind: capability.kind,
          title: capability.title[language],
          description: capability.description,
          requiredFields: requiredFields(capability.inputSchema)
        }))
    }))
    .filter((group) => group.capabilities.length > 0)

  return { state: 'available', domains }
}

function requiredFields(schema: Record<string, unknown>): string[] {
  const required = schema.required
  return Array.isArray(required)
    ? required.filter((field): field is string => typeof field === 'string')
    : []
}
