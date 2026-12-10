import type { DatabaseSync } from 'node:sqlite'

import { workLogPolicy, workLogStatusesOf, zodiacActorKeys, type WorkLogActorStatus, type WorkLogEventKind, type ZodiacActorKey } from '../../../contracts/workLog'
import { analysisConclusionRetentionPolicy } from '../retention/analysisConclusionRetention'
import type { WorkLogStore } from './workLogStore'

/**
 * 殿的读口（设计 §6）：`list` 增量/翻页、`detail` 整条 revision 链、`statusSummary` 状态条聚合。
 *
 * 从 `workLogStore.ts` 拆出来只为体积：写者与读口是两件可以分开读的事，写者不碰游标、读口不写行。
 * 三个口子都只读这一个库，没有第二个真相。
 */
export const WORK_LOG_BODY_RETENTION_DAYS = Math.round(analysisConclusionRetentionPolicy.keepMs / 86_400_000)

export type WorkLogListItem = Readonly<{
  seq: number
  workKey: string
  revision: number
  actorKey: ZodiacActorKey
  moduleId: string | null
  eventKind: WorkLogEventKind
  status: ReturnType<typeof workLogStatusesOf>[number]
  titleKey: string
  titleParams: Readonly<Record<string, unknown>>
  occurredAt: string
  recordedAt: string
  /**
   * 这一行指回的正文还在不在：`expired` = 本库能证明它被清理了；`unknown` = 指针指向**别的库**
   * （日报期号、播报批 id），本库证不了——不许把「证不了」说成「没问题」。
   */
  bodyState: 'ok' | 'expired' | 'unknown'
  detailRef: Readonly<Record<string, unknown>>
  /** 这条工作有几条记录（来自 detailRef.records 的真数）；没有这个字段就不画，不拿 revision 冒充。 */
  recordCount?: number
  /** 有规则触发时的简短描述（detailRef.ruleTrigger → 行上的 trigger_rule_id）；没有就不画。 */
  ruleTrigger?: string
}>

export type WorkLogPage = Readonly<{
  items: readonly WorkLogListItem[]
  nextAfterSeq: number | null
  nextBeforeSeq: number | null
  oldestSeq: number | null
  hasMore: boolean
  cursorExpired: boolean
}>

export type WorkLogDetail = Readonly<{
  workKey: string
  items: readonly WorkLogListItem[]
  /** 整条链的正文状态：本库能证明被清理＝`expired`；指向别的库＝`unknown`，**不许返回空**。 */
  bodyState: 'ok' | 'expired' | 'unknown'
  reasonCode?: 'body-retention-elapsed' | 'body-in-other-store'
  bodyRetentionDays?: number
  /**
   * 殿那一行的正文（用户 2026-12-11）：**日志里只存指针，正文从明细表读回来**。
   * 现在只有「解读出稿」这一类指针（`detail_ref.table` + 事件键 + dataKey）——那一行要能展开看到
   * 57/70 字那段解读，但不许把整段塞进 `mi_work_log`（复制就是第二份真相）。
   * 读不到就不给这个字段（不是空串）：殿据此不画正文，而不是画一段空白。
   */
  body?: Readonly<{ text: string }>
}>

export type WorkLogReader = Pick<WorkLogStore, 'list' | 'detail' | 'statusSummary'>

/** 带跨库正文解析装配口的读口（装配根用它把日历库接进来）。 */
export type WorkLogReaderWithBodyResolver = WorkLogReader & Readonly<{
  setInterpretationBodyReader: (resolver: (detailRef: Readonly<Record<string, unknown>>) => string | undefined) => void
}>

function parseJson(raw: unknown): Readonly<Record<string, unknown>> {
  if (typeof raw !== 'string' || raw === '') return Object.freeze({})
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed !== null && typeof parsed === 'object' ? Object.freeze(parsed as Record<string, unknown>) : Object.freeze({})
  } catch {
    return Object.freeze({})
  }
}

export function createWorkLogReader(
  database: DatabaseSync,
  /** 跨库正文解析（用户 2026-12-11）：殿行在分析库、解读表在日历库。装配根注入，reader 不自己开库。 */
  options?: Readonly<{ interpretationBody?: (detailRef: Readonly<Record<string, unknown>>) => string | undefined }>
): WorkLogReaderWithBodyResolver {
  function statusSummary(): readonly WorkLogActorStatus[] {
    // 只看每条链的最新一行（按 work_key 取 max(seq) 折叠）：一条已经 succeeded 的工作，
    // 它早先那行 running 不该还被算成「进行中」。
    const rows = database.prepare(`
      select actor_key,
             max(occurred_at) as last_occurred_at,
             sum(case when status = 'running' then 1 else 0 end) as running
        from ${workLogPolicy.table}
       where seq in (select max(seq) from ${workLogPolicy.table} group by work_key)
       group by actor_key
    `).all() as Record<string, unknown>[]
    const byActor = new Map(rows.map((row) => [String(row.actor_key), row]))
    return zodiacActorKeys.map((actorKey: ZodiacActorKey) => {
      const row = byActor.get(actorKey)
      if (row === undefined) return Object.freeze({ actorKey, lastOccurredAt: null, running: 0 })
      return Object.freeze({
        actorKey,
        lastOccurredAt: row.last_occurred_at === null ? null : String(row.last_occurred_at),
        running: Number(row.running ?? 0)
      })
    })
  }


  const PAGE_DEFAULT_LIMIT = 50
  const PAGE_MAX_LIMIT = 100

  function bodyStateOf(detailRef: Readonly<Record<string, unknown>>): 'ok' | 'expired' | 'unknown' {
    const runId = detailRef.runId
    if (typeof runId === 'string' && runId !== '') {
      return database.prepare('select 1 as present from mi_analysis_runs where id=?').get(runId) === undefined ? 'expired' : 'ok'
    }
    const summaryId = detailRef.summaryId
    if (typeof summaryId === 'string' && summaryId !== '') {
      return database.prepare('select 1 as present from mi_analysis_summaries where id=?').get(summaryId) === undefined ? 'expired' : 'ok'
    }
    // 指到别的库（日报期号、播报批 id）：本库既证不了「在」也证不了「清了」，答 unknown。
    // 等那两个库给出「这一版还在不在」的读口，再升级成 ok/expired（Chief 2026-12-09）。
    if (typeof detailRef.edition === 'string' || typeof detailRef.broadcast === 'string') return 'unknown'
    return 'ok'
  }

  function itemOf(row: Record<string, unknown>): WorkLogListItem {
    const detailRef = parseJson(row.detail_ref_json)
    const recordCount = typeof detailRef.records === 'number' ? detailRef.records : undefined
    const ruleTrigger = typeof detailRef.ruleTrigger === 'string' && detailRef.ruleTrigger.trim() !== ''
      ? detailRef.ruleTrigger
      : (typeof row.trigger_rule_id === 'string' && row.trigger_rule_id.trim() !== '' ? row.trigger_rule_id : undefined)
    return Object.freeze({
      seq: Number(row.seq),
      workKey: String(row.work_key),
      revision: Number(row.revision),
      actorKey: String(row.actor_key) as ZodiacActorKey,
      moduleId: row.module_id === null || row.module_id === undefined ? null : String(row.module_id),
      eventKind: String(row.event_kind) as WorkLogEventKind,
      status: String(row.status) as WorkLogListItem['status'],
      titleKey: String(row.title_key),
      titleParams: parseJson(row.title_params_json),
      occurredAt: String(row.occurred_at),
      recordedAt: String(row.recorded_at),
      bodyState: bodyStateOf(detailRef),
      detailRef,
      ...(recordCount === undefined ? {} : { recordCount }),
      ...(ruleTrigger === undefined ? {} : { ruleTrigger })
    })
  }

  /** 同一批里按 `work_key` 折叠：一条工作只留链内最大 `seq` 那一行（§2.2）。 */
  function folded(rows: readonly Record<string, unknown>[]): WorkLogListItem[] {
    const latest = new Map<string, Record<string, unknown>>()
    for (const row of rows) {
      const key = String(row.work_key)
      const previous = latest.get(key)
      if (previous === undefined || Number(row.seq) > Number(previous.seq)) latest.set(key, row)
    }
    return [...latest.values()].sort((left, right) => Number(left.seq) - Number(right.seq)).map(itemOf)
  }

  function list(input: Parameters<NonNullable<WorkLogStore['list']>>[0] = {}): WorkLogPage {
    const afterSeq = input.afterSeq ?? null
    const beforeSeq = input.beforeSeq ?? null
    // 两个都给＝读者自己也不知道要哪一种方向：拒绝，不猜。
    if (afterSeq !== null && beforeSeq !== null) throw new Error('work-log-cursor-conflict')
    const limit = Math.max(1, Math.min(PAGE_MAX_LIMIT, Number.isSafeInteger(input.limit) ? Number(input.limit) : PAGE_DEFAULT_LIMIT))

    const filters: string[] = []
    const parameters: string[] = []
    if (input.actorKeys !== undefined && input.actorKeys.length > 0) {
      filters.push(`actor_key in (${input.actorKeys.map(() => '?').join(',')})`)
      parameters.push(...input.actorKeys)
    }
    if (input.eventKinds !== undefined && input.eventKinds.length > 0) {
      filters.push(`event_kind in (${input.eventKinds.map(() => '?').join(',')})`)
      parameters.push(...input.eventKinds)
    }
    const where = filters.length === 0 ? '' : ` where ${filters.join(' and ')}`

    const oldestRow = database.prepare(`select min(seq) as oldest from ${workLogPolicy.table}${where}`).get(...parameters) as Record<string, unknown> | undefined
    const oldestSeq = oldestRow?.oldest === null || oldestRow?.oldest === undefined ? null : Number(oldestRow.oldest)

    if (afterSeq !== null) {
      // 游标比最老的还老：中间那一段已经被保留期删了。**不许**当成「没有新记录」。
      const cursorExpired = oldestSeq !== null && afterSeq < oldestSeq - 1
      const rows = database.prepare(`select * from ${workLogPolicy.table}${where === '' ? ' where' : `${where} and`} seq > ? order by seq asc limit ?`)
        .all(...parameters, afterSeq, limit + 1) as Record<string, unknown>[]
      const hasMore = rows.length > limit
      const page = rows.slice(0, limit)
      const items = folded(page)
      return Object.freeze({
        items,
        nextAfterSeq: items.length === 0 ? afterSeq : items[items.length - 1]!.seq,
        nextBeforeSeq: null,
        oldestSeq,
        hasMore,
        cursorExpired
      })
    }

    // 默认与向后翻：最近发生的在前。
    const rows = (beforeSeq === null
      ? database.prepare(`select * from ${workLogPolicy.table}${where} order by seq desc limit ?`).all(...parameters, limit + 1)
      : database.prepare(`select * from ${workLogPolicy.table}${where === '' ? ' where' : `${where} and`} seq < ? order by seq desc limit ?`).all(...parameters, beforeSeq, limit + 1)) as Record<string, unknown>[]
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    const items = folded(page)
    return Object.freeze({
      items,
      nextAfterSeq: null,
      nextBeforeSeq: items.length === 0 ? beforeSeq : items[0]!.seq,
      oldestSeq,
      hasMore,
      cursorExpired: false
    })
  }

  /**
   * 指针 → 正文（唯一一处）。**只认登记过的表**：现在只有解读表，其它指针一律不解析——
   * 认不出的表不猜、不拼，返回 `undefined`。
   * 表不在这个库里（读不到）也返回 `undefined`：殿不画正文，绝不画一段空白冒充「读到了」。
   */
  function bodyOf(detailRef: Readonly<Record<string, unknown>>): Readonly<{ text: string }> | undefined {
    if (detailRef.table !== 'mi_macro_calendar_event_interpretation') return undefined
    /**
     * 跨库：殿行在分析库、解读表在日历库（2026-12-11 真机）。装配根注入的解析器优先；
     * 它返回 undefined（行不在、库没接）就**不给 body 字段**，殿不画空白冒充「读到了」。
     */
    const injected = bodyResolver
    if (injected !== undefined) {
      const text = injected(detailRef)
      return text === undefined || text.trim() === '' ? undefined : Object.freeze({ text })
    }
    const eventKey = detailRef.interpretationEventKey
    const dataKey = detailRef.dataKey
    if (typeof eventKey !== 'string' || typeof dataKey !== 'string') return undefined
    try {
      const row = database.prepare(
        'select text from mi_macro_calendar_event_interpretation where event_key = ? and data_key = ? limit 1'
      ).get(eventKey, dataKey) as { text: string | null } | undefined
      if (typeof row?.text !== 'string' || row.text.trim() === '') return undefined
      return Object.freeze({ text: row.text })
    } catch {
      return undefined
    }
  }

  let bodyResolver = options?.interpretationBody

  function detail(workKey: string): WorkLogDetail {
    const rows = database.prepare(`select * from ${workLogPolicy.table} where work_key=? order by revision asc, seq asc`).all(workKey) as Record<string, unknown>[]
    const items = rows.map(itemOf)
    const latest = items[items.length - 1]
    if (latest === undefined) {
      return Object.freeze({ workKey, items, bodyState: 'ok' })
    }
    if (latest.bodyState === 'expired') {
      return Object.freeze({ workKey, items, bodyState: 'expired', reasonCode: 'body-retention-elapsed', bodyRetentionDays: WORK_LOG_BODY_RETENTION_DAYS })
    }
    if (latest.bodyState === 'unknown') {
      return Object.freeze({ workKey, items, bodyState: 'unknown', reasonCode: 'body-in-other-store' })
    }
    const body = bodyOf(latest.detailRef)
    return Object.freeze({ workKey, items, bodyState: 'ok', ...(body === undefined ? {} : { body }) })
  }

  return Object.freeze({
    statusSummary, list, detail,
    /** 装配根在拿到两个库之后调它（分析库的殿读口 + 日历库的解读表）。 */
    setInterpretationBodyReader: (resolver: (detailRef: Readonly<Record<string, unknown>>) => string | undefined): void => {
      bodyResolver = resolver
    }
  })
}
