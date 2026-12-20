import type { DatabaseSync } from 'node:sqlite'
import { appendVersioned } from '@platform/agent-hall/runtime/versionedAppend'

import {
  RECONCILED_RUN_DETAIL_CODES,
  WORK_LOG_UNIFIED_EVENT_KIND,
  unifiedWriteStatusOf,
  workLogPolicy,
  type WorkLogAiActionStatus,
  type WorkLogEntryInput,
  type WorkLogRuleTriggerStatus,
  type WorkLogStatus
} from '@platform/agent-hall/contracts/workLog'
import type { ZodiacActorKey } from '@products/market-intelligence/catalogs/zodiacActorKeys'
import type { WorkLogStore } from './workLogStore'
import { briefingWriteDecision, type WorkLogBriefingContent } from '@capabilities/briefing'
import { runContentOf } from '@platform/agent-hall/contracts/workLogRunContent'
import { workLogObjectOf, workLogSummaryOf } from '@capabilities/market-watch'
import { marketStateRuleWorkLogContent } from '@capabilities/market-watch'
import { titleKeyOf, workLogActorForTrigger } from '@platform/agent-hall/contracts/workLogActorResolution'
import '../agent-hall/registerProductAgentHallPorts'
import { withWorkLogActivity } from '@platform/agent-hall/runtime/workLogActivityWindow'
import { hasWorkRecordRow as hasWorkLogRow } from '@platform/agent-hall/store/workLogHelpers'
import { writeInterpretationRow, writeWebBackfillRow } from '@capabilities/event-watch'

/** 「谁」的推导与核对留在 `workLogActorResolution`：调用方还在按老路径取，这里只转出去。 */
export { workLogActorForTrigger, workLogActorOfRoleKey as workLogActorOfZodiacKey } from '@platform/agent-hall/contracts/workLogActorResolution'

/**
 * 归属（B3-3，2026-12-20 定）：产品暂留（写点编排）。判据：W1–W8 直接读写产品分析库表
 * `mi_analysis_runs` / `mi_analysis_trigger_ledger`，并用产品分析编排的 actor/revision/对账窗口
 * 与产品分析失败原因句；这些库表与编排按 §4.1.7 归 A1–A9，尚未下沉平台。通用机制已经都在平台
 * （版本追加 `appendVersioned`、事务 `withWorkRecordTransaction`、单一写者 `appendWorkLogEntry`、
 * 流水/叫醒、W7/W8 内容在 event-watch、规则对象/摘要在 market-watch、日报在 briefing）。
 */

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
type AppendActionInput = Readonly<{
  actorKey: ZodiacActorKey
  status: WorkLogAiActionStatus
  workKey: string
  occurredAt: string
  recordedAt: string
  detailRef: Readonly<Record<string, unknown>>
  moduleId?: string | null
  triggerKey?: string | null
  titleParams?: Readonly<Record<string, string | number>>
  payload?: Readonly<Record<string, unknown>>
  titleKeySuffix?: string
}>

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
  /**
   * 运行这一行要写什么内容（**只读不写**）：标题键、对象、payload、链身份。
   * W2/W3 的写入已交给分段句柄（`beginAgentTask`，唯一调用点是分析编排）——这里只负责内容，
   * 行由转发层/句柄写；对不上就返回 undefined（宁可少一行，也不拿别的生肖顶署名）。
   */
  runLogRowFor: (runId: string, status: 'running' | 'succeeded' | 'failed' | 'abandoned') => RunLogRow | undefined
  /** W3：请求被拒、根本没有运行行的那一处。 */
  refusalRecorded: (input: Readonly<{
    refusalId: string
    triggerKey: string
    occurredAt: string
    errorCode: string
    moduleId?: string | null
  }>) => boolean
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
    /** 推送结论（skip / judge-unavailable 也带）与手动派单建的群名（后者只进失败那行的摘要）。 */
    push?: Readonly<{ state: string; decision?: string; reason: string }>; groupName?: string; measure?: string; value?: string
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
    /** 殿上第二行的对象（`核心 CPI 年率 · 2026-11 期`）：没有对象的行会被「可汇报」过滤筛掉。 */
    object?: string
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

/** 启动对账写下的三种原因码：这几种结束是**补记**，不是当场发生。 */
export type RunLogRow = Readonly<{
  actorKey: ZodiacActorKey
  workKey: string
  titleKey: string
  titleParams?: Readonly<Record<string, string | number | boolean | null>>
  payload?: Readonly<Record<string, unknown>>
  moduleId: string | null
  detailRef: Readonly<Record<string, unknown>>
  startedAt: string | null
  queuedAt: string
  /** 这条链已经写过这个状态（旧的去重判据：补记与重派不重复追加）。 */
  alreadyHasStatus: boolean
}>

/** 启动对账的三条细原因码 = 一次被补记的结束（§5 W6）：常量由平台契约给，原因码闭集只有一份。 */
const RECONCILED_DETAIL_CODES = RECONCILED_RUN_DETAIL_CODES

export function createWorkLogWritePoints(input: Readonly<{
  database: DatabaseSync
  workLog: WorkLogStore
  newsJudgementOf?: (itemId: string) => import('@capabilities/intelligence').NewsWorkLogJudgement | undefined
}>): WorkLogWritePoints {
  const { database, workLog, newsJudgementOf } = input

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

  /**
   * 同一 `work_key` 上早期行写下的对象（例如 queued 那一行）——终态行自己推不出对象时继承它。
   * 只继承 object 这一个字段，别的都不复制：终态不能因为「推不出」就变成空壳
   * （用户 2026-12-11：申猴的 queued 行有对象、succeeded 行是 {}，殿上就什么都看不到）。
   */
  function inheritedObjectOf(workKey: string): string | undefined {
    const row = database.prepare(`select title_params_json from ${workLogPolicy.table}
      where work_key = ? and title_params_json like '%"object"%' order by seq asc limit 1`)
      .get(workKey) as Record<string, unknown> | undefined
    const raw = row?.title_params_json
    if (typeof raw !== 'string') return undefined
    try {
      const parsed = JSON.parse(raw) as { object?: unknown }
      return typeof parsed.object === 'string' && parsed.object.trim() !== '' ? parsed.object.trim() : undefined
    } catch {
      return undefined
    }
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
    /** 标题键的类别后缀；缺省 `.aiAction`（播报那一行传 `.calendarBroadcast`）。 */
    titleKeySuffix?: string
  }>) {
    const titleKey = titleKeyOf(input.actorKey, input.titleKeySuffix ?? '.aiAction')
    /**
     * 殿上要能读出「对象 + 摘要」（Chief 2026-12-11）：原来这里是 `payload: {}`，列表只能显示裸类型。
     * 对象从**这一行自己的触发键**推（市场状态直接读那 12 条读者名），推不出写「对象未提供」；
     * 摘要由事件种类 + 状态 + 原因拼一句到两句，绝不写空。
     */
    const objectValue = workLogObjectOf(input.triggerKey) ?? inheritedObjectOf(input.workKey)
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

  function appendAction(input: AppendActionInput): boolean {
    const derived = baseOf({ ...input, status: input.status, triggerKey: input.triggerKey ?? null, titleKeySuffix: input.titleKeySuffix })
    const titleKey = derived.titleKey
    if (titleKey === undefined) return false
    const base = {
      ...derived.base,
      ...(input.titleParams === undefined ? {} : { titleParams: input.titleParams }),
      ...(input.payload === undefined ? {} : { payload: input.payload })
    }
    const row = {
      ...base,
      revision: nextRevision(input.workKey),
      eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
      status: unifiedWriteStatusOf(input.status),
      titleKey,
      triggerRuleId: null
    } satisfies WorkLogEntryInput
    appendVersioned(workLog, row, () => row.payload, { throwOnFailure: true })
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
    const titleKey = titleKeyOf(input.actorKey, '.ruleTrigger')
    if (titleKey === undefined) return false
    const { base } = baseOf({ ...input, triggerKey: input.triggerRuleId })
    // 入参里的 object / summary 是调用方算好的（如舆情解读的 subjectLabel），一直没被用上，
    // 这就是殿上规则触发行全是 `{}` 的直接原因（2026-12-11 Chief）。
    /**
     * 市场状态（子鼠）：对象与摘要从**这一行自己的触发证据**取（现价、区间两端、动了多少）。
     * 读数缺席（判读变化那两条本来就没有数值）返回 `undefined`，按规则读者名与通用摘要走。
     */
    const ruleContent = marketStateRuleWorkLogContent(
      database,
      typeof input.detailRef.ledgerId === 'string' ? input.detailRef.ledgerId : undefined,
      input.triggerRuleId
    )
    const object = input.object ?? ruleContent?.object ?? (typeof base.titleParams?.object === 'string' ? base.titleParams.object : undefined)
    const summary = input.summary ?? ruleContent?.summary ?? workLogSummaryOf({ eventKind: 'rule-trigger', status: input.status, triggerKey: input.triggerRuleId })
    const row = {
      ...base,
      revision: nextRevision(input.workKey),
      eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
      status: unifiedWriteStatusOf(input.status),
      titleKey,
      triggerRuleId: input.triggerRuleId,
      ...(object === undefined ? {} : { titleParams: { object } }),
      // 规则触发那一行的摘要按「规则命中」写；调用方给了就用它的。**算不出就不写这个字段。**
      ...(summary === undefined ? {} : { payload: { summary } })
    } satisfies WorkLogEntryInput
    appendVersioned(workLog, row, () => row.payload, { throwOnFailure: true })
    return true
  }

  function triggerDecided(value: Parameters<WorkLogWritePoints['triggerDecided']>[0]): boolean {
    const actorKey = workLogActorForTrigger(value.triggerKey, value.moduleId) as ZodiacActorKey | undefined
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

  function runLogRowFor(runId: string, status: 'running' | 'succeeded' | 'failed' | 'abandoned'): RunLogRow | undefined {
    const run = runFacts(runId)
    if (run === undefined) return undefined
    const actorKey = workLogActorForTrigger(run.triggerKey, run.moduleId) as ZodiacActorKey | undefined
    if (actorKey === undefined) return undefined
    const workKey = workKeyFor(runId)
    const titleKey = titleKeyOf(actorKey, '.aiAction')
    if (titleKey === undefined) return undefined
    // 内容（六个分支 + 这一次花多少）都在 `workLogRunContent`：这里只取结果，判据不在这里。
    const content = runContentOf({
      database, runId, status, triggerKey: run.triggerKey,
      queuedAt: run.queuedAt,
      ...(newsJudgementOf === undefined ? {} : { newsJudgementOf })
    })
    const objectValue = workLogObjectOf(run.triggerKey) ?? inheritedObjectOf(workKey)
    // 内容自己的标题参数（各档内容模块给的）优先；没有对象就沿用内容给的参数。
    const titleParams: Readonly<Record<string, string | number | boolean | null>> | undefined =
      content?.titleParams ?? (objectValue === undefined ? undefined : { object: objectValue })
    return {
      actorKey,
      workKey,
      titleKey,
      ...(titleParams === undefined ? {} : { titleParams }),
      ...(content?.payload === undefined ? {} : { payload: content.payload }),
      moduleId: run.moduleId,
      detailRef: { runId },
      startedAt: run.startedAt,
      queuedAt: run.queuedAt,
      alreadyHasStatus: hasStatus(workKey, status)
    }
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
    /** 标题键类别：播报那一行传 `.calendarBroadcast`，其余缺省。 */
    titleKeySuffix?: string
  }>): boolean {
    try {
      if (entry.appendRevision !== true && hasWorkLogRow(database, entry.key)) return false
      return appendAction({
        actorKey: entry.actorKey,
        status: entry.failureCode === undefined ? 'succeeded' : 'failed',
        workKey: entry.key,
        occurredAt: entry.occurredAt,
        recordedAt: entry.occurredAt,
        detailRef: entry.detailRef,
        ...(entry.content?.titleParams === undefined ? {} : { titleParams: entry.content.titleParams }),
        ...(entry.content?.payload === undefined ? {} : { payload: entry.content.payload }),
        ...(entry.titleKeySuffix === undefined ? {} : { titleKeySuffix: entry.titleKeySuffix })
      })
    } catch (error) {
      console.warn('MI_WORK_LOG_APPEND_FAILED', { workKey: entry.key, message: error instanceof Error ? error.message : String(error) })
      return false
    }
  }


  return Object.freeze({
    triggerDecided,
    runLogRowFor,
    refusalRecorded: (value) => {
      const actorKey = workLogActorForTrigger(value.triggerKey, value.moduleId) as ZodiacActorKey | undefined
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
    briefingSaved: (entry) => withWorkLogActivity({ actorKey: 'zodiac-rabbit', workKey: `briefing:${entry.key}`, step: 'persisting' }, () => {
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
    webBackfillRecorded: (input) => writeWebBackfillRow({ database, workLog, nextRevision, moduleId: 'market-intelligence' }, input),
    interpretationRecorded: (input) => writeInterpretationRow({ database, nextRevision, appendAction, moduleId: 'market-intelligence' }, input),
    broadcastSaved: (entry) => withWorkLogActivity({ actorKey: 'zodiac-ox', workKey: `broadcast:${entry.batchId}`, step: 'notifying' }, () => businessRow({
      key: `broadcast:${entry.batchId}`, actorKey: 'zodiac-ox', occurredAt: entry.occurredAt,
      detailRef: { broadcast: entry.batchId, ...(entry.failureCode === undefined ? {} : { failureCode: entry.failureCode }) },
      ...(entry.failureCode === undefined ? {} : { failureCode: entry.failureCode }),
      // 播报那一行用带 `{object}` 的标题（Chief 2026-12-11）；补记那一支没有对象，仍走 aiAction。
      titleKeySuffix: '.calendarBroadcast',
      // 唯一的写路：内容也走 `businessRow` → `appendAction`，不新开写口。
      ...(entry.titleParams === undefined && entry.payload === undefined
        ? {} : { content: { ...(entry.titleParams === undefined ? {} : { titleParams: entry.titleParams }),
          ...(entry.payload === undefined ? {} : { payload: entry.payload }) } })
    })),
    backfillBusinessRows: (kind, entries, window) => {
      let written = 0
      for (const entry of entries) {
        const workKey = `${kind === 'briefing' ? 'briefing' : 'broadcast'}:${entry.key}`
        if (hasWorkLogRow(database, workKey)) continue
        const ok = kind === 'briefing'
          ? businessRow({ key: workKey, actorKey: 'zodiac-rabbit', occurredAt: entry.occurredAt, detailRef: { edition: entry.key }, ...(entry.content === undefined ? {} : { content: entry.content }) })
          : businessRow({
            key: workKey, actorKey: 'zodiac-ox', occurredAt: entry.occurredAt,
            detailRef: { broadcast: entry.key, ...(entry.failureCode === undefined ? {} : { failureCode: entry.failureCode }) },
            ...(entry.failureCode === undefined ? {} : { failureCode: entry.failureCode }),
            // 补出来的这一行与实时写的那一行同形（2026-12-11 真库事故）：同一份参数与摘要、
            // 同一个带 `{object}` 的标题。少了这两样，读者看到的就是「一条正常 + 一条空动作」。
            titleKeySuffix: '.calendarBroadcast',
            ...(entry.content === undefined ? {} : { content: entry.content })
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
  })
}

/**
 * 写点自己不带事务、也不许各写一套 begin/commit：这根连接已经在事务里就直接用，
 * 不在就自己开一笔——**状态更新与日志行同生共死**。
 */
/** 事务包装已搬通用层（`withWorkRecordTransaction`）：签名不变，实现只有一份。 */
export { withWorkRecordTransaction as withWorkLogTransaction } from '@platform/agent-hall/store/workLogHelpers'
