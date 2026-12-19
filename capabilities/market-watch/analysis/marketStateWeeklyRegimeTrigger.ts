import { randomUUID } from 'node:crypto'

import type { AnalysisRun, EventGroup } from '@platform/ai/analysis-run'
import type { EventGroupType } from '@capabilities/shared-contracts'
import { MARKET_STATE_WEEKLY_TRIGGER_PREFIX } from './marketStateTriggerKeys'

/**
 * 周档的入队一跳（技术方案 184 §1.2；镜像 `manualDailyMacro.ts` 的每日兜底）。
 *
 * 与每日兜底同一套办法：**一周一个常驻组**，造组 → 交给现有入队函数（造运行 + 排冻结），
 * 不另造分析路径、不新开记录表、不加第二个调度机制（cron 在作业定义里，这里只负责「这次要不要跑」）。
 *
 * 三条判据写在这里：
 * 1. **一周只跑一次**：周号就在触发键里（`market-state.weekly.<YYYY>-W<NN>`），所以「同一个键
 *    已经有运行」就是「这一周跑过了」——不需要算日期差的窗口，也不会因为重启补跑两次。
 * 2. **必须带 `moduleId: 'market-state'`**：`dshAnalysisRoleForTrigger` 只认精确键，周档键不是
 *    它的精确键；不带 moduleId 会回落到产品侧作者，跑成 `text-invoker-missing`（谁写都不对）。
 * 3. **原因码随行**：`market-state-weekly` 由闸门写进这一行的账本（推送白名单按原因码认），
 *    这里只把键与模块带过去；不在这里顺手写账本——账本行必须由冻结那条链记，才能链到运行上。
 */
export type WeeklyRegimeRequest = Readonly<{
  triggerKey: string
  moduleId: 'market-state'
  reasonCode: 'market-state-weekly'
  requestedAt: string
  /**
   * 读者在界面上手动点的那一次：本周已经有一份、但那份**没认出环境**时允许再跑一份。
   *
   * 只有手动入口带这个标记（2026-12-14 用户真机：「还是没生成呀」）。自动补跑**不带**——
   * 自动那条仍然是一周一次，不能让一次重启替读者多花一次模型调用。
   */
  allowUnjudgedRerun?: true
}>

export type WeeklyRegimeOutcome = 'queued' | 'not-due' | 'invalid-trigger-key'

/**
 * 环境名的闭集（用户 2026-12-12）：结论里出现其中任何一个，就说明这一份**认出了环境**。
 *
 * 这是**是否再花一次调用**的判据（触发策略），不是对模型正文的判决：不改写、不丢弃、不判失败，
 * 只决定「同一周要不要再跑一份」。所以它只查闭集里的名字，不读措辞、不看句式。
 */
export const WEEKLY_REGIME_ENVIRONMENT_NAMES: readonly string[] = Object.freeze([
  '风险规避', '折现率主导', '风险偏好', '风险偏好修复', '加密独走'
])

/** 这份结论有没有认出环境。文本里一个环境名都没有，就是「判不出」。 */
export function weeklyEnvironmentJudged(text: string): boolean {
  // 「判不出」优先：正文两边都说的时候（「分不清是风险规避还是风险偏好」），按判不出算——
  // 宁可多跑一次，也不把一份自己都说分不清的判断当成已经给出环境。
  if (text.includes('判不出')) return false
  return WEEKLY_REGIME_ENVIRONMENT_NAMES.some(name => text.includes(name))
}

type Repository = Readonly<{
  listEventGroups: () => readonly EventGroup<EventGroupType>[]
  appendEventGroup: (group: EventGroup<EventGroupType>) => void
  listRuns: () => readonly AnalysisRun[]
}>

/** 这一周上一份结论里能给判据用的那几句话（没有就是读不到，不猜）。 */
export type WeeklyConclusionText = Readonly<{ summary?: string; change?: string; causalChain?: string }>

export type WeeklyRegimeDeps = Readonly<{
  log?: (event: string, fields?: Readonly<Record<string, unknown>>) => void
  repository: Repository
  /** 取入队函数（装配期它还没定义，所以是 thunk，不是直接引用）。 */
  requestGroupCorrection: () => (eventGroupId: string, triggerKey?: string, moduleId?: string, retryOfRunId?: string) => Promise<{ eventGroupId: string; queued: true }>
  /** 上一个 run 的结论（手动重跑那条要用：它决定本周那份是不是「判不出」）。 */
  conclusionTextOf?: (analysisRunId: string) => WeeklyConclusionText | undefined
  now: () => string
}>

/**
 * 一周一个组的合并键：`cross-asset|weekly|<周>`。
 *
 * 带周号：上一周的组不能被这一周复用（复用了就会把「上周那次判断」当成「这周刚出的」）。
 * 用固定前缀而不是拼 `Date`：同一个键重算多少次都一样，重启用同一张表也能找回同一个组。
 */
export function weeklyRegimeMergeKeyOf(triggerKey: string): string {
  return `cross-asset|weekly|${triggerKey.slice(MARKET_STATE_WEEKLY_TRIGGER_PREFIX.length)}`
}

function ensureWeeklyGroup(deps: Readonly<{ repository: Repository; triggerKey: string; at: string }>): EventGroup<EventGroupType> {
  const mergeKey = weeklyRegimeMergeKeyOf(deps.triggerKey)
  const existing = deps.repository.listEventGroups().find(group => group.mergeKey === mergeKey)
  if (existing !== undefined) return existing
  const group: EventGroup<EventGroupType> = Object.freeze({
    id: `mi-eg-weekly-${randomUUID()}`, schemaVersion: 1, status: 'open',
    // 周档判的是跨资产环境：和子鼠其他产出同一条线，不借宏观组的名。
    groupType: 'cross-asset',
    mergeKey, firstObservedAt: deps.at, lastObservedAt: deps.at, reviewDeadlineAt: deps.at,
    eventRefs: [], triggerCount: 0, reviewCount: 0, currentSummaryId: null,
    supersededByGroupId: null, revision: 1, createdAt: deps.at, updatedAt: deps.at
  })
  deps.repository.appendEventGroup(group)
  return group
}

/**
 * 一次跳动：这一周没跑过就造组入队，跑过就什么都不做（不是失败，不记拒绝）。
 *
 * 返回 `'invalid-trigger-key'` 而不是抛：调用方是作业 handler，一个拼错的键不该让作业记成
 * 一次异常失败——它要的是「这一跑没发生，而且日志里说得清为什么」。
 */
export async function startScheduledWeeklyRegime(
  deps: WeeklyRegimeDeps,
  request: WeeklyRegimeRequest
): Promise<WeeklyRegimeOutcome> {
  if (!request.triggerKey.startsWith(MARKET_STATE_WEEKLY_TRIGGER_PREFIX)) return 'invalid-trigger-key'
  // 同一周已经有一次运行（不论状态）＝ 这一周跑过了：重启补跑、手动连点都不会多花一次模型调用。
  const thisWeek = deps.repository.listRuns().filter(run => run.triggerKey === request.triggerKey)
  if (thisWeek.length > 0) {
    /**
     * 本周那份**没认出环境**（结论里没有环境名）时，读者手动点的那一次允许再跑一份
     * （2026-12-14 用户真机：「我看你，还是没生成呀」——19:46 那份是「判不出」，之后自动手动都不许跑，
     * 修好的读数就没用武之地）。
     *
     * 三条边界：只有手动入口带 `allowUnjudgedRerun`（自动补跑不带）；结论读不到时**不猜**、照旧
     * not-due；本周那份认出了环境时照旧 not-due。重跑走现有的按组入队（带重跑指针，attempt 递增），
     * 同一个键、同一个模块、同一个原因码，不开第二条分析路径。
     */
    if (request.allowUnjudgedRerun !== true) return 'not-due'
    const previous = [...thisWeek]
      .sort((left, right) => String(left.queuedAt ?? '').localeCompare(String(right.queuedAt ?? '')))
      .at(-1)
    // 上一份还在跑：现在再排就是同一周两份同时在飞，等它落了再说（读者再点一次即可）。
    // 运行行本身读不全（没有 id / 没有状态）也算读不到：不拿半条记录去判「判不出」。
    if (previous === undefined || typeof previous.id !== 'string' || previous.id === '') return 'not-due'
    if (previous !== undefined && (previous.status === 'queued' || previous.status === 'running')) return 'not-due'
    const conclusion = deps.conclusionTextOf?.(previous.id)
    const text = [conclusion?.summary, conclusion?.change, conclusion?.causalChain].filter((part): part is string => typeof part === 'string').join('\n')
    if (text.trim() === '') return 'not-due'
    if (weeklyEnvironmentJudged(text)) return 'not-due'
    const at = deps.now()
    const group = ensureWeeklyGroup({ repository: deps.repository, triggerKey: request.triggerKey, at })
    deps.log?.('MI_MARKET_STATE_WEEKLY', {
      stage: 'rerun-unjudged', triggerKey: request.triggerKey, groupId: group.id, retryOfRunId: previous.id
    })
    await deps.requestGroupCorrection()(group.id, request.triggerKey, request.moduleId, previous.id)
    return 'queued'
  }
  const at = deps.now()
  const group = ensureWeeklyGroup({ repository: deps.repository, triggerKey: request.triggerKey, at })
  // 进组时留一行：判「找不到组」时先看得到建了什么 id、库里当时有几条（2026-12-14 真机被拒成
  // analysis-event-group-not-found，而库里查不到这条组——没有这行只能猜）。
  deps.log?.('MI_MARKET_STATE_WEEKLY', {
    stage: 'group', triggerKey: request.triggerKey, groupId: group.id,
    groupsInRepository: deps.repository.listEventGroups().length
  })
  await deps.requestGroupCorrection()(group.id, request.triggerKey, request.moduleId)
  return 'queued'
}

/**
 * 装配期用的薄包装：作业只给一个请求对象，这里注入仓库与入队函数。
 *
 * 装配处**不必**改 `registerMarketAnalysisRuntime.ts`（它贴着体积门禁、只能变小）：运行对象
 * 早就暴露了 `repository` 与 `requestGroupCorrection`，直接拿这两个拼即可——
 *
 * ```ts
 * const startWeekly = createWeeklyRegimeStarter({
 *   repository: runtime.repository,
 *   requestGroupCorrection: () => runtime.requestGroupCorrection,
 *   now: () => new Date().toISOString()
 * })
 * ```
 */

export function createWeeklyRegimeStarter(deps: WeeklyRegimeDeps): (request: WeeklyRegimeRequest) => Promise<WeeklyRegimeOutcome> {
  return request => startScheduledWeeklyRegime(deps, request)
}
