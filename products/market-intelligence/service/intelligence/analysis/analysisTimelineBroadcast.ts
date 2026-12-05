/**
 * 日历播报那一行（用户 2026-12-04）：**不是分析行**。
 *
 * 播报在手机上发出去了，殿上却什么都没有——所以播报提交成功后日历线记一行（日历库），
 * 时间轴按这里这个形状把它放上去。与日报那一行同一条做法：没有组、没有运行、身份在 `broadcastRef`，
 * 一期/一次一条，重新提交不新增行。
 *
 * 这里只有**形状与映射**：读口由日历线给（只读），时间轴不碰那份库。
 */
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

/**
 * 日历库那一行 → 时间轴这一行的口径（字段名两侧不同，映射只在这里）。
 *
 * 她的行：`trigger` / `slot` / `summary`；我的行：`triggerMode` / `tier` / `summary`。
 * 她多一个 `countryCode`：这一行不按国家分（一行代表一次提交，批内可能同国也可能多国），所以不带。
 */
export function calendarBroadcastRecordOf(row: Readonly<{
  id: string
  trigger: 'manual' | 'auto'
  slot: string
  scheduledAt: string
  itemCount: number
  summary: string
  submittedAt: string
}>): CalendarBroadcastRecord {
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
 * 只读口 → 时间轴那一栏要的那个函数（装配里一行接上）。
 *
 * **读失败写成 `unavailable`，不是空数组**：空数组只有一个含义——这段确实没有播报。
 * 把抛错吞成空，读者会以为手机收到的那两条根本没发过。
 */
export function createCalendarBroadcastReader(
  list: () => readonly Parameters<typeof calendarBroadcastRecordOf>[0][]
): (range: Readonly<{ from: string; to: string }>) => Promise<
  | Readonly<{ state: 'available'; rows: readonly CalendarBroadcastRecord[] }>
  | Readonly<{ state: 'unavailable'; failureCode: string; detail?: string }>
> {
  return async (range) => {
    void range
    try {
      return Object.freeze({
        state: 'available' as const,
        rows: Object.freeze(list().map(calendarBroadcastRecordOf))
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
