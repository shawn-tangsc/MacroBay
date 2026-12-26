import type { DatabaseSync } from 'node:sqlite'

import type { AgentHallAppendedPayload as WorkLogAppendedPayload } from '@platform/agent-hall/runtime/events'
import { createWorkLogActorPolicy, type WorkLogActorPolicy } from '@platform/agent-hall/contracts/actorRoster'
import { appendWorkLogEntry } from '@platform/agent-hall/store/workLogAppend'
import {
  workLogPolicy,
  LEGACY_WORK_LOG_STATUS_MAP,
  type WorkLogActorStatus,
  type WorkLogAppendedEntry,
  type WorkLogEntryInput,
  type WorkLogEventKind
} from '@platform/agent-hall/contracts/workLog'
import { ensureCapabilityWorkLogActorDeclarations } from '@platform/agent-hall/contracts/capabilityWorkLogActors'
import { configureWorkRecordRuntime } from '@platform/agent-hall/runtime/records'
import { reconcileOpenAgentTasks } from '@platform/agent-hall/ai/reconcileAgentTasks'
import { recordWork as platformRecordWork } from '@platform/agent-hall/store/workLogStore'
import { createWorkLogSchema } from '@platform/agent-hall/store/workLogSchema'
import { hasTerminalWorkRecordRow, withWorkRecordTransaction } from '@platform/agent-hall/store/workLogHelpers'
import { capabilityRegistryAgentRoster } from '@platform/agent-hall/contracts/capabilityRoster'
import { hallStreamLineInputOfRuntime, type HallStreamLineInput } from '@platform/agent-hall/runtime/workLogStreamLine'
import { createWorkLogStreamQueue } from '@platform/agent-hall/runtime/workLogStreamQueue'
import { currentWorkLogAppendedEmitter } from '@platform/agent-hall/runtime/workLogWiring'
import { purgeMistakenCollectionWorkLogs } from '@platform/agent-hall/store/workLogCollectionPurge'
import { createWorkLogReader } from '@platform/agent-hall/read/workLogReader'
import { readRunningChainsBefore } from '@platform/agent-hall/store/workLogReconcileRows'
import { readAnalysisRunFacts } from '@platform/ai/analysis-run/store/workLogRunFacts'
import {
  WORK_LOG_UNKNOWN_ANALYSIS_TITLE_KEY,
  workLogActorForAnalysisRun
} from '@platform/agent-hall/contracts/workLogActorResolution'
import type {
  WorkLogCompletenessReport, WorkLogDetail, WorkLogListItem, WorkLogPage
} from '@platform/agent-hall/read/workLogShapes'

/**
 * 殿工作日志的产品装配壳：**建表与唯一写者实现都在 `@platform/agent-hall`**，
 * 这里只把产品名册策略、叫醒口、详情读口与写点接到平台公共 API（设计 §2、§5、§7）。
 *
 * 归属（B3-3，2026-12-20 定）：留产品装配面。判据：建表/迁移 `ensureWorkLogSchema`、单一写者
 * `appendWorkLogEntry`、版本追加、事务、流水队列、叫醒发射器、活动内存都在平台；这里只注入产品
 * 文案解析器（`productTextTable`）、产品读口（`workLogReader`）与申猴新闻详情投影
 * （intelligence）+ 能力名册策略。平台不能 import 产品文案/读口/能力，且产品文案表白名单留产品，
 * 所以装配必须留在这里。
 *
 * 这张表只做两件事，做别的都会把它变成第二个真相：
 * 1. **记事实**：一行 = 一次状态变化。同一次工作从排队到终态追加多行（`work_key` 相同、
 *    `revision` 递增），**不原地 UPDATE**——原地改状态不产生新 `seq`，增量读口永远看不见它。
 * 2. **给游标**：`seq` 用 `AUTOINCREMENT`，只增不重用。保留期删老行后，普通主键会在删到最大行
 *    之后**重用编号**，持有游标的读者会静默漏行；AUTOINCREMENT 让删行只留下「跳过已删」的空洞。
 *
 * 列与 CHECK 逐字来自设计 §2；三个闭集从 `contracts/workLog.ts` 取，代码与库认同一份。
 */

/**
 * 建表与旧库迁移**都走通用层**：表名、CHECK（来自名册）、旧表复制与对账只有一份实现。
 * 这里只把名册策略交过去。
 */


/**
 * 角色声明由各能力包携带、平台从生成汇总里注册（C8）；模块求值即注册一次。
 * 通用层固定角色声明由平台自动登记，不在这里重复注册。
 */
ensureCapabilityWorkLogActorDeclarations()

/** 名册策略：写校验与 lead 口径都来自能力注册表的同一份名册（C3/C8）。 */
function agentHallActorPolicy(): WorkLogActorPolicy {
  return createWorkLogActorPolicy(capabilityRegistryAgentRoster)
}


export type WorkLogStoreCoreOptions = Readonly<{
  emitAppended?: (payload: WorkLogAppendedPayload) => void
  isDeepReviewTransferred?: (runId: string) => boolean
  readerTimeZoneOf?: () => string
  /** 行级详情补充（如产品新闻分析详情）；在平台读口结果上就地扩展，不改存储。 */
  decorateDetail?: (detail: WorkLogDetail, workKey: string) => WorkLogDetail
}>

/** 平台侧工作记录存储面：唯一写入口、读口与列表/详情；产品装配只做注入。 */
export type WorkLogStoreCore = Readonly<{
  /** **唯一写入口**：所有行都从这里进库（W1–W6 都不许自己拼 SQL）。 */
  appendWorkLog: (entry: WorkLogEntryInput) => WorkLogAppendedEntry
  statusSummary: (input?: { since?: string }) => readonly WorkLogActorStatus[]
  completeness: (input?: { cutoff?: string }) => WorkLogCompletenessReport
  list: (input?: Readonly<{
    afterSeq?: number | null
    beforeSeq?: number | null
    limit?: number
    actorKeys?: readonly string[]
    eventKinds?: readonly WorkLogEventKind[]
    reportableOnly?: boolean
    homeSentinels?: boolean
    includeUnproductive?: boolean
  }>) => WorkLogPage
  detail: (workKey: string) => WorkLogDetail
}>

const PROCESS_BOOT_AT = new Date().toISOString()

const RECONCILED_DATABASES = new WeakSet<DatabaseSync>()

export function createWorkLogStoreCore(database: DatabaseSync, options: WorkLogStoreCoreOptions = {}): WorkLogStoreCore {
  const emitAppended = options.emitAppended
  /** 外层事务里写完、还没到提交时刻的那批最大 seq（同批只叫醒一次）。 */
  let pendingMaxSeq = 0
  let flushScheduled = false

  // 构造即建表：装配与用例都不该先 append 一次才让表存在（旧库重开只再确认一次表）。
  createWorkLogSchema(database)
  try {
    const purged = purgeMistakenCollectionWorkLogs(database)
    if (purged.removed > 0) console.warn('MI_WORK_LOG_COLLECT_PURGED', purged)
  } catch (error) {
    console.warn('MI_WORK_LOG_COLLECT_PURGE_FAILED', { message: error instanceof Error ? error.message : String(error) })
  }
  const actorPolicy = agentHallActorPolicy()
  /**
   * 装配期把「留痕机械层」接到这份库上（§9.6）：版本、冲突重试、事务、幂等都由平台那份实现，
   * 产品侧只提供存储面。未配置时机械层会直接报错——不静默丢行。
   */
  const storeRef: { detail?: (workKey: string) => WorkLogDetail } = {}
  /** 本次进程的启动时刻：崩溃收口只收早于它的残留。 */
  const bootAt = PROCESS_BOOT_AT
  /**
   * zsh 流水行（§9.5）：每次成功写一行记录就顺带写一行概览；事务里写完的等提交后
   * 确认行还在再写（回滚不写假行），不落库、不进任何事务。
   */
  const streamQueue = createWorkLogStreamQueue(database, workLogPolicy.table)
  const queueStreamLine = streamQueue.queue
  /**
   * 新写行的流水入参：原因码从 detailRef 透传；分析运行的作者按运行事实重算（null → 显示未知角色）。
   * 与写点/读口同一个解析器，不各判一份。
   */
  const streamLineInputFor = (
    input: HallStreamLineInput & Readonly<{ detailRef?: Readonly<Record<string, unknown>> }>
  ) => {
    const runId = typeof input.detailRef?.runId === 'string' && input.detailRef.runId !== '' ? input.detailRef.runId : undefined
    const author = runId === undefined
      ? undefined
      : (() => {
          const run = readAnalysisRunFacts(database, runId)
          return run === undefined ? undefined : workLogActorForAnalysisRun(run)
        })()
    const actorUnresolved = author === null
    const actorKey = actorUnresolved
      ? input.actorKey
      : author === undefined ? input.actorKey : author.actorKey
    const titleKey = actorUnresolved
      ? WORK_LOG_UNKNOWN_ANALYSIS_TITLE_KEY
      : author === undefined ? input.titleKey : author.titleKey
    const failureCode = typeof input.detailRef?.failureCode === 'string' ? input.detailRef.failureCode : undefined
    const failureDetailCode = typeof input.detailRef?.failureDetailCode === 'string' ? input.detailRef.failureDetailCode : undefined
    return {
      ...input,
      actorKey,
      titleKey,
      ...(failureCode === undefined ? {} : { failureCode }),
      ...(failureDetailCode === undefined ? {} : { failureDetailCode }),
      ...(actorUnresolved ? { authorUnresolved: true as const } : {})
    }
  }
  configureWorkRecordRuntime({
    latestOf: (workKey) => storeRef.detail?.(workKey).items.at(-1),
    append: (input) => {
      const seq = platformRecordWork(database, actorPolicy, input)
      // 机械层写入（AI 任务 / 频道应答）同样要叫醒读方并补流水，否则首页/殿只能手动刷新。
      if (!database.isTransaction) emitNow(seq)
      else scheduleAfterCommit(seq)
      if (input.streamLine !== false) {
        queueStreamLine(seq, streamLineInputFor({
          ...hallStreamLineInputOfRuntime(input),
          ...(input.detailRef === undefined ? {} : { detailRef: input.detailRef })
        }))
      }
      return seq
    },
    hasRowAt: (workKey, occurredAt) =>
      database
        .prepare(`select 1 as present from ${workLogPolicy.table} where work_key = ? and occurred_at = ? limit 1`)
        .get(workKey, occurredAt) !== undefined,
    hasTerminalRow: (workKey) => hasTerminalWorkRecordRow(database, workKey),
    // 崩溃收口：查这条链在上次的真实终态（老状态词按映射表折算；查不到＝运行中/没有）。
    outcomeOf: (workKey) => {
      const latest = database
        .prepare(`select status from ${workLogPolicy.table} where work_key = ? order by revision desc, seq desc limit 1`)
        .get(workKey) as { status?: string } | undefined
      if (latest?.status === undefined) return undefined
      const mapped = LEGACY_WORK_LOG_STATUS_MAP[latest.status] ?? latest.status
      return mapped === 'succeeded' || mapped === 'failed' || mapped === 'stopped' || mapped === 'skipped' || mapped === 'refused'
        ? mapped
        : undefined
    },
    // 崩溃收口只读：按 work_key 折叠到最新一版仍是 running、且早于启动时刻的链（一行一条链）。
    openRunningBefore: (bootAt) => readRunningChainsBefore(database, bootAt),
    transaction: (run) => withWorkRecordTransaction(database, run)
  })

  /**
   * 叫醒读方。**叫醒失败不许把已经提交的写入变成失败**：事件会丢、会成为多一次空拉取，
   * 但行已经在库里，下一次 append 或页面重载都会把游标补上。
   */
  function emitNow(maxSeq: number): void {
    /**
     * **晚期绑定**（2026-12-13 真机：跑完自测殿里不出现新行，要手动刷新才看见）：
     * `emitAppended` 是在建 store 那一刻取的值，那时 `registerWorkLogAppendedEmitter` 还没跑，
     * 取到的是 undefined 并**永久**是 undefined。所以每次叫醒都现取一次。
     */
    const emit = emitAppended ?? currentWorkLogAppendedEmitter()
    if (emit === undefined) return
    try {
      emit(Object.freeze({ maxSeq }))
    } catch {
      // 见上：叫醒是叫醒，不是事实。
    }
  }

  /**
   * 写在**调用方的事务**里时，`appendWorkLog` 不知道外层什么时候提交，于是把叫醒排到本次同步块
   * 之后的第一个微任务——库的事务都是同步的（`DatabaseSync`），那一刻外层已经提交。
   *
   * 三道保险，缺一条都会变成「事件说写了、读者拉不到」：
   * 1. 还在事务里（跨 tick 的异常事务）就不叫醒，把 `maxSeq` 留给下一次 append 合并；
   * 2. 行不在库里（外层回滚了）就不叫醒——回滚不该发事件；
   * 3. 同一批多行 / 同一事务多次 append 只发一次，取最大 seq。
   */
  function scheduleAfterCommit(maxSeq: number): void {
    pendingMaxSeq = Math.max(pendingMaxSeq, maxSeq)
    if (flushScheduled) return
    flushScheduled = true
    queueMicrotask(flushPending)
  }

  function flushPending(): void {
    flushScheduled = false
    if (pendingMaxSeq <= 0) return
    // 库可能已经被关掉（关库发生在微任务之前）：那一刻没有读者可叫醒，静默收手。不包这一层，
    // 这就是一个未捕获异常，会把已经跑完的用例判成全红。
    try {
      if (database.isTransaction) return
      const maxSeq = pendingMaxSeq
      pendingMaxSeq = 0
      const present = database.prepare(`select 1 as present from ${workLogPolicy.table} where seq = ?`).get(maxSeq) !== undefined
      if (present) emitNow(maxSeq)
    } catch {
      pendingMaxSeq = 0
    }
  }

  function appendWorkLog(entry: WorkLogEntryInput): WorkLogAppendedEntry {
    const appended = appendWorkLogEntry(database, actorPolicy, entry)
    // 提交之后才叫醒（同事务的调用方由微任务兜住，见 `scheduleAfterCommit`）。
    if (appended.ownTransaction) emitNow(appended.seq)
    else scheduleAfterCommit(appended.seq)
    if (entry.streamLine !== false) {
      queueStreamLine(appended.seq, streamLineInputFor({
        actorKey: entry.actorKey,
        titleKey: entry.titleKey,
        ...(appended.titleParams === undefined ? {} : { titleParams: appended.titleParams }),
        status: entry.status,
        ...(entry.detailRef === undefined ? {} : { detailRef: entry.detailRef })
      }))
    }
    return appendedEntry(entry, {
      seq: appended.seq,
      id: appended.id,
      payloadSchemaVersion: appended.payloadSchemaVersion
    })
  }

  // 读者注入之前恒假＝不画那一行；注入之后按判据给字段。
  const reader = createWorkLogReader(database, {
    leadActorKeys: actorPolicy.leadActorKeys,
    isDeepReviewTransferred: (runId: string) => options.isDeepReviewTransferred?.(runId) === true,
    ...(options.readerTimeZoneOf === undefined ? {} : { readerTimeZoneOf: options.readerTimeZoneOf })
  })
  // 机械层的「最新一版」读的就是这个读口（同一份折叠逻辑，不另算）。
  storeRef.detail = (workKey) => {
    const base = reader.detail(workKey)
    return options.decorateDetail === undefined ? base : options.decorateDetail(base, workKey)
  }
  // 启动收口（§9.7.3）：把上一个进程留下的 running 行补成 stop；本进程内写入的不碰。
  if (!RECONCILED_DATABASES.has(database)) {
    RECONCILED_DATABASES.add(database)
    try {
      reconcileOpenAgentTasks({ bootAt })
    } catch {
      /* 收口失败不挡启动：殿会少一行「停了」，但服务可用 */
    }
  }
  const store: WorkLogStoreCore = Object.freeze({
    appendWorkLog,
    ...reader,
    detail: (workKey: string) => storeRef.detail ? storeRef.detail(workKey) : reader.detail(workKey)
  })
  return store
}


/** 写进去的那一行：入参 + 库给的游标 + 登记表决定的版本（调用方不许自报这两样）。 */
function appendedEntry(
  entry: WorkLogEntryInput,
  base: Readonly<{ seq: number; id: string; payloadSchemaVersion: number }>
): WorkLogAppendedEntry {
  return { ...entry, ...base }
}
