import type { DatabaseSync } from 'node:sqlite'

import { agentRoles } from '../../../contracts/agentRoles'
import { dshAnalysisRoleForTrigger } from '../../../contracts/analysisDshRoles'
import {
  workLogPolicy,
  type WorkLogAiActionStatus,
  type WorkLogRuleTriggerStatus,
  type WorkLogStatus,
  type ZodiacActorKey
} from '../../../contracts/workLog'
import { workLogActorOf } from '../../../contracts/workLogActors'
import type { WorkLogStore } from './workLogStore'
import { currentWorkLogActivity } from './workLogActivity'
import { briefingWriteDecision, type WorkLogBriefingContent } from './workLogBriefingWrite'
import { SESSION_OPEN_SUMMARY_MISSING, isSessionOpenTrigger, sessionOpenWorkLogSummary } from './sessionOpenWorkLogContent'
import { WORK_LOG_OBJECT_UNAVAILABLE, workLogObjectOf, workLogSummaryOf } from './workLogFacts'
import { dragonWorkLogContentOfRun } from './dragonWorkLogContent'
import { capitalWorkLogContentOfRun } from './capitalWorkLogContentOfRun'
import { analysisWorkLogContentOfRun } from './analysisWorkLogContentOfRun'

/**
 * 六个写点（设计 §5）共用的那一点推导：**谁、哪条链、第几行**。
 *
 * 这里只回答三个问题，别处不许各答一遍：
 * 1. **谁**（`actorKey`）：运行行的生肖由既有唯一映射推出来——`dshAnalysisRoleForTrigger`
 *    解出 `zodiacKey`，再经 `agentRoles` 对到 `agentId`。不新建「模块→生肖」第二张表；
 *    推不出来的运行不写日志（宁可少一行，也不拿别的生肖顶上去署名）。
 * 2. **哪条链**（`work_key`）：规则触发引起的运行与触发行共用 `trigger:<账本行 id>`（§2.2）；
 *    其余用 `run:<runId>`。账本行按 `analysis_run_id` 反查。
 * 3. **第几行**（`revision`）：同一条链已有的最大 `revision` + 1。写点自己推，不让调用方传——
 *    调用方手写 1/2/3 的那天，重跑与补记就会撞唯一键。
 *
 * 事务由调用方给：同一笔里的状态更新与日志行要么都成、要么都不成（§5）。写点自己不开事务，
 * 只认「现在这根连接是不是已经在事务里」。
 */
export type WorkLogWritePoints = Readonly<{
  /** W1：账本写下（或被改写）一个决策。`status` 直接抄账本 `decision`。 */
  triggerDecided: (input: Readonly<{
    ledgerRowId: string
    triggerKey: string
    decision: 'queued' | 'skipped' | 'recorded'
    reasonCode: string
    createdAt: string
    moduleId?: string | null
    analysisRunId?: string | null
    /** 这条记录在讲什么（新闻就是那条新闻的标题）：信号带上来时原样写进 `title_params_json`。 */
    object?: string
    /** 一句概括：写进 `payload_json.summary`。缺省时按规则命中拼一句，绝不写空。 */
    summary?: string
  }>) => boolean
  /** W2：运行 `queued → running`。 */
  runRunning: (runId: string, startedAt: string) => boolean
  /** W3：运行落到终态（成功那条走 `runSucceeded`，这里收失败/取消/过期/输出不合法）。 */
  runFinished: (runId: string, status: 'failed' | 'abandoned', completedAt?: string, failureCode?: string, failureDetailCode?: string) => boolean
  /** W3：`commitSuccessfulAnalysis` 那一处。 */
  runSucceeded: (runId: string, completedAt: string) => boolean
  /** W3：请求被拒、根本没有运行行的那一处。 */
  refusalRecorded: (input: Readonly<{
    refusalId: string
    triggerKey: string
    occurredAt: string
    errorCode: string
    moduleId?: string | null
  }>) => boolean
  /** W6：启动时补记一条被打断的运行（`detail_ref_json.reconciled = true`）。 */
  runReconciled: (runId: string, recordedAt: string) => boolean
  /**
   * W4：日报落库之后补记一行（`briefing:<期号>`）。**跨库**（日报在自己的 sqlite 文件里），
   * 所以只能事后补：业务写成功即算成功，日志写失败只记一条具名日志，绝不回滚业务。
   */
  briefingSaved: (entry: Readonly<{ key: string; occurredAt: string; content?: WorkLogBriefingContent }>) => boolean
  /** W5：日历播报落库之后补记一行（`broadcast:<批 id>`）。同上，跨库、事后补。 */
  broadcastSaved: (entry: Readonly<{
    batchId: string
    occurredAt: string
    failureCode?: string
    /**
     * 殿上那一行的「对象 + 期次 + 发布日」（用户 2026-12-11：只有打卡没有内容）。
     * 由播报那侧从**这一批自己的事实**生成（`calendarBroadcastWorkLogContentOf`）；不给就落推导值。
     */
    titleParams?: Readonly<Record<string, string | number>>
    /** 这一行自己的记录结构；播报是**发布前快照**，只放 summary。 */
    payload?: Readonly<Record<string, unknown>>
  }>) => boolean
  /**
   * **W7：丑牛上网取证**（用户 2026-12-10）：补共识 / 补时刻 / 补官网，一次尝试一行。
   * 与 W4/W5 同一种做法——跨库、事后补、业务成功即算成功，日志写失败只记具名日志、绝不回滚。
   * 幂等键是（`work_key`, `occurred_at`）：同一次尝试重复补记不追加，重试换时刻就是新的一行
   * （殿上因此看得到「试了 3 次」）。
   */
  webBackfillRecorded: (entry: Readonly<{
    action: 'consensus' | 'release-time' | 'official-source'
    objectKey: string
    occurredAt: string
    state: 'done' | 'failed'
    /** 失败时的原因码；`done` 不带。 */
    reasonCode?: string
    domain?: string
  }>) => boolean
  /**
   * **W8：发布解读出稿**（用户 2026-12-11）：解读从「没有」变成 `ready` 的那一刻写一行，
   * 殿上因此看得到丑牛「解读了哪一条发布」。**正文不进日志**：只留指针（表 + 事件键 + dataKey），
   * 文案在解读表里，复制过来就是第二份真相。
   * 幂等键是（`work_key` 前缀 + `occurred_at`）：同一次出稿重复补记不追加，重试出新稿才另起一行。
   */
  interpretationRecorded: (entry: Readonly<{
    /** 解读行的身份（与解读表 `event_key` 同一个键）。 */
    eventKey: string
    /** 这一份数据的指纹（解读表 `data_key`）：正文与这一份值一一对应。 */
    dataKey: string
    occurredAt: string
  }>) => boolean
  /**
   * 启动对账：扫出「业务行在、殿上那一行不在」的，补一行。与 W6 共用同一个补记入口，
   * 幂等键仍是 `work_key:revision`——已经有的行不重复写。
   */
  backfillBusinessRows: (
    kind: 'briefing' | 'broadcast',
    entries: readonly Readonly<{ key: string; occurredAt: string; failureCode?: string; content?: WorkLogBriefingContent }>[],
    /** 这次扫的窗口：扫到边界（`scanned >= limit`）必须留一条具名日志，不许静默。 */
    window?: Readonly<{ limit: number; scanned: number; oldestAt?: string | null }>
  ) => number
}>

type RunFacts = Readonly<{ id: string; triggerKey: string; moduleId: string | null; startedAt: string | null; queuedAt: string }>

/** 生肖键 → 契约里的 `agentId`；映射只认 `agentRoles` 一处。 */
export function workLogActorOfZodiacKey(zodiacKey: string | undefined): ZodiacActorKey | undefined {
  if (zodiacKey === undefined) return undefined
  const role = agentRoles.find((candidate) => candidate.zodiacKey === zodiacKey)
  if (role === undefined) return undefined
  const actorKey = role.agentId
  return actorKey.startsWith('zodiac-') ? actorKey as ZodiacActorKey : undefined
}

/** 一次运行归哪只生肖。解不出来就是解不出来，不回落。 */
export function workLogActorForTrigger(triggerKey: string, moduleId?: string | null): ZodiacActorKey | undefined {
  return workLogActorOfZodiacKey(dshAnalysisRoleForTrigger(triggerKey, moduleId)?.zodiacKey)
}

/** 这只登记过哪一种事件的标题键（每只每种事件一个，见 `workLogActors.ts`）。 */
function titleKeyOf(actorKey: ZodiacActorKey,
  eventKind: 'rule-trigger' | 'ai-action' | 'web-backfill'): string | undefined {
  const suffix = eventKind === 'rule-trigger' ? '.ruleTrigger' : eventKind === 'ai-action' ? '.aiAction' : '.webBackfill'
  return workLogActorOf(actorKey).titleKeys.find((key) => key.endsWith(suffix))
}

/** 启动对账写下的三种原因码：这几种结束是**补记**，不是当场发生。 */
const RECONCILED_DETAIL_CODES: readonly string[] = ['runtime-stopped', 'run-stalled', 'restart-expired']

export function createWorkLogWritePoints(input: Readonly<{ database: DatabaseSync; workLog: WorkLogStore }>): WorkLogWritePoints {
  const { database, workLog } = input

  function runFacts(runId: string): RunFacts | undefined {
    const row = database.prepare('select id,trigger_key,module_id,started_at,queued_at from mi_analysis_runs where id=?').get(runId) as Record<string, unknown> | undefined
    if (row === undefined) return undefined
    return {
      id: String(row.id),
      triggerKey: String(row.trigger_key),
      moduleId: row.module_id === null ? null : String(row.module_id),
      startedAt: row.started_at === null ? null : String(row.started_at),
      queuedAt: String(row.queued_at)
    }
  }

  /** 规则触发引起的运行与触发行共用 `trigger:<账本行 id>`（§2.2）。 */
  function workKeyFor(runId: string): string {
    const row = database.prepare('select id from mi_analysis_trigger_ledger where analysis_run_id=? order by created_at desc, id desc limit 1').get(runId) as Record<string, unknown> | undefined
    return row === undefined ? `run:${runId}` : `trigger:${String(row.id)}`
  }

  function nextRevision(workKey: string): number {
    const row = database.prepare(`select coalesce(max(revision), 0) as revision from ${workLogPolicy.table} where work_key=?`).get(workKey) as Record<string, unknown> | undefined
    return Number(row?.revision ?? 0) + 1
  }

  /** 同一条链上已经写过这个状态：不再追加（补记与重派都会走到这里）。 */
  function hasStatus(workKey: string, status: WorkLogStatus): boolean {
    return database.prepare(`select 1 as present from ${workLogPolicy.table} where work_key=? and status=? limit 1`).get(workKey, status) !== undefined
  }

  function baseOf(input: Readonly<{
    actorKey: ZodiacActorKey
    workKey: string
    occurredAt: string
    recordedAt: string
    detailRef: Readonly<Record<string, unknown>>
    moduleId?: string | null
    /** 这一行自己的状态与触发键：殿上的「对象 + 摘要」靠它们推导（Chief 2026-12-11）。 */
    status: string
    triggerKey?: string | null
  }>) {
    const titleKey = titleKeyOf(input.actorKey, 'ai-action')
    /**
     * 殿上要能读出「对象 + 摘要」（Chief 2026-12-11）：原来这里是 `payload: {}`，列表只能显示裸类型。
     * 对象从**这一行自己的触发键**推（市场状态直接读那 12 条读者名），推不出写「对象未提供」；
     * 摘要由事件种类 + 状态 + 原因拼一句到两句，绝不写空。
     */
    const objectValue = workLogObjectOf(input.triggerKey)
    // 推不出对象就**不写 titleParams**，让标题回落老键——`对象未提供` 是可见字面量，
    // 不能塞进主语（零字面量），也不能冒充对象（2026-12-11 Chief）。
    const object = objectValue === undefined ? undefined : objectValue
    return {
      titleKey,
      base: {
        workKey: input.workKey,
        actorKey: input.actorKey,
        occurredAt: input.occurredAt,
        recordedAt: input.recordedAt,
        detailRef: input.detailRef,
        moduleId: input.moduleId ?? null,
        ...(object === undefined ? {} : { titleParams: { object } }),
        // 运行状态不进摘要格（产品裁决 2026-12-11）：算不出摘要就没有这个字段。
        ...(workLogSummaryOf({ eventKind: 'ai-action', status: input.status, ...(input.triggerKey === undefined ? {} : { triggerKey: input.triggerKey }) }) === undefined
          ? {}
          : { payload: { summary: workLogSummaryOf({ eventKind: 'ai-action', status: input.status, ...(input.triggerKey === undefined ? {} : { triggerKey: input.triggerKey }) }) } })
      }
    }
  }

  function appendAction(input: Readonly<{
    actorKey: ZodiacActorKey
    status: WorkLogAiActionStatus
    workKey: string
    occurredAt: string
    recordedAt: string
    detailRef: Readonly<Record<string, unknown>>
    moduleId?: string | null
    /** 这一行自己的触发键：殿上的「对象 + 摘要」靠它推（盘口要看出「16:00 开盘」）。 */
    triggerKey?: string | null
    /** 调用方自己算好的标题参数与 payload（例如日报的日期/窗口/期号）：给了就**整块替换**推导值。 */
    titleParams?: Readonly<Record<string, string | number>>
    payload?: Readonly<Record<string, unknown>>
  }>): boolean {
    const derived = baseOf({ ...input, status: input.status, triggerKey: input.triggerKey ?? null })
    const titleKey = derived.titleKey
    if (titleKey === undefined) return false
    const base = {
      ...derived.base,
      ...(input.titleParams === undefined ? {} : { titleParams: input.titleParams }),
      ...(input.payload === undefined ? {} : { payload: input.payload })
    }
    workLog.appendWorkLog({
      ...base,
      revision: nextRevision(input.workKey),
      eventKind: 'ai-action',
      status: input.status,
      titleKey,
      triggerRuleId: null
    })
    return true
  }

  function appendRuleTrigger(input: Readonly<{
    actorKey: ZodiacActorKey
    status: WorkLogRuleTriggerStatus
    workKey: string
    occurredAt: string
    recordedAt: string
    detailRef: Readonly<Record<string, unknown>>
    triggerRuleId: string
    moduleId?: string | null
    object?: string
    summary?: string
  }>): boolean {
    const suffix = '.ruleTrigger'
    const titleKey = workLogActorOf(input.actorKey).titleKeys.find((key) => key.endsWith(suffix))
    if (titleKey === undefined) return false
    const { base } = baseOf({ ...input, triggerKey: input.triggerRuleId })
    // 入参里的 object / summary 是调用方算好的（如舆情解读的 subjectLabel），一直没被用上，
    // 这就是殿上规则触发行全是 `{}` 的直接原因（2026-12-11 Chief）。
    const object = input.object ?? (typeof base.titleParams?.object === 'string' ? base.titleParams.object : undefined)
    const summary = input.summary ?? workLogSummaryOf({ eventKind: 'rule-trigger', status: input.status, triggerKey: input.triggerRuleId })
    workLog.appendWorkLog({
      ...base,
      revision: nextRevision(input.workKey),
      eventKind: 'rule-trigger',
      status: input.status,
      titleKey,
      triggerRuleId: input.triggerRuleId,
      ...(object === undefined ? {} : { titleParams: { object } }),
      // 规则触发那一行的摘要按「规则命中」写；调用方给了就用它的。**算不出就不写这个字段。**
      ...(summary === undefined ? {} : { payload: { summary } })
    })
    return true
  }

  function triggerDecided(value: Parameters<WorkLogWritePoints['triggerDecided']>[0]): boolean {
    const actorKey = workLogActorForTrigger(value.triggerKey, value.moduleId)
    if (actorKey === undefined) return false
    const workKey = `trigger:${value.ledgerRowId}`
    // 账本行会被改写（queued → skipped）：同一个结论重复写不追加，换了结论才追加一行。
    if (hasStatus(workKey, value.decision)) return false
    return appendRuleTrigger({
      actorKey,
      status: value.decision,
      workKey,
      occurredAt: value.createdAt,
      recordedAt: value.createdAt,
      detailRef: { ledgerId: value.ledgerRowId, reasonCode: value.reasonCode, ...(value.analysisRunId ? { runId: value.analysisRunId } : {}) },
      triggerRuleId: value.triggerKey,
      moduleId: value.moduleId ?? null,
      ...(value.object === undefined ? {} : { object: value.object }),
      ...(value.summary === undefined ? {} : { summary: value.summary })
    })
  }

  function runEvent(runId: string, event: Readonly<{ status: 'running' | 'succeeded' | 'failed' | 'abandoned'; occurredAt: string; recordedAt: string; extra?: Readonly<Record<string, unknown>> }>): boolean {
    const run = runFacts(runId)
    if (run === undefined) return false
    const actorKey = workLogActorForTrigger(run.triggerKey, run.moduleId)
    if (actorKey === undefined) return false
    const workKey = workKeyFor(runId)
    if (hasStatus(workKey, event.status)) return false
    /**
     * 运行那一侧才算得出的内容（辰龙：对象 = 这次快照里的主指标 + 读数，摘要 = 读数 + 政策含义）。
     * 只有本线的运行会返回；别的运行返回 `undefined`，按通用推导走。读失败只留具名日志、不抛。
     */
    /**
     * 资金面（未羊）：对象与摘要从**这次运行自己的快照**算，不继承触发行——两侧 `work_key` 不同
     * （`run:<id>` 与 `trigger:<ledgerId>`），日频运行本来就没有触发行。算不出返回 `undefined`，
     * 按通用推导走；读失败不抛、不造数。
     */
    const content = dragonWorkLogContentOfRun(database, runId)
      ?? capitalWorkLogContentOfRun(database, runId)
      // 永续持仓与资金费率（戌狗）：读数与结论只取本跑，读不到时不留具名占位（Chief 2026-12-11）。
      ?? analysisWorkLogContentOfRun(database, runId)
      // 盘口（酉鸡）：成功那行写四段正文前两段；取不到就不写 summary（产品裁决 2026-12-11）。
      ?? (event.status === 'succeeded' && isSessionOpenTrigger(run.triggerKey) ? sessionOpenContentOf(runId) : undefined)
    return appendAction({
      actorKey,
      status: event.status,
      workKey,
      occurredAt: event.occurredAt,
      recordedAt: event.recordedAt,
      detailRef: { runId, ...(event.extra ?? {}) },
      moduleId: run.moduleId,
      triggerKey: run.triggerKey,
      ...(content === undefined ? {} : content)
    })
  }

  /**
   * 盘口成功行的内容：取到正文前两段就写 `payload.summary`；取不到就**不写这个字段**，
   * 只留一行内部记录（`SESSION_OPEN_SUMMARY_MISSING` 是诊断码，不许上屏——产品裁决 2026-12-11）。
   */
  function sessionOpenContentOf(runId: string): WorkLogBriefingContent | undefined {
    const summary = sessionOpenSummaryOf(runId)
    if (summary !== undefined) return { payload: { summary } }
    try {
      console.warn(JSON.stringify({ marker: 'MI_WORKLOG_SUMMARY_MISSING', runId, reason: SESSION_OPEN_SUMMARY_MISSING }))
    } catch {
      /* 记不上也不影响这一笔 */
    }
    return undefined
  }

  /** 这一跑最新那份摘要里的 `sessionNarrative`；读不到/解析不出都返回 undefined。 */
  function sessionOpenSummaryOf(runId: string): string | undefined {
    const row = database.prepare(`select payload_json from ${'mi_analysis_summaries'} where analysis_run_id=? order by version desc limit 1`).get(runId) as { payload_json?: unknown } | undefined
    if (row === undefined || typeof row.payload_json !== 'string') return undefined
    try {
      // 摘要行存的是**整份 AnalysisSummary**：叙述在 `payload.sessionNarrative`，
      // 将来若把它提到顶层也照样认（两处都读，不猜）。
      const record = JSON.parse(row.payload_json) as {
        sessionNarrative?: Record<string, unknown>
        payload?: { sessionNarrative?: Record<string, unknown> }
      }
      return sessionOpenWorkLogSummary(record.payload?.sessionNarrative ?? record.sessionNarrative)
    } catch {
      return undefined
    }
  }

  /** 日报/播报的活动窗口：进入 → 写日志那一行 → 移除（「先写库、再 finish」）。 */
  function withActivity<T>(target: Readonly<{ actorKey: ZodiacActorKey; workKey: string; step: 'persisting' | 'notifying' }>, run: () => T): T {
    const activity = currentWorkLogActivity()
    activity?.enter({ actorKey: target.actorKey, workKey: target.workKey, step: target.step })

    try {
      return run()
    } finally {
      activity?.finish(target.workKey)
    }
  }

  /** 这条链在殿上有没有任何一行（跨库补记的幂等判据）。 */
  function hasAnyRow(workKey: string): boolean {
    return database.prepare(`select 1 as present from ${workLogPolicy.table} where work_key=? limit 1`).get(workKey) !== undefined
  }

  /**
   * W4/W5 的落点：业务库那一刻已经提交了，这里只是往分析库补一行。**永不抛**——日志是记录，
   * 不是业务的前置；写失败留一条具名日志，下次启动由 `backfillBusinessRows` 补齐。
   */
  function businessRow(entry: Readonly<{
    key: string
    actorKey: ZodiacActorKey
    occurredAt: string
    detailRef: Readonly<Record<string, unknown>>
    failureCode?: string
    content?: WorkLogBriefingContent
    /** 已经写过也要再补一条 revision（只在「旧行内容为空」时用，见 `briefingSaved`）。 */
    appendRevision?: boolean
  }>): boolean {
    try {
      if (entry.appendRevision !== true && hasAnyRow(entry.key)) return false
      return appendAction({
        actorKey: entry.actorKey,
        status: entry.failureCode === undefined ? 'succeeded' : 'failed',
        workKey: entry.key,
        occurredAt: entry.occurredAt,
        recordedAt: entry.occurredAt,
        detailRef: entry.detailRef,
        ...(entry.content?.titleParams === undefined ? {} : { titleParams: entry.content.titleParams }),
        ...(entry.content?.payload === undefined ? {} : { payload: entry.content.payload })
      })
    } catch (error) {
      console.warn('MI_WORK_LOG_APPEND_FAILED', { workKey: entry.key, message: error instanceof Error ? error.message : String(error) })
      return false
    }
  }


  /**
   * W7：上网取证那一行。**只写有结果的尝试**（`no-means` 与「这一拍没轮到」由调用方不调用，
   * 这里再挡一次）；幂等按（work_key, occurredAt）判，不按 revision——同一拍补记两次只留一行。
   */
  function webBackfillRecorded(input: Parameters<WorkLogWritePoints['webBackfillRecorded']>[0]): boolean {
    // 丑牛的角色键是 `calendarBroadcast`；`agentRoles` 里它对应的 actorKey 就是 `zodiac-ox`。
    const actorKey = 'zodiac-ox' as const
    if (actorKey === undefined) return false
    const titleKey = titleKeyOf(actorKey, 'web-backfill')
    if (titleKey === undefined) return false
    const workKey = `web-backfill:${input.action}:${input.objectKey}`
    const seen = database.prepare(`select 1 as present from ${workLogPolicy.table} where work_key=? and occurred_at=? limit 1`)
      .get(workKey, input.occurredAt) !== undefined
    if (seen) return false
    try {
      workLog.appendWorkLog({
        workKey,
        revision: nextRevision(workKey),
        actorKey,
        occurredAt: input.occurredAt,
        recordedAt: input.occurredAt,
        detailRef: { action: input.action, objectKey: input.objectKey,
          ...(input.reasonCode === undefined ? {} : { reasonCode: input.reasonCode }),
          ...(input.domain === undefined ? {} : { domain: input.domain }) },
        moduleId: 'market-intelligence',
        payload: {},
        eventKind: 'web-backfill',
        status: input.state === 'done' ? 'succeeded' : 'failed',
        titleKey,
        triggerRuleId: null
      })
      return true
    } catch (error) {
      // 与 W4/W5 同一条：取证已经成功，日志写不进去只是日志的事。
      console.warn('MI_WORK_LOG_APPEND_FAILED', { workKey, message: error instanceof Error ? error.message : String(error) })
      return false
    }
  }

  function interpretationRecorded(input: Parameters<WorkLogWritePoints['interpretationRecorded']>[0]): boolean {
    // 丑牛的角色键：与播报、取证同一只（`agentRoles` 里 `zodiac-ox`）。
    const workKey = `interpretation:${input.eventKey}`
    const seen = database.prepare(`select 1 as present from ${workLogPolicy.table} where work_key=? and occurred_at=? limit 1`)
      .get(workKey, input.occurredAt) !== undefined
    if (seen) return false
    try {
      return appendAction({
        actorKey: 'zodiac-ox' as const,
        status: 'succeeded',
        workKey,
        occurredAt: input.occurredAt,
        recordedAt: input.occurredAt,
        detailRef: {
          table: 'mi_macro_calendar_event_interpretation',
          interpretationEventKey: input.eventKey,
          dataKey: input.dataKey
        },
        moduleId: 'market-intelligence'
      })
    } catch (error) {
      // 与 W4/W5 同一条：解读已经出稿，日志写不进去只是日志的事。
      console.warn('MI_WORK_LOG_APPEND_FAILED', {
        workKey, message: error instanceof Error ? error.message : String(error)
      })
      return false
    }
  }

  return Object.freeze({
    triggerDecided,
    runRunning: (runId, startedAt) => runEvent(runId, { status: 'running', occurredAt: startedAt, recordedAt: startedAt }),
    runFinished: (runId, status, completedAt, failureCode, failureDetailCode) => {
      const run = runFacts(runId)
      if (run === undefined) return false
      // 启动对账的三条原因码 = 一次被补记的结束（§5 W6）：occurred_at 用运行开始那一刻，
      // recorded_at 用现在，detail_ref.reconciled 说清「这条是补的」。
      const reconciled = failureDetailCode !== undefined && RECONCILED_DETAIL_CODES.includes(failureDetailCode)
      const endedAt = completedAt ?? run.startedAt ?? run.queuedAt
      return runEvent(runId, {
        status,
        occurredAt: reconciled ? run.startedAt ?? run.queuedAt : endedAt,
        recordedAt: endedAt,
        extra: {
          ...(failureCode === undefined ? {} : { failureCode }),
          ...(reconciled ? { reconciled: true } : {})
        }
      })
    },
    runSucceeded: (runId, completedAt) => runEvent(runId, { status: 'succeeded', occurredAt: completedAt, recordedAt: completedAt }),
    refusalRecorded: (value) => {
      const actorKey = workLogActorForTrigger(value.triggerKey, value.moduleId)
      if (actorKey === undefined) return false
      const workKey = `refused:${value.refusalId}`
      return appendAction({
        actorKey,
        status: 'refused',
        workKey,
        occurredAt: value.occurredAt,
        recordedAt: value.occurredAt,
        detailRef: { refusalId: value.refusalId, failureCode: value.errorCode },
        moduleId: value.moduleId ?? null
      })
    },
    briefingSaved: (entry) => withActivity({ actorKey: 'zodiac-rabbit', workKey: `briefing:${entry.key}`, step: 'persisting' }, () => {
      const workKey = `briefing:${entry.key}`
      // 有内容就幂等跳过；只有打卡（旧写点）就补一条 revision，不原地改。
      const decision = briefingWriteDecision(database, workKey)
      if (decision === 'skip') return false
      return businessRow({
        key: workKey, actorKey: 'zodiac-rabbit', occurredAt: entry.occurredAt, detailRef: { edition: entry.key },
        ...(decision === 'repair' ? { appendRevision: true } : {}),
        ...(entry.content === undefined ? {} : { content: entry.content })
      })
    }),
    webBackfillRecorded,
    interpretationRecorded,
    broadcastSaved: (entry) => withActivity({ actorKey: 'zodiac-ox', workKey: `broadcast:${entry.batchId}`, step: 'notifying' }, () => businessRow({
      key: `broadcast:${entry.batchId}`, actorKey: 'zodiac-ox', occurredAt: entry.occurredAt,
      detailRef: { broadcast: entry.batchId, ...(entry.failureCode === undefined ? {} : { failureCode: entry.failureCode }) },
      ...(entry.failureCode === undefined ? {} : { failureCode: entry.failureCode }),
      // 唯一的写路：内容也走 `businessRow` → `appendAction`，不新开写口。
      ...(entry.titleParams === undefined && entry.payload === undefined
        ? {} : { content: { ...(entry.titleParams === undefined ? {} : { titleParams: entry.titleParams }),
          ...(entry.payload === undefined ? {} : { payload: entry.payload }) } })
    })),
    backfillBusinessRows: (kind, entries, window) => {
      let written = 0
      for (const entry of entries) {
        const workKey = `${kind === 'briefing' ? 'briefing' : 'broadcast'}:${entry.key}`
        if (hasAnyRow(workKey)) continue
        const ok = kind === 'briefing'
          ? businessRow({ key: workKey, actorKey: 'zodiac-rabbit', occurredAt: entry.occurredAt, detailRef: { edition: entry.key }, ...(entry.content === undefined ? {} : { content: entry.content }) })
          : businessRow({
            key: workKey, actorKey: 'zodiac-ox', occurredAt: entry.occurredAt,
            detailRef: { broadcast: entry.key, ...(entry.failureCode === undefined ? {} : { failureCode: entry.failureCode }) },
            ...(entry.failureCode === undefined ? {} : { failureCode: entry.failureCode })
          })
        if (ok) written += 1
      }
      // 补记窗口到顶：下一次启动只会扫同样的边界，再早的漏行不会自己补——必须可查。
      if (window !== undefined && window.scanned >= window.limit) {
        console.warn('MI_WORK_LOG_BACKFILL_WINDOW_REACHED', {
          kind, scanned: window.scanned, limit: window.limit, oldestAt: window.oldestAt ?? null
        })
      }
      return written
    },
    runReconciled: (runId, recordedAt) => {
      const run = runFacts(runId)
      if (run === undefined) return false
      // 补记的 occurrence 是运行**开始**那一刻，recorded_at 才是现在（§5 W6）。
      const occurredAt = run.startedAt ?? run.queuedAt
      return runEvent(runId, {
        status: 'failed',
        occurredAt,
        recordedAt,
        extra: { reconciled: true, failureCode: 'analysis-run-interrupted' }
      })
    }
  })
}

/**
 * 写点自己不带事务、也不许各写一套 begin/commit：这根连接已经在事务里就直接用，
 * 不在就自己开一笔——**状态更新与日志行同生共死**。
 */
export function withWorkLogTransaction<T>(database: DatabaseSync, run: () => T): T {
  if (database.isTransaction) return run()
  database.exec('begin immediate')
  try {
    const result = run()
    database.exec('commit')
    return result
  } catch (error) {
    try { database.exec('rollback') } catch { /* 保留原始失败 */ }
    throw error
  }
}
