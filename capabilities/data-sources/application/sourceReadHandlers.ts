import type { JobRuntime } from '@platform/jobs'
import { computeConfigurationRevision } from '@platform/ai/product-tools/configurationRevision'

import type {
  IntelligenceSourceDefinition,
  IntelligenceSourceProfile
} from '../schema/intelligenceSource'
import type { SafeIntelligenceSourceDetailView } from '../schema/intelligenceSourcesContracts'
import { isFailingHealthState, sourceHealthState, type SourceHealthFact } from './sourceProjection'
import { projectSourceDetail, projectSourceSummary } from './sourceAgentProjection'

const STUCK_RUN_MS = 15 * 60_000
const RUN_SAMPLE_LIMIT = 200

export type SourceHealthOperations = Readonly<{
  sources: readonly Readonly<{ runtimeStatus: string; consecutiveFailures: number }>[]
}>

/** 站点级读口注入面（由产品装配把 sourcesService / 运行健康服务接成这组方法；能力不认产品模块）。 */
export type SourceReadHandlerSourcesPort = Readonly<{
  getOperationsHealth: () => Promise<SourceHealthOperations>
  listDefinitions: () => readonly IntelligenceSourceDefinition[]
  listProfiles: () => Promise<readonly IntelligenceSourceProfile[]>
  getDetail: (sourceId: string) => Promise<SafeIntelligenceSourceDetailView>
}>

export type ReadSourceHandlerDeps = Readonly<{
  /** 当前产品 id（由装配注入，能力不写死产品名）；用于过滤本产品登记的任务与排期。 */
  productId: string
  jobRuntime: Pick<JobRuntime, 'listRecentRuns' | 'listSchedules'>
  sources: SourceReadHandlerSourcesPort
}>

/** 操作健康里只带得到粗档字符串；认不出的档不给健康对象（＝不亮），不猜成失败。 */
function healthFactState(
  runtimeStatus: string,
  consecutiveFailures: number
): ReturnType<typeof sourceHealthState> | undefined {
  if (runtimeStatus !== 'healthy' && runtimeStatus !== 'degraded' && runtimeStatus !== 'failed' && runtimeStatus !== 'paused') return undefined
  const fact: SourceHealthFact = { runtimeStatus, consecutiveFailures }
  return sourceHealthState({ enabled: true, health: fact })
}

export async function handleGetOperationsHealth(
  _input: unknown,
  deps: ReadSourceHandlerDeps
): Promise<unknown> {
  const health = await deps.sources.getOperationsHealth()
  const ownedRuns = deps.jobRuntime
    .listRecentRuns(RUN_SAMPLE_LIMIT)
    .filter((run) => run.productId === deps.productId || run.handlerId.startsWith(`${deps.productId}.`))
  const running = ownedRuns.filter((run) => run.status === 'running')
  const nowMs = Date.now()
  const lastJobAt = running
    .map((run) => run.startedAt ?? run.createdAt)
    .sort()
    .at(-1)
  // 与设置页同一个五态派生：agent 问「哪些源坏了」不许自己再比一次阈值。
  const failedSource = health.sources.some((source) => {
    const state = healthFactState(source.runtimeStatus, source.consecutiveFailures)
    return state !== undefined && isFailingHealthState(state)
  })
  const stuckRun = running.some((run) => {
    const startedMs = Date.parse(run.startedAt ?? run.createdAt)
    return Number.isFinite(startedMs) && nowMs - startedMs > STUCK_RUN_MS
  })

  return {
    state: health.sources.length > 0 ? 'available' : 'empty',
    generatedAt: new Date().toISOString(),
    operations: {
      registeredSchedules: deps.jobRuntime
        .listSchedules()
        .filter((definition) => definition.productId === deps.productId || definition.id.startsWith(`${deps.productId}.`)).length,
      runningJobs: running.length,
      ...(lastJobAt ? { lastJobAt } : {}),
      stuck: failedSource || stuckRun
    },
    caveats: ['per-source-detail-use-get-source-detail']
  }
}

type ListSourcesInput = { domain?: 'all' | 'dashboard' | 'calendar'; includeDisabled?: boolean }
type SourceDetailInput = { sourceId: string }

export async function handleListIntelligenceSources(
  input: unknown,
  deps: ReadSourceHandlerDeps
): Promise<unknown> {
  const { domain = 'all', includeDisabled = false } = (input ?? {}) as ListSourcesInput
  const [definitions, profiles] = await Promise.all([
    Promise.resolve(deps.sources.listDefinitions()),
    deps.sources.listProfiles()
  ])
  const definitionById = new Map(definitions.map((definition) => [definition.sourceId, definition]))
  const revision = computeConfigurationRevision({ profiles })

  const sources = profiles
    .filter((profile) => includeDisabled || profile.enabled === true)
    .flatMap((profile) => {
      const definition = definitionById.get(profile.sourceId)
      if (!definition) return []
      return [projectSourceSummary({ profile, definition })]
    })
    .filter((source) => domain === 'all' || source.domains.includes(domain))

  return {
    state: sources.length > 0 ? 'available' : 'empty',
    revision,
    sources
  }
}

export async function handleGetSourceDetail(
  input: unknown,
  deps: ReadSourceHandlerDeps
): Promise<unknown> {
  const { sourceId } = (input ?? {}) as SourceDetailInput
  const known = deps.sources.listDefinitions().some((definition) => definition.sourceId === sourceId)
  if (!known) {
    return { state: 'unavailable', caveats: ['unknown-source'] }
  }

  const detail = await deps.sources.getDetail(sourceId)
  return {
    state: 'available',
    source: projectSourceDetail({
      definition: detail.definition,
      profile: detail.profile,
      health: detail.health,
      runtimeConfig: detail.runtimeConfig,
      ...(detail.scheduleRule ? { scheduleRule: detail.scheduleRule } : {}),
      ...(detail.credentialStatus ? { credentialStatus: detail.credentialStatus } : {})
    }),
    caveats: []
  }
}
