import type { DatabaseSync } from 'node:sqlite'

import { type WebBackfillPushDeps, pushAfterFound } from './marketCalendarWebBackfillPush'
import { tierOfMetricKey } from './marketCalendarReleaseGroups'
import { nextConsensusAttemptAt } from './calendarTaskDurations'
import { parseWebBackfillJson, type CalendarWebBackfillMeasure } from './macroCalendarWebBackfillValues'
import {
  domainOfSourceUrl, dueWebBackfill, enqueueWebBackfill, ensureWebBackfillTables, nextWebBackfillAttemptAt,
  recordWebBackfillAttempt, webBackfillEligibility, webBackfillScope, writeWebBackfillValue,
  type WebBackfillRow, type WebBackfillWriteInput
} from './marketCalendarWebBackfill'
import { calendarStandardTablePolicy } from './marketCalendarStandardTable'
import { oxDivisionTaskKeyOf } from './marketCalendarWebMetadataTick'
import { calendarEvidenceGroupPolicy } from './calendarEvidenceGroup'
import { attachEvidenceGroups, type ManualEvidenceGroupPort } from './calendarEvidenceGroupAttach'
import type { EvidenceTaskRecorder } from '../store/calendarEvidenceTaskRecord'

/**
 * **把待跑行真的交给分析师**（用户 2026-12-07 的整条链；Chief 2026-12-07 拆给日历侧的这一段）。
 *
 * 之前只有「到点判据 + 待跑表 + 写回」，中间没有人去问分析师——表里的行永远不会被处理。
 * 这里补三件事，一次**只放一条**（模型调用按次计费，上游网站也会拦）：
 * 1. **扫描入队**：发布已过首跳、该测度还没有值 → 进待跑表（判据仍只有 `webBackfillEligibility` 一处）；
 * 2. **超期收尾**：发布满 24 小时的行标 `expired`，不再调用（否则队列永远涨）；
 * 3. **派一条**：按发布时刻先后取一条，调分析师（带国家/码/期次/发布时刻/缺哪个测度/现有前值与预期），
 *    拿到值走 `writeWebBackfillValue`；失败记审计并按每小时重排。
 */
export const webBackfillDispatchPolicy = Object.freeze({
  /** 单次调用的超时：与平台模型调用同一档（默认 60 秒；装配处可覆盖）。 */
  timeoutMs: 60_000,
  /** 一次 tick 最多派几条：**1**。不许并发轰炸。 */
  maximumPerTick: 1
})

export type WebBackfillAnalystRequest = Readonly<{
  countryCode: string
  metricKey: string
  periodKey: string
  /** 发布时刻（UTC canonical）：分析师据此认定「哪一期」。 */
  releaseAt: string
  /** 缺的是哪一个测度。 */
  measure: CalendarWebBackfillMeasure
  /** 现有前值与预期（显示串）：给分析师核对，不许拿别的期次顶替。 */
  known: Readonly<{ previous?: string; consensus?: string }>
}>

/** 分析师回来的结果：**只有三种**，找不到要明说，不许用空值或 0 代替。 */
export type WebBackfillAnalystReply =
  | Readonly<{ kind: 'found'; value: string; sourceType: 'agent-web'; sourceUrl: string
    fetchedAt: string; snippet: string }>
  | Readonly<{ kind: 'not-found'; reason: string }>
  /**
   * **没有可用手段**：宿主没给检索口子、或联网检索开关/授权/供应商这一刻不满足。
   * 这不是「网上没有」——搜都没搜过。记 `no-means`，**不按小时重试**（没手段就别空转），等 24 小时收期。
   */
  | Readonly<{ kind: 'no-means'; reason: string }>
  | Readonly<{ kind: 'failed'; failureCode: string }>

export type WebBackfillAnalyst = (request: WebBackfillAnalystRequest, signal: AbortSignal) =>
  Promise<WebBackfillAnalystReply>

/** 「该不该推」那一支的接线与结论都在 `marketCalendarWebBackfillPush.ts`（本文件贴 500 行线）。 */
export type { WebBackfillPushDeps } from './marketCalendarWebBackfillPush'

export type WebBackfillTickOutcome = Readonly<{
  enqueued: number
  expired: number
  /** 这一 tick 派出去的那一条（没有可派的就没有这个键）。 */
  dispatched?: Readonly<{ valueKey: string; measure: CalendarWebBackfillMeasure
    result: 'found' | 'not-found' | 'failed' | 'rejected' | 'timeout' | 'no-means'
    /**
     * 补到值之后「该不该推给读者」的结论（用户 2026-12-11：由丑牛自己判断）。
     * `skip` / `judge-unavailable` / 被硬闸挡下也在这里带出来——殿上那一行要用它，
     * 「判断过」与「没看」因此能分开。
     */
    push?: import('./marketCalendarWebBackfillPush').CalendarValueFilledPushOutcome
    /**
     * 这一条手动派时建的群（没有就是自动派的：殿上那行不写「值在群里」）。
     * 从队列行带出来，**与 push 是两个独立的轴**：群名是「人在群里等」，push 是「读者收到了没有」。
     */
    groupName?: string
    /** 补到的那个值（只有 found 才有）：W7 的指针要能看出补的是多少。 */
    value?: string
    /** 进入「不再重试」那一档（任务链据此收终态）；补到值时的来源域名（摘要写「值已写入，来自 <域名>」）。 */
    expired?: boolean; domain?: string
  }>
}>

const EVENTS = 'mi_calendar_web_backfill'

/**
 * 一行发布的一个测度该不该进队：**判据只问 `webBackfillEligibility`**，这里只负责把行翻译成它的输入。
 * 事件类型、分级、时间精度、国家都从库里那一行读，不另判一遍。
 */
function candidatesOf(database: DatabaseSync, nowMs: number): readonly WebBackfillRow[] {
  const table = calendarStandardTablePolicy.eventsTable
  const now = new Date(nowMs).toISOString()
  const from = new Date(nowMs - webBackfillScope.cutoffMs).toISOString()
  /**
   * **扫描窗必须往后开一段**（2026-12-10 真机 CPI 查出）：以前上界就是「现在」，于是
   * 「发布前 24 小时开始补共识」这条口径从来没生效过——有时间时刻的发布在发布前永远扫不进来，
   * 等它进了窗（发布之后）共识窗口只剩收尾那 10 分钟，一拍没赶上就整期没有预期。
   * 上界取共识的提前量（`consensusLeadMs`）：其余测度由 `webBackfillEligibility` 挡掉
   * （实际值/前值在发布 + 延迟之前一律 not-due），这里只负责让它们有机会被看见。
   */
  const until = new Date(nowMs + webBackfillScope.consensusLeadMs).toISOString()
  /**
   * **日期型行也要进来**（用户 2026-12-10 共识回补）：它们没有 `scheduled_at`，但共识的窗口
   * 锚在「当天 00:00Z」——以前这条 SQL 把它们整个过滤掉，于是会期日那类事件永远补不到预期。
   * 实际值/前值仍由判据挡掉（日期型没有时刻就没有超时）。
   */
  const rows = database.prepare(`select country_code, metric_key, period_key, scheduled_at, scheduled_date,
      time_precision, event_type, values_json, web_backfill_json
    from ${table}
    where ((scheduled_at between ? and ?) or (scheduled_at is null and scheduled_date between ? and ?))
      and row_kind = 'release'
    order by coalesce(scheduled_at, scheduled_date) asc`)
    // `between` 的上下界顺序不能反过来：以前写成 `<= ? and >= ?`，照抄成 between 会把两界倒置、一行都选不到。
    .all(from, until, from.slice(0, 10), until.slice(0, 10)) as Record<string, unknown>[]
  const out: WebBackfillRow[] = []
  for (const row of rows) {
    const countryCode = String(row.country_code)
    const metricKey = String(row.metric_key)
    const eventType = String(row.event_type ?? '') as 'economic-indicator' | 'central-bank-activity' | 'financial-event' | 'unknown'
    // 日期型行没有时刻：锚它自己那一天 00:00Z（共识窗口用得到，其余测度由判据挡掉）。
    const releaseAt = row.scheduled_at === null || row.scheduled_at === undefined
      ? `${String(row.scheduled_date)}T00:00:00.000Z`
      : String(row.scheduled_at)
    const values = readValues(row.values_json)
    const backfill = parseWebBackfillJson(row.web_backfill_json)
    /** 逐测度有没有值：共识看它自己那一格（标准行给了，或网上已经抓到），不看 `value_state`。 */
    const hasMeasure = Object.freeze({
      actual: (values.actual ?? '').trim() !== '' || backfill.actual !== undefined,
      previous: (values.previous ?? '').trim() !== '' || backfill.previous !== undefined,
      consensus: (values.consensus ?? '').trim() !== '' || backfill.consensus !== undefined
    }) as Readonly<Record<'actual' | 'previous' | 'consensus', boolean>>
    for (const measure of ['actual', 'previous', 'consensus'] as const) {
      const verdict = webBackfillEligibility({
        valueKey: `${countryCode}|${metricKey}|${String(row.period_key)}`, countryCode, metricKey,
        eventType: isEventType(eventType) ? eventType : 'unknown', releaseAt, measure, hasMeasure,
        // 分级走唯一判据（含「美国的利率发布＝一级」那条规则），不再只查静态表。
        tier: tierOfMetricKey(metricKey),
        timePrecision: String(row.time_precision) === 'minute' ? 'minute' : 'date'
      }, nowMs)
      if (verdict.kind !== 'enqueue') continue
      out.push(Object.freeze({
        valueKey: `${countryCode}|${metricKey}|${String(row.period_key)}`, eventKey: `${countryCode}|${metricKey}|${String(row.period_key)}|${measure}`,
        releaseAt, measure, status: 'pending' as const, attempts: 0, nextAttemptAt: verdict.dueAt
      }))
    }
  }
  return Object.freeze(out)
}

const isEventType = (value: string): value is 'economic-indicator' | 'central-bank-activity' | 'financial-event' =>
  value === 'economic-indicator' || value === 'central-bank-activity' || value === 'financial-event'

function readValues(raw: unknown): Readonly<Record<string, string>> {
  if (typeof raw !== 'string') return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  } catch { return {} }
}

/** 满 24 小时的待跑行标 `expired`：**不再调用**。返回条数，供日志。 */
export function expireWebBackfill(database: DatabaseSync, nowMs: number): number {
  ensureWebBackfillTables(database)
  const cutoff = new Date(nowMs - webBackfillScope.cutoffMs).toISOString()
  const changes = database.prepare(`update ${EVENTS} set status = 'expired', last_result = 'expired'
    where status in ('pending', 'running', 'unavailable') and release_at < ?`).run(cutoff).changes
  /**
   * **次数用完就停**（Chief 2026-12-10 时长表）：上限 6 次写在 `calendarTaskDurations` 一处；
   * 用满的行移到 `unavailable`，原因 `attempts-exhausted`——不再派、也不再按小时撞。
   */
  const exhausted = database.prepare(`update ${EVENTS} set status = 'unavailable', last_result = 'attempts-exhausted'
    where status = 'pending' and attempts >= ?`).run(webBackfillScope.maximumAttempts).changes
  return Number(changes) + Number(exhausted)
}

/**
 * **一个 tick**：扫描入队 → 收尾超期 → 派**一条**。
 *
 * 派一条的实现顺序很关键：先 `update ... status='running'` 并检查 `changes=1` 才算拿到这一条，
 * 两个 tick 同时跑时只有一个能派出去（并发上限 1 不是靠排队，是靠这条原子改状态）。
 */
/**
 * 队列自检（用户 2026-12-11 A）：五个数一眼说清「队列里那些行活在哪一档」。
 *
 * 判据只在这里写一次，四档互斥且**按优先级**归类，和值加起来正好等于 `pending`：
 * 1. `exhausted`：次数用满（不再派）；
 * 2. `outOfWindow`：`release_at` 已出窗口（不再派）；
 * 3. `notYet`：还没到 `next_attempt_at`；
 * 4. `dueNow`：此刻该派（与派单 SQL 同一组条件）。
 */
export function webBackfillQueueSnapshot(
  database: DatabaseSync, nowMs: number
): Readonly<{ pending: number; dueNow: number; notYet: number; exhausted: number; outOfWindow: number }> {
  ensureWebBackfillTables(database)
  const now = new Date(nowMs).toISOString()
  const cutoff = new Date(nowMs - webBackfillScope.cutoffMs).toISOString()
  const count = (where: string, ...params: Array<string | number>): number =>
    Number((database.prepare(`select count(*) as n from ${EVENTS} where status = 'pending' and ${where}`)
      .get(...params) as { n: number }).n)
  // 互斥：用 `not (...)` 把前面几档排除掉，四档相加＝pending。
  const exhaustedWhere = 'attempts >= ?'
  const outOfWindowWhere = 'release_at < ? and not (' + exhaustedWhere + ')'
  const notYetWhere = 'next_attempt_at > ? and not (' + exhaustedWhere + ') and not (release_at < ?)'
  const dueNowWhere = 'next_attempt_at <= ? and attempts < ? and release_at >= ?'
  return Object.freeze({
    pending: Number((database.prepare(`select count(*) as n from ${EVENTS} where status = 'pending'`)
      .get() as { n: number }).n),
    dueNow: count(dueNowWhere, now, webBackfillScope.maximumAttempts, cutoff),
    notYet: count(notYetWhere, now, webBackfillScope.maximumAttempts, cutoff),
    exhausted: count(exhaustedWhere, webBackfillScope.maximumAttempts),
    outOfWindow: count(outOfWindowWhere, cutoff, webBackfillScope.maximumAttempts)
  })
}

export async function runWebBackfillTick(
  database: DatabaseSync,
  input: Readonly<{ now: () => Date; askAnalyst: WebBackfillAnalyst; timeoutMs?: number
    /** 殿读的那个库的写点；给了就一次尝试写一行（与时间补齐同一口径）。 */
    workLog?: Pick<import('../store/workLogWritePoints').WorkLogWritePoints, 'webBackfillRecorded'>
      & Readonly<{ evidenceTask?: EvidenceTaskRecorder }>
    /** 小弟实体：派前 `ensureTask`（读者手动派的那几条入队时已建好，这里复用它）、跑完 `settle`。 */
    members?: import('./oxDivisionMemberStore').OxDivisionMemberStore
    /** 建群口（旁路）。自动拍默认不建群：开关在 calendarEvidenceGroupPolicy 一处。 */
    requestGroup?: ManualEvidenceGroupPort
    log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void }
    & WebBackfillPushDeps>
): Promise<WebBackfillTickOutcome> {
  ensureWebBackfillTables(database)
  const nowMs = input.now().getTime()
  const candidates = candidatesOf(database, nowMs)
  const enqueued = candidates.length === 0 ? 0 : enqueueWebBackfill(database, candidates)
  const expired = expireWebBackfill(database, nowMs)
  const dispatched = await dispatchOne(database, nowMs, input)
  /**
   * **一次尝试一行**（用户 2026-12-10 口径；2026-12-11 补上）：共识/公布值/前值这三类此前根本没写殿，
   * 殿里只有时间补齐那 2 行。重试是新的 `attemptedAt`，所以幂等键（work_key + occurredAt）不会把两次并成一行。
   */
  if (dispatched !== undefined && input.workLog !== undefined) {
    const action = dispatched.measure === 'consensus' ? 'consensus' as const : 'official-source' as const
    input.workLog.webBackfillRecorded({
      action, objectKey: dispatched.valueKey, occurredAt: new Date(nowMs).toISOString(),
      state: dispatched.result === 'found' ? 'done' : 'failed',
      ...(dispatched.result === 'found' ? {} : { reasonCode: dispatched.result }),
      // 判断结论（推 / 跳过 / 判断不可用 / 被哪条硬闸挡）随这一行走，殿上因此看得到「它判断过」。
      ...(dispatched.push === undefined ? {} : { push: dispatched.push }),
      // 不再写「值在群里」：补到值那一行的来源改由 domain 说明（摘要用它拼「来自 <域名>」）。
      ...(dispatched.domain === undefined ? {} : { domain: dispatched.domain }),
      // 指针里补的是哪一项、多少：殿里展开就能看出，不用再去翻队列表。
      ...{ measure: dispatched.measure },
      ...(dispatched.value === undefined ? {} : { value: dispatched.value })
    })
  }
  /**
   * **任务链的终态**（Chief 2026-12-12）：补到值 = `succeeded`；写回被拒 / 次数用尽 / 过期 = `failed`。
   * 没找到、超时、没手段这一拍不算完（任务还在重试），**不写终态**——判死了就再也看不出它还在跑。
   * **本线不产生 `refused`**（取证没有「平台拒绝」这一态）。与 W7 尝试行并存：一个看生命周期，一个看每次试了什么。
   */
  if (dispatched !== undefined && input.workLog?.evidenceTask !== undefined) {
    const finalStatus = dispatched.result === 'found' ? 'succeeded' as const
      : dispatched.result === 'rejected' || dispatched.expired === true ? 'failed' as const : undefined
    if (finalStatus !== undefined) {
      input.workLog.evidenceTask({
        requestKey: oxDivisionTaskKeyOf({ field: dispatched.measure, eventKey: dispatched.valueKey }),
        status: finalStatus, step: 'final', occurredAt: new Date(nowMs).toISOString(),
        objectKey: dispatched.valueKey,
        ...(dispatched.expired === true ? { reasonCode: 'expired' } : {})
      })
    }
  }

  /**
   * 每拍一行队列自检（不改派单行为）：下一次「为什么一条没派」不用再靠人肉比对队列。
   */
  input.log?.('info', 'macro-calendar.web-backfill.queue', {
    ...webBackfillQueueSnapshot(database, nowMs), dispatched: dispatched === undefined ? 0 : 1
  })
  return Object.freeze({ enqueued, expired, ...(dispatched === undefined ? {} : { dispatched }) })
}

async function dispatchOne(
  database: DatabaseSync,
  nowMs: number,
  input: Readonly<{ now: () => Date; askAnalyst: WebBackfillAnalyst; timeoutMs?: number
    requestGroup?: ManualEvidenceGroupPort
    log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void }>
    & WebBackfillPushDeps
): Promise<NonNullable<WebBackfillTickOutcome['dispatched']> | undefined> {
  // 上限是**策略常量**（默认 1）：这是「一次只放一条」的唯一开关，调大就是并发轰炸。
  const due = dueWebBackfill(database, nowMs).slice(0, webBackfillDispatchPolicy.maximumPerTick)
  let first: NonNullable<WebBackfillTickOutcome['dispatched']> | undefined
  for (const row of due) {
    /**
     * 后台自动派单**默认不建群**（用户 2026-12-12：一小时六拍会把侧栏撑满，群里也没有活人交接）。
     * 开关只在 `calendarEvidenceGroupPolicy.groupsForScheduledBackfill` 一处；开着但没接线只落一行日志，
     * 不许因为「建不了群」把这一拍放掉。
     */
    let groupName = row.groupName
    if (groupName === undefined && calendarEvidenceGroupPolicy.groupsForScheduledBackfill) {
      if (input.requestGroup === undefined) {
        input.log?.('warn', 'macro-calendar.evidence-group.groups-not-available', { objectKey: row.valueKey })
      } else {
        // 群在干活之前就建好（人进群时活还在跑），不是事后补一个空群。
        // 任务身份与手动派单两侧同一拼法（`taskKey`），重放/重启落回同一条任务链。
        const requestKey = oxDivisionTaskKeyOf({ field: row.measure, eventKey: row.valueKey })
        const [created] = await attachEvidenceGroups(database, [{ requestKey, valueKey: row.valueKey }],
          { requestGroup: input.requestGroup, now: new Date(nowMs) })
        if (created?.state === 'created') groupName = created.groupName
      }
    }
    const outcome = await dispatchRow(database, row, nowMs, input)
    // 群名随这一条走（手动派的、或开关打开时自动建的）：取件处一次带上。
    if (outcome !== undefined && first === undefined) {
      first = groupName === undefined ? outcome : Object.freeze({ ...outcome, groupName })
    }
  }
  return first
}

async function dispatchRow(
  database: DatabaseSync,
  row: WebBackfillRow,
  nowMs: number,
  input: Readonly<{ now: () => Date; askAnalyst: WebBackfillAnalyst; timeoutMs?: number
    members?: import('./oxDivisionMemberStore').OxDivisionMemberStore
    requestGroup?: ManualEvidenceGroupPort
    log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void }>
    & WebBackfillPushDeps
): Promise<NonNullable<WebBackfillTickOutcome['dispatched']> | undefined> {
  /**
   * **小弟先报到**（2026-12-10「派了等于没派」）：同一条任务复用同一个小弟（任务键＝`补什么|事件键`，
   * 不带时间与次数），读者手动派的那几条入队时已经建好，这里 `ensureTask` 命中同一只；
   * 调度器派的行也会因此出现在事业部里——它确实在干活，不该看不见。
   */
  // 事件键用**读数三段**（`valueKey`）：与手动派单那一侧同一拼法，重拍/重启都落回同一只小弟。
  const taskKey = oxDivisionTaskKeyOf({ field: row.measure, eventKey: row.valueKey })
  const member = input.members === undefined ? undefined
    : await input.members.ensureTask({ taskKey, name: row.valueKey, duty: `补${row.measure}` }, nowMs)
  const settleMember = async (outcome: 'done' | 'failed' | 'timeout'): Promise<void> => {
    if (input.members === undefined || member === undefined) return
    await input.members.settle({ memberId: member.memberId, outcome }, nowMs)
  }
  /**
   * 认领只改状态、**不加次数**（2026-12-10）：`no-means` 那次一个请求都没发，不该算一次尝试。
   * 真正调用过分析师的各条出口各自记 `attempts + 1`（找到/拒绝/没找到/超时）。
   */
  const claimed = database.prepare(`update ${EVENTS} set status = 'running', last_attempt_at = ?
    where value_key = ? and measure = ? and status = 'pending'`)
    .run(new Date(nowMs).toISOString(), row.valueKey, row.measure).changes
  if (Number(claimed) !== 1) return undefined
  const identity = identityOf(row.valueKey)
  const startedAt = Date.now()
  const timeoutMs = input.timeoutMs ?? webBackfillDispatchPolicy.timeoutMs
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<'timeout'>(resolve => {
    timer = setTimeout(() => { controller.abort(); resolve('timeout') }, timeoutMs)
    timer.unref?.()
  })
  let reply: WebBackfillAnalystReply | 'timeout'
  try {
    reply = await Promise.race([input.askAnalyst({
      countryCode: identity.country, metricKey: identity.metric, periodKey: identity.period,
      releaseAt: row.releaseAt, measure: row.measure, known: knownOf(database, identity)
    }, controller.signal), timeout])
  } catch (error) {
    reply = { kind: 'failed', failureCode: error instanceof Error ? error.message : 'analyst-threw' }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
  const elapsedMs = Date.now() - startedAt
  const attemptedAt = new Date(nowMs).toISOString()

  if (reply === 'timeout') {
    const expired = retryLater(database, row, attemptedAt, 'source-error', undefined, elapsedMs)
    input.log?.('warn', 'macro-calendar.web-backfill.timeout', { measure: row.measure, elapsedMs })
    await settleMember('timeout')
    return Object.freeze({ valueKey: row.valueKey, measure: row.measure, result: 'timeout' as const,
      ...(expired ? { expired: true } : {}) })
  }
  if (reply.kind === 'found') {
    const write: WebBackfillWriteInput = {
      valueKey: row.valueKey, measure: row.measure, releaseAt: row.releaseAt, value: reply.value,
      sourceType: reply.sourceType, sourceUrl: reply.sourceUrl, fetchedAt: reply.fetchedAt, snippet: reply.snippet,
      attemptedAt
    }
    const written = writeWebBackfillValue(database, write)
    if (written.ok) {
      input.log?.('info', 'macro-calendar.web-backfill.found', { measure: row.measure, elapsedMs })
      const push = await pushAfterFound(input, {
        row, identity: identityOf(row.valueKey), value: reply.value,
        sourceUrl: reply.sourceUrl, attemptedAt, nowMs
      })
      await settleMember('done')
      return Object.freeze({ valueKey: row.valueKey, measure: row.measure, result: 'found' as const, push,
        value: reply.value, ...(domainOfSourceUrl(reply.sourceUrl) === undefined
          ? {} : { domain: domainOfSourceUrl(reply.sourceUrl)! }) })
    }
    // 官方值这一轮到了 → 这条不必再找（再找也不能覆盖）。其余拒写按失败重试。
    if (written.reason === 'value-present') {
      // 这一支也真调过一次分析师（只是写入口拒了）：记一次尝试，别再靠认领那一步。
      database.prepare(`update ${EVENTS} set status = 'found', last_result = 'value-present',
          attempts = attempts + 1 where value_key = ? and measure = ?`)
        .run(row.valueKey, row.measure)
      await settleMember('done')
      return Object.freeze({ valueKey: row.valueKey, measure: row.measure, result: 'rejected' as const })
    }
    const expired = retryLater(database, row, attemptedAt, 'source-error', undefined, elapsedMs)
    input.log?.('warn', 'macro-calendar.web-backfill.write-rejected', { measure: row.measure, reason: written.reason })
    await settleMember('failed')
    return Object.freeze({ valueKey: row.valueKey, measure: row.measure, result: 'rejected' as const,
      ...(expired ? { expired: true } : {}) })
  }
  if (reply.kind === 'no-means') {
    /**
     * 没手段：这一次记清楚，**不排下一次**（`dueWebBackfill` 只取 pending）；24 小时收期时一并关掉。
     * `last_result` 写**细分原因**（`host-hook-missing` / `search-disabled` / `not-authorized` /
     * `provider-not-ready`），不再只有一个 `no-means`——2026-12-10 那次「永远 no-means」就是因为它。
     */
    /**
     * **保持 `pending`、不加次数**（2026-12-10）：没发请求不算尝试；手段修好后这一行还能被派，
     * 不再像以前那样写成 `unavailable` 从此死掉。
     */
    database.prepare(`update ${EVENTS} set status = 'pending', last_result = ?, next_attempt_at = ?
      where value_key = ? and measure = ?`)
      .run(reply.reason ?? 'no-means', nextWebBackfillAttemptAt(attemptedAt), row.valueKey, row.measure)
    recordWebBackfillAttempt(database, {
      valueKey: row.valueKey, measure: row.measure, attemptedAt, result: 'no-means', elapsedMs
    })
    input.log?.('warn', 'macro-calendar.web-backfill.no-means', { measure: row.measure, reason: reply.reason })
    // 没有检索手段：队列这一条停手（unavailable），小弟记一次失败——它确实跑了一趟没成。
    await settleMember('failed')
    return Object.freeze({ valueKey: row.valueKey, measure: row.measure, result: 'no-means' as const })
  }
  const notFound = reply.kind === 'not-found'
  const expired = retryLater(database, row, attemptedAt, notFound ? 'not-found' : 'source-error', undefined, elapsedMs)
  input.log?.('info', 'macro-calendar.web-backfill.not-found', { measure: row.measure, elapsedMs })
  await settleMember('failed')
  return Object.freeze({ valueKey: row.valueKey, measure: row.measure,
    result: notFound ? 'not-found' as const : 'failed' as const, ...(expired ? { expired: true } : {}) })
}

/** 失败/没找到：回到 `pending`，下一次 = 这次 + 1 小时（`attempts` 已在认领时加过，这里不再加）。 */
function retryLater(database: DatabaseSync, row: WebBackfillRow, attemptedAt: string,
  result: 'not-found' | 'source-error', domain: string | undefined, elapsedMs: number): boolean {
  /**
   * 下一次尝试：**共识分段**（前 12 小时每 2 小时、之后每小时，发布后 10 分钟收尾），
   * 其余测度每小时。分段口径只在 `nextConsensusAttemptAt` 一处。
   */
  const next = row.measure === 'consensus'
    ? nextConsensusAttemptAt({ releaseAtMs: Date.parse(row.releaseAt), attemptedAtMs: Date.parse(attemptedAt),
      // 认领时已经 +1，这里传「已尝试次数」用当前 attempts 推剩余次数。
      attempts: row.attempts }) ?? null
    : nextWebBackfillAttemptAt(attemptedAt)
  if (next === null) {
    // 收尾时刻已过：不再排，标 expired（原因闭集里的那一个）。
    database.prepare(`update ${EVENTS} set status = 'expired', last_result = 'expired', last_attempt_at = ?
      where value_key = ? and measure = ?`).run(attemptedAt, row.valueKey, row.measure)
    recordWebBackfillAttempt(database, {
      valueKey: row.valueKey, measure: row.measure, attemptedAt, result,
      ...(domain === undefined ? {} : { domain }), elapsedMs
    })
    return true
  }
  // 这一拍**真的调过分析师**（找到 / 没找到 / 出错）：算一次尝试。
  database.prepare(`update ${EVENTS} set status = 'pending', attempts = attempts + 1,
      last_result = ?, last_domain = ?, next_attempt_at = ?
    where value_key = ? and measure = ?`)
    .run(result, domain ?? null, next, row.valueKey, row.measure)
  recordWebBackfillAttempt(database, {
    valueKey: row.valueKey, measure: row.measure, attemptedAt, result,
    ...(domain === undefined ? {} : { domain }), elapsedMs
  })
  return false
}

function identityOf(valueKey: string): Readonly<{ country: string; metric: string; period: string }> {
  const [country, metric, period] = valueKey.split('|') as [string, string, string]
  return { country, metric, period }
}

/** 现有前值/预期（显示串）：给分析师核对，**不许拿别的期次顶替**。 */
function knownOf(database: DatabaseSync, identity: Readonly<{ country: string; metric: string; period: string }>):
Readonly<{ previous?: string; consensus?: string }> {
  const row = database.prepare(`select values_json from ${calendarStandardTablePolicy.eventsTable}
    where country_code = ? and metric_key = ? and period_key = ? order by scheduled_date desc limit 1`)
    .get(identity.country, identity.metric, identity.period) as { values_json?: unknown } | undefined
  const values = readValues(row?.values_json)
  return Object.freeze({
    ...(values.previous === undefined ? {} : { previous: values.previous }),
    ...(values.consensus === undefined ? {} : { consensus: values.consensus })
  })
}
