/**
 * 日历播报进殿时那一行的**对象与摘要**（用户 2026-12-11：殿上「只有打卡没有内容」）。
 *
 * 边界（写点层是十二生肖共用的，所以这一份只算日历播报自己的东西）：
 * 1. **参数，不是句子**：`titleParams` 只放名字与数字，拼句交给渲染侧的 `titleKey`——否则英文界面
 *    会看到中文（产品的原话：「存进去的后果是英文界面下这行仍是中文」）。
 * 2. **期次与发布日分开**，各自带「期」「发布」后缀：12-10 发的是 11 月期的数，写成「12 月发布」
 *    会让人以为分析的是 12 月的数字。
 * 3. **播报行是发布前的快照**：摘要只写「预期 X · 待公布」，**不许出现实际值、偏离、方向词**。
 *    实际值与方向属于 W8 解读行；历史播报行不许回填。
 * 4. 三处「没有」不互相顶替：事件名取不到 → 不给 `object`（渲染侧落既有的 `objectMissing` 键）；
 *    整条定位不到 → `eventLocated: false`；有事件但这次没内容 → 摘要就是不出现。
 * 5. **`object` 只放指标名**（用户 2026-12-11）：国家是这一批的属性（`countryCode`），不进这一格；
 *    同刻多件事 ≤3 条写 `A + B + C`，超过写 `A 等 N 条`（N = 本批实际条数，不是截断后的条数）。
 */

/** 这一行是哪一类动作（固定枚举值，渲染侧据此选标题键）。 */
export const CALENDAR_BROADCAST_WORK_LOG_TRIGGER = 'calendar-broadcast' as const

export type CalendarBroadcastWorkLogContent = Readonly<{
  titleParams: Readonly<{
    trigger: typeof CALENDAR_BROADCAST_WORK_LOG_TRIGGER
    /** 事件名（数据，不是句子）；取不到就不给这个键。 */
    object?: string
    /** `2026-11 期`；期次原样，不换算成月份。 */
    period?: string
    /** `12-10 发布`；发布日与被播报的期次是两个事实。 */
    releasedOn?: string
    /**
     * 事件整条定位不到（身份解不出）：与「事件名未提供」是两件事。
     * 存的是**情况码**（渲染侧据此选那句文案），不是布尔——参数只放字符串与数字。
     */
    situation?: 'event-not-located'
  }>
  payload: Readonly<{
    /** 发布前快照：`预期 3.7% · 待公布`；预期取不到就是 `机构预期未取到`。 */
    summary?: string
  }>
}>

/** 预期取不到时的固定说法（与发布解读、通知同口径：这时**不许**出现方向词）。 */
export const CALENDAR_BROADCAST_CONSENSUS_MISSING = '机构预期未取到' as const
/** 待公布：播报发出时实际值还没出来。 */
export const CALENDAR_BROADCAST_AWAITING = '待公布' as const

/**
 * 从**这一批播报自己的事实**生成两个字段。只搬运既有值，不猜：
 * 事件名/期次/发布日/预期，任一取不到就按上面的规矩缺省，不编。
 */
export function calendarBroadcastWorkLogContentOf(input: Readonly<{
  /** 标准表事件的稳定身份；空空如也就说明这一行定位不到事件。 */
  eventKey?: string
  eventName?: string
  /**
   * 这一批的**全部对象**（同一时刻可能同发几件事，例如非农 + 失业率 + 时薪）。
   * 给了就用它；只取第一条会让管理者以为当时只播了一件事。
   * **必须是纯指标名**：调用方给带国家的展示名，殿上 `object` 就会把国家读成对象的一部分。
   */
  objects?: readonly string[]
  periodKey?: string
  /** 这一批的发布时刻（UTC ISO）。 */
  scheduledAt?: string
  /** 机构预期（展示串）；取不到就不传。 */
  consensus?: string
}>): CalendarBroadcastWorkLogContent {
  const located = typeof input.eventKey === 'string' && input.eventKey.trim() !== ''
  const object = objectDisplayOf(input.objects, input.eventName)
  const period = periodDisplayOf(input.periodKey)
  const releasedOn = releaseDayDisplayOf(input.scheduledAt)
  const consensus = typeof input.consensus === 'string' && input.consensus.trim() !== ''
    ? input.consensus.trim() : undefined
  return Object.freeze({
    titleParams: Object.freeze({
      trigger: CALENDAR_BROADCAST_WORK_LOG_TRIGGER,
      ...(object === undefined ? {} : { object }),
      ...(period === undefined ? {} : { period }),
      ...(releasedOn === undefined ? {} : { releasedOn }),
      ...(located ? {} : { situation: 'event-not-located' as const })
    }),
    payload: Object.freeze({
      /**
       * 快照句：只有预期与「待公布」。**没有实际值、没有偏离、没有方向词**——
       * 这一刻它们还不存在，写进去就只能是回填或编造。
       */
      summary: consensus === undefined
        ? CALENDAR_BROADCAST_CONSENSUS_MISSING
        : `预期 ${consensus} · ${CALENDAR_BROADCAST_AWAITING}`
    })
  })
}

/**
 * 对象：一条就用它的名字；多条按**发布顺序**并列，放不下写「首条等 N 条」。
 * 不拆成多行——一条播报行就是一次播报。
 */
function objectDisplayOf(objects: readonly string[] | undefined, single: string | undefined): string | undefined {
  const names = (objects ?? (single === undefined ? [] : [single]))
    .map((name) => name.trim())
    .filter((name) => name !== '')
  if (names.length === 0) return undefined
  if (names.length <= 3) return names.join(' + ')
  return `${names[0]} 等 ${names.length} 条`
}

/** `2026-11` → `2026-11 期`；说不出来的期次不给这一项。 */
function periodDisplayOf(periodKey: string | undefined): string | undefined {
  if (typeof periodKey !== 'string') return undefined
  const trimmed = periodKey.trim()
  if (!/^\d{4}-(?:\d{2}|M\d{2})$/u.test(trimmed)) return undefined
  return `${trimmed} 期`
}

/** `2026-12-10T13:30:00.000Z` → `12-10 发布`；解析不出来就不给这一项。 */
function releaseDayDisplayOf(scheduledAt: string | undefined): string | undefined {
  if (typeof scheduledAt !== 'string') return undefined
  const at = Date.parse(scheduledAt)
  if (!Number.isFinite(at)) return undefined
  const iso = new Date(at).toISOString()
  return `${iso.slice(5, 7)}-${iso.slice(8, 10)} 发布`
}

/** 播报记录行 → 内容（装配处只留一行调用；字段名只在本文件写一次）。 */
export function calendarBroadcastWorkLogContentOfRecordedRow(row: Readonly<{
  items: readonly string[]
  scheduledAt: string
  itemKeys?: readonly string[]
  /** 纯指标名（不带国家）：殿上 `object` 只取它；没有这个字段的老调用点才退回 `items`。 */
  objectNames?: readonly string[]
  workLogFacts?: Readonly<{ periodKey?: string; consensus?: string }>
}>): CalendarBroadcastWorkLogContent {
  // `items` 是给读者看的展示名（`名字 · 国家`），`object` 只要指标名——两栏各取各的，不互相顶替。
  const objectNames = row.objectNames ?? row.items
  return calendarBroadcastWorkLogContentOf({
    ...(row.itemKeys?.[0] === undefined ? {} : { eventKey: row.itemKeys[0] }),
    ...(objectNames.length === 0 ? {} : { objects: objectNames }),
    ...(row.workLogFacts?.periodKey === undefined ? {} : { periodKey: row.workLogFacts.periodKey }),
    ...(row.workLogFacts?.consensus === undefined ? {} : { consensus: row.workLogFacts.consensus }),
    scheduledAt: row.scheduledAt
  })
}
