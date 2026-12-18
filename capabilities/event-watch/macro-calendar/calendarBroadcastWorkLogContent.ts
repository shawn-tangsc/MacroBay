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
 *    整条定位不到 → `payload.situation = 'event-not-located'`（内部情况码，不进参数槽、不渲染），
 *    且**不写预期那句**（规则日程没有「机构预期」）；有事件但这次没内容 → 摘要就是不出现。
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
    /** `2026-11 期`；**批内期次全同**才写这一格（不同就走 `periods`）。 */
    period?: string
    /** 批内期次不止一种时写这一格（`2026-11 期 / 2026-12 期`）：**不许挑一个代表整批**。 */
    periods?: string
    /** `12-10 发布`；发布日与被播报的期次是两个事实。 */
    releasedOn?: string
  }>
  payload: Readonly<{
    /**
     * 发布前快照：`预期 3.7% · 待公布`；预期取不到就是 `机构预期未取到`。
     * **不适用预期的对象整句不出现**（规则日程/日期型：它没有「机构预期」这回事）。
     */
    summary?: string
    /**
     * **没发出去时给读者看的那一句**（2026-12-14 真机）：殿行上写着「未记录原因」，而库里明明有
     * `failure_code`。原因是码也先翻成人话再上屏——裸码读者看不懂，而「未记录原因」把唯一线索吃掉。
     * 机器码仍留在 `detailRef.failureCode`，两处各管一件事。
     */
    detail?: string
    /**
     * 事件整条定位不到（身份解不出）：与「事件名未提供」是两件事。
     *
     * **不放 `titleParams`**（2026-12-13）：那里是模板槽位，只放会印出来的词；模板没有
     * `{situation}` 槽，塞进去等于把内部情况码当成读者可见的参数。这里也**不渲染**——
     * 它留在这条记录自己的结构里，供事后回答「这行为什么没有期次/没有预期」。
     */
    situation?: 'event-not-located'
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
  /** 机构预期（展示串）；取不到就不传。单条用；多条批请用 `itemFacts`。 */
  consensus?: string
  /**
   * **这一行播报自己说的那句摘要**（日型播报：`明天（12-14）：期权到期`）。
   * 只在**定位不到事件**时用它：那时我们推不出「预期 X」，但读者要看得出「当时到底说了什么」。
   */
  ownSummary?: string
  /**
   * **日型档**（`daytype`）：说的是**发生日**，不是发布日——`期权到期` 的 12-14 是到期那天。
   * 这一档不写 `releasedOn`；日期由摘要那句承担。
   */
  dayType?: boolean
  /**
   * **逐条**的期次与预期（与 `objects` 同序）：同一批里期次、预期可以逐条不同
   * （2026-12-15 那批：四条 2026-11 预期 5.0/0.2/5.8/-0.1，六条 2026-12 没有预期）。
   * 给了它就**只认它**，不再拿单值 `periodKey/consensus` 铺满整批。
   */
  itemFacts?: readonly Readonly<{ periodKey?: string; consensus?: string }>[]
}>): CalendarBroadcastWorkLogContent {
  const located = typeof input.eventKey === 'string' && input.eventKey.trim() !== ''
  const object = objectDisplayOf(input.objects, input.eventName)
  // 日型说的是发生日：写成「12-14 发布」等于把发布概念套在规则日程上（与「机构预期」同一类错）。
  const releasedOn = input.dayType === true ? undefined : releaseDayDisplayOf(input.scheduledAt)
  /**
   * 逐条事实优先：给了 `itemFacts` 就**只认它**——同一批里期次与预期逐条不同
   * （2026-12-15 那批九条：四条 2026-11、六条 2026-12；预期 5.0/0.2/5.8/-0.1 各不相同）。
   * 没给才退回单值（老调用点/单条）。
   */
  const facts = input.itemFacts === undefined
    ? (input.periodKey === undefined && input.consensus === undefined
        ? [] : [{ ...(input.periodKey === undefined ? {} : { periodKey: input.periodKey }),
            ...(input.consensus === undefined ? {} : { consensus: input.consensus }) }])
    : input.itemFacts
  const periods = periodDisplayListOf(facts, input.periodKey)
  const consensus = sharedConsensusOf(facts, input.consensus)
  const itemCount = input.itemFacts === undefined ? undefined : input.itemFacts.length
  /**
   * 定位不到时**用这一行自己的摘要原文**（Chief 2026-12-13）：推不出「预期 X」，但殿里要看得出
   * 「当时到底说了什么」；和对象格重复一次可以接受。有 `eventKey` 的发布播报走原来的推导。
   */
  const own = input.ownSummary === undefined ? '' : input.ownSummary.trim()
  const summary = located ? summaryOf(consensus, itemCount, true) : (own === '' ? undefined : own)
  return Object.freeze({
    titleParams: Object.freeze({
      trigger: CALENDAR_BROADCAST_WORK_LOG_TRIGGER,
      ...(object === undefined ? {} : { object }),
      // 期次全同才写单值；不同就写多值（两个期次都必须上屏，不许挑一个代表整批）。
      ...(periods.length === 1 ? { period: periods[0] } : {}),
      ...(periods.length > 1 ? { periods: periods.join(' / ') } : {}),
      ...(releasedOn === undefined ? {} : { releasedOn })
    }),
    payload: Object.freeze({
      /**
       * 快照句：**批内每条都有预期且完全相同**才写「预期 X」；否则只写条数与「待公布」——
       * 否则读者看到「预期 5.0%」会以为整批都是 5.0%。仍然没有实际值、偏离、方向词。
       *
       * `located` 决定这句话**该不该存在**：定位不到的事件（期权到期这类规则日程、日期型、
       * 没有国家/指标码）从来没有「机构预期」这个概念，写「未取到」等于说我们查过了没查到。
       */
      ...(summary === undefined ? {} : { summary }),
      ...(located ? {} : { situation: 'event-not-located' as const })
    })
  })
}

/** 期次（去重、保序、只留说得出的）：批内不同就有几个写几个。 */
function periodDisplayListOf(
  facts: readonly Readonly<{ periodKey?: string }>[], single: string | undefined
): readonly string[] {
  const seen = new Set<string>()
  for (const fact of facts) {
    const display = periodDisplayOf(fact.periodKey)
    if (display !== undefined) seen.add(display)
  }
  if (seen.size === 0) {
    const display = periodDisplayOf(single)
    if (display !== undefined) seen.add(display)
  }
  return Object.freeze([...seen])
}

/**
 * 整批共用的预期：**每一条都有、且完全相同**才算「全批的预期」。
 * 有缺项、或值不同，就不是批级事实，返回 undefined（摘要降级成条数）。
 */
function sharedConsensusOf(
  facts: readonly Readonly<{ consensus?: string }>[], single: string | undefined
): string | undefined {
  const values = facts.map((fact) => (typeof fact.consensus === 'string' ? fact.consensus.trim() : ''))
  if (values.length === 0) {
    const fallback = typeof single === 'string' ? single.trim() : ''
    return fallback === '' ? undefined : fallback
  }
  if (values.some((value) => value === '')) return undefined
  const distinct = new Set(values)
  return distinct.size === 1 ? values[0] : undefined
}

/**
 * 摘要只有两句可能：全批同一个预期，或「本批 N 条 · 待公布」。
 *
 * `consensusApplicable === false`（事件定位不到＝规则日程/日期型）时**整句不出现**：
 * 这时的两句都在讲「预期 / 待公布」，而这个对象两样都不适用——说「未取到」是把不适用写成
 * 我们查过。条数本身在对象格已经写着（`A 等 N 条`），不需要再用一句错的话补。
 */
function summaryOf(
  consensus: string | undefined, itemCount: number | undefined, consensusApplicable: boolean
): string | undefined {
  if (!consensusApplicable) return undefined
  if (consensus !== undefined) return `预期 ${consensus} · ${CALENDAR_BROADCAST_AWAITING}`
  // 单条且没预期：沿用既有说法（这时说「本批 1 条」很怪，也是老行为）。
  if (itemCount === undefined || itemCount <= 1) return CALENDAR_BROADCAST_CONSENSUS_MISSING
  return `本批 ${itemCount} 条 · ${CALENDAR_BROADCAST_AWAITING}`
}

/**
 * 对象：一条就用它的名字；多条按**发布顺序**并列，放不下写「首条等 N 条」。
 * 不拆成多行——一条播报行就是一次播报。
 */
function objectDisplayOf(objects: readonly string[] | undefined, single: string | undefined): string | undefined {
  const names = (objects ?? (single === undefined ? [] : [single]))
    .map((name) => name.trim())
    .filter((name) => name !== '')
    /**
     * **同名只留一条**（用户 2026-12-14 截图「批发物价指数 + 批发物价指数」）。
     * 新写的批已经在 `objectNamesMergedOf` 里合并并标了测度；这里挡的是**老行**——
     * `object_names_json` 里存着两个一模一样的名字，读口不该把它们拼两遍。
     */
    .filter((name, index, all) => all.indexOf(name) === index)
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
  /** 这一行没发出去时的原因码（`push-not-attempted` / `channel-rejected` / …）；发出去了就没有。 */
  failureCode?: string
  /** 档位：`daytype` 说的是发生日，不写 `releasedOn`。 */
  slot?: string
  /** 这一行播报自己那句摘要（日型是「明天（12-14）：…」）：定位不到事件时殿上就用它。 */
  summary?: string
  itemKeys?: readonly string[]
  /** 纯指标名（不带国家）：殿上 `object` 只取它；没有这个字段的老调用点才退回 `items`。 */
  objectNames?: readonly string[]
  workLogFacts?: Readonly<{ items?: readonly Readonly<{ periodKey?: string; consensus?: string }>[]
    periodKey?: string; consensus?: string }>
}>): CalendarBroadcastWorkLogContent {
  /**
   * **只认 `objectNames`**（用户 2026-12-11）：`items` 是给读者看的展示名（`名字 · 国家`），
   * 拿它当 `object` 会把国家写进指标格。没有 `objectNames` 就不给 `object`，渲染侧落 `objectMissing`。
   */
  const objectNames = row.objectNames
  const content = calendarBroadcastWorkLogContentOf({
    ...(row.itemKeys?.[0] === undefined ? {} : { eventKey: row.itemKeys[0] }),
    ...(row.slot === 'daytype' ? { dayType: true } : {}),
    ...(row.summary === undefined || row.summary.trim() === '' ? {} : { ownSummary: row.summary }),
    ...(objectNames === undefined || objectNames.length === 0 ? {} : { objects: objectNames }),
    ...(row.workLogFacts?.items === undefined ? {} : { itemFacts: row.workLogFacts.items }),
    ...(row.workLogFacts?.items !== undefined || row.workLogFacts?.periodKey === undefined
      ? {} : { periodKey: row.workLogFacts.periodKey }),
    ...(row.workLogFacts?.items !== undefined || row.workLogFacts?.consensus === undefined
      ? {} : { consensus: row.workLogFacts.consensus }),
    scheduledAt: row.scheduledAt
  })
  /**
   * 没发出去 → 补一句给读者看的原因（`payload.detail`，殿行失败那行读的就是它）。
   * **码不上屏**：翻不出人话的码也只说「这次没发到手机」，机器码留在 `detailRef.failureCode`。
   */
  if (row.failureCode === undefined || row.failureCode === '') return content
  return Object.freeze({
    ...content,
    payload: Object.freeze({ ...content.payload, detail: calendarBroadcastFailureSentenceOf(row.failureCode) })
  })
}

/**
 * 播报没发出去时的那句人话（**唯一一处**：殿行、复盘区都读它）。
 *
 * 三条口径：
 * 1. 每句都要说清「发生了什么」——「手机没收到」与「推送没发出」不是一件事；
 * 2. **不出现裸码**（读者看不懂 `push-not-attempted`），码仍在 `detailRef.failureCode`；
 * 3. 没登记的新码也给一句能懂的话，**绝不写「未记录原因」**——那句话把唯一线索吃掉。
 */
export const calendarBroadcastFailureSentences = Object.freeze({
  /** 提交被平台判成同一条并进去：记录在，手机这一次没有单独收到。 */
  'push-not-attempted': '手机没收到：这次提交被平台并进了同一条，没有单独发出',
  /** 通道拒绝受理。 */
  'channel-rejected': '推送没有发出：通道拒绝受理',
  /** 通道在退避窗口里，这一次根本没调用。 */
  'push-backoff': '推送没有发出：通道在退避中，这次没有调用',
  /** 当天推送额度用完。 */
  collapsed: '手机没收到：当天推送额度已用完，这条没有发',
  /** 转交给了另一个通道发送。 */
  delegated: '这条交给了另一个通道发送，这边没有直接发',
  /** 连回执都没拿到：不知道发没发出去（「拿不到」不等于「没有」）。 */
  'no-receipt': '没拿到提交回执，不知道手机收没收到'
} as const)

export function calendarBroadcastFailureSentenceOf(code: string): string {
  const known = (calendarBroadcastFailureSentences as Readonly<Record<string, string>>)[code]
  // 未登记的码：说清「没发到」，不印码、也不说「未记录原因」。
  return known ?? '这次没有发到手机'
}
