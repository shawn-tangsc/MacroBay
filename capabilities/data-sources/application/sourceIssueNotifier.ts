import type {
  NotificationAction,
  NotificationSubmitOutcome,
  NotificationSubmitRequest
} from '@platform/notifications/contracts/notificationContracts'
import type { RuntimeStateRecord } from '@platform/jobs'

import { DATA_SOURCES_NOTIFICATION_EVENT_IDS } from '../contracts/notificationEventIds'
import { INTELLIGENCE_COLLECT_SOURCE_JOB } from '../contracts/jobIds'
import { currentSourceRegistry } from './sourceRegistry'

function getIntelligenceSourceDefinition(sourceId: string) {
  return currentSourceRegistry().sourceCatalogEntries.find(entry => entry.sourceId === sourceId)
}
function getSource(sourceId: string) {
  for (const items of Object.values(currentSourceRegistry().providerSourceItems)) {
    const found = items.find(item => item.sourceId === sourceId)
    if (found) return found
  }
  return undefined
}

/**
 * 来源两条事件（情报 v3.7 §三）：`consecutive-failed` 与 `stale`。
 *
 * **两条是两条报警**（2026-12-12 报警即状态）：身份＝事件类型 + 键，manifest 里各有一条键模板
 * （`source-consecutive-failed:{sourceId}` / `source-stale:{sourceId}`）。旧写法两条共用平台的
 * `sourceIssue(sourceId)` 构建器，一个键要表达两个问题；现在从键这一层就不再合并。
 *
 * 同一来源同时满足两条时**两条都提交**：列表两条（各自能清），推送只留失败那条——抑制由平台的
 * 级联表按「根源 active」压从属上送，产品不自己判（同一条规则只许有一个执行者）。
 *
 * 窗口不在这里判：`dedupeUnit: 'condition'` 且**不设 `conditionWindowMs`**——报警是状态，
 * 设了窗口会在 24 小时后另开一条。
 */
export const SOURCE_ISSUE_FAILURE_THRESHOLD = 3

/**
 * 「静默多久算异常」的两档窗口（Chief 2026-11-07 按实测定）：
 * 实测同一刻 CoinDesk 17.7h / Decrypt 16.7h / The Block 16.8h 都没新条目，而那天是**周六**；
 * 三家一起安静更像周末低产，不是某一家坏了。所以工作日 12 小时、周末 24 小时。
 */
export const WEEKDAY_SILENCE_MS = 12 * 60 * 60 * 1000
export const WEEKEND_SILENCE_MS = 24 * 60 * 60 * 1000

/**
 * 新闻源（`category === 'mainstream-news'`）的静默窗口：**24 小时**，不分工作日与周末。
 *
 * 为什么是 24：新闻源 15 分钟一轮，24 小时 = **96 轮连续抓到但 0 条新增**；一个还在发稿的
 * 新闻站不可能连续 96 轮没有一条新 URL，所以这个长度不能用「今天本来就没新闻」解释。
 * 工作日 12 小时那档是给定期发布的数据源留的（周末低产），新闻源不适用。
 *
 * **「源静默」不是「采集失败」**：采集成功、只是没有新条目时走 `stale`，与 `consecutive-failed`
 * 是两条独立事件，文案与动作都不同。
 */
export const NEWS_SILENCE_MS = 24 * 60 * 60 * 1000

/**
 * 今天算不算周末——**按读者时区**判（这是给人看的判断，跟读者时区走；
 * 「窗口多长」本身是时长，不随时区变化）。
 */
export function isWeekendIn(timeZone: string, now: string): boolean {
  let weekday: string
  try {
    weekday = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(new Date(now))
  } catch {
    // 时区坏了不猜：按工作日判（窗口更短、更容易报），并让调用方在诊断里看到时区无效。
    return false
  }
  return weekday === 'Sat' || weekday === 'Sun'
}

/** 这一次判定该用哪个窗口。`weekend` 同时进诊断——误报时一眼能看出是不是周末。 */
export function resolveSilenceWindow(
  now: string,
  timeZone: string
): Readonly<{ windowMs: number; weekend: boolean }> {
  const weekend = isWeekendIn(timeZone, now)
  return { windowMs: weekend ? WEEKEND_SILENCE_MS : WEEKDAY_SILENCE_MS, weekend }
}

/**
 * 这一次该用多长的静默窗口：新闻源固定 24 小时，其余按工作日 / 周末两档。
 * 只看来源自己的类别，不看同刻别家安静多久——「三家一起安静」是诊断，不是判据。
 */
export function silenceWindowFor(sourceId: string, now: string, timeZone: string): number {
  return getIntelligenceSourceDefinition(sourceId)?.category === 'mainstream-news'
    ? NEWS_SILENCE_MS
    : resolveSilenceWindow(now, timeZone).windowMs
}

export type SourceIssueKind = 'consecutive-failed' | 'stale'

/** 来源采集 job 的 handler id：产品自己的 job 提交也要带它（契约 §3.2）。 */
const SOURCE_COLLECTION_PRODUCER_ID = INTELLIGENCE_COLLECT_SOURCE_JOB

/**
 * 同一刻各源静默了多少小时（诊断用，只写源 id 与小时数）。**不进通知正文**，也不做判定：
 * 判定只看本来源。它的用处是误报时能一眼看出「今天三家都安静」还是「只有它在安静」。
 *
 * 静默的起点取检查点里的 `lastPublishedAt`（最后一次真的带来新条目），没有才退回 `lastSuccessAt`。
 */
export function silenceHoursBySource(
  states: readonly RuntimeStateRecord[],
  now: string
): Readonly<Record<string, number>> {
  const nowMs = Date.parse(now)
  const out: Record<string, number> = {}
  for (const state of states) {
    const checkpoint = state.checkpoint as { lastPublishedAt?: unknown } | undefined
    const lastPublishedAt = typeof checkpoint?.lastPublishedAt === 'string' ? checkpoint.lastPublishedAt : undefined
    const lastEvidenceAt = lastPublishedAt ?? state.lastSuccessAt
    if (lastEvidenceAt === undefined) continue
    const hours = (nowMs - Date.parse(lastEvidenceAt)) / 3_600_000
    if (!Number.isFinite(hours)) continue
    out[state.resourceId] = Math.round(hours * 10) / 10
  }
  return out
}

export type SourceIssueSnapshot = {
  sourceId: string
  consecutiveFailures: number
  lastSuccessAt?: string
  /**
   * **最后一次真的带来新条目的时刻**（检查点里的 `lastPublishedAt`）。
   *
   * 为什么不看 `lastSuccessAt`：采集每 15 分钟都成功、抓回来 25 条全是被去重挡掉的旧条目时，
   * `lastSuccessAt` 永远是「刚才」——陈旧判定就永远不触发，用户看到的是「今天没新闻」，
   * 实际是「这个源停了」。2026-11-07 CoinDesk 就是这样：17 小时没有新条目，运行记录全绿。
   */
  lastNewItemAt?: string
  adapterConfig?: Readonly<Record<string, unknown>>
  /** 判定用的当前时刻（UTC）。 */
  now: string
}

/**
 * 该不该发来源事件，发哪一条。纯函数，便于反向用例：
 *  - 连续失败不足 3 次 → 不发（1、2 次是过程，不是结论）；
 *  - 从未成功过且没有失败累计 → 不发（那是「待首次采集」，不是「陈旧」）；
 *  - 其余按来源自己的新鲜度窗口判陈旧，窗口取 `adapterConfig.freshnessWindowMs`，
 *    缺省跟 `sourceCoverageAsOf` 同一个 6 小时默认值（同一件事只有一个判据）。
 */
export function decideSourceIssues(
  input: SourceIssueSnapshot,
  defaultFreshnessMs: number,
  resolveFreshnessWindowMs?: (sourceId: string, adapterConfig: Readonly<Record<string, unknown>> | undefined) => number | undefined
): readonly SourceIssueKind[] {
  // 已被判定为「取不到」的源（目前只有 BLS 官方日历）不发这两条事件：它不是「连续失败」，也不是
  // 「这段时间没新数据」——每天再报一次「陈旧」，等于把停任务的收益又还回去。判定与取证见
  // `macro-calendar/bls-schedule-catch-up/blsOfficialCalendarAvailability.ts`。
  if (getSource(input.sourceId)?.unavailable !== undefined) return []
  const kinds: SourceIssueKind[] = []
  if (input.consecutiveFailures >= SOURCE_ISSUE_FAILURE_THRESHOLD) kinds.push('consecutive-failed')
  // 陈旧看的是「最后一次真的带来新条目」；没有这个数才退回「最后一次采集成功」（旧来源没有检查点）。
  const lastEvidenceAt = input.lastNewItemAt ?? input.lastSuccessAt
  const freshnessMs = resolveFreshnessWindowMs?.(input.sourceId, input.adapterConfig) ?? defaultFreshnessMs
  if (lastEvidenceAt !== undefined && Date.parse(input.now) - Date.parse(lastEvidenceAt) > freshnessMs) kinds.push('stale')
  return kinds
}

/**
 * 单条版（仍是对外契约）：返回优先级最高的那一条，只在「只想知道该报哪一类」的旧调用点用。
 * **提交走 `decideSourceIssues`**：两条同时成立时报警列表要有两条，推送由平台级联压住从属那条。
 */
export function decideSourceIssue(
  input: SourceIssueSnapshot,
  defaultFreshnessMs: number,
  resolveFreshnessWindowMs?: (sourceId: string, adapterConfig: Readonly<Record<string, unknown>> | undefined) => number | undefined
): SourceIssueKind | null {
  return decideSourceIssues(input, defaultFreshnessMs, resolveFreshnessWindowMs)[0] ?? null
}

export type SourceIssueNotifier = (input: SourceIssueSnapshot) => Promise<unknown>

/**
 * 采集结果刚写下时调一次：连续失败够了发「连续失败」，还没到窗口发「陈旧」。
 * 通知失败不能把采集判成失败（状态已落盘），所以这里吞掉提交异常。
 */
export async function notifySourceIssueForSource(input: {
  notifier?: SourceIssueNotifier
  sourceId: string
  health?: { consecutiveFailures: number; lastSuccessAt?: string; lastPublishedAt?: string }
  adapterConfig?: Readonly<Record<string, unknown>>
  now?: string
}): Promise<void> {
  if (!input.notifier || !input.health) return
  try {
    await input.notifier({
      sourceId: input.sourceId,
      consecutiveFailures: input.health.consecutiveFailures,
      ...(input.health.lastSuccessAt === undefined ? {} : { lastSuccessAt: input.health.lastSuccessAt }),
      ...(input.health.lastPublishedAt === undefined ? {} : { lastNewItemAt: input.health.lastPublishedAt }),
      ...(input.adapterConfig === undefined ? {} : { adapterConfig: input.adapterConfig }),
      now: input.now ?? new Date().toISOString()
    })
  } catch {
    // 采集结果已经落库；一条通知发不出去不该让这次采集看起来失败。
  }
}

export type SourceIssueNotifierDeps = {
  /** 通知 deeplink 使用的前端产品 id（迁移期由产品装配注入；能力包不写产品 id 字面量）。 */
  productId: string
  /** 来源新鲜度窗口覆盖（如宏观源的适配器 freshnessWindowMs）；缺省用 defaultFreshnessMs。 */
  resolveFreshnessWindowMs?: (sourceId: string, adapterConfig: Readonly<Record<string, unknown>> | undefined) => number | undefined
  submit: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  /** 判定窗口的缺省值（毫秒）；调用方与来源覆盖视图用同一个默认。 */
  defaultFreshnessMs: number
  /** 读者时区：只用来判「今天是不是周末」，不参与时长计算。 */
  timeZone: () => string
  /** 来源的显示名；解析不出时退回 sourceId，不猜。 */
  resolveSourceName?: (sourceId: string) => string
  /** 平台落盘日志（app.log）。 */
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
  /** 同一刻各源的静默小时数（源 id → 小时），只进诊断，不进通知正文。 */
  silenceHours?: () => Readonly<Record<string, number>>
}

/**
 * 动作标签用**平台**的「去设置」（`notification.action.open-settings`）：动作键在平台闭集里，
 * 产品不往动作位塞自己的文案键，渲染端就不必按 productId 特判。
 *
 * **两处共用**：来源陈旧（本条）与「供应商不再提供这个品种」（`sourceRefusalNotifier`）——读者要做
 * 的是同一个动作，去数据源设置里换源/续费。声明里那些事件都是 `requiresUserAction`，没有动作会被
 * 平台整条拒（`missing-action`），所以动作不是可选装饰。
 */
export function sourceNoticeActions(sourceId: string, productId: string): readonly NotificationAction[] {
  return [
    {
      id: 'open-source-settings',
      labelKey: 'notification.action.open-settings',
      kind: 'open',
      deeplink: sourceNoticeDeeplink(sourceId, productId)
    }
  ]
}

/**
 * 落点：**产品自己的配置抽屉「数据源」屏**（用户 2026-11-11：平台设置里那一页已撤）。
 *
 * `entityId` 仍是这个源 id——focus 消费落地后用它选中该源；不带 `settingsSectionId`，
 * 那个面板 id 已经不存在，写了只会走到「不认识就不导航」。
 */
export function sourceNoticeDeeplink(sourceId: string, productId: string) {
  return {
    scope: 'product' as const,
    productId,
    settingsDrawer: { productId, menuId: 'sources' },
    entityType: 'source',
    entityId: sourceId
  }
}

export function createSourceIssueNotifier(deps: SourceIssueNotifierDeps) {
  return async function notifySourceIssue(input: SourceIssueSnapshot): Promise<readonly NotificationSubmitOutcome[] | null> {
    const weekend = isWeekendIn(deps.timeZone(), input.now)
    const windowMs = silenceWindowFor(input.sourceId, input.now, deps.timeZone())
    const kinds = decideSourceIssues(input, windowMs, deps.resolveFreshnessWindowMs)
    if (kinds.length === 0) return null

    const definition = getIntelligenceSourceDefinition(input.sourceId)
    const sourceName = deps.resolveSourceName?.(input.sourceId) ?? definition?.displayName ?? input.sourceId
    const failures = String(input.consecutiveFailures)
    const outcomes: NotificationSubmitOutcome[] = []
    /**
     * 两条事件除 `eventTypeId` 外完全同形，所以载荷抽一份；**事件 id 各自写成字面量**，
     * 因为它必须能被生产者门禁静态看见（契约 §12.1：一条事件一处字面量，不许从表里查）。
     */
    const shared: Omit<NotificationSubmitRequest, 'eventTypeId'> = {
      producerId: SOURCE_COLLECTION_PRODUCER_ID,
      // 身份＝事件类型 + 键（键模板在 manifest 里各一条）；变量只给源 id，不拼字符串。
      dedupeVars: { builder: 'template', vars: { sourceId: input.sourceId } },
      titleParams: { sourceName, failures },
      bodyParams: { sourceName, failures },
      reasonParams: { sourceName, failures },
      actions: sourceNoticeActions(input.sourceId, deps.productId),
      deeplink: sourceNoticeDeeplink(input.sourceId, deps.productId),
      occurredAt: input.now
    }
    /** 先失败、后陈旧：级联抑制按「已有 active 的根源报警」判，从属先提交就压不住。 */
    for (const kind of kinds) {
      // 诊断：这次为什么判成陈旧、当时各源各静默多久。误报时能一眼分开「周末低产」与「真异常」。
      if (kind === 'stale' && deps.log) {
        const lastNewItemAt = input.lastNewItemAt ?? input.lastSuccessAt
        deps.log('info', 'intelligence.source.silence', {
          sourceId: input.sourceId,
          silentHours: lastNewItemAt === undefined
            ? null
            : Math.round((Date.parse(input.now) - Date.parse(lastNewItemAt)) / 3_600_000 * 10) / 10,
          weekend,
          windowHours: windowMs / 3_600_000,
          ...(deps.silenceHours === undefined ? {} : { sources: deps.silenceHours() })
        })
      }
      if (kind === 'stale') {
        outcomes.push(await deps.submit({ eventTypeId: DATA_SOURCES_NOTIFICATION_EVENT_IDS.sourceStale, ...shared }))
      } else {
        outcomes.push(await deps.submit({
          eventTypeId: DATA_SOURCES_NOTIFICATION_EVENT_IDS.sourceConsecutiveFailed,
          ...shared
        }))
      }
    }
    return outcomes
  }
}
