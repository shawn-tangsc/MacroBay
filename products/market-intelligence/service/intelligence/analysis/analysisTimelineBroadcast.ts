/**
 * 日历播报那一行（用户 2026-12-04）：**不是分析行**。
 *
 * 播报在手机上发出去了，殿上却什么都没有——所以播报提交成功后日历线记一行（日历库），
 * 时间轴按这里这个形状把它放上去。与日报那一行同一条做法：没有组、没有运行、身份在 `broadcastRef`，
 * 一期/一次一条，重新提交不新增行。
 *
 * 这里只有**形状与映射**：读口由日历线给（只读），时间轴不碰那份库。
 */
export type CalendarBroadcastTier = '24h' | '2h' | '1h' | '10min' | 'manual'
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
