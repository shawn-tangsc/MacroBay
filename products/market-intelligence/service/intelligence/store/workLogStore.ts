import type { DatabaseSync } from 'node:sqlite'

import { resolveProductOrSentimentTextKey as resolveOrSentimentTextKey, resolveProductTextKey } from '../../../desktop/shared/i18n/productTextTable'

import type { AgentHallAppendedPayload as WorkLogAppendedPayload } from '@platform/agent-hall/runtime/events'
import { createWorkLogActorPolicy, type WorkLogActorPolicy } from '@platform/agent-hall/contracts/actorRoster'
import { appendWorkLogEntry } from '@platform/agent-hall/store/workLogAppend'
import { ensureWorkLogSchema } from '@platform/agent-hall/store/workLogStore'

import {
  workLogPolicy,
  LEGACY_WORK_LOG_STATUS_MAP,
  type WorkLogActorStatus,
  type WorkLogAppendedEntry,
  type WorkLogEntryInput,
  type WorkLogEventKind
} from '@platform/agent-hall/contracts/workLog'
import { zodiacActorKeys, type ZodiacActorKey } from '@products/market-intelligence/catalogs/zodiacActorKeys'
import { ensureCapabilityWorkLogActorDeclarations } from '@platform/agent-hall/contracts/capabilityWorkLogActors'
import { configureWorkRecordRuntime } from '@platform/agent-hall/runtime/records'
import { configureProductWorkLogDetailProjection, ensureProductAgentHallPorts } from '../agent-hall/registerProductAgentHallPorts'
import { reconcileOpenAgentTasks } from '@platform/agent-hall/ai/reconcileAgentTasks'
import { recordWork as platformRecordWork } from '@platform/agent-hall/store/workLogStore'
import { hasTerminalWorkRecordRow, withWorkRecordTransaction } from '@platform/agent-hall/store/workLogHelpers'
import { capabilityRegistryAgentRoster } from '@platform/agent-hall/contracts/capabilityRoster'
import { configureHallStreamTextResolvers, hallStreamLineInputOfRuntime } from '@platform/agent-hall/runtime/workLogStreamLine'
import { createWorkLogStreamQueue } from '@platform/agent-hall/runtime/workLogStreamQueue'
import { currentWorkLogAppendedEmitter } from '@platform/agent-hall/runtime/workLogWiring'
import { newsAnalysisDetailOf } from '@capabilities/intelligence'
import { productSourceCatalogReader } from '../application/sourceRegistryPorts'
import { analysisModelVocabulary } from '../analysis/analysisModelVocabulary'
import { triggerRuleNames } from '@capabilities/market-watch/browser'
import { purgeMistakenCollectionWorkLogs } from '@platform/agent-hall/store/workLogCollectionPurge'
import { createWorkLogReader } from '@platform/agent-hall/read/workLogReader'
import { readRunningChainsBefore } from '@platform/agent-hall/store/workLogReconcileRows'
import type {
  WorkLogCompletenessReport, WorkLogDetail as PlatformWorkLogDetail, WorkLogListItem, WorkLogPage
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
// 流水行文案的产品解析器由装配注入（平台只认端口）。
configureHallStreamTextResolvers({ productOrSentiment: resolveOrSentimentTextKey, product: resolveProductTextKey })
export function createWorkLogSchema(database: DatabaseSync): void {
  ensureWorkLogSchema(database, agentHallActorPolicy())
}

/**
 * 12 只生肖的 actor 声明由各能力包携带、平台从生成汇总里注册（C8）；模块求值即注册一次。
 * 通用层固定角色声明由平台自动登记，不在这里重复注册。
 */
ensureCapabilityWorkLogActorDeclarations()

/** 名册策略：写校验与 lead 口径都来自能力注册表的同一份名册（C3/C8）。 */
function agentHallActorPolicy(): WorkLogActorPolicy {
  return createWorkLogActorPolicy(capabilityRegistryAgentRoster)
}


export type WorkLogStoreOptions = Readonly<{
  /**
   * 殿详情里申猴新闻分析那九块（2026-12-13）：装配根注入判定读口，store 不自己开评分库。
   * 不接＝不知道，详情字段缺席；接上才画得出「这条新闻是什么 / 传导 / 印证」。
   */
  newsJudgementOf?: (itemId: string) => import('@capabilities/intelligence').NewsWorkLogJudgement | undefined
  /** 深评转出判据；不接＝不知道，殿不画「已转深评」那一行。 */
  isDeepReviewTransferred?: (runId: string) => boolean
  /**
   * 读者时区（Chief 2026-12-15 拍口子）：殿行「迟到补跑」不落库，读的时候按它现算，
   * 与时间轴同一函数。不接＝算不出开盘时刻，那一格缺席（不知道 ≠ 准时）。
   */
  readerTimeZoneOf?: () => string
  /**
   * 提交之后叫醒读方一次，载荷只有 `{ maxSeq }`（事件是叫醒不是事实，见事件契约）。
   *
   * 由调用方注入而不是在这里 import 平台 IPC：存储层不许知道产品事件通道长什么样，
   * 用例里也好换成数组来数「发了几次」。
   */
  emitAppended?: (payload: WorkLogAppendedPayload) => void
}>

/** 殿详情的两个跨库读口（装配根在拿到评分库与选题包库之后注入）。 */
export type WorkLogDetailReaders = Readonly<{
  newsJudgementOf?: (itemId: string) => import('@capabilities/intelligence').NewsWorkLogJudgement | undefined
  /** 量级三字段（评分库 scoring_json）：详情「为什么值得分析」用；缺席整块不画。 */
  magnitudeOf?: (itemId: string) => import('@capabilities/intelligence').NewsMagnitude | undefined
  /** 素材（评分组成/深评入参）：按条目读，缺就整块不画。 */
  materialsOf?: (itemId: string) => import('@capabilities/intelligence').NewsMaterials | undefined
  isDeepReviewTransferred?: (runId: string) => boolean
}>

/** 详情：平台形状 + 产品扩展（渲染层认的这两块）。 */
export type WorkLogDetail = PlatformWorkLogDetail &
  Readonly<{
    marketStateDetail?: import('@capabilities/market-watch').MarketStateDetail
    newsAnalysisDetail?: import('@capabilities/intelligence').NewsAnalysisDetail
  }>

/** 正文保留天数：唯一出处是结论保留策略（14 天），这里只换算，不写死数字。 */
export type WorkLogStore = Readonly<{
  /** 跨库正文解析装配口（`WorkLogReaderWithBodyResolver` 那一份）：装配根拿到日历库后注入。 */
  setInterpretationBodyReader?: (resolver: (detailRef: Readonly<Record<string, unknown>>) => string | undefined) => void
  /** 分析正文装配口（用户 2026-12-12）：装配根拿到分析库读口后注入，殿详情才有「分析」那一块。 */
  setAnalysisBodyReader?: (resolver: (detailRef: Readonly<Record<string, unknown>>) => WorkLogDetail['analysisBody']) => void
  /** 殿详情两个跨库读口（判定 / 深评转出）：装配根随后注入；不接＝不知道，字段缺席。 */
  setDetailReaders?: (readers: WorkLogDetailReaders) => void
  /** **唯一写入口**：所有行都从这里进库（W1–W6 都不许自己拼 SQL）。 */
  appendWorkLog: (entry: WorkLogEntryInput) => WorkLogAppendedEntry
  /**
   * 状态条（设计 §6.2）：每只最近一条工作的 `occurred_at` + 折叠后仍是 `running` 的条数。
   * **一条聚合查询**，不从 `list` 拼——某只的最近一条可能不在首页（`list` 的 limit ≤ 100）。
   * 十二只都返回：没有行的给 `null`，让界面说「未记录」，不并到「未启用」里。
   */
  /**
   * 状态条第 1 段：每只「最近时刻 / 在干几条 / 今天几件 / 最近一件（键+参数）」。
   * `since` 是读者时区的当日零点（调用方给）；省略时退回 UTC 当日零点，读口不猜时区。
   */
  statusSummary: (input?: { since?: string }) => readonly WorkLogActorStatus[]
  /** 巡检读口（只读聚合）：按角色算「缺对象/摘要/证据」的条数，cutoff 之前的行只报历史总数。 */
  completeness: (input?: { cutoff?: string }) => WorkLogCompletenessReport
  /**
   * 殿列表（设计 §6.1）。`afterSeq` 向前追、`beforeSeq` 向后翻，**两个都给就是非法请求**，
   * 抛错不猜；`limit` 上限 100、默认 10（用户 2026-12-14 真机定）。`items` 已按 `work_key` 折叠（同一条链只留最大 seq）。
   */
  list: (input?: Readonly<{
    afterSeq?: number | null
    beforeSeq?: number | null
    limit?: number
    actorKeys?: readonly ZodiacActorKey[]
    eventKinds?: readonly WorkLogEventKind[]
    /**
     * 默认 false：只按状态筛（`skipped` 不进）。传 true＝只给「有话说」的行（对象/摘要/记录数/对账，
     * 判据见 `workLogListFilter`）：殿首屏用它，这样「最新 10 条」就是 10 条可汇报行、能跨日期
     * （用户 2026-12-14）。筛选在取页之前做，渲染层不再二次筛。
     */
    reportableOnly?: boolean
    /**
     * 默认 false：只给常规一页。传 true＝**每只生肖的最近一条必须在这一页里**（殿首屏用它）：
     * 任何一条线有活，读者第一屏都能看到它，不许被别的线刷屏挤掉（用户 2026-12-14 真机：
     * 丑牛当天唯一那条被 200 条别的线挤出首页，第一眼像「它今天什么都没干」）。
     *
     * 只对「向后翻」那一支（`beforeSeq` 为空）生效，增量那支不动；返回条数可以超过 `limit`。
     */
    homeSentinels?: boolean
    /**
     * 默认 false：`skipped`（规则闸门没放行）不进列表。
     * `refused`（模型跑过、结论是「不继续」）**留在列表**——它是产出，不是没跑（用户 2026-12-11）。
     * 日志 tab 传 true 才把 skipped 也取出来。
     */
    includeUnproductive?: boolean
  }>) => WorkLogPage
  /** 抽屉：整条 revision 链（设计 §8 / 架构师 `6d12b97` §8）。 */
  detail: (workKey: string) => WorkLogDetail
}>

const PROCESS_BOOT_AT = new Date().toISOString()

const RECONCILED_DATABASES = new WeakSet<DatabaseSync>()

export function createWorkLogStore(database: DatabaseSync, options: WorkLogStoreOptions = {}): WorkLogStore {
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
  configureWorkRecordRuntime({
    latestOf: (workKey) => storeRef.detail?.(workKey).items.at(-1),
    append: (input) => {
      const seq = platformRecordWork(database, actorPolicy, input)
      // 机械层写入（AI 任务 / 频道应答）同样要叫醒读方并补流水，否则首页/殿只能手动刷新。
      if (!database.isTransaction) emitNow(seq)
      else scheduleAfterCommit(seq)
      queueStreamLine(seq, hallStreamLineInputOfRuntime(input))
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
    queueStreamLine(appended.seq, {
      actorKey: entry.actorKey,
      titleKey: entry.titleKey,
      ...(appended.titleParams === undefined ? {} : { titleParams: appended.titleParams }),
      status: entry.status
    })
    return appendedEntry(entry, {
      seq: appended.seq,
      id: appended.id,
      payloadSchemaVersion: appended.payloadSchemaVersion
    })
  }

  const newsJudgementOf = options.newsJudgementOf
  const isDeepReviewTransferred = options.isDeepReviewTransferred
  let detailReaders: WorkLogDetailReaders = Object.freeze({
    ...(newsJudgementOf === undefined ? {} : { newsJudgementOf }),
    ...(isDeepReviewTransferred === undefined ? {} : { isDeepReviewTransferred })
  })
  const detailController = configureProductWorkLogDetailProjection(database)
  const readPolicy = agentHallActorPolicy()
  // 读者注入之前恒假＝不画那一行；注入之后按判据给字段。
  const reader = createWorkLogReader(database, {
    leadActorKeys: readPolicy.leadActorKeys,
    isDeepReviewTransferred: (runId: string) => detailReaders.isDeepReviewTransferred?.(runId) === true,
    ...(options.readerTimeZoneOf === undefined ? {} : { readerTimeZoneOf: options.readerTimeZoneOf })
  })
  // 机械层的「最新一版」读的就是这个读口（同一份折叠逻辑，不另算）。
  storeRef.detail = (workKey) => detailWithNewsAnalysis(workKey)
  // 启动收口（§9.7.3）：把上一个进程留下的 running 行补成 stop；本进程内写入的不碰。
  if (!RECONCILED_DATABASES.has(database)) {
    RECONCILED_DATABASES.add(database)
    try {
      reconcileOpenAgentTasks({ bootAt })
    } catch {
      /* 收口失败不挡启动：殿会少一行「停了」，但服务可用 */
    }
  }
  /**
   * 申猴新闻分析那一页（用户 2026-12-12）：投影只认「这一次运行」的指针，判定读口由装配根注入。
   * 不接读口＝不知道，字段缺席；读失败也只缺这一块，详情其余照出（不抛）。
   */
  function detailWithNewsAnalysis(workKey: string): WorkLogDetail {
    const platformBase = reader.detail(workKey)
    const rowDetail = (platformBase as { rowDetail?: { marketStateDetail?: WorkLogDetail['marketStateDetail'] } }).rowDetail
    const marketStateDetail = rowDetail?.marketStateDetail
    const base: WorkLogDetail = marketStateDetail === undefined
      ? platformBase
      : Object.freeze({ ...platformBase, marketStateDetail })
    const latest = base.items.at(-1)
    const judgementOf = detailReaders.newsJudgementOf
    if (base.bodyState !== 'ok' || latest === undefined || judgementOf === undefined) return base
    const runId = latest.detailRef.runId
    if (typeof runId !== 'string' || runId === '') return base
    let newsAnalysisDetail: import('@capabilities/intelligence').NewsAnalysisDetail | undefined
    try {
      const magnitudeOf = detailReaders.magnitudeOf
      newsAnalysisDetail = newsAnalysisDetailOf(database, runId, {
        catalog: productSourceCatalogReader,
        vocabulary: analysisModelVocabulary,
        triggerRuleNames,
        ...(latest.tokens === undefined ? {} : { tokens: latest.tokens }),
        judgementOf,
        ...(magnitudeOf === undefined ? {} : { magnitudeOf }),
        ...(detailReaders.materialsOf === undefined ? {} : { materialsOf: detailReaders.materialsOf })
      })
    } catch {
      newsAnalysisDetail = undefined
    }
    return newsAnalysisDetail === undefined ? base : Object.freeze({ ...base, newsAnalysisDetail })
  }
  const store = Object.freeze({
    appendWorkLog,
    ...reader,
    detail: detailWithNewsAnalysis,
    setAnalysisBodyReader: detailController.setAnalysisBodyReader,
    setInterpretationBodyReader: detailController.setInterpretationBodyReader,
    setDetailReaders: (next: WorkLogDetailReaders): void => {
      detailReaders = Object.freeze({ ...detailReaders, ...next })
    }
  })
  ensureProductAgentHallPorts(store)
  return store
}


/** 写进去的那一行：入参 + 库给的游标 + 登记表决定的版本（调用方不许自报这两样）。 */
function appendedEntry(
  entry: WorkLogEntryInput,
  base: Readonly<{ seq: number; id: string; payloadSchemaVersion: number }>
): WorkLogAppendedEntry {
  return { ...entry, ...base }
}

export type { WorkLogListItem, WorkLogPage } from '@platform/agent-hall/read/workLogShapes'
export { WORK_LOG_BODY_RETENTION_DAYS } from '../agent-hall/registerProductAgentHallPorts'
