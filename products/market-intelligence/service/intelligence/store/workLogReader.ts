import type { DatabaseSync } from 'node:sqlite'

import { WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE } from './workLogFacts'
import { workLogPolicy, workLogStatusesOf, zodiacActorKeys, type WorkLogActorStatus, type WorkLogEventKind, type WorkLogStatus, type ZodiacActorKey } from '../../../contracts/workLog'
import { analysisConclusionRetentionPolicy } from '../retention/analysisConclusionRetention'
import type { AnalysisBody } from '../analysis/analysisBodyRead'
import { marketStateDetailOf } from './marketStateDetailFacts'
import type { WorkLogStore } from './workLogStore'

/**
 * 殿的读口（设计 §6）：`list` 增量/翻页、`detail` 整条 revision 链、`statusSummary` 状态条聚合。
 *
 * 从 `workLogStore.ts` 拆出来只为体积：写者与读口是两件可以分开读的事，写者不碰游标、读口不写行。
 * 三个口子都只读这一个库，没有第二个真相。
 */
export const WORK_LOG_BODY_RETENTION_DAYS = Math.round(analysisConclusionRetentionPolicy.keepMs / 86_400_000)

/** 一单的 token 用量（用户 2026-12-12）：写侧落 `payload.tokens`，殿按这里读。缺项就不给，不补 0。 */
export type WorkLogTokens = Readonly<{
  input?: number
  output?: number
  cached?: number
  calls?: number
}>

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
  payload?: Readonly<Record<string, unknown>>
  /** 这条工作有几条记录（`detailRef.records`）；没有就不画，不拿 revision 冒充。 */
  recordCount?: number
  /** 有规则触发时的简短描述（detailRef.ruleTrigger → 行上的 trigger_rule_id）；没有就不画。 */
  ruleTrigger?: string
  /**
   * 写侧给这一行的一句话摘要（`payload_json.summary`，Chief 2026-12-11）：殿上第二行显示。
   * 旧行没有（`{}`）就不给这个字段——不拿「本次无内容」冒充已经写过。
   */
  summary?: string
  /**
   * 这一单的 token 用量（`payload.tokens`，用户 2026-12-12）：行尾一个轻数字、详情四行明细。
   * 字段缺席 = 写侧没拿到用量：行尾不画、详情不出这一块——不写 0、不写「未知」。
   */
  tokens?: WorkLogTokens
  /** 转出过深评选题包（用户 2026-12-12）：殿行一行小字；读口不给就没有这个字段。 */
  deepReviewTransferred?: true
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
  /**
   * 分析正文与触发来源（用户 2026-12-12）：殿详情原先只画结论与字段，推送里那一大块正文看不见。
   * `paragraphs` 按读者顺序给（有哪段给哪段、不拼空段）；`triggerReason` 必须是人话，翻不出就缺席——
   * 读不到整个字段不出现，不造句子。
   */
  analysisBody?: Readonly<{
    paragraphs: readonly string[]
    triggerReason?: string
  }>
  /**
   * 子鼠那一单自己的事实（用户 2026-12-12 点头的抽屉原型）：方向、强度、失效条件、触发条件。
   * 只在 `detail_ref.runId` 指向一次分析运行、且确实是市场状态的运行时有值——别的行不出现这个字段。
   */
  marketStateDetail?: import('./marketStateDetailFacts').MarketStateDetail
  /** 申猴新闻分析那一页（用户 2026-12-12）：装配处把投影放这里；读不到就不给字段，抽屉不画。 */
  newsAnalysisDetail?: import('./newsAnalysisDetail').NewsAnalysisDetail
}>

export type WorkLogCompletenessMiss = 'object' | 'summary' | 'evidence'

/** 巡检读口（用户 2026-12-11）：只报事实——哪只、几条不全、缺哪个字段、抽样 workKey。 */
export type WorkLogCompletenessActor = Readonly<{
  actorKey: ZodiacActorKey
  total: number
  incomplete: number
  missing: Readonly<Record<WorkLogCompletenessMiss, number>>
  samples: readonly string[]
}>

export type WorkLogCompletenessReport = Readonly<{
  cutoff: string
  historical: number
  byActor: readonly WorkLogCompletenessActor[]
}>

export type WorkLogReader = Pick<WorkLogStore, 'list' | 'detail' | 'statusSummary' | 'completeness'>

/** 带跨库正文解析装配口的读口（装配根用它把日历库接进来）。 */
export type WorkLogReaderWithBodyResolver = WorkLogReader & Readonly<{
  setInterpretationBodyReader: (resolver: (detailRef: Readonly<Record<string, unknown>>) => string | undefined) => void
  /** 分析正文装配口（用户 2026-12-12）：装配根把分析库的读口接进来。 */
  setAnalysisBodyReader: (resolver: (detailRef: Readonly<Record<string, unknown>>) => AnalysisBody | undefined) => void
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
  options?: Readonly<{
    interpretationBody?: (detailRef: Readonly<Record<string, unknown>>) => string | undefined
    /** 指针 → 这次分析的正文与触发原因；装配根注入，reader 不自己开分析库。 */
    analysisBody?: (detailRef: Readonly<Record<string, unknown>>) => AnalysisBody | undefined
    /** 深评转出判据；不接＝不知道，不画那一行。 */
    isDeepReviewTransferred?: (runId: string) => boolean
  }>
): WorkLogReaderWithBodyResolver {
  /**
   * 状态条的一格 = 每只四个数（第 1 段，Chief 2026-12-11）：最近时刻、在干几条、今天几件、最近一件。
   *
   * 两个口径写死在这里，别处不再各算一遍：
   * 1. **只看每条链的最新一行**（`work_key` 取 `max(seq)` 折叠）——一条已经 succeeded 的工作，
   *    它早先那行 running 不该还被算成「进行中」；
   * 2. **「今天」由调用方给 `since`**（读者时区的当日零点）：读口不猜时区，缺省只退回 UTC 当日零点，
   *    因为额度/保留期那类记账用 UTC，而「今天几件」是读者看得见的日期。
   *
   * 两次查询、同一个读口（折叠只算一次）：一条取聚合，一条取每只最近那一行原文（键 + 参数），
   * 后者交给渲染层出句子——读口不拼人话。
   */
  function statusSummary(input: { since?: string } = {}): readonly WorkLogActorStatus[] {
    const since = input.since ?? `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`
    const folded = `seq in (select max(seq) from ${workLogPolicy.table} group by work_key)`
    // todayCount 计「今天有结论的件数」：succeeded（做成）+ refused（不继续，且带理由）都算产出；
    // failed / abandoned / running 不算——那三档不是结论。
    const rows = database.prepare(`
      select actor_key,
             max(occurred_at) as last_occurred_at,
             sum(case when status = 'running' then 1 else 0 end) as running,
             sum(case when status in ('succeeded','refused') and occurred_at >= ? then 1 else 0 end) as today_count
        from ${workLogPolicy.table}
       where ${folded}
       group by actor_key
    `).all(since) as Record<string, unknown>[]
    const byActor = new Map(rows.map((row) => [String(row.actor_key), row]))
    // 每只最近一行（按 occurred_at，同刻取 seq 大者）：十二行要的「最近一件」就是它。
    const latestRows = database.prepare(`
      select actor_key, work_key, title_key, title_params_json, occurred_at, status, event_kind
        from ${workLogPolicy.table}
       where ${folded}
       order by occurred_at asc, seq asc
    `).all() as Record<string, unknown>[]
    const latest = new Map<string, Record<string, unknown>>()
    for (const row of latestRows) latest.set(String(row.actor_key), row)
    return zodiacActorKeys.map((actorKey: ZodiacActorKey) => {
      const row = byActor.get(actorKey)
      const report = latest.get(actorKey)
      const lastReport = report === undefined
        ? null
        : Object.freeze({
          workKey: String(report.work_key),
          titleKey: String(report.title_key),
          titleParams: parseJson(report.title_params_json),
          occurredAt: String(report.occurred_at),
          status: String(report.status) as WorkLogStatus
        })
      if (row === undefined) {
        return Object.freeze({ actorKey, lastOccurredAt: null, running: 0, todayCount: 0, lastReport })
      }
      return Object.freeze({
        actorKey,
        lastOccurredAt: row.last_occurred_at === null ? null : String(row.last_occurred_at),
        running: Number(row.running ?? 0),
        todayCount: Number(row.today_count ?? 0),
        lastReport
      })
    })
  }

  /**
   * 「记录不全」巡检（只读聚合，不判内容好坏）：按角色数「缺对象 / 缺摘要 / 缺证据」的条数。
   * 判据全从行自身算：对象来自 `title_params.object`、摘要来自 `payload.summary`，
   * 等于固定占位或空 → 缺；`detail_ref` 为空 → 缺证据。cutoff 之前的行属历史，不进判定，只报总数。
   */
  function completeness(input: { cutoff?: string } = {}): WorkLogCompletenessReport {
    const cutoff = input.cutoff ?? '2026-12-11T09:00:48.000Z'
    const rows = database.prepare(`
      select actor_key, work_key, occurred_at, title_params_json, payload_json, detail_ref_json
        from ${workLogPolicy.table}
       where seq in (select max(seq) from ${workLogPolicy.table} group by work_key)
    `).all() as Record<string, unknown>[]
    const byActor = new Map<string, { total: number; incomplete: number; missing: Record<WorkLogCompletenessMiss, number>; samples: string[] }>()
    let historical = 0
    for (const row of rows) {
      const actorKey = String(row.actor_key)
      const occurredAt = String(row.occurred_at)
      if (occurredAt < cutoff) { historical += 1; continue }
      const entry = byActor.get(actorKey) ?? { total: 0, incomplete: 0, missing: { object: 0, summary: 0, evidence: 0 }, samples: [] }
      entry.total += 1
      const titleParams = parseJson(row.title_params_json)
      const payload = parseJson(row.payload_json)
      const detailRef = parseJson(row.detail_ref_json)
      const objectText = typeof titleParams.object === 'string' ? titleParams.object.trim() : ''
      const summaryText = typeof payload.summary === 'string' ? payload.summary.trim() : ''
      const missing: WorkLogCompletenessMiss[] = []
      if (objectText === '' || objectText === WORK_LOG_OBJECT_UNAVAILABLE) missing.push('object')
      if (summaryText === '' || summaryText === WORK_LOG_SUMMARY_UNAVAILABLE) missing.push('summary')
      if (Object.keys(detailRef).length === 0) missing.push('evidence')
      if (missing.length > 0) {
        entry.incomplete += 1
        for (const field of missing) entry.missing[field] += 1
        if (entry.samples.length < 3) entry.samples.push(String(row.work_key))
      }
      byActor.set(actorKey, entry)
    }
    return Object.freeze({
      cutoff,
      historical,
      byActor: Object.freeze([...byActor.entries()].map(([actorKey, value]) => Object.freeze({
        actorKey: actorKey as ZodiacActorKey,
        total: value.total,
        incomplete: value.incomplete,
        missing: Object.freeze({ ...value.missing }),
        samples: Object.freeze([...value.samples])
      })))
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

  /** `payload.tokens` 只收有限非负数；一个都没有就当没写——不拿 0 冒充「用了 0」。 */
  function tokensOf(payload: Readonly<Record<string, unknown>>): WorkLogTokens | undefined {
    const raw = payload.tokens
    if (raw === null || typeof raw !== 'object') return undefined
    const record = raw as Record<string, unknown>
    const pick = (name: string): number | undefined => {
      const value = record[name]
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
    }
    const tokens: WorkLogTokens = Object.freeze({
      ...(pick('input') === undefined ? {} : { input: pick('input') }),
      ...(pick('output') === undefined ? {} : { output: pick('output') }),
      ...(pick('cached') === undefined ? {} : { cached: pick('cached') }),
      ...(pick('calls') === undefined ? {} : { calls: pick('calls') })
    })
    return Object.keys(tokens).length === 0 ? undefined : tokens
  }

  function itemOf(row: Record<string, unknown>): WorkLogListItem {
    const detailRef = parseJson(row.detail_ref_json)
    // 摘要：写侧写在 `payload_json.summary`；空串与旧行的 `{}` 一样当作「没有」。
    const payload = parseJson(row.payload_json)
    const summary = typeof payload.summary === 'string' && payload.summary.trim() !== '' ? payload.summary : undefined
    const tokens = tokensOf(payload)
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
      ...(ruleTrigger === undefined ? {} : { ruleTrigger }),
      ...(summary === undefined ? {} : { summary }),
      ...(Object.keys(payload).length === 0 ? {} : { payload }),
      ...(tokens === undefined ? {} : { tokens }),
      ...(options?.isDeepReviewTransferred !== undefined && typeof detailRef.runId === 'string' && detailRef.runId !== ''
        && options.isDeepReviewTransferred(detailRef.runId) ? { deepReviewTransferred: true as const } : {})
    })
  }

  /** 同一批里按 `work_key` 折叠：一条工作只留链内最大 `seq` 那一行（§2.2）。 */
  /**
   * 按 `work_key` 折叠（同一条链只留最大 seq），**方向按调用方的分页方向来**：
   * 「最新在前」的分支折完必须仍是新→旧，否则 `order by seq desc` 被这一行原地翻成旧→新——
   * 2026-12-11 真机就是同一天里 19:16 排在最上、19:46 垫底。增量（afterSeq）方向相反，
   * 保持旧→新（游标从下往上追）。
   */
  function folded(
    rows: readonly Record<string, unknown>[],
    direction: 'asc' | 'desc'
  ): WorkLogListItem[] {
    const latest = new Map<string, Record<string, unknown>>()
    for (const row of rows) {
      const key = String(row.work_key)
      const previous = latest.get(key)
      if (previous === undefined || Number(row.seq) > Number(previous.seq)) latest.set(key, row)
    }
    const ascending = [...latest.values()].sort((left, right) => Number(left.seq) - Number(right.seq))
    return (direction === 'asc' ? ascending : ascending.reverse()).map(itemOf)
  }

  function list(input: Parameters<NonNullable<WorkLogStore['list']>>[0] = {}): WorkLogPage {
    const afterSeq = input.afterSeq ?? null
    const beforeSeq = input.beforeSeq ?? null
    // 两个都给＝读者自己也不知道要哪一种方向：拒绝，不猜。
    if (afterSeq !== null && beforeSeq !== null) throw new Error('work-log-cursor-conflict')
    const limit = Math.max(1, Math.min(PAGE_MAX_LIMIT, Number.isSafeInteger(input.limit) ? Number(input.limit) : PAGE_DEFAULT_LIMIT))
    // 殿列表只要**真发生了的事**：`skipped`（规则触发但没做）与 `refused`（它自己没接）不进列表，
    // 否则一屏「已跳过 · 没有记录内容」。账本行仍在库里，详情与巡检照旧读得到；日志 tab 传
    // `includeUnproductive: true` 才看得见它们（用户 2026-12-11）。
    const productiveOnly = input.includeUnproductive !== true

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
    // 「不继续」不是「没跑」：refused 是跑过并给出结论（用户 2026-12-11：结论含 A 做成 / B 不继续）。
    // 只有 rule-trigger 的 skipped 才算「没跑」，不进殿列表；它仍在日志 tab 与巡检里。
    if (productiveOnly) filters.push(`status <> 'skipped'`)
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
      // 增量方向：旧→新，游标取本页最大 seq。
      const items = folded(page, 'asc')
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
    // 首屏与向后翻：最新在前；向后翻的游标取本页**最旧**那条（页尾），不是页首。
    const items = folded(page, 'desc')
    return Object.freeze({
      items,
      nextAfterSeq: null,
      nextBeforeSeq: items.length === 0 ? beforeSeq : items[items.length - 1]!.seq,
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
  let analysisResolver = options?.analysisBody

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
    /**
     * 这次分析写了什么（Chief 2026-12-12）：正文与触发原因由分析库读口给。
     * 读不到就**不给这个字段**——殿据此整块不画，不是画一个空标题。
     */
    const analysisBody = analysisResolver?.(latest.detailRef)
    /**
     * 子鼠的触发条件与方向（同一台分析库、同一条 `runId` 指针）：读不到就不给字段，抽屉不画那一块。
     */
    const runId = latest.detailRef.runId
    let marketStateDetail: import('./marketStateDetailFacts').MarketStateDetail | undefined
    if (typeof runId === 'string' && runId !== '') {
      try {
        marketStateDetail = marketStateDetailOf(database, runId)
      } catch {
        marketStateDetail = undefined
      }
    }
    return Object.freeze({
      workKey, items, bodyState: 'ok',
      ...(body === undefined ? {} : { body }),
      ...(analysisBody === undefined ? {} : { analysisBody }),
      ...(marketStateDetail === undefined ? {} : { marketStateDetail })
    })
  }

  return Object.freeze({
    statusSummary, completeness, list, detail,
    /** 装配根在拿到两个库之后调它（分析库的殿读口 + 日历库的解读表）。 */
    setInterpretationBodyReader: (resolver: (detailRef: Readonly<Record<string, unknown>>) => string | undefined): void => {
      bodyResolver = resolver
    },
    setAnalysisBodyReader: (resolver: (detailRef: Readonly<Record<string, unknown>>) => AnalysisBody | undefined): void => {
      analysisResolver = resolver
    }
  })
}
