import { randomUUID } from 'node:crypto'

import type { AnalysisRun, EventGroup } from '../../../contracts/marketAnalysisContracts'
import { analysisTriggerSourcePolicy } from '../analysis/analysisTriggerSourcePolicy'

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
}>

export type WeeklyRegimeOutcome = 'queued' | 'not-due' | 'invalid-trigger-key'

type Repository = Readonly<{
  listEventGroups: () => readonly EventGroup[]
  appendEventGroup: (group: EventGroup) => void
  listRuns: () => readonly AnalysisRun[]
}>

export type WeeklyRegimeDeps = Readonly<{
  log?: (event: string, fields?: Readonly<Record<string, unknown>>) => void
  repository: Repository
  /** 取入队函数（装配期它还没定义，所以是 thunk，不是直接引用）。 */
  requestGroupCorrection: () => (eventGroupId: string, triggerKey?: string, moduleId?: string) => Promise<{ eventGroupId: string; queued: true }>
  now: () => string
}>

/**
 * 一周一个组的合并键：`cross-asset|weekly|<周>`。
 *
 * 带周号：上一周的组不能被这一周复用（复用了就会把「上周那次判断」当成「这周刚出的」）。
 * 用固定前缀而不是拼 `Date`：同一个键重算多少次都一样，重启用同一张表也能找回同一个组。
 */
export function weeklyRegimeMergeKeyOf(triggerKey: string): string {
  return `cross-asset|weekly|${triggerKey.slice(analysisTriggerSourcePolicy.weeklyRegimeTriggerKeyPrefix.length)}`
}

function ensureWeeklyGroup(deps: Readonly<{ repository: Repository; triggerKey: string; at: string }>): EventGroup {
  const mergeKey = weeklyRegimeMergeKeyOf(deps.triggerKey)
  const existing = deps.repository.listEventGroups().find(group => group.mergeKey === mergeKey)
  if (existing !== undefined) return existing
  const group: EventGroup = Object.freeze({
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
  if (!request.triggerKey.startsWith(analysisTriggerSourcePolicy.weeklyRegimeTriggerKeyPrefix)) return 'invalid-trigger-key'
  // 同一周已经有一次运行（不论状态）＝ 这一周跑过了：重启补跑、手动连点都不会多花一次模型调用。
  if (deps.repository.listRuns().some(run => run.triggerKey === request.triggerKey)) return 'not-due'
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
