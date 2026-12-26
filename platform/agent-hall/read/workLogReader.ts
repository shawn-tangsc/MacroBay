import type { DatabaseSync } from 'node:sqlite'

import type { WorkLogDetailPointer, WorkLogDetailProjectionPort } from '../contracts/detailProjection'
import { projectSessionSlotDelayed, projectWorkLogDetailSlot, workLogBodyRetentionDays as registeredBodyRetentionDays } from '../contracts/detailProjection'
import {
  WORK_LOG_ANALYSIS_SUMMARY_KEY,
  workLogPolicy,
  workLogStatusesOf,
  type WorkLogEventKind,
  type WorkLogActorStatus,
  type WorkLogStatus
} from '../contracts/workLog'
import { WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE } from './workLogFacts'
import { createWorkLogListQuery } from './workLogListQuery'
import type {
  WorkLogCompletenessMiss,
  WorkLogCompletenessReport,
  WorkLogDetail,
  WorkLogListItem,
  WorkLogListQueryInput,
  WorkLogPage
} from './workLogShapes'
import { workLogMonitorStates } from './workLogShapes'
import type { WorkLogMonitor, WorkLogMonitorState, WorkLogTokens } from './workLogShapes'
import {
  ANALYSIS_DECLINED_STATUS_KEY,
  ANALYSIS_DECLINED_STATUS_TONE,
  analysisFailureSentenceOf,
  analysisRunOutcomeOf
} from '../../ai/analysis-run/run/runFailureDisplay'
import { readAnalysisRunFacts } from '../../ai/analysis-run/store/workLogRunFacts'
import {
  WORK_LOG_UNKNOWN_ACTOR_KEY,
  WORK_LOG_UNKNOWN_ANALYSIS_TITLE_KEY,
  workLogActorForAnalysisRun
} from '../contracts/workLogActorResolution'

/**
 * 历史行读侧归类（2026-12-20）：库里的旧 `failed` 行不改写，读出来按 `failure_code` 归类——
 * 过时效读成 `stopped`，合法低分读成 `skipped`，并把失败码翻成一句人话补进 `payload.detail`。
 * 只碰带 `detailRef.runId` 的分析运行行。
 */
function normalizeRunItem(item: WorkLogListItem, database: DatabaseSync): WorkLogListItem {
  const runId = item.detailRef.runId
  if (typeof runId !== 'string' || runId === '') return item
  const failureCode = typeof item.detailRef.failureCode === 'string' ? item.detailRef.failureCode : null
  const failureDetailCode = typeof item.detailRef.failureDetailCode === 'string' ? item.detailRef.failureDetailCode : null
  const outcome = analysisRunOutcomeOf({ status: item.status, failureCode, failureDetailCode })
  const status = outcome.internalStatus as WorkLogListItem['status']
  const existing = typeof item.payload?.detail === 'string' ? item.payload.detail.trim() : ''
  const sentence = existing !== '' || (status !== 'failed' && status !== 'skipped' && status !== 'stopped')
    ? undefined
    : analysisFailureSentenceOf(failureCode, failureDetailCode)
  // 实际作者：有 deputy 绑定的旧行也在读侧覆盖（不改库）；新行 null/未知显示未知角色，不回落触发方。
  const facts = readAnalysisRunFacts(database, runId)
  const author = facts === undefined ? undefined : workLogActorForAnalysisRun(facts)
  const actorKey = author === null
    ? WORK_LOG_UNKNOWN_ACTOR_KEY
    : author === undefined ? item.actorKey : author.actorKey
  const titleKey = author === null
    ? WORK_LOG_UNKNOWN_ANALYSIS_TITLE_KEY
    : author === undefined ? item.titleKey : author.titleKey
  const declined = outcome.display === 'declined'
  const changed = status !== item.status || sentence !== undefined || actorKey !== item.actorKey
    || titleKey !== item.titleKey || (declined && item.statusChip === undefined)
  if (!changed) return item
  return Object.freeze({
    ...item,
    status,
    actorKey,
    titleKey,
    ...(sentence === undefined ? {} : { payload: Object.freeze({ ...(item.payload ?? {}), detail: sentence }) }),
    ...(declined
      ? { statusChip: Object.freeze({ labelKey: ANALYSIS_DECLINED_STATUS_KEY, tone: ANALYSIS_DECLINED_STATUS_TONE }) }
      : {})
  })
}

function normalizePage(page: WorkLogPage, database: DatabaseSync): WorkLogPage {
  return Object.freeze({
    ...page,
    items: page.items.map((item) => normalizeRunItem(item, database)),
    ...(page.hiddenFixedRoleItems === undefined ? {} : { hiddenFixedRoleItems: page.hiddenFixedRoleItems.map((item) => normalizeRunItem(item, database)) })
  })
}


/**
 * 殿的读口（设计 §6）：`list` 增量/翻页、`detail` 整条 revision 链、`statusSummary` 状态条聚合。
 *
 * 从 `workLogStore.ts` 拆出来只为体积：写者与读口是两件可以分开读的事，写者不碰游标、读口不写行。
 * 三个口子都只读这一个库，没有第二个真相。
 */
export type {
  WorkLogCompletenessActor,
  WorkLogCompletenessMiss,
  WorkLogCompletenessReport,
  WorkLogDetail,
  WorkLogListItem,
  WorkLogListQueryInput,
  WorkLogMonitor,
  WorkLogMonitorState,
  WorkLogPage,
  WorkLogTokens
} from './workLogShapes'
export { workLogMonitorStates } from './workLogShapes'

export type WorkLogReader = Readonly<{
  statusSummary: (input?: { since?: string }) => readonly WorkLogActorStatus[]
  completeness: (input?: { cutoff?: string }) => WorkLogCompletenessReport
  list: (input?: WorkLogListQueryInput) => WorkLogPage
  detail: (workKey: string) => WorkLogDetail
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
  options: Readonly<{
    /** 12 格口径（名册里 role==='lead' 的 actorKey，按名册顺序）。通用层不认识具体角色。 */
    leadActorKeys: readonly string[]
    /** 详情投影端口（晚期绑定）。没注册＝相关字段不出现。 */
    detailProjection?: () => WorkLogDetailProjectionPort | undefined
    /** 深评转出判据；不接＝不知道，不画那一行。 */
    isDeepReviewTransferred?: (runId: string) => boolean
    /** 读者时区：殿行「迟到补跑」不落库，每次读按它现算。 */
    readerTimeZoneOf?: () => string
  }>
): WorkLogReader {
  /**
   * 殿行的「迟到补跑」：库里只有 `session` + `queuedAt`（时区无关），这一格**每次读**按当前
   * 读者时区现算，与时间轴同一函数。存储里的旧布尔一律忽略——现算覆盖存储（a0c3beec6 的存量行）。
   */
  function computedLateCatchUpOf(payload: Readonly<Record<string, unknown>>): boolean | undefined {
    if (options?.readerTimeZoneOf === undefined) return undefined
    const { session, queuedAt } = payload
    if (typeof session !== 'string' || typeof queuedAt !== 'string') return undefined
    const projected = projectSessionSlotDelayed(
      { session, queuedAt, timeZone: options.readerTimeZoneOf() },
      options.detailProjection
    )
    return projected.state === 'ok' ? projected.value : undefined
  }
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
    return options.leadActorKeys.map((actorKey: string) => {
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
        actorKey: actorKey as string,
        total: value.total,
        incomplete: value.incomplete,
        missing: Object.freeze({ ...value.missing }),
        samples: Object.freeze([...value.samples])
      })))
    })
  }

  /** 首屏默认 10 条（用户 2026-12-14 真机定）；上限 100。 */

  function bodyStateOf(detailRef: Readonly<Record<string, unknown>>): 'ok' | 'expired' | 'unknown' {
    const runId = detailRef.runId
    if (typeof runId === 'string' && runId !== '') {
      return database.prepare('select 1 as present from mi_analysis_runs where id=?').get(runId) === undefined ? 'expired' : 'ok'
    }
    const summaryId = detailRef.summaryId
    if (typeof summaryId === 'string' && summaryId !== '') {
      // S5 §9.5：结论正文在新落点 `agent_hall_work_log.payload_json.analysisSummary`；行还在但正文
      // 被 14 天保留期清成 `{}` 就是 expired（查不到行也是 expired：正文确实不可读）。
      const row = database
        .prepare(`select payload_json from ${workLogPolicy.table} where json_extract(payload_json, '$.${WORK_LOG_ANALYSIS_SUMMARY_KEY}.id') = ? order by seq desc limit 1`)
        .get(summaryId) as { payload_json?: unknown } | undefined
      if (row === undefined) return 'expired'
      const raw = String(row.payload_json ?? '')
      return raw === '' || raw === '{}' ? 'expired' : 'ok'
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

  /**
   * `payload.monitor` → 殿读的那一块（用户 2026-12-14）。
   *
   * `state` 不在三态闭集里 → **整个块不认**（宁可不显示，也不编一个状态、不半截显示）；
   * 其余字段按写回形状取，缺失落空串/0，不再是第二个状态来源。
   */
  function monitorOf(payload: Readonly<Record<string, unknown>>): WorkLogMonitor | undefined {
    const raw = payload.monitor
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
    const block = raw as Record<string, unknown>
    const state = block.state
    if (typeof state !== 'string' || !(workLogMonitorStates as readonly string[]).includes(state)) return undefined
    const text = (name: string): string => (typeof block[name] === 'string' ? String(block[name]) : '')
    const escalationCount = typeof block.escalationCount === 'number' && Number.isFinite(block.escalationCount)
      ? block.escalationCount
      : 0
    const lastEscalatedAt = text('lastEscalatedAt')
    return Object.freeze({
      state: state as WorkLogMonitorState,
      reason: text('reason'),
      lastProgressAt: text('lastProgressAt'),
      lastCheckedAt: text('lastCheckedAt'),
      lastSpeaker: text('lastSpeaker'),
      escalationCount,
      lastEscalatedAt: lastEscalatedAt === '' ? null : lastEscalatedAt
    })
  }

  function itemOf(row: Record<string, unknown>): WorkLogListItem {
    const detailRef = parseJson(row.detail_ref_json)
    // 摘要：写侧写在 `payload_json.summary`；空串与旧行的 `{}` 一样当作「没有」。
    // 「迟到补跑」自 2026-12-15 起是读口现算：存量布尔（旧行）不再当真相，投影里先摘掉。
    const payload = { ...parseJson(row.payload_json) }
    delete payload.lateCatchUp
    const lateCatchUp = computedLateCatchUpOf(payload)
    const summary = typeof payload.summary === 'string' && payload.summary.trim() !== '' ? payload.summary : undefined
    const tokens = tokensOf(payload)
    const monitor = monitorOf(payload)
    const recordCount = typeof detailRef.records === 'number' ? detailRef.records : undefined
    const ruleTrigger = typeof detailRef.ruleTrigger === 'string' && detailRef.ruleTrigger.trim() !== ''
      ? detailRef.ruleTrigger
      : (typeof row.trigger_rule_id === 'string' && row.trigger_rule_id.trim() !== '' ? row.trigger_rule_id : undefined)
    const handoffTo = typeof row.handoff_to === 'string' && row.handoff_to.trim() !== '' ? row.handoff_to : undefined
    const acceptedFrom = typeof row.accepted_from === 'string' && row.accepted_from.trim() !== '' ? row.accepted_from : undefined
    return Object.freeze({
      seq: Number(row.seq),
      workKey: String(row.work_key),
      revision: Number(row.revision),
      actorKey: String(row.actor_key) as string,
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
      ...(handoffTo === undefined ? {} : { handoffTo }),
      ...(acceptedFrom === undefined ? {} : { acceptedFrom }),
      ...(summary === undefined ? {} : { summary }),
      ...(Object.keys(payload).length === 0 ? {} : { payload }),
      ...(lateCatchUp === undefined ? {} : { computedFields: { lateCatchUp } }),
      ...(tokens === undefined ? {} : { tokens }),
      ...(monitor === undefined ? {} : { monitor }),
      ...(options?.isDeepReviewTransferred !== undefined && typeof detailRef.runId === 'string' && detailRef.runId !== ''
        && options.isDeepReviewTransferred(detailRef.runId) ? { deepReviewTransferred: true as const } : {})
    })
  }

  const rawList = createWorkLogListQuery({ database, itemOf })

  function list(input?: WorkLogListQueryInput): WorkLogPage {
    const page = normalizePage(rawList(input), database)
    // 读侧归一出来的 `skipped` 与库内 `skipped` 同口径（2026-12-20）：默认列表一律挡掉。
    if (input?.includeUnproductive === true) return page
    const keep = (item: WorkLogListItem): boolean => item.status !== 'skipped'
    const items = page.items.filter(keep)
    const hidden = page.hiddenFixedRoleItems?.filter(keep)
    if (items.length === page.items.length && (hidden === undefined || hidden.length === page.hiddenFixedRoleItems!.length)) return page
    return Object.freeze({
      ...page,
      items,
      ...(hidden === undefined ? {} : { hiddenFixedRoleItems: hidden })
    })
  }

  function pointerOf(detailRef: Readonly<Record<string, unknown>>, workKey: string): WorkLogDetailPointer {
    return { actorKey: '', eventKind: '', detailRef, workKey, revision: 0 }
  }

  function detail(workKey: string): WorkLogDetail {
    const rows = database.prepare(`select * from ${workLogPolicy.table} where work_key=? order by revision asc, seq asc`).all(workKey) as Record<string, unknown>[]
    const items = rows.map(itemOf).map((item) => normalizeRunItem(item, database))
    const latest = items[items.length - 1]
    if (latest === undefined) {
      return Object.freeze({ workKey, items, bodyState: 'ok' })
    }
    const bodyRetentionDays = options.detailProjection?.()?.bodyRetentionDays ?? registeredBodyRetentionDays()
    if (latest.bodyState === 'expired') {
      return Object.freeze({
        workKey,
        items,
        bodyState: 'expired',
        reasonCode: 'body-retention-elapsed',
        ...(bodyRetentionDays === undefined ? {} : { bodyRetentionDays })
      })
    }
    if (latest.bodyState === 'unknown') {
      return Object.freeze({ workKey, items, bodyState: 'unknown', reasonCode: 'body-in-other-store' })
    }
    const pointer = pointerOf(latest.detailRef, workKey)
    // 解读正文（跨库）：端口给，自己不读日历库。
    const bodyProjected = projectWorkLogDetailSlot<string>('interpretationBody', pointer, options.detailProjection)
    const bodyText = bodyProjected.state === 'ok' ? bodyProjected.value : undefined
    const body = typeof bodyText === 'string' && bodyText.trim() !== '' ? Object.freeze({ text: bodyText }) : undefined
    // 分析正文：读不到就不给字段（殿据此整块不画，不是画空标题）。
    const analysisProjected = projectWorkLogDetailSlot<{ paragraphs: readonly string[]; triggerReason?: string }>(
      'analysisBody',
      pointer,
      options.detailProjection
    )
    const analysisBody = analysisProjected.state === 'ok' ? analysisProjected.value : undefined
    // 行级补充（市场状态详情 / 新闻分析详情）：通用层不认识字段，交给 port。
    const rowProjected = projectWorkLogDetailSlot<Readonly<Record<string, unknown>>>('rowDetail', pointer, options.detailProjection)
    const rowDetail = rowProjected.state === 'ok' ? rowProjected.value : undefined
    const detailUnavailable = rowProjected.state === 'unavailable' || analysisProjected.state === 'unavailable' || bodyProjected.state === 'unavailable'
    return Object.freeze({
      workKey,
      items,
      bodyState: 'ok',
      ...(body === undefined ? {} : { body }),
      ...(analysisBody === undefined ? {} : { analysisBody }),
      ...(rowDetail === undefined ? {} : { rowDetail }),
      ...(detailUnavailable ? { detailUnavailable: true as const } : {})
    })
  }

  return Object.freeze({ statusSummary, completeness, list, detail })
}
