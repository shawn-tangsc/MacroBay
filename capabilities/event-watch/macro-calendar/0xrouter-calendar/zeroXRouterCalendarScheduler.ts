import { CALENDAR_PRODUCT_ID, calendarJobId } from '../../application/eventWatchIdentity'
import type { JobDefinition, JobRuntime, ScheduledJobDefinition } from '@platform/jobs'
import type { MarketCalendarSource } from '../../contracts/marketCalendarQueryContracts'
import { beginCalendarCollectionStreamLine, failCollectionStream } from '../calendarCollectionStreamLine'

/**
 * Automatic refresh policy for the 0xRouter market calendar.
 *
 * Each calendar feed owns its own job definition: enabling a feed registers a job,
 * disabling it removes that job, and the platform runtime only executes what is in
 * its schedule registry.
 */
export const zeroXRouterCalendarSchedulerPolicy = Object.freeze({
  definitionId: calendarJobId('refreshMarketCalendar.automatic'),
  handlerId: calendarJobId('refreshMarketCalendar'),
  audience: 'user' as const,
  intervalMs: 30 * 60 * 1_000,
  /** One automatic batch is six serial transport requests; this must outlast them. */
  jobTimeoutMs: 4 * 60 * 1_000,
  /**
   * **一次**重试，30 秒后（2026-11-19 用户定）。
   *
   * 源端瞬断（同一 feed 前后两次都成功、同一分钟另两路都成功）本该被一次重试吃掉，不必等到下个
   * 10 分钟周期。只加一次、不加第二次：源若正在限流，第二次重试会把「偶发失败」放大成「连续失败」。
   *
   * 两件写清楚，别当 bug 报：① 失败通知会**晚 30 秒以上**——重试期间这次运行还没有结论；
   * ② 重试不会多写数据行（观测表按业务值去重），只会给成功的 scope 多一条采集记录与一条证据。
   */
  jobRetryPolicy: { maxAttempts: 2, backoff: 'fixed' as const, baseDelayMs: 30_000, maxDelayMs: 30_000 },
  /** Result states that mean the batch produced nothing usable. */
  unsuccessfulStates: ['unavailable'] as const,
  /**
   * 首次自动刷新在「渲染层首帧」之后多久才发（2026-12-02，用户报开发启动要几分钟）。
   *
   * 为什么不是 0：首帧画上去的那一帧之后，主进程还要移交一次控制权（挂载、IPC 订阅、主题广播）。
   * 采集一开始就是几十秒的串行请求，抢在这一段之前就会把窗口拖成「点不动」。
   *
   * 为什么是 2.5 秒而不是更久：再晚就变成「启动后半天不采」，读者会看到空日历；2.5 秒够首帧
   * 之后那一轮交接跑完，又远早于 30 分钟的采集周期。**这是延迟，不是不采**：首启动仍完整采一轮。
   */
  firstRefreshDelayMs: 2_500
})

/**
 * 每条 feed 自带一个双语名字（契约 `job-title-localization-contract.md`）。
 *
 * 名字由 feed 自己拥有，不由「base 标题 + 内部 key」拼出来：拼出来的那版会把
 * `central-bank-activities` 这种内部标识直接印到读者面前，也会让中文界面显示英文句子。
 * 三条与设置页里那三个名字逐字一致，同一个作业不会有两个名字。
 */
export const zeroXRouterCalendarSchedulerFeeds = Object.freeze([
  { key: 'economic-data', sourceId: 'macro-calendar-0xrouter-economic-data',
    title: { 'zh-CN': '市场日历 · 经济数据', 'en-US': 'Market calendar · economic data' } },
  { key: 'financial-events', sourceId: 'macro-calendar-0xrouter-financial-events',
    title: { 'zh-CN': '市场日历 · 金融事件', 'en-US': 'Market calendar · financial events' } },
  { key: 'central-bank-activities', sourceId: 'macro-calendar-0xrouter-central-bank-activities',
    title: { 'zh-CN': '市场日历 · 央行活动', 'en-US': 'Market calendar · central bank activities' } }
] as const)

type CalendarFeed = typeof zeroXRouterCalendarSchedulerFeeds[number]

/** 三路各自的作业定义 id（新鲜度读取器要按「当前在跑的作业」算，不能写死别的源）。 */
export const zeroXRouterCalendarSchedulerDefinitionIds: readonly string[] = Object.freeze(
  zeroXRouterCalendarSchedulerFeeds.map((feed) => `${zeroXRouterCalendarSchedulerPolicy.definitionId}.${feed.key}`))

export type ZeroXRouterCalendarAutomaticRefresh = Readonly<{
  refreshAutomatic: (enabledFeeds?: readonly string[]) => Promise<{ state: string; failureCode?: string; items: readonly unknown[] }>
}>

export type ZeroXRouterCalendarScheduler = Readonly<{
  initialize: () => Promise<void>
  /** Reconcile the job registry with the enabled feed list. */
  syncSchedule: () => Promise<void>
  dispose: () => void
}>

function definitionFor(feed: CalendarFeed): ScheduledJobDefinition {
  const policy = zeroXRouterCalendarSchedulerPolicy
  return {
    id: `${policy.definitionId}.${feed.key}`,
    owner: 'capability',
    capabilityId: 'event-watch',
    handlerId: `${policy.handlerId}.${feed.key}`,
    title: feed.title,
    audience: 'user' as const,
    trigger: { kind: 'interval', intervalMs: policy.intervalMs, anchor: 'lastStart' },
    payload: { sourceId: feed.sourceId },
    concurrencyKey: `${policy.handlerId}.${feed.key}`,
    timeoutMs: policy.jobTimeoutMs,
    retryPolicy: policy.jobRetryPolicy
  }
}

/**
 * Registers one interval job per enabled feed.
 *
 * The readiness gate is still the shared 0xRouter provider gate: a disabled source
 * or a missing credential short-circuits before any request. Jobs that are not
 * enabled are removed from the schedule registry, so the runtime cannot run them.
 */
export function createZeroXRouterCalendarScheduler(deps: Readonly<{
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule' | 'enqueueDefinition'>
  readReadiness: () => { enabled: boolean; hasCredential: boolean } | Promise<{ enabled: boolean; hasCredential: boolean }>
  refreshAutomatic: ZeroXRouterCalendarAutomaticRefresh['refreshAutomatic']
  /** Feeds that currently have a registered job; defaults to all feeds. */
  readEnabledFeeds?: () => readonly string[] | Promise<readonly string[]>
  onRefreshCompleted?: (items: readonly { state: string; storedRows?: number }[]) => void | Promise<void>
  /**
   * 渲染层首帧（可等待）。首次自动刷新挂在它后面，避免几十秒的串行采集压住窗口首帧。
   *
   * 不注入（窄测试、headless）时视为「已经到首帧」，行为与改动前逐字相同；注入方必须自带
   * 超时上界，绝不许把启动链卡死。
   */
  waitForFirstFrame?: () => Promise<unknown>
}>): ZeroXRouterCalendarScheduler {
  const policy = zeroXRouterCalendarSchedulerPolicy
  const started = new Set<string>()
  let disposed = false

  async function enabledFeeds(): Promise<readonly string[]> {
    if (!deps.readEnabledFeeds) return zeroXRouterCalendarSchedulerFeeds.map((feed) => feed.sourceId)
    try {
      const value = await deps.readEnabledFeeds()
      return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
    } catch {
      return []
    }
  }

  function register(feed: CalendarFeed, enabled: Set<string>): void {
    if (!enabled.has(feed.sourceId)) return
    const definition = definitionFor(feed)
    deps.jobRuntime.registerHandler(definition.handlerId, async () => {
      const stream = beginCalendarCollectionStreamLine(feed.sourceId)
      try {
        if (disposed) { stream.skip(); return }
        if (!(await enabledFeeds()).includes(feed.sourceId)) { stream.skip({ reasonCode: 'reader-disabled' }); return }
        const readiness = await readSafe(deps.readReadiness)
        if (!readiness || readiness.enabled !== true || readiness.hasCredential !== true) {
          stream.skip({ reasonCode: !readiness ? 'gate-missing' : readiness.enabled !== true ? 'reader-disabled' : 'credential-not-configured' })
          return
        }
        const result = await deps.refreshAutomatic([feed.sourceId])
        if (result.failureCode === 'disabled') { stream.skip({ reasonCode: 'provider-disabled' }); return }
        if (policy.unsuccessfulStates.includes(result.state as typeof policy.unsuccessfulStates[number])) {
          stream.fail(result.failureCode === undefined ? { reason: batchFailureDetail(result) } : { reasonCode: result.failureCode })
          // The verdict rides into `last_error`: a run that says only "did not complete" cannot be
          // read afterwards, and 39 hours once passed with no way to tell a dead source from a
          // refused write. The batch code is often absent while the per-source ones are not.
          throw new Error(`Market calendar automatic refresh did not complete for ${feed.sourceId} (${batchFailureDetail(result)}).`)
        }
        if (result.state === 'partial') {
          stream.fail({ reason: batchFailureDetail(result) })
        } else {
          stream.finish({ counts: { appended: storedRowsOf(result.items) } })
        }
        try {
          await deps.onRefreshCompleted?.(result.items as readonly { state: string; storedRows?: number }[])
        } catch { /* the calendar tick succeeded; the analysis decides for itself */ }
      } catch (error) {
        failCollectionStream(stream, error)
        throw error
      }
    })
  }

  async function syncSchedule(): Promise<void> {
    if (disposed) return
    const enabled = new Set(await enabledFeeds())
    for (const feed of zeroXRouterCalendarSchedulerFeeds) {
      const definition = definitionFor(feed)
      if (!enabled.has(feed.sourceId)) {
        deps.jobRuntime.removeSchedule(definition.id)
        started.delete(feed.key)
        continue
      }
      deps.jobRuntime.setSchedule(definition)
      if (started.has(feed.key)) continue
      started.add(feed.key)
      void deferFirstRefresh(definition)
    }
  }

  /**
   * 首次自动刷新：等首帧 + 短延迟再排。**不 await 它**——它排在启动链之后，不是启动链的一部分。
   *
   * 等不到首帧（超时、渲染器失败）照常发：这条链的产出是日历数据，不是窗口；宁可晚一点采，
   * 也不许因为等不到打点就不采。
   */
  async function deferFirstRefresh(definition: ScheduledJobDefinition): Promise<void> {
    try {
      await deps.waitForFirstFrame?.()
    } catch {
      // 观测失败不阻断采集。
    }
    if (disposed) return
    await sleep(policy.firstRefreshDelayMs)
    if (disposed) return
    try {
      await deps.jobRuntime.enqueueDefinition({ ...definition, trigger: { kind: 'startup' } })
    } catch {
      // 采集失败由作业自己的重试与下一次周期收拾；装配期不抛。
    }
  }

  async function initialize(): Promise<void> {
    if (disposed) return
    for (const feed of zeroXRouterCalendarSchedulerFeeds) register(feed, new Set(zeroXRouterCalendarSchedulerFeeds.map((item) => item.sourceId)))
    await syncSchedule()
  }

  function dispose(): void {
    disposed = true
    for (const feed of zeroXRouterCalendarSchedulerFeeds) deps.jobRuntime.removeSchedule(definitionFor(feed).id)
    started.clear()
  }

  return Object.freeze({ initialize, syncSchedule, dispose })
}

async function readSafe(read: () => { enabled: boolean; hasCredential: boolean } | Promise<{ enabled: boolean; hasCredential: boolean }>): Promise<{ enabled: boolean; hasCredential: boolean } | undefined> {  try {
    const value = await read()
    return value && typeof value === 'object' ? value : undefined
  } catch {
    return undefined
  }
}

/**
 * Why one automatic tick ended without a usable batch, as one short token.
 *
 * `Result.failureCode` only carries the batch-level verdict (storage-pressure, storage-unavailable);
 * when a request was refused or the account was not cleared, the reason sits on the per-source item
 * instead. Both are read, and the length is bounded because this string lands in `last_error`.
 */
function batchFailureDetail(result: { state: string; failureCode?: string; items: readonly unknown[] }): string {
  if (result.failureCode) return result.failureCode
  const codes = new Set<string>()
  for (const item of result.items) {
    if (!item || typeof item !== 'object') continue
    const value = item as { state?: unknown; failureCode?: unknown }
    if (value.state === 'unavailable' && typeof value.failureCode === 'string' && value.failureCode.length > 0) codes.add(value.failureCode)
    if (codes.size >= 4) break
  }
  return codes.size > 0 ? [...codes].join(',') : result.state
}

function storedRowsOf(items: readonly unknown[]): number {
  let total = 0
  for (const item of items) {
    if (item === null || typeof item !== 'object') continue
    const count = (item as { storedRows?: unknown }).storedRows
    if (typeof count === 'number' && Number.isSafeInteger(count) && count > 0) total += count
  }
  return total
}

/** The three descriptors an automatic tick covers; exported for the acceptance marker. */
export const zeroXRouterCalendarSchedulerScope: readonly MarketCalendarSource['eventType'][] = ['economic-indicator', 'financial-event', 'central-bank-activity']

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms) })
}
