/**
 * 日历播报那一行（用户 2026-12-04）：**不是分析行**。
 *
 * 播报在手机上发出去了，殿上却什么都没有——所以播报提交成功后日历线记一行（日历库），
 * 时间轴按这里这个形状把它放上去。与日报那一行同一条做法：没有组、没有运行、身份在 `broadcastRef`，
 * 一期/一次一条，重新提交不新增行。
 *
 * 这里只有**形状与映射**：读口由日历线给（只读），时间轴不碰那份库。
 */
import type { CalendarBroadcastSubmitState } from '../macro-calendar/calendarBroadcastLog'

export type CalendarBroadcastTier = '24h' | '2h' | '1h' | '10min' | 'manual' | 'daytype' | 'other'

/**
 * 播报档位的闭集：四档节奏、手动那一条、日期类合并成的一拍（前一天 20:00），以及「以后加的档」。
 *
 * 为什么留 `other`：档位不是这一行给读者看的东西（身份看徽记，摘要是正文首行），所以认不出的档
 * 也不该让整栏读不到——真实播报**必须**仍然上殿，只是不谎报它是哪一档。
 */
const KNOWN_TIERS: readonly string[] = Object.freeze(['24h', '2h', '1h', '10min', 'manual', 'daytype'])
export type CalendarBroadcastTriggerMode = 'manual' | 'auto'

/** 日历线记录的一行播报（他们那一侧的读口就按这个形状交付）。 */
export type CalendarBroadcastRecord = Readonly<{
  /** 一行一次提交：同一次提交重跑不新增行。 */
  id: string
  /** 手动（读者点「未来 24 小时发到手机」）还是自动（四档节奏）。 */
  triggerMode: CalendarBroadcastTriggerMode
  /** 哪一档：24h / 2h / 1h / 10min / manual。 */
  tier: CalendarBroadcastTier
  /** 这一条播的是哪一场发布（发布时刻）；同一场发布只播一次，分批按它成组。 */
  scheduledAt: string
  /** 这条消息里列了几个对象。 */
  itemCount: number
  /** 正文摘要（首行/前两行）；播报没有正文摘要就不给，殿上那一行也就不画摘要。 */
  summary?: string
  /** 提交成功的时刻：殿上按它排位置。 */
  submittedAt: string
}>

export type RendererBroadcastEntry = Readonly<{
  id: string
  kind: 'broadcast'
  status: 'published'
  occurredAt: string
  eventGroupId: null
  analysisRunId: null
  summaryRef: null
  safeTitle: string
  safeExcerpt: string | null
  version: 1
  runKey: string
  category: 'calendarBroadcast'
  broadcastRef: Readonly<{ scheduledAt: string; triggerMode: CalendarBroadcastTriggerMode; tier: CalendarBroadcastTier; itemCount: number }>
}>

/** 日历库那一行的字段（两侧字段名不同，映射只在下面的两个函数里）。 */
export type CalendarBroadcastListRow = Readonly<{
  id: string
  trigger: 'manual' | 'auto'
  slot: string
  scheduledAt: string
  itemCount: number
  summary: string
  submittedAt: string
}>

/**
 * 复盘用的那一行：同一批播报的一次尝试，**带提交结果**。
 *
 * 与已发布那一行是同一张表的两把读法：`list` 只给 `delivered`，这里给全部尝试——
 * `submitState` 原样带过来，界面才分得清「发出去了」和「试过但没发出去」。
 */
export type CalendarBroadcastAttemptRow = CalendarBroadcastListRow & Readonly<{
  /** 这一批列出来的对象名（逐条；殿上那一行只写「第一条 等 N 条」）。 */
  items: readonly string[]
  /** 数据线那张表的五值联合（2026-12-09 扩的），原样带过来，别在这里抄一份。 */
  submitState: CalendarBroadcastSubmitState
  failureCode?: string
}>

/**
 * 日历库那一行 → 时间轴这一行的口径（字段名两侧不同，映射只在这里）。
 *
 * 她的行：`trigger` / `slot` / `summary`；我的行：`triggerMode` / `tier` / `summary`。
 * 她多一个 `countryCode`：这一行不按国家分（一行代表一次提交，批内可能同国也可能多国），所以不带。
 */
export function calendarBroadcastRecordOf(row: CalendarBroadcastListRow): CalendarBroadcastRecord {
  return Object.freeze({
    id: row.id,
    triggerMode: row.trigger,
    tier: (KNOWN_TIERS.includes(row.slot) ? row.slot : 'other') as CalendarBroadcastTier,
    scheduledAt: row.scheduledAt,
    itemCount: row.itemCount,
    summary: row.summary,
    submittedAt: row.submittedAt
  })
}

/**
 * 复盘行 → 页面那一栏的行。**它永远不进「已发布」列表**：`submitState` 在这里如实带着，
 * 失败的尝试只出现在 `broadcastAttempts` 这个键下。
 *
 * `failureCode` 缺席写成 `null`（不是空串）：界面据此判断「这里有没有原因可写」。
 */
export type CalendarBroadcastAttemptRecord = Readonly<{
  id: string
  /** 提交时刻：与已发布那一行同一个口径，复盘按它倒序。 */
  occurredAt: string
  triggerMode: CalendarBroadcastTriggerMode
  tier: CalendarBroadcastTier
  scheduledAt: string
  itemCount: number
  /** 对象名逐条带过来：复盘那一行要写「第一条 等 N 条」，不能只剩一个数。 */
  items: readonly string[]
  summary: string | null
  /** 复盘那一行对内统一成两档（见 `calendarBroadcastAttemptOf` 的映射）；原始值在数据线那张表里。 */
  submitState: 'delivered' | 'failed'
  failureCode: string | null
}>

export function calendarBroadcastAttemptOf(row: CalendarBroadcastAttemptRow): CalendarBroadcastAttemptRecord {
  const summary = row.summary?.trim()
  return Object.freeze({
    id: row.id,
    occurredAt: row.submittedAt,
    triggerMode: row.trigger,
    tier: (KNOWN_TIERS.includes(row.slot) ? row.slot : 'other') as CalendarBroadcastTier,
    scheduledAt: row.scheduledAt,
    itemCount: row.itemCount,
    items: Object.freeze([...row.items]),
    summary: summary === undefined || summary === '' ? null : summary,
    submitState: row.submitState === 'submitted' || row.submitState === 'partial' ? 'delivered' : 'failed',
    // `partial` 是「发了一部分」：结果按 delivered 记（确实发出去了），原因另写一句。
    failureCode: (row.submitState === 'partial' && (row.failureCode === undefined || row.failureCode === '')
      ? 'broadcast-partial'
      : row.failureCode === undefined || row.failureCode === '' ? null : row.failureCode),
  })
}

/** 播报记录 → 时间轴那一行（一条一次提交；位置按提交时刻，不按发布时刻）。 */
export function rendererBroadcastEntryOf(row: CalendarBroadcastRecord): RendererBroadcastEntry {
  const summary = row.summary?.trim()
  return Object.freeze({
    id: row.id,
    kind: 'broadcast' as const,
    status: 'published' as const,
    occurredAt: row.submittedAt,
    eventGroupId: null,
    analysisRunId: null,
    summaryRef: null,
    safeTitle: row.tier,
    safeExcerpt: summary === undefined || summary === '' ? null : summary,
    version: 1 as const,
    runKey: row.id,
    category: 'calendarBroadcast' as const,
    broadcastRef: Object.freeze({
      scheduledAt: row.scheduledAt, triggerMode: row.triggerMode, tier: row.tier, itemCount: row.itemCount
    })
  })
}

/**
 * 日历线交出来的两把读口（`calendarBroadcastReadout` 就是这个形状）。
 * 两把都要：只有 `list` 时，「失败了、为什么失败、试了几次」在殿上仍然看不到。
 */
export type CalendarBroadcastReads = Readonly<{
  list: () => readonly CalendarBroadcastListRow[]
  listAttempts: () => readonly CalendarBroadcastAttemptRow[]
}>

/**
 * 只读口 → 时间轴那一栏要的那个函数（装配里一行接上）。
 *
 * 结果里两栏**分开**：`rows` 只含已发布（殿上「已发布」列表只读它），`attempts` 是全部尝试
 * （复盘用，含失败那一行与失败码）。不许把失败尝试混进 `rows`——那会让读者以为手机上收到过。
 *
 * **读失败写成 `unavailable`，不是空数组**：空数组只有一个含义——这段确实没有播报/尝试。
 * 把抛错吞成空，读者会以为手机收到的那两条根本没发过。
 */
export function createCalendarBroadcastReader(
  reads: CalendarBroadcastReads
): (range: Readonly<{ from: string; to: string }>) => Promise<
  | Readonly<{
      state: 'available'
      rows: readonly CalendarBroadcastRecord[]
      attempts: readonly CalendarBroadcastAttemptRecord[]
    }>
  | Readonly<{ state: 'unavailable'; failureCode: string; detail?: string }>
> {
  return async (range) => {
    void range
    try {
      return Object.freeze({
        state: 'available' as const,
        rows: Object.freeze(reads.list().map(calendarBroadcastRecordOf)),
        attempts: Object.freeze(reads.listAttempts().map(calendarBroadcastAttemptOf))
      })
    } catch (error) {
      return Object.freeze({
        state: 'unavailable' as const,
        failureCode: 'broadcast-log-unreadable' as const,
        detail: error instanceof Error ? error.message : String(error)
      })
    }
  }
}
