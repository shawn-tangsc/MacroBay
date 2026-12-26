import type { JobRuntime } from '@platform/jobs'
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import type { CalendarReminderSettings } from '../contracts/calendarEventReminder'
import { CALENDAR_EVENT_REMINDER_JOB_ID, CALENDAR_NOTIFICATION_EVENT_IDS, CALENDAR_PRODUCT_ID } from '../application/eventWatchIdentity'
import { macroCalendarAuthor, macroCalendarAuthorField } from './macroCalendarAuthor'
import { calendarBroadcastSlotOf, type CalendarBroadcastLogWrite } from './calendarBroadcastLog'
import { calendarBroadcastDelivery } from './calendarBroadcastDelivery'
import { calendarBroadcastNotifTitle, renderCalendarBroadcastSentence } from './calendarEventReminderCopy'
import {
  objectNamesMergedOf, selectCalendarReleaseBroadcasts, type CalendarBroadcastCandidate
} from './calendarReleaseBroadcast'
import type { CalendarReminderEventRead } from './registerCalendarEventReminder'
import { buildCalendarDayTypeBroadcast, type CalendarDayTypeSources } from './calendarDayTypeBroadcast'
import { emitCalendarBroadcastMaterialCandidates, calendarBroadcastMaterialItemsOf } from './calendarInternalCandidates'
import { dueInterpretationEventKeys } from './calendarInterpretationReleaseDue'
import type {
  CalendarBroadcastCandidate as CalendarReminderCandidate,
  CalendarBroadcastEvent as CalendarReminderEvent,
  CalendarBroadcastSkipReason as CalendarReminderSkipReason
} from './calendarReleaseBroadcast'

/**
 * 日历事件「开始前」提醒的排程与提交（技术方案 §3）。
 *
 * 三条硬规矩：
 * - **一条开关一个 definition**：开着 `setSchedule`、关掉 `removeSchedule`，不留常驻作业靠 handler 过滤；
 * - **重启自己重建**：注册时读一次设置，开着就排上——「关掉应用再开，提醒仍然会来」是判据；
 * - **handler 只做一件事**：算窗口 → 取事件 → 逐条提交。不采集、不重新排自己。
 */

export { CALENDAR_EVENT_REMINDER_JOB_ID }

/** 5 分钟扫描：最小提前档 15 分钟下不会漏窗，也不承诺做不到的精度（没有 5 分钟提前档）。 */
export const CALENDAR_EVENT_REMINDER_INTERVAL_MS = 5 * 60_000

export const CALENDAR_EVENT_UPCOMING_EVENT_ID = CALENDAR_NOTIFICATION_EVENT_IDS.eventUpcoming

export function calendarEventReminderDefinition(): Readonly<Record<string, unknown>> {
  return {
    id: CALENDAR_EVENT_REMINDER_JOB_ID,
    owner: 'capability' as const,
    capabilityId: 'event-watch',
    handlerId: CALENDAR_EVENT_REMINDER_JOB_ID,
    // 作业名必须双语（`job-title-localization-contract.md`）：运行日志与定时任务页都直接显示它，
    // 单写英文等于界面上出现内部名。
    title: { 'zh-CN': '日历事件提醒', 'en-US': 'Calendar event reminder' },
    audience: 'user' as const,
    trigger: { kind: 'interval' as const, intervalMs: CALENDAR_EVENT_REMINDER_INTERVAL_MS, anchor: 'lastComplete' as const },
    payload: {}
  }
}

/**
 * 读设置只有两种结果，**没有「默认值」这一种**：文件坏了不等于读者关掉了。
 * 读不到时调用方不许当成 `enabled: false`。
 */
export type CalendarReminderSettingsRead =
  | Readonly<{ state: 'readable'; settings: CalendarReminderSettings }>
  | Readonly<{ state: 'unreadable' }>

export type CalendarEventReminderDeps = Readonly<{
  readSettings: () => CalendarReminderSettingsRead
  /** 未来窗口内的事件；**读不到时给 unavailable**，调用方不许把它当成「没有」。 */
  readEvents: () => CalendarReminderEventRead
  /** 按（事件键, 语言）取已出稿的解读正文（用户 2026-12-11）：不传＝这一路没接，就不带解读，也不写占位。 */
  interpretationTextOf?: (eventKey: string, language: 'zh-CN' | 'en-US') => string | undefined
  submit: (request: NotificationSubmitRequest) => Promise<unknown>
  now: () => string
  /** 读者设置时区；**只用于显示**，判断只认 UTC。 */
  timeZone: () => string
  log?: (line: Readonly<
    | { kind: 'skipped'; reason: CalendarReminderSkipReason; count: number; detail?: string }
    | { kind: 'submitted'; count: number }
  >) => void
  /**
   * 日期类（市场结构日 / 节假日 / 期权重要到期）的当天事实：**由装配处用既有读口算好交进来**，
   * 作业只负责「到点没有」与合并措辞。不给就不发这一类（不是「明天没有」）。
   */
  readDayTypeSources?: (day: string) => CalendarDayTypeSources
  /**
   * 写一行播报记录（用户 2026-12-04）：供「十二生肖殿」时间轴读取。
   *
   * 2026-12-09「记录先修」：**成了 `delivered`、没成 `failed` 带失败码**——以前只写真发出去的，
   * 「这一场没播」与「播了没发出去」在记录里分不开。殿上读口只取 `delivered`。
   */
  recordBroadcast?: (row: CalendarBroadcastLogWrite) => void
  /**
   * 这一批是否已经记过任何一行（`auto:<dedupeKey>` 前缀）。单档错过只在**没发过**时补一行 `skipped`：
   * 已经发过的档位不再补「错过」，否则复盘区会把成功的一档也写成错过。
   */
  hasBroadcastRecorded?: (idPrefix: string) => boolean
  /** 选「前一天 20:00」用的本地时刻（读者时区）；缺省用 `timeZone` 现算。 */
  localClock?: (nowIso: string, timeZone: string) => Readonly<{ hour: number; day: string }>
  /**
   * **发布到点 / 值落库后的一次回调**（2026-12-15：解读的自动触发挂在这条链上）。
   * 判据在 `releaseInterpretationDue`：值已落库 + 发布后 45 分钟窗内，不扫历史、不放宽窗。
   * 不接＝没有这条链（测试与演示装配），**不影响播报**。
   */
  onReleaseLanded?: (eventKeys: readonly string[]) => void
}>

export type CalendarEventReminderRunResult = Readonly<{
  submitted: readonly CalendarBroadcastCandidate[]
  skipped: Readonly<Partial<Record<CalendarReminderSkipReason, number>>>
}>

/**
 * **发布前播报**的提交请求（用户 2026-12-03）：只送手机、带官网页。
 *
 * 三条口径写在这里，别处不许再拼一遍：
 * - `narrowedDisruptionLevels: ['channel']`：**只走手机**——不进通知中心（中心只收异常）；
 * - 官网页**只在正文之外**：`open-external` 动作带 `url`，平台在推送末尾附一行；正文里不写 URL，
 *   否则一条推送出现两份地址；
 * - 没有 `officialUrl` 就不产出动作：宁可没有链接，也不拿机构主页顶。
 */
export function buildCalendarBroadcastRequest(
  candidate: CalendarReminderCandidate,
  deps: Pick<CalendarEventReminderDeps, 'now' | 'timeZone'>
): NotificationSubmitRequest {
  return {
    eventTypeId: CALENDAR_EVENT_UPCOMING_EVENT_ID,
    // 谁产出了这条推送（通道线 2026-12-06；2026-12-15 改成按角色表取，不再写死退役 id）：
    // 手机回复时按它把问题落回辰龙那条线。取不到就整个字段不出现——不许回落退役 id。
    ...macroCalendarAuthorField(),
    dedupeVars: {
      builder: 'template',
      vars: {
        /**
         * **这一批的国家必须在键里**（2026-12-14 真机）：以前写死 `'release'`，同刻三国的 60 分钟档
         * 共用 `calendar-broadcast:release:{时刻}:60`——平台判成同一条，后两条被合并，手机只收到
         * CA 那条，DE/KR 记成 `push-not-attempted`。
         *
         * 国家放进**批身份这一格**（`release:CA`），与日型那条 `daytype:<日>` 同一个约定：
         * 这一格本来就是「哪一批」，不是事件键。没国家（历史行）就不带后缀。
         */
        eventKey: candidate.countryCode === undefined ? 'release' : `release:${candidate.countryCode}`,
        scheduledAt: candidate.scheduledAt,
        offsetMinutes: String(candidate.offsetMinutes)
      }
    },
    rendered: renderCalendarBroadcastSentence({ candidate, timeZone: deps.timeZone() }),
    // 用户 2026-12-04：播报**不再挂官网页**（截图里链接与预览卡都不要）。不传动作＝没有外链。
    actions: [],
    // 只送手机：批准表里有 center，这里按次收窄掉它（收窄只能变窄，不会超出批准档）。
    narrowedDisruptionLevels: ['channel'],
    occurredAt: deps.now()
  }
}

export function registerCalendarEventReminderJob(
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule'>,
  deps: CalendarEventReminderDeps
): Readonly<{
  runOnce: () => Promise<CalendarEventReminderRunResult>
  applySchedule: (enabled: boolean) => void
}> {
  /** 这一拍发出去的日期类候选（只为回报结果；正文与键在上面那个请求里）。 */
  let dayTypeCandidate: CalendarReminderCandidate | undefined

  /** 日期类那一条的提交请求；不在 20:00 那一拍、或明天没有、或源读不到 → `undefined`。 */
  function buildDayTypeRequest(enabled: boolean): NotificationSubmitRequest | undefined {
    dayTypeCandidate = undefined
    if (!enabled || deps.readDayTypeSources === undefined) return undefined
    const clock = localClockOf(deps.now(), deps.timeZone())
    // 20 点那一拍（扫描 5 分钟一次）：同一天重复扫到由平台按同一个键合并。
    if (clock.hour !== 20) return undefined
    const day = tomorrowOf(clock.day)
    const built = buildCalendarDayTypeBroadcast({ ...deps.readDayTypeSources(day), day })
    if (built.state !== 'send') {
      if (built.state === 'unavailable') {
        deps.log?.({ kind: 'skipped', reason: 'settings-unreadable', count: 0 })
      }
      return undefined
    }
    dayTypeCandidate = {
      scheduledAt: `${built.day}T00:00:00.000Z`,
      offsetMinutes: 1440,
      remainingMinutes: 0,
      items: built.items.map((item) => ({ eventKey: `daytype:${built.day}`, title: item.label['zh-CN'] })),
      dedupeKey: built.dedupeKey
    }
    const author = macroCalendarAuthor()
    // 同一条推送：日期类那条也记角色，否则回复「明天有什么」会落回默认角色。取不到就不发这一条
    // （整趟由 `runOnce` 在提交前统一挡掉；这里兜住直接调本函数的路径）。
    if (author === undefined) return undefined
    return {
      eventTypeId: CALENDAR_EVENT_UPCOMING_EVENT_ID,
      sourceAgentId: author,
      dedupeVars: {
        builder: 'template',
        // 日期类没有国家（三类事项并成一条全球日程），`xx` 与发布播报同一约定。
        vars: { eventKey: `daytype:${built.day}`, countryCode: 'xx',
          scheduledAt: `${built.day}T00:00:00.000Z`, offsetMinutes: 'daytype' }
      },
      rendered: {
        // 标题只放徽记那句（用户 2026-12-05）：日期类与发布类是同一个「丑牛播报」，
        // 读者在手机上一眼看出是谁播的；具体哪一天由正文说（`明天（12-06）：…`）。
        'zh-CN': { title: calendarBroadcastNotifTitle('zh-CN'), body: built.rendered['zh-CN'], reason: '你打开了日历事件的发布前播报。' },
        'en-US': { title: calendarBroadcastNotifTitle('en-US'), body: built.rendered['en-US'], reason: 'You turned on the pre-release broadcast for calendar events.' }
      },
      actions: [],
      narrowedDisruptionLevels: ['channel'],
      occurredAt: deps.now()
    }
  }

  const runOnce = async (): Promise<CalendarEventReminderRunResult> => {
    const read = deps.readSettings()
    // 读不到设置：这一轮**什么都不判**。既不说「关着」（那是替读者关掉提醒），也不按默认去推。
    // 页面那一行会显示「读不到」，日志里留一条，读者与诊断都看得见。
    if (read.state === 'unreadable') {
      deps.log?.({ kind: 'skipped', reason: 'settings-unreadable', count: 1 })
      return { submitted: [], skipped: { 'settings-unreadable': 1 } }
    }
    const settings = read.settings
    // 读不到就是读不到：不发、记具名原因，**不许**说成「接下来没有要关注的发布」。
    const eventsRead = settings.enabled ? deps.readEvents() : ({ state: 'available', events: [] } as const)
    /**
     * **发布到点 / 值晚到 → 解读**：判据抽在 `releaseInterpretationDue`（值已落库 + 45 分钟窗）。
     * 今天是值 30 分钟后才落库，旧判据「最近 5 分钟内到点」喊完就再没人看，四个 high 全漏。
     */
    if (eventsRead.state === 'available' && deps.onReleaseLanded !== undefined) {
      const dueKeys = dueInterpretationEventKeys(eventsRead.events, deps.now())
      if (dueKeys.length > 0) deps.onReleaseLanded(dueKeys)
    }
    if (eventsRead.state === 'unavailable') {
      deps.log?.({ kind: 'skipped', reason: 'calendar-unreadable', count: 1 })
      return { submitted: [], skipped: { 'calendar-unreadable': 1 } }
    }
    const selection = selectCalendarReleaseBroadcasts({
      events: eventsRead.events,
      settings,
      now: deps.now(),
      ...(deps.interpretationTextOf === undefined ? {} : { interpretationTextOf: deps.interpretationTextOf })
    })
    for (const [reason, count] of Object.entries(selection.skipped)) {
      if (count > 0) deps.log?.({ kind: 'skipped', reason: reason as CalendarReminderSkipReason, count })
    }
    /**
     * **单档错过了要留一行，不能只剩空白**（用户 2026-12-09）：这一档过了窗口就再也不会发，
     * 页面上以前和「没发生」一样。只在没记过任何行时补，已经发过的档位不再补「错过」。
     * `submit_state='skipped'` 不进已发布栏，只在复盘区的尝试列表里可见。
     */
    for (const missed of selection.missed) {
      const idPrefix = `auto:${missed.dedupeKey}`
      if (deps.hasBroadcastRecorded?.(idPrefix) === true) continue
      deps.recordBroadcast?.({
        id: idPrefix,
        trigger: 'auto',
        slot: calendarBroadcastSlotOf(missed.offsetMinutes),
        scheduledAt: missed.scheduledAt,
        ...(missed.countryCode === undefined ? {} : { countryCode: missed.countryCode }),
        items: missed.items.map((item) => item.title),
        objectNames: objectNamesOf(missed.items),
        workLogFacts: workLogFactsOf(missed.items),
        summary: missed.items.map((item) => item.title).join(' · '),
        submit: { state: 'skipped', failureCode: 'missed-window' },
        submittedAt: deps.now()
      })
    }
    const submitted: CalendarBroadcastCandidate[] = []
    /** 提交了、但手机那一跳没成：记具名原因，**记录里也落一行 `failed`**（用户 2026-12-09）。 */
    const undelivered: string[] = []
    /**
     * 一条播报的失败行。**殿上不显示它**（读口只取 `delivered`），但它必须留在记录里：
     * 否则「这一场没播」和「播了没发出去」只有 `app.log` 能分，页面上一律是「没有」。
     */
    /**
     * 这一批的期次与机构预期（2026-12-11）：殿上那一行要用，且只许来自**同一批的同一个对象**——
     * 取不到就不带，绝不拿「最近一次能取到的预期」顶本期（期次错比留空更难发现）。
     */
    const factOf = (candidate: CalendarReminderCandidate): Readonly<{ periodKey?: string; consensus?: string }> => {
      const first = candidate.items[0]
      return first === undefined ? {} : {
        ...(first.periodKey === undefined ? {} : { periodKey: first.periodKey }),
        ...(first.consensus === undefined ? {} : { consensus: first.consensus })
      }
    }
    const recordFailed = (candidate: CalendarReminderCandidate, failureCode: string): void => {
      deps.recordBroadcast?.({
        id: `auto:${candidate.dedupeKey}`,
        trigger: 'auto',
        slot: calendarBroadcastSlotOf(candidate.offsetMinutes),
        scheduledAt: candidate.scheduledAt,
        ...(candidate.countryCode === undefined ? {} : { countryCode: candidate.countryCode }),
        ...factOf(candidate),
        items: candidate.items.map((item) => item.title),
        objectNames: objectNamesOf(candidate.items),
        workLogFacts: workLogFactsOf(candidate.items),
        summary: broadcastSummary(candidate),
        submit: { state: 'failed', failureCode },
        submittedAt: deps.now()
      })
    }
    /**
     * **署不出作者就整趟不发**（Chief 2026-12-15）：角色表里没有辰龙那行＝装配坏了。
     * 这一拍每一条候选都不提交，也不回落到已退役的 `macro-event-analyst`；
     * 但**不静默**——每条落一行 `skipped` 带具名原因，复盘区看得见「这一拍没发」。
     */
    if (macroCalendarAuthor() === undefined) {
      for (const candidate of selection.candidates) {
        deps.recordBroadcast?.({
          id: `auto:${candidate.dedupeKey}`,
          trigger: 'auto',
          slot: calendarBroadcastSlotOf(candidate.offsetMinutes),
          scheduledAt: candidate.scheduledAt,
          ...(candidate.countryCode === undefined ? {} : { countryCode: candidate.countryCode }),
          ...factOf(candidate),
          items: candidate.items.map((item) => item.title),
          objectNames: objectNamesOf(candidate.items),
          workLogFacts: workLogFactsOf(candidate.items),
          summary: broadcastSummary(candidate),
          submit: { state: 'skipped', failureCode: 'agent-role-missing' },
          submittedAt: deps.now()
        })
      }
      return { submitted: [], skipped: {} }
    }
    for (const candidate of selection.candidates) {
      // 一条提交失败不该让这一批剩下的都不发：每条独立，失败留给下一轮（键相同→合并）。
      try {
        const receipt = await deps.submit(buildCalendarBroadcastRequest(candidate, deps))
        const sent = calendarBroadcastDelivery(receipt)
        // 平台判同键合并：既不是失败，也不是这一次的投递——两边都不写（2026-12-15 的假失败）。
        if (sent.merged === true) {
          deps.log?.({ kind: 'skipped', reason: 'not-delivered', count: 1, detail: 'dedupe-key-merged' })
          continue
        }
        if (!sent.delivered) {
          const failureCode = sent.reason ?? 'channel-rejected'
          undelivered.push(failureCode)
          recordFailed(candidate, failureCode)
          continue
        }
        submitted.push(candidate)
        // 手机那一跳被受理了才写 `delivered` 行：殿上那一行只代表真的发到手机了。
        deps.recordBroadcast?.({
          id: `auto:${candidate.dedupeKey}`,
          trigger: 'auto',
          slot: calendarBroadcastSlotOf(candidate.offsetMinutes),
          scheduledAt: candidate.scheduledAt,
          ...(candidate.countryCode === undefined ? {} : { countryCode: candidate.countryCode }),
          ...factOf(candidate),
          items: candidate.items.map((item) => item.title),
          objectNames: objectNamesOf(candidate.items),
          workLogFacts: workLogFactsOf(candidate.items),
          summary: broadcastSummary(candidate),
          submit: { state: 'delivered' },
          submittedAt: deps.now()
        })
        void emitCalendarBroadcastMaterialCandidates({ items: calendarBroadcastMaterialItemsOf(candidate.items, candidate.scheduledAt), timeZone: deps.timeZone() })
      } catch {
        // 采集与日历本身不受影响；平台的诊断里有这次失败。记录里落一行 `failed`，
        // 让「提交这一跳炸了」也能在播报记录里查到，而不是只在日志里。
        recordFailed(candidate, 'submit-error')
      }
    }
    /**
     * **日期类：前一日 20:00 说一条「明天：…」**（用户 2026-12-03 23:3x）。
     *
     * 只在这个点发：不看四档、不按对象拆；同一天几项并成一句。读不到源时不发（并记具名原因），
     * **绝不写「明天没有」**——那会把「我们没读到」说成「市场很安静」。
     */
    const dayType = buildDayTypeRequest(settings.enabled)
    if (dayType !== undefined && dayTypeCandidate !== undefined) {
      const candidate = dayTypeCandidate
      /** 日期类的摘要：正文首行（它本身就是这一句「明天（12-06）：…」）。 */
      const summary = dayType.rendered?.['zh-CN']?.body.split('\n')[0] ?? ''
      const record = (submit: CalendarBroadcastLogWrite['submit']): void => {
        deps.recordBroadcast?.({
          id: `auto:${candidate.dedupeKey}`,
          trigger: 'auto',
          slot: 'daytype',
          scheduledAt: candidate.scheduledAt,
          items: candidate.items.map((item) => item.title),
          objectNames: objectNamesOf(candidate.items),
          workLogFacts: workLogFactsOf(candidate.items),
          summary,
          submit,
          submittedAt: deps.now()
        })
      }
      try {
        const receipt = await deps.submit(dayType)
        const sent = calendarBroadcastDelivery(receipt)
        if (sent.merged === true) {
          // 日期类同样：同键已由前一次提交处理，不写失败行。
          deps.log?.({ kind: 'skipped', reason: 'not-delivered', count: 1, detail: 'dedupe-key-merged' })
        } else if (!sent.delivered) {
          const failureCode = sent.reason ?? 'channel-rejected'
          undelivered.push(failureCode)
          // 日期类没发出去也留一行：这一条正是「殿上永远看不到」的那种。
          record({ state: 'failed', failureCode })
        } else {
          submitted.push(candidate)
          // 日期类也是丑牛播报：手机那一跳被受理后同样写一行记录（用户 2026-12-05）——
          // 不写的话「十二生肖殿」上永远看不到这一条，而它确实发到手机了。
          record({ state: 'delivered' })
        }
      } catch {
        // 与逐条播报同一规矩：一条失败不影响别的，下一拍同键会再试；记录里落失败行。
        record({ state: 'failed', failureCode: 'submit-error' })
      }
    }
    if (submitted.length > 0) deps.log?.({ kind: 'submitted', count: submitted.length })
    // 没发到手机的每一条都留具名原因：殿上不写行，日志里一定要查得到（否则就是「静默丢失」）。
    for (const reason of undelivered) deps.log?.({ kind: 'skipped', reason: 'not-delivered', count: 1, detail: reason })
    return { submitted, skipped: withUndelivered(selection.skipped, undelivered) }
  }

  jobRuntime.registerHandler(CALENDAR_EVENT_REMINDER_JOB_ID, async () => { await runOnce() })

  const applySchedule = (enabled: boolean): void => {
    if (enabled) jobRuntime.setSchedule(calendarEventReminderDefinition() as never)
    else jobRuntime.removeSchedule(CALENDAR_EVENT_REMINDER_JOB_ID)
  }

  // 重启自行重建：注册发生在每次启动，开着就排上；关着就确保没有残留。
  // **读不到时不动排程**：当成关着会把提醒静默停掉，当成开着会推读者没要的——两种都是编事实。
  const boot = deps.readSettings()
  if (boot.state === 'readable') applySchedule(boot.settings.enabled)
  else deps.log?.({ kind: 'skipped', reason: 'settings-unreadable', count: 1 })

  return { runOnce, applySchedule }
}

/** 读者时区的「几点」与「哪一天」：只用于「前一日 20:00」这一个时点，不参与任何时刻换算。 */
export function localClockOf(nowIso: string, timeZone: string): Readonly<{ hour: number; day: string }> {
  const at = new Date(nowIso)
  if (!Number.isFinite(at.getTime())) return { hour: -1, day: '' }
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false
    }).formatToParts(at)
    const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? ''
    // `en-CA` 的 hour 在 24 点边界可能给 "24"：按 0 点记。
    const hour = Number(pick('hour')) % 24
    return { hour: Number.isFinite(hour) ? hour : -1, day: `${pick('year')}-${pick('month')}-${pick('day')}` }
  } catch { return { hour: -1, day: '' } }
}

/** 本地日期的次日（`YYYY-MM-DD` + 1 天，纯日历运算，不涉及时区换算）。 */
export function tomorrowOf(day: string): string {
  const at = new Date(`${day}T00:00:00.000Z`)
  if (!Number.isFinite(at.getTime())) return day
  at.setUTCDate(at.getUTCDate() + 1)
  return at.toISOString().slice(0, 10)
}

/**
 * 记录行的一行摘要：**给人看的一句话**，不是结构化事实——对象名在 `items` 里，条数由它给。
 * 日期类那一拍不用它（它的摘要是正文首行）。
 */
function broadcastSummary(candidate: CalendarReminderCandidate): string {
  return candidate.remainingMinutes >= 0
    ? `${candidate.items.length} 条 · 还有 ${candidate.remainingMinutes} 分钟`
    : ''
}

/**
 * 把「没发到手机」的条数并进跳过统计（用户 2026-12-06）。
 *
 * 它与既有跳过原因**同一张表**：调用点只判一个字段就知道这一拍有没有真的推出去；
 * 不新造第二份计数器，也不把这些条记成 `submitted`（那正是「殿上已发布、手机没收到」的来源）。
 */
export function withUndelivered(
  skipped: Readonly<Partial<Record<CalendarReminderSkipReason, number>>>,
  undelivered: readonly string[]
): Readonly<Partial<Record<CalendarReminderSkipReason, number>>> {
  if (undelivered.length === 0) return skipped
  return { ...skipped, 'not-delivered': (skipped['not-delivered'] ?? 0) + undelivered.length }
}

/**
 * 殿行要的候选事实（用户 2026-12-11）：期次与**机构预期**只从这一批候选取。
 * 期次不按发布日反推；机构预期取不到就不带（盘口概率不算机构预期）。
 * 这两个值只进殿行参数，**不进播报日志表**。
 */
/** 殿上 `object` 只放纯指标名：有 `objectName` 用它；没有（如日期类标签）就用 `title`——那本来不带国家。 */
/**
 * 殿上对象格的名字（**合并同名、标测度**）：同一场里年率/月率常常同名，
 * 直接并起来就是「X + X」（用户 2026-12-14 截图）。合并规则只在 `objectNamesMergedOf` 一处。
 */
function objectNamesOf(items: readonly { objectName?: string; title: string; measure?: string }[]): readonly string[] {
  return objectNamesMergedOf(items)
}

/**
 * 殿行要的候选事实：**逐条**带期次与机构预期（2026-12-15 真库：同一批九条里两种期次、
 * 四条预期各不相同、六条没有预期）。以前只取第一条铺满整批，九条里六条期次写错、八条预期写错。
 */
function workLogFactsOf(
  items: readonly { periodKey?: string; consensus?: string }[]
): { items: readonly Readonly<{ periodKey?: string; consensus?: string }>[] } {
  return Object.freeze({ items: Object.freeze(items.map((item) => Object.freeze({
    ...(item.periodKey === undefined ? {} : { periodKey: item.periodKey }),
    ...(item.consensus === undefined ? {} : { consensus: item.consensus })
  }))) })
}
