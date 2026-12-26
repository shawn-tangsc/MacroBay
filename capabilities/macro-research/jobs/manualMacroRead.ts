import { setMacroResearchManualMacroReads } from '../ipc/configureMacroResearchIpc'
import type { EventGroup } from '@capabilities/briefing/browser'
import type { AnalysisRun } from '@capabilities/briefing/browser'

type ManualMacroConclusionSend = (input: Readonly<{ analysisRunId: string }>) => Promise<unknown>

/**
 * 宏观页抽屉右上角的两个动作（Chief 2026-12-07）：叫辰龙解读、推送到已启用通道。
 *
 * 三件在这一层定死：
 * 1. **锚点是一条常驻的「宏观手动」组**（type macro、无条目、幂等创建）。页面级动作没有条目、
 *    也没有「这次是哪场发布」，但冻结要求组存在；每点一次建一个组会让时间轴长出一串空组。
 * 2. **输入前置**：利率快照与政策路径**两路都不可用**就拒（`macro-input-unavailable`），
 *    不建组、不排冻结；只有一路可用照跑，缺的那条让那一问写具名缺口。
 * 3. **推送按 runId**：先给刚生成的这一条，再退到该组最近一条已完成；一条都没有就拒
 *    （界面据此禁用并显示具名原因），不许「点了没反应」。
 */
export const manualMacroReadPolicy = Object.freeze({
  moduleId: 'ust-rates',
  triggerKey: 'manual.refresh',
  /** 常驻组的合并键：一眼能看出它不是任何一场发布。 */
  groupMergeKey: 'macro|manual|ust-rates',
  inputUnavailableCode: 'macro-input-unavailable',
  /** 一条都没有可推送的结论时的具名原因（界面翻成人话）。 */
  notAvailableCode: 'analysis-not-available'
})

/** 最新一份已发布的手动宏观解读：读者能在界面上直接读到的四段正文。 */
export type ManualMacroConclusion = Readonly<{
  runId: string
  paragraphs: readonly string[]
  /** 结构化的数据缺口（由缺失读数/未答问题汇总；不进正文）。 */
  dataGaps?: readonly string[]
  /** 这份解读生成完成的时刻（UTC 瞬时）；旧数据可能没有。 */
  generatedAt?: string
}>

export type ManualMacroReadState = Readonly<{
  /** 该组有排队/运行中的一次解读：按钮进行中、推送暂时不可用。 */
  busy: boolean
  /** 页面上可推送的那一条（刚生成的那条或该组最近一条已完成）。 */
  pushableRunId: string | null
  /** 最新一份已发布的解读正文（读不到该字段时由调用方按不可用处理）。 */
  conclusion?: ManualMacroConclusion | null
  /** 最新一份已发布的宏观解读（不限手动/每日/信号），供工作台「最新宏观解读」卡片展示。 */
  latest?: ManualMacroConclusion | null
}>

type GroupRepository = Readonly<{
  listEventGroups: () => readonly EventGroup[]
  appendEventGroup: (group: EventGroup) => void
}>

/**
 * 常驻「宏观手动」组：第一次点创建，之后复用同一个 id。
 * 无条目是有意为之（`eventRefs: []`）：它不是任何一场发布，也不该冒充一条情报。
 */
export function createManualMacroGroupEnsurer(deps: Readonly<{
  repository: GroupRepository
  now: () => string
  idFactory: () => string
}>): () => EventGroup {
  return () => {
    const existing = deps.repository.listEventGroups().find(group => group.mergeKey === manualMacroReadPolicy.groupMergeKey)
    if (existing !== undefined) return existing
    const at = deps.now()
    const group: EventGroup = Object.freeze({
      id: deps.idFactory(), schemaVersion: 1, status: 'open', groupType: 'macro',
      mergeKey: manualMacroReadPolicy.groupMergeKey, firstObservedAt: at, lastObservedAt: at,
      reviewDeadlineAt: at, eventRefs: [], triggerCount: 0, reviewCount: 0,
      currentSummaryId: null, supersededByGroupId: null, revision: 1, createdAt: at, updatedAt: at
    })
    deps.repository.appendEventGroup(group)
    return group
  }
}

/** 该组最近一条已跑完的运行（时间倒序取第一条）：推送的退路。 */
export function latestCompletedRunOf(
  runs: readonly AnalysisRun[],
  eventGroupId: string
): AnalysisRun | undefined {
  return runs
    .filter(run => run.eventGroupId === eventGroupId && run.status === 'succeeded')
    .sort((left, right) => (right.completedAt ?? right.queuedAt).localeCompare(left.completedAt ?? left.queuedAt))[0]
}

export type ManualMacroReads = Readonly<{
  start: () => Promise<{ eventGroupId: string; queued: true }>
  state: () => Promise<ManualMacroReadState>
  push: () => Promise<{ runId: string; receipt: unknown }>
}>

/** 从四段叙述里按读者顺序取段落；缺段就跳过，全缺视为没有正文。 */
function paragraphsOfNarrative(narrative: Readonly<Record<string, unknown>> | undefined): readonly string[] {
  if (narrative === undefined) return []
  return (['previous', 'judgement', 'expectation', 'plan'] as const)
    .map(key => {
      const value = narrative[key]
      return typeof value === 'string' ? value.trim() : ''
    })
    .filter(paragraph => paragraph !== '')
}

function dataGapsOf(summary: Readonly<{ conclusion?: Readonly<{ dataGaps?: unknown }> }> | undefined): readonly string[] {
  const gaps = summary?.conclusion?.dataGaps
  return Array.isArray(gaps) ? gaps.filter((gap): gap is string => typeof gap === 'string' && gap.trim() !== '') : []
}

/** 最新一份已发布的宏观解读（`ust-rates` 档，不限手动/每日/信号），按运行完成时间取。 */
export function latestMacroConclusionOf(repository: Readonly<{
  listRuns: () => readonly AnalysisRun[]
  getSummaryForRun?: (analysisRunId: string) => Readonly<{
    sessionNarrative?: Readonly<Record<string, unknown>>
    conclusion?: Readonly<{ dataGaps?: unknown }>
  }> | undefined
}>): ManualMacroConclusion | null {
  try {
    const runs = repository.listRuns()
      // 事件交易三档虽然也带 moduleId 'ust-rates'（署名辰龙），但不是宏观解读，不能算作「最新一份已发布宏观解读」。
      .filter(run => run.moduleId === 'ust-rates' && run.status === 'succeeded' && !run.triggerKey.startsWith('event-trade.'))
      .slice()
      .sort((left, right) =>
        (right.completedAt ?? right.queuedAt).localeCompare(left.completedAt ?? left.queuedAt))
    for (const run of runs) {
      const summary = repository.getSummaryForRun !== undefined
        ? repository.getSummaryForRun(run.id)
        : undefined
      const paragraphs = paragraphsOfNarrative(summary?.sessionNarrative)
      if (paragraphs.length > 0) {
        const generatedAt = run.completedAt ?? run.queuedAt
        const dataGaps = dataGapsOf(summary)
        return {
          runId: run.id, paragraphs,
          ...(dataGaps.length > 0 ? { dataGaps } : {}),
          ...(typeof generatedAt === 'string' && generatedAt !== '' ? { generatedAt } : {})
        }
      }
    }
  } catch {
    return null
  }
  return null
}

export function createManualMacroReads(deps: Readonly<{
  repository: GroupRepository & Readonly<{ listRuns: () => readonly AnalysisRun[] }>
  ensureGroup: () => EventGroup
  /** 两路读数是否可用：都不可用才拒。 */
  macroRatesAvailable: () => boolean
  policyPathAvailable: () => Promise<boolean>
  requestGroupCorrection: (eventGroupId: string, triggerKey?: string, moduleId?: string) => Promise<{ eventGroupId: string; queued: true }>
  sendConclusion: ManualMacroConclusionSend
  /** 页面刚点出来、还没来得及完成的那一条：推送优先发它。 */
  lastStartedRunId?: () => string | undefined
  /** 最新一份已发布解读的四段正文；读不到/没有时返回 null。 */
  latestConclusion?: () => ManualMacroConclusion | null
  /** 最新一份已发布的宏观解读（不限来源）；读不到/没有时返回 null。 */
  latestMacroRead?: () => ManualMacroConclusion | null
}>): ManualMacroReads {
  const groupOf = (): EventGroup => deps.ensureGroup()

  return {
    async start() {
      // 读口自己抛（源没开、库没就绪）按「不可用」算：这一层只判能不能跑，不让异常穿透去冒充成功，
      // 也不把一次读失败说成「服务坏了」。
      const [ratesAvailable, pathAvailable] = await Promise.all([
        Promise.resolve().then(() => deps.macroRatesAvailable()).catch(() => false),
        deps.policyPathAvailable().catch(() => false)
      ])
      // 两路都读不到：七问每一问都只会是缺口，花了模型却什么都答不出。拒绝也要具名。
      if (!ratesAvailable && !pathAvailable) throw new Error(manualMacroReadPolicy.inputUnavailableCode)
      const group = groupOf()
      return deps.requestGroupCorrection(group.id, manualMacroReadPolicy.triggerKey, manualMacroReadPolicy.moduleId)
    },
    async state() {
      const group = groupOf()
      const runs = deps.repository.listRuns()
      const busy = runs.some(run => run.eventGroupId === group.id && (run.status === 'queued' || run.status === 'running'))
      const started = deps.lastStartedRunId?.()
      const pushable = (started === undefined ? undefined : runs.find(run => run.id === started && run.status === 'succeeded'))
        ?? latestCompletedRunOf(runs, group.id)
      const conclusion = deps.latestConclusion === undefined ? undefined : (deps.latestConclusion() ?? null)
      const latest = deps.latestMacroRead === undefined ? undefined : (deps.latestMacroRead() ?? null)
      return {
        busy,
        pushableRunId: pushable?.id ?? null,
        ...(conclusion === undefined ? {} : { conclusion }),
        ...(latest === undefined ? {} : { latest })
      }
    },
    async push() {
      const group = groupOf()
      const runs = deps.repository.listRuns()
      const started = deps.lastStartedRunId?.()
      const target = (started === undefined ? undefined : runs.find(run => run.id === started && run.status === 'succeeded'))
        ?? latestCompletedRunOf(runs, group.id)
      if (target === undefined) throw new Error(manualMacroReadPolicy.notAvailableCode)
      return { runId: target.id, receipt: await deps.sendConclusion({ analysisRunId: target.id }) }
    }
  }
}

/**
 * 常驻组 id 的形状由**这一处**保证：存储层只收 `mi-eg-` 开头的组 id（`validateEventGroup`）。
 * 2026-12-07 真机那次把裸 UUID 传了下去，落库当场拒（`analysis-event-group-invalid`），
 * 界面只能显示通用句。装配层不再各写一次前缀。
 */
export function manualMacroGroupIdOf(id: string): string {
  return id.startsWith('mi-eg-') ? id : `mi-eg-manual-${id}`
}

/** 装配期用的一层薄皮：把运行时的三个出口与两个读数口凑成同一份 `ManualMacroReads`。 */
export function createManualMacroReadsFor(input: Readonly<{
  runtime: Readonly<{
    repository: GroupRepository & Readonly<{ listRuns: () => readonly AnalysisRun[] }> & Readonly<{
      listConclusions?: (input?: Readonly<{ limit?: number }>) => readonly Readonly<{
        eventGroupId: string
        status: string
        summaryRef?: string | null
        analysisRunId?: string | null
        occurredAt?: string
      }>[]
      getSummary?: (id: string) => Readonly<{
        sessionNarrative?: Readonly<Record<string, unknown>>
        conclusion?: Readonly<{ dataGaps?: unknown }>
      }> | undefined
      getSummaryForRun?: (analysisRunId: string) => Readonly<{
        sessionNarrative?: Readonly<Record<string, unknown>>
        conclusion?: Readonly<{ dataGaps?: unknown }>
      }> | undefined
    }>
    requestGroupCorrection: (eventGroupId: string, triggerKey?: string, moduleId?: string) => Promise<{ eventGroupId: string; queued: true }>
    sendConclusion: ManualMacroConclusionSend
  }>
  queryMacroRatesSnapshot: () => unknown
  queryPolicyPath: (asOf: string) => Promise<{ state: string }>
  now: () => string
  idFactory: () => string
}>): ManualMacroReads {
  const ensureGroup = createManualMacroGroupEnsurer({ repository: input.runtime.repository, now: input.now, idFactory: () => manualMacroGroupIdOf(input.idFactory()) })
  const latestConclusion = (): ManualMacroConclusion | null => {
    const repository = input.runtime.repository
    if (repository.listConclusions === undefined || repository.getSummary === undefined) return null
    try {
      const group = ensureGroup()
      const entries = repository.listConclusions({ limit: 50 })
        .filter(entry => entry.eventGroupId === group.id && entry.status === 'published'
          && typeof entry.summaryRef === 'string' && entry.summaryRef !== '')
        .slice()
        .sort((left, right) => (right.occurredAt ?? '').localeCompare(left.occurredAt ?? ''))
      const entry = entries[0]
      if (entry === undefined || entry.summaryRef === null || entry.summaryRef === undefined) return null
      const summary = repository.getSummary(entry.summaryRef)
      const paragraphs = paragraphsOfNarrative(summary?.sessionNarrative)
      if (paragraphs.length === 0) return null
      const generatedAt = entry.occurredAt
      const dataGaps = dataGapsOf(summary)
      return {
        runId: entry.analysisRunId ?? '',
        paragraphs,
        ...(dataGaps.length > 0 ? { dataGaps } : {}),
        ...(typeof generatedAt === 'string' && generatedAt !== '' ? { generatedAt } : {})
      }
    } catch {
      return null
    }
  }
  const reads = createManualMacroReads({
    repository: input.runtime.repository,
    ensureGroup,
    macroRatesAvailable: () => input.queryMacroRatesSnapshot() !== undefined,
    policyPathAvailable: async () => (await input.queryPolicyPath(input.now())).state !== 'unavailable',
    requestGroupCorrection: input.runtime.requestGroupCorrection,
    sendConclusion: input.runtime.sendConclusion,
    latestConclusion,
    latestMacroRead: () => latestMacroConclusionOf(input.runtime.repository)
  })
  // 统一 IPC 自注册：能力 configure 记下 ports.ipc.register 后，这份读口一装配好就接上。
  setMacroResearchManualMacroReads(reads)
  return reads
}
