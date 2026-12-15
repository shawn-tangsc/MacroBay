import type { DatabaseSync } from 'node:sqlite'

import { calendarStandardTablePolicy } from './marketCalendarStandardTable'
import { tierOfMetricKey } from './marketCalendarReleaseGroups'
import { officialSourceBackfillDurations, releaseTimeBackfillDurations, remainingAttempts } from './calendarTaskDurations'
import {
  enqueueWebBackfill, ensureWebBackfillTables, setWebBackfillGroupName, webBackfillScope, type WebBackfillRow
} from './marketCalendarWebBackfill'
import {
  recordEvidenceTaskSteps, type EvidenceGroupQueuedRow, type EvidenceGroupTask,
  type ManualBackfillLogFn, type ManualEvidenceGroupPort
} from './calendarEvidenceGroupAttach'
import type { EvidenceTaskRecorder } from '../store/calendarEvidenceTaskRecord'
import { parseWebBackfillJson } from './macroCalendarWebBackfillValues'
import {
  enqueueWebMetadata, ensureWebMetadataTable, webMetadataPolicy, type WebMetadataField
} from './marketCalendarWebMetadata'
import { shouldBackfillOfficialSource } from './macroCalendarOfficialSourceOverrides'
import { oxDivisionTaskKeyOf } from './marketCalendarWebMetadataTick'
import { isRetryableAbsence } from './marketCalendarWebBackfillAbsence'
import type { OxDivisionMemberStore } from './oxDivisionMemberStore'
import { calendarEventKeyOfIdentity } from './marketCalendarStandardEventAdapter'
import {
  calendarBackfillItems, type CalendarBackfillDayStateResult, type CalendarBackfillItem,
  type CalendarBackfillItemState, type CalendarBackfillStateResult,
  type RequestCalendarBackfillResult, type RequestTodayBackfillResult
} from '../../../contracts/macro/economicCalendarQueryContracts'

/**
 * **读者能不能自己按一下、让丑牛现在就去查**（用户 2026-12-10；Chief 六条判据）。
 *
 * 手动入口与自动队列**是同一条队列、同一个写入口、同一套校验**：这里只做两件事——
 * ① 判「这一项现在值不值得查」（显示判据与入队判据是同一份，点了才拒绝就等于给了假入口）；
 * ② 把行按自动作业生产的那种形状放进**同一张队列表**（`mi_calendar_web_metadata` /
 *    `mi_calendar_web_backfill`），并把到点时刻提到「现在」。
 *
 * 与自动的**唯一差别**是时间窗：自动等窗口（事件前 7 天、发布前 24 小时…），手动是读者说现在查。
 * 次数上限、`found` 之后不再查、读者手填不让位这些**一条都不放宽**——放宽就等于开了一条
 * 只有手动能走的捷径。
 */

/** 三行各对应一件可查的事（键与队列的 field / measure 一一对应；列表定义在契约里，只此一份）。 */
export const manualBackfillItems = calendarBackfillItems
export type ManualBackfillItem = CalendarBackfillItem

/** 判据要的那些事实：全部来自库里的那一行（渲染层用它自己手里那几个字段拼同一份）。 */
export type ManualBackfillFacts = Readonly<{
  countryCode: string
  metricKey: string
  /** 事件自己的日历日（日期型不随时区换算）。 */
  eventDate: string
  /** 源给了具体时刻＝不缺时刻；`date` 才是缺。 */
  timePrecision: 'minute' | 'date'
  /** 已经有实际值＝这一场已经发布，时刻是历史，不再查。 */
  released: boolean
  /**
   * 这一条的时刻是不是读者自己填的（覆盖层 `source === 'user-edited'`）：
   * 网上补录永不覆盖手填，所以这一项**根本不给入口**——不给一个按了也覆盖不了的东西。
   */
  userEditedTime: boolean
  /** 这一格是不是已经有值（盘口/数据商/网上共识）：预期那颗照样可点，但结果句要说清不覆盖。 */
  consensusPresent: boolean
}>

/**
 * **这三项里哪几项现在能给入口**（显示与入队共用的唯一判据）。
 *
 * 只判「该不该查」，不判「还能查几次」——次数是队列/实体的状态，由入队那一步按队列表判。
 * 这样渲染层拿到的是一个稳定的「这一行有没有查询入口」，不会因为跑了几次就闪。
 */
export function manualBackfillItemsOf(facts: ManualBackfillFacts, nowMs: number,
  options?: Readonly<{ onlyMissing?: boolean }>): readonly ManualBackfillItem[] {
  const today = new Date(nowMs).toISOString().slice(0, 10)
  // 过去的事件不补：时刻已经过去，补了也用不上（与自动那条 24 小时死线同一口径）。
  if (facts.eventDate < today) return []
  if (facts.countryCode !== 'US' && facts.countryCode !== 'USA') return []
  const hasCode = facts.metricKey.trim() !== ''
  if (!hasCode) return []
  const items: ManualBackfillItem[] = []
  if (!facts.released && facts.timePrecision === 'date' && !facts.userEditedTime) {
    items.push('release-time')
  }
  /**
   * 预期：**已有值时行尾照样可点**（读者要核对），写回侧只并列、不覆盖——由写入口自己保证。
   * 但「补今天缺的」问的是「缺哪些」：那种批量入口只收真正的缺口（`onlyMissing`），
   * 否则有值的那一天也会被算进「已派 N 条」，数字就成了假数。
   */
  const consensusWanted = options?.onlyMissing === true ? !facts.consensusPresent : true
  if (consensusWanted && tierOfMetricKey(facts.metricKey) !== undefined) items.push('consensus')
  // 官网：只有码表「待核」才是缺口；已核实、已确认不公开都不查（判据只在那一处）。
  if (shouldBackfillOfficialSource(facts.metricKey)) items.push('official-source')
  return Object.freeze(items)
}

export type ManualBackfillQueuedEntry = Readonly<{
  identity: ManualBackfillIdentityInput
  item: ManualBackfillItem
  /** 这一条的任务键（`oxDivisionTaskKeyOf`，不带时间与次数）：小弟 id 由它派生。 */
  taskKey: string
  /** 这一行源给的显示名：一任务一群时，群名用它区分（拿不到就走时分兜底）。 */
  eventName?: string
}>

export type ManualBackfillEnqueueResult = Readonly<{
  /** 本次真正放进队列（或提到「现在」）的条数：**不是**「缺几条」。 */
  enqueued: number
  /** 按分项拆开：界面按这一项自己的状态给行尾文案。 */
  byItem: Readonly<Partial<Record<ManualBackfillItem, number>>>
  /** 真正入队的那几条（顺序与 `byItem` 一致）：派单当场据此建小弟。 */
  queued: readonly ManualBackfillQueuedEntry[]
}>

const EVENTS = calendarStandardTablePolicy.eventsTable
const BACKFILL = 'mi_calendar_web_backfill'

type StandardRow = Readonly<{
  countryCode: string; metricKey: string; periodKey: string; firstScheduledDate: string
  scheduledDate: string; scheduledAt?: string; timePrecision: 'minute' | 'date'
  eventType: 'economic-indicator' | 'central-bank-activity' | 'financial-event' | 'unknown'
  /** 源给的显示名（群名用：读者在侧栏看到的是这一串，不是 `US.CPI.NSA.YOY`）。 */
  sourceLabel?: string
  valuesJson?: string
  webBackfillJson?: string
}>

/** 同一个身份可能有多行（同一期改期/修订）：取**最近排期**那一行，与值回补取前值同一口径。 */
function rowOfIdentity(database: DatabaseSync, identity: Readonly<{ countryCode: string; metricKey: string
  periodKey: string }>): StandardRow | undefined {
  const row = database.prepare(`select country_code, metric_key, period_key, first_scheduled_date, scheduled_date,
      scheduled_at, time_precision, event_type, source_label, values_json, web_backfill_json
    from ${EVENTS}
    where country_code = ? and metric_key = ? and period_key = ?
    order by scheduled_date desc limit 1`)
    .get(identity.countryCode, identity.metricKey, identity.periodKey) as Record<string, unknown> | undefined
  if (row === undefined) return undefined
  const eventType = String(row.event_type ?? '')
  return Object.freeze({
    countryCode: String(row.country_code), metricKey: String(row.metric_key), periodKey: String(row.period_key),
    firstScheduledDate: String(row.first_scheduled_date ?? row.scheduled_date),
    scheduledDate: String(row.scheduled_date),
    ...(row.scheduled_at === null || row.scheduled_at === undefined ? {} : { scheduledAt: String(row.scheduled_at) }),
    timePrecision: String(row.time_precision) === 'minute' ? 'minute' as const : 'date' as const,
    ...(row.source_label === null || row.source_label === undefined ? {} : { sourceLabel: String(row.source_label) }),
    eventType: eventType === 'economic-indicator' || eventType === 'central-bank-activity'
      || eventType === 'financial-event' ? eventType : 'unknown',
    ...(typeof row.values_json === 'string' ? { valuesJson: row.values_json } : {}),
    ...(typeof row.web_backfill_json === 'string' ? { webBackfillJson: row.web_backfill_json } : {})
  })
}

function readValues(raw: string | undefined): Readonly<Record<string, string>> {
  if (raw === undefined) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  } catch { return {} }
}

/** 库里那一行 → 判据输入（渲染层拿它自己那几个字段拼同一份，**规则只有这一个函数**）。 */
export function manualBackfillFactsOf(row: StandardRow, input?: Readonly<{ userEditedTime?: boolean }>): ManualBackfillFacts {
  const values = readValues(row.valuesJson)
  const backfill = parseWebBackfillJson(row.webBackfillJson)
  return Object.freeze({
    countryCode: row.countryCode, metricKey: row.metricKey, eventDate: row.scheduledDate,
    timePrecision: row.timePrecision, released: (values.actual ?? '').trim() !== '',
    consensusPresent: (values.consensus ?? '').trim() !== '' || backfill.consensus !== undefined,
    userEditedTime: input?.userEditedTime === true
  })
}

/**
 * **把这几项放进自动那条队列**（唯一入口）。
 *
 * 「点一次就派一次」在这里落成两件事：没有这一行就插一条（到点＝现在）；已经在队里且还没出结果、
 * 次数没满，就把 `next_attempt_at` 提到「现在」——下一拍作业就会派出去。已经是 `found`、
 * 次数用满、或这一项现在不该查，就**不算入队**（界面上那个数字必须是真的派出去的条数）。
 */
export function enqueueManualBackfill(
  database: DatabaseSync,
  input: Readonly<{ identity: Readonly<{ countryCode: string; metricKey: string; periodKey: string }>
    now: Date; items?: readonly ManualBackfillItem[]
    /**
     * 读者手填过没有：覆盖层不在这一本库里（前端 JSON 存储），必须由装配处把读口交进来。
     * 不交就按「没填过」算——这一项会多出一个入口，所以生产装配**必须**给。
     */
    readReleaseTime?: (eventKey: string) => Readonly<{ source?: string }> | undefined
    /** 「补今天缺的」那一档：只收真正的缺口（预期已有值的不算），与行尾那颗按钮的判据同一处。 */
    onlyMissing?: boolean }>
): ManualBackfillEnqueueResult {
  const nowMs = input.now.getTime()
  const row = rowOfIdentity(database, input.identity)
  if (row === undefined) return Object.freeze({ enqueued: 0, byItem: {}, queued: [] })
  const allowed = manualBackfillItemsOf(manualBackfillFactsOf(row, {
    userEditedTime: isUserEdited(input, row) }), nowMs,
  input.onlyMissing === true ? { onlyMissing: true } : undefined)
  const wanted = input.items === undefined ? allowed : allowed.filter((item) => input.items!.includes(item))
  const now = new Date(nowMs).toISOString()
  const byItem: Partial<Record<ManualBackfillItem, number>> = {}
  const queued: ManualBackfillQueuedEntry[] = []
  let enqueued = 0
  const queueEventKey = `${row.countryCode}|${row.metricKey}|${row.periodKey}|${row.firstScheduledDate}`
  for (const item of wanted) {
    const added = item === 'consensus'
      ? enqueueConsensus(database, row, now)
      : enqueueMetadata(database, row, item, now)
    if (added === 0) continue
    byItem[item] = added
    enqueued += added
    /**
     * 任务键＝`补什么|事件键`：共识的身份是读数三段（`国家|码|期次`，与值回补队列同一个），
     * 时刻/官网的身份是事件四段（多一个首发布日）。**两侧必须同一个拼法**，否则派单建的小弟
     * 与 tick 认领的小弟会变成两只（事业部里就出现幽灵条目）。
     */
    const identityKey = item === 'consensus'
      ? `${row.countryCode}|${row.metricKey}|${row.periodKey}` : queueEventKey
    queued.push(Object.freeze({ identity: input.identity, item,
      taskKey: oxDivisionTaskKeyOf({ field: item, eventKey: identityKey }),
      ...(row.sourceLabel === undefined ? {} : { eventName: row.sourceLabel }) }))
  }
  return Object.freeze({ enqueued, byItem: Object.freeze(byItem), queued: Object.freeze(queued) })
}

/** 事件属性队列（发布时刻 / 官网）：一行 `(事件, 字段)`。 */
function enqueueMetadata(database: DatabaseSync, row: StandardRow, field: WebMetadataField, now: string): number {
  ensureWebMetadataTable(database)
  const eventKey = `${row.countryCode}|${row.metricKey}|${row.periodKey}|${row.firstScheduledDate}`
  const maximum = field === 'release-time'
    ? releaseTimeBackfillDurations.maximumAttempts
    : officialSourceBackfillDurations.maximumAttempts
  const existing = database.prepare(`select status, attempts, last_result from ${webMetadataPolicy.table}
    where event_key = ? and field = ?`).get(eventKey, field) as
    { status: string; attempts: number; last_result: string | null } | undefined
  if (existing !== undefined) {
    /**
     * **「没手段」那一档要能重开**（2026-12-10）：以前 `unavailable` 一律 return 0，于是手段修好后
     * 这些行既不入队、也不计入「已派 N 条」，读者看着就像「点了没反应」。现在只有
     * `found`（已有结果）与**真终态**（次数用满 / 读者手填过）才拦；没手段的重开并计数。
     */
    if (existing.status === 'found') return 0
    if (remainingAttempts(existing.attempts, maximum) === 0) return 0
    if (existing.status === 'unavailable' && !isRetryableAbsence(existing.status, existing.last_result)) return 0
    // 已在队里：把到点提到现在（读者按了一下，就是「现在去查」），不插第二行。
    database.prepare(`update ${webMetadataPolicy.table} set status = 'pending', next_attempt_at = ?
      where event_key = ? and field = ?`).run(now, eventKey, field)
    return 1
  }
  return enqueueWebMetadata(database, [Object.freeze({
    eventKey, field, metricKey: row.metricKey, status: 'pending' as const, attempts: 0,
    nextAttemptAt: now, enqueuedAt: now
  })])
}

/** 值回补队列（共识）：身份是「国家|码|期次」，一次读数一行。 */
function enqueueConsensus(database: DatabaseSync, row: StandardRow, now: string): number {
  ensureWebBackfillTables(database)
  const valueKey = `${row.countryCode}|${row.metricKey}|${row.periodKey}`
  const existing = database.prepare(`select status, attempts, last_result from ${BACKFILL}
    where value_key = ? and measure = 'consensus'`).get(valueKey) as
    { status: string; attempts: number; last_result: string | null } | undefined
  if (existing !== undefined) {
    /**
     * 已有值（`found`）时读者仍可点，走的是「核对」那条：把行重新打开一次。
     * 抓到的数与原值不同会被写入口拒成 `value-present`，并落成**并列显示**的那一条
     * （`readWebConsensusAlternates` 读它）——值不会被替换。
     *
     * 「没手段」那一档（`unavailable` + 四档细分码）同样可重开：手段修好后它不该永远死着。
     */
    if (remainingAttempts(existing.attempts, webBackfillScope.maximumAttempts) === 0) return 0
    if (existing.status === 'unavailable' && !isRetryableAbsence(existing.status, existing.last_result)) return 0
    database.prepare(`update ${BACKFILL} set status = 'pending', next_attempt_at = ?
      where value_key = ? and measure = 'consensus'`).run(now, valueKey)
    return 1
  }
  const releaseAt = row.scheduledAt ?? `${row.scheduledDate}T00:00:00.000Z`
  // 与自动扫描同一张表、同一组列：入队走同一个函数，列形状不在这里重写一遍。
  const inserted: readonly WebBackfillRow[] = [Object.freeze({
    valueKey, eventKey: `${valueKey}|consensus`, releaseAt, measure: 'consensus' as const,
    status: 'pending' as const, attempts: 0, nextAttemptAt: now
  })]
  return enqueueWebBackfill(database, inserted)
}

/**
 * **「补今天缺的」**：今天需要补的事件一次性全放进队列。
 *
 * 数字是**实际入队条数**：已经查到、次数用满、或本来就不缺的那些不算（不做「今天缺 N 条」的虚数）。
 */
export function enqueueTodayMissingBackfill(database: DatabaseSync, input: Readonly<{ now: Date }>): ManualBackfillEnqueueResult {
  const today = new Date(input.now.getTime()).toISOString().slice(0, 10)
  const rows = database.prepare(`select country_code, metric_key, period_key from ${EVENTS}
    where row_kind = 'release' and country_code in ('US','USA') and scheduled_date = ?
    order by coalesce(scheduled_at, scheduled_date) asc`).all(today) as Record<string, unknown>[]
  const byItem: Partial<Record<ManualBackfillItem, number>> = {}
  const queued: ManualBackfillQueuedEntry[] = []
  let enqueued = 0
  for (const row of rows) {
    const result = enqueueManualBackfill(database, { now: input.now, onlyMissing: true,
      identity: { countryCode: String(row.country_code), metricKey: String(row.metric_key),
        periodKey: String(row.period_key) } })
    enqueued += result.enqueued
    queued.push(...result.queued)
    for (const item of manualBackfillItems) {
      const count = result.byItem[item]
      if (count !== undefined) byItem[item] = (byItem[item] ?? 0) + count
    }
  }
  return Object.freeze({ enqueued, byItem: Object.freeze(byItem), queued: Object.freeze(queued) })
}

/**
 * **三行各自的进度**（界面上的三态）：读的就是队列行，不另存一份。
 *
 * `queued` → 行尾「排队中」；`done` → 「已补 · 域名」；其余一律 `missed` → 「没查到」——
 * 查不到是查证结果，不是我们出错（`no-means` 也归这一档，读者要的是「这次没拿到」）。
 */
export type ManualBackfillState = Readonly<{ state: 'idle' } | { state: 'queued' }
  | { state: 'done'; domain?: string } | { state: 'missed' }>

export function manualBackfillStateOf(
  database: DatabaseSync,
  input: Readonly<{ identity: Readonly<{ countryCode: string; metricKey: string; periodKey: string }>
    item: ManualBackfillItem; firstScheduledDate: string }>
): ManualBackfillState {
  if (input.item === 'consensus') {
    ensureWebBackfillTables(database)
    const valueKey = `${input.identity.countryCode}|${input.identity.metricKey}|${input.identity.periodKey}`
    const row = database.prepare(`select status, last_result, last_domain from ${BACKFILL}
      where value_key = ? and measure = 'consensus'`).get(valueKey) as
      { status: string; last_result?: string; last_domain?: string } | undefined
    if (row === undefined) return Object.freeze({ state: 'idle' })
    return stateOf(row.status, row.last_domain)
  }
  ensureWebMetadataTable(database)
  const eventKey = `${input.identity.countryCode}|${input.identity.metricKey}|${input.identity.periodKey}|${input.firstScheduledDate}`
  const row = database.prepare(`select status, last_domain from ${webMetadataPolicy.table}
    where event_key = ? and field = ?`).get(eventKey, input.item) as
    { status: string; last_domain?: string } | undefined
  if (row === undefined) return Object.freeze({ state: 'idle' })
  return stateOf(row.status, row.last_domain)
}

function stateOf(status: string, domain: string | undefined): ManualBackfillState {
  if (status === 'pending' || status === 'running') return Object.freeze({ state: 'queued' })
  if (status === 'found') return Object.freeze({ state: 'done', ...(domain === undefined ? {} : { domain }) })
  // `unavailable` / `expired`：查过、这次没拿到（不是「还没查」）。
  return Object.freeze({ state: 'missed' })
}

/**
 * **三行各自的入口与现状**（IPC 读口）：入口由 `manualBackfillItemsOf` 判，状态读队列行。
 *
 * 一条事件的某些分项可能已经没有入口了（时刻已有、官网已核实）——那些条目照样返回，
 * 只是 `available:false`：界面据此决定画不画那颗图标，而不是自己去猜。
 */
export function calendarBackfillStateOf(
  database: DatabaseSync,
  input: Readonly<{ identity: ManualBackfillIdentityInput; nowMs: number
    readReleaseTime?: (eventKey: string) => Readonly<{ source?: string }> | undefined }>
): CalendarBackfillStateResult {
  const row = rowOfIdentity(database, input.identity)
  // 标准表里没有这一行就没有队列可进（例如只有官方读口才有的修订行）：如实说不，不摆假入口。
  if (row === undefined) return Object.freeze({ state: 'unavailable', reasonCode: 'unknown-event' })
  const facts = manualBackfillFactsOf(row, { userEditedTime: isUserEdited(input, row) })
  const allowed = manualBackfillItemsOf(facts, input.nowMs)
  return Object.freeze({ state: 'available', items: Object.freeze(manualBackfillItems.map((item) => Object.freeze({
    item,
    available: allowed.includes(item),
    ...stateFor(database, input.identity, item, row.firstScheduledDate),
    ...(item === 'consensus'
      ? { consensusPresent: facts.consensusPresent, ...(facts.consensusPresent ? { consensusKept: true } : {}) }
      : {})
  }))) })
}

type ManualBackfillIdentityInput = Readonly<{ countryCode: string; metricKey: string; periodKey: string }>

/** 覆盖层的键（身份派生 UUID）：读者手填与网上补录共用这一个，与页面读的是同一个。 */
function isUserEdited(input: Readonly<{ readReleaseTime?: (eventKey: string) => Readonly<{ source?: string }> | undefined }>,
  row: StandardRow): boolean {
  if (input.readReleaseTime === undefined) return false
  const eventKey = calendarEventKeyOfIdentity({ countryCode: row.countryCode, metricKey: row.metricKey,
    periodKey: row.periodKey, firstScheduledDate: row.firstScheduledDate })
  return input.readReleaseTime(eventKey)?.source === 'user-edited'
}

function stateFor(database: DatabaseSync, identity: ManualBackfillIdentityInput, item: ManualBackfillItem,
  firstScheduledDate: string): Readonly<{ state: 'idle' | 'queued' | 'done' | 'missed'; domain?: string }> {
  const current = manualBackfillStateOf(database, { identity, item, firstScheduledDate })
  return current.state === 'done'
    ? { state: 'done', ...(current.domain === undefined ? {} : { domain: current.domain }) }
    : { state: current.state }
}

/** 入队 + 立刻回一份三态：行尾先显示「排队中」，之后由读口轮询推进。 */
export async function requestCalendarBackfill(
  database: DatabaseSync,
  input: Readonly<{ identity: ManualBackfillIdentityInput; items?: readonly ManualBackfillItem[]; now: Date
    readReleaseTime?: (eventKey: string) => Readonly<{ source?: string }> | undefined
    /** 小弟实体：派单当场建（读者按了就该在事业部看到它在干），跑完由 tick `settle`。 */
    members?: Pick<OxDivisionMemberStore, 'ensureTask'>
    /** 手动派单才建的群（旁路：建群失败不影响取证）。 */
    requestGroup?: ManualEvidenceGroupPort
    /** 任务链（`calendar-evidence:<requestKey>`）：accepted → working（带群名）→ 终态。 */
    evidenceTask?: EvidenceTaskRecorder
    log?: ManualBackfillLogFn }>
): Promise<RequestCalendarBackfillResult> {
  const result = enqueueManualBackfill(database, input)
  await ensureMembersFor(result.queued, input.members, input.now)
  await recordEvidenceTaskSteps(database, groupTasksOf(groupRowsOf(result.queued)), input)
  const state = calendarBackfillStateOf(database, { identity: input.identity, nowMs: input.now.getTime(),
    ...(input.readReleaseTime === undefined ? {} : { readReleaseTime: input.readReleaseTime }) })
  return Object.freeze({ ...state, enqueued: result.enqueued })
}

/** 「补今天缺的」：只回实际入队条数（界面那行数字就是它）。 */
export async function requestTodayBackfill(
  database: DatabaseSync, input: Readonly<{ now: Date
    /** 同上：这一批当场建小弟，事业部立刻能看到有几条在干。 */
    members?: Pick<OxDivisionMemberStore, 'ensureTask'>
    /** 每条值各建一个群（一任务一群）；群名按那一条事件的显示名。 */
    requestGroup?: ManualEvidenceGroupPort
    /** 任务链：每条值一行 accepted → working（带群名）。 */
    evidenceTask?: EvidenceTaskRecorder
    log?: ManualBackfillLogFn }>
): Promise<RequestTodayBackfillResult> {
  const result = enqueueTodayMissingBackfill(database, input)
  await ensureMembersFor(result.queued, input.members, input.now)
  await recordEvidenceTaskSteps(database, groupTasksOf(groupRowsOf(result.queued)), input)
  return Object.freeze({ state: 'queued', enqueued: result.enqueued })
}


/** 建群只看「派了什么、哪条事件」：从入队条目里取这三段，不把整个条目搬过去。 */
function groupRowsOf(queued: readonly ManualBackfillQueuedEntry[]): readonly EvidenceGroupQueuedRow[] {
  return queued.map((entry) => Object.freeze({ item: entry.item, taskKey: entry.taskKey,
    countryCode: entry.identity.countryCode, metricKey: entry.identity.metricKey,
    periodKey: entry.identity.periodKey, ...(entry.eventName === undefined ? {} : { eventName: entry.eventName }) }))
}

/** 一任务一群：每一条值各一条任务（只查时刻/官网的那几条不建群，群里没人在等一个值）。 */
function groupTasksOf(rows: readonly EvidenceGroupQueuedRow[]): readonly EvidenceGroupTask[] {
  return rows.filter((row) => row.item === 'consensus').map((row) => Object.freeze({
    requestKey: row.taskKey,
    valueKey: `${row.countryCode}|${row.metricKey}|${row.periodKey}`,
    periodKey: row.periodKey,
    ...(row.eventName === undefined ? {} : { eventName: row.eventName }) }))
}

/**
 * 派单当场建小弟：任务键**不带时间与次数**（`oxDivisionTaskKeyOf`），所以重拍/重启都落回同一个小弟。
 * 没接实体（测试/演示装配）就什么也不做——队列照旧动，只是事业部看不到。
 */
async function ensureMembersFor(
  queued: readonly ManualBackfillQueuedEntry[],
  members: Pick<OxDivisionMemberStore, 'ensureTask'> | undefined,
  now: Date
): Promise<void> {
  if (members === undefined) return
  for (const entry of queued) {
    await members.ensureTask({ taskKey: entry.taskKey, name: entry.identity.metricKey,
      duty: `补${entry.item}` }, now.getTime())
  }
}


/**
 * **一天里每一条事件的三个入口与现状**（「今天还有 N 条缺预期」那行 + 当天列表共用）。
 *
 * 为什么放在主进程：判据只有一处（`manualBackfillItemsOf`），界面拿到的就是**同一批**；
 * 界面若自己再数一遍「谁缺预期」，两个数字迟早对不上，而这行存在的意义正是那个 N。
 * 只列**还有入口**的那些项？不：全部三项都回，`available:false` 也在——补齐时读者能看到
 * 「这一条为什么不给查」，界面也可以据此决定画不画那颗图标，不必自己判。
 */
export function calendarBackfillDayStateOf(
  database: DatabaseSync,
  input: Readonly<{ date: string; nowMs: number
    readReleaseTime?: (eventKey: string) => Readonly<{ source?: string }> | undefined }>
): CalendarBackfillDayStateResult {
  const rows = database.prepare(`select country_code, metric_key, period_key from ${EVENTS}
    where row_kind = 'release' and country_code in ('US','USA') and scheduled_date = ?
    order by coalesce(scheduled_at, scheduled_date) asc`).all(input.date) as Record<string, unknown>[]
  const events: Array<Readonly<{ countryCode: string; metricKey: string; periodKey: string
    items: readonly CalendarBackfillItemState[] }>> = []
  for (const row of rows) {
    const identity = { countryCode: String(row.country_code), metricKey: String(row.metric_key),
      periodKey: String(row.period_key) }
    const state = calendarBackfillStateOf(database, { identity, nowMs: input.nowMs,
      ...(input.readReleaseTime === undefined ? {} : { readReleaseTime: input.readReleaseTime }) })
    // 标准表里查不到这一行（不可能：它就是按标准表选出来的）→ 跳过，不编一条空记录。
    if (state.state !== 'available') continue
    events.push(Object.freeze({ ...identity, items: state.items }))
  }
  return Object.freeze({ state: 'available', events: Object.freeze(events) })
}
