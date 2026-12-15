import type { DatabaseSync } from 'node:sqlite'

import type { WorkLogAppendedPayload } from '../../../contracts/intelligenceWorkLogEvent'
import {
  workLogAiActionStatuses,
  workLogWritableActorKeys,
  zodiacActorKeys,
  workLogEventKinds,
  workLogWebBackfillStatuses,
  workLogPolicy,
  workLogRuleTriggerStatuses,
  workLogStatusesOf,
  
  type WorkLogActorStatus,
  type WorkLogAppendedEntry,
  type WorkLogEntryInput,
  type WorkLogEventKind,
  type ZodiacActorKey
} from '../../../contracts/workLog'
import { workLogActorOf } from '../../../contracts/workLogActors'
import { newsAnalysisDetailOf } from './newsAnalysisDetail'
import { createWorkLogReader } from './workLogReader'
import { WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE } from './workLogFacts'
import type { WorkLogDetail, WorkLogListItem, WorkLogPage } from './workLogReader'

/**
 * 十二生肖殿的工作日志表：建表 + **唯一写者** `appendWorkLog`（设计 §2、§5、§7）。
 *
 * 这张表只做两件事，做别的都会把它变成第二个真相：
 * 1. **记事实**：一行 = 一次状态变化。同一次工作从排队到终态追加多行（`work_key` 相同、
 *    `revision` 递增），**不原地 UPDATE**——原地改状态不产生新 `seq`，增量读口永远看不见它。
 * 2. **给游标**：`seq` 用 `AUTOINCREMENT`，只增不重用。保留期删老行后，普通主键会在删到最大行
 *    之后**重用编号**，持有游标的读者会静默漏行；AUTOINCREMENT 让删行只留下「跳过已删」的空洞。
 *
 * 列与 CHECK 逐字来自设计 §2；三个闭集从 `contracts/workLog.ts` 取，代码与库认同一份。
 */

/** 闭集拼进 SQL：值来自契约那份唯一清单，不在这里手抄。 */
function sqlList(values: readonly string[]): string {
  return values.map((value) => `'${value}'`).join(',')
}

const EVENT_KINDS_SQL = sqlList(workLogEventKinds)
const WEB_BACKFILL_STATUSES_SQL = sqlList(workLogWebBackfillStatuses)
const RULE_TRIGGER_STATUSES_SQL = sqlList(workLogRuleTriggerStatuses)
const AI_ACTION_STATUSES_SQL = sqlList(workLogAiActionStatuses)
const ACTOR_KEYS_SQL = sqlList(workLogWritableActorKeys)

/**
 * 建表与四个索引（幂等）。
 *
 * 调用有两处：迁移（`migrateAnalysisSchema`，与其它表同一个事务）和写者自己（构造时建，
 * 单独拿一份库的用例与装配都靠它）。两处都 `if not exists`，重复启动不重建、不加列。
 */
export function createWorkLogSchema(database: DatabaseSync): void {
  /**
   * 旧表重建（SQLite 改 CHECK 只能重建）。判据只看 `sqlite_master.sql`，两条都要**同时**在：
   * 1. S1 建过四档（没有 `abandoned`）；
   * 2. **没有 `web-backfill`**（2026-12-11 真机：分析库那张表有 `abandoned`、却没有 web-backfill，
   *    于是 W7 的每一笔都撞 `CHECK constraint failed`——殿里取证行永远是 0，日志只有
   *    `MI_WORK_LOG_APPEND_FAILED`）。漏了这条判据 = 老库永远写不进新事件类。
   */
  const existing = database.prepare("select sql from sqlite_master where type='table' and name=?").get(workLogPolicy.table) as Record<string, unknown> | undefined
  const sql = String(existing?.sql ?? '')
  /**
   * 重建判据（2026-12-13 补第三条）：老库的 CHECK 是**写在表里的**，改契约里的可写角色不会改到它——
   * `chief`（小道童的自测上报）进不来时，报的是 `CHECK constraint failed: actor_key IN (…)`。
   * 所以判据按「表里那份 SQL 是否含当前每个可写角色」逐条比，缺一个就重建。
   */
  const missingActorKey = workLogWritableActorKeys.some((key) => !sql.includes(`'${key}'`))
  if (existing !== undefined && (!sql.includes("'abandoned'") || !sql.includes("'web-backfill'") || missingActorKey)) rebuildWorkLogTable(database)
  database.exec(`
    CREATE TABLE IF NOT EXISTS ${workLogPolicy.table} (
      seq                    INTEGER PRIMARY KEY AUTOINCREMENT,
      id                     TEXT    NOT NULL UNIQUE,
      work_key               TEXT    NOT NULL,
      revision               INTEGER NOT NULL CHECK (revision >= 1),
      schema_version         INTEGER NOT NULL,
      payload_schema_version INTEGER NOT NULL,
      occurred_at            TEXT    NOT NULL,
      recorded_at            TEXT    NOT NULL,
      event_kind             TEXT    NOT NULL CHECK (event_kind IN (${EVENT_KINDS_SQL})),
      status                 TEXT    NOT NULL CHECK (
                               (event_kind = 'rule-trigger' AND status IN (${RULE_TRIGGER_STATUSES_SQL}))
                            OR (event_kind = 'ai-action'    AND status IN (${AI_ACTION_STATUSES_SQL}))
                            OR (event_kind = 'web-backfill' AND status IN (${WEB_BACKFILL_STATUSES_SQL}))),
      actor_key              TEXT    NOT NULL CHECK (actor_key IN (${ACTOR_KEYS_SQL})),
      module_id              TEXT,
      trigger_rule_id        TEXT,
      title_key              TEXT    NOT NULL,
      title_params_json      TEXT    NOT NULL DEFAULT '{}',
      detail_ref_json        TEXT    NOT NULL DEFAULT '{}',
      payload_json           TEXT    NOT NULL DEFAULT '{}'
    )
  `)
  // 一次工作链的身份：(work_key, revision) 唯一，重复写同一个 revision 是装配错误，抛出来而不是覆盖。
  database.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ux_mi_work_log_work_revision ON ${workLogPolicy.table} (work_key, revision)`)
  // 殿列表的默认顺序：最近发生的在前（ISO UTC 字符串可直接比较，见 `requireUtcInstant`）。
  database.exec(`CREATE INDEX IF NOT EXISTS ix_mi_work_log_occurred ON ${workLogPolicy.table} (occurred_at DESC, seq DESC)`)
  // 状态条按只数取最近一条 / 有没有 running。
  database.exec(`CREATE INDEX IF NOT EXISTS ix_mi_work_log_actor ON ${workLogPolicy.table} (actor_key, seq DESC)`)
  // 视图预设（event_kind 过滤）与按类别的增量。
  database.exec(`CREATE INDEX IF NOT EXISTS ix_mi_work_log_kind ON ${workLogPolicy.table} (event_kind, seq DESC)`)
}

/**
 * 平台 IPC 的叫醒口只在装配根注册一次（`intelligenceModuleRuntimes`）：存储层不 import 平台 IPC，
 * 也不猜产品 id。没注册时写者照常落库，只是没人被叫醒——事件丢了、行不丢。
 */
let registeredEmitter: ((payload: WorkLogAppendedPayload) => void) | undefined

export function registerWorkLogAppendedEmitter(emit: (payload: WorkLogAppendedPayload) => void): void {
  registeredEmitter = emit
}

export type WorkLogStoreOptions = Readonly<{
  /**
   * 殿详情里申猴新闻分析那九块（2026-12-13）：装配根注入判定读口，store 不自己开评分库。
   * 不接＝不知道，详情字段缺席；接上才画得出「这条新闻是什么 / 传导 / 印证」。
   */
  newsJudgementOf?: (itemId: string) => import('../../../contracts/newsWorkLogContent').NewsWorkLogJudgement | undefined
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
  newsJudgementOf?: (itemId: string) => import('../../../contracts/newsWorkLogContent').NewsWorkLogJudgement | undefined
  /** 量级三字段（评分库 scoring_json）：详情「为什么值得分析」用；缺席整块不画。 */
  magnitudeOf?: (itemId: string) => import('../news-sentiment/newsSentimentMagnitude').NewsMagnitude | undefined
  /** 素材（评分组成/深评入参）：按条目读，缺就整块不画。 */
  materialsOf?: (itemId: string) => import('./newsMaterialStore').NewsMaterials | undefined
  isDeepReviewTransferred?: (runId: string) => boolean
}>

/** 正文保留天数：唯一出处是结论保留策略（14 天），这里只换算，不写死数字。 */
export type WorkLogStore = Readonly<{
  /** 跨库正文解析装配口（`WorkLogReaderWithBodyResolver` 那一份）：装配根拿到日历库后注入。 */
  setInterpretationBodyReader?: (resolver: (detailRef: Readonly<Record<string, unknown>>) => string | undefined) => void
  /** 分析正文装配口（用户 2026-12-12）：装配根拿到分析库读口后注入，殿详情才有「分析」那一块。 */
  setAnalysisBodyReader?: (resolver: (detailRef: Readonly<Record<string, unknown>>) => import('./workLogReader').WorkLogDetail['analysisBody']) => void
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
  completeness: (input?: { cutoff?: string }) => import('./workLogReader').WorkLogCompletenessReport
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

export function createWorkLogStore(database: DatabaseSync, options: WorkLogStoreOptions = {}): WorkLogStore {
  const emitAppended = options.emitAppended ?? registeredEmitter
  /** 外层事务里写完、还没到提交时刻的那批最大 seq（同批只叫醒一次）。 */
  let pendingMaxSeq = 0
  let flushScheduled = false

  // 构造即建表：装配与用例都不该先 append 一次才让表存在（旧库重开只再确认一次表）。
  createWorkLogSchema(database)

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
    const emit = emitAppended ?? registeredEmitter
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
    validateWrite(entry)
    // 占位不进库（用户 2026-12-11）：summary/titleParams 里出现固定占位或空串时，删掉该字段、
    // 记进 payload.completeness，由渲染层兜底说「没有记录内容」——不拿系统拼句冒充内容。
    const missing: Array<'object' | 'summary' | 'evidence'> = []
    let titleParams = entry.titleParams
    let payload = entry.payload
    const objectValue = titleParams?.object
    if (typeof objectValue === 'string' && (objectValue.trim() === '' || objectValue === WORK_LOG_OBJECT_UNAVAILABLE)) {
      const { object: _dropped, ...rest } = titleParams as Record<string, unknown>
      titleParams = Object.freeze(rest) as typeof entry.titleParams
      missing.push('object')
    }
    // 只挡**字符串**占位：`summary` 在日报那一行是计数结构（`{newsItems, macroItems, …}`），
    // 把它按「非字符串＝空」丢掉会把真实内容删掉（2026-12-15：那条日报行只剩 completeness）。
    const summaryValue = payload?.summary
    if (typeof summaryValue === 'string') {
      const text = summaryValue
      if (text.trim() === '' || text.includes(WORK_LOG_OBJECT_UNAVAILABLE) || text.includes(WORK_LOG_SUMMARY_UNAVAILABLE)) {
        const { summary: _dropped, ...rest } = payload as Record<string, unknown>
        payload = Object.freeze(rest)
        missing.push('summary')
      }
    }
    if ((entry.detailRef === undefined || Object.keys(entry.detailRef).length === 0) && !missing.includes('evidence')) missing.push('evidence')
    if (missing.length > 0) {
      payload = Object.freeze({ ...(payload ?? {}), completeness: Object.freeze([...missing]) })
    }
    const normalized: WorkLogEntryInput = { ...entry, ...(titleParams === undefined ? {} : { titleParams }), ...(payload === undefined ? {} : { payload }) }
    const declaration = workLogActorOf(entry.actorKey)
    const id = workLogRowId(entry)

    const ownTransaction = !database.isTransaction
    if (ownTransaction) database.exec('begin immediate')
    let seq: number
    try {
      const result = database.prepare(`
        insert into ${workLogPolicy.table} (
          id, work_key, revision, schema_version, payload_schema_version,
          occurred_at, recorded_at, event_kind, status, actor_key,
          module_id, trigger_rule_id, title_key, title_params_json, detail_ref_json, payload_json
        ) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      `).run(
        id, entry.workKey, entry.revision, workLogPolicy.schemaVersion,
        declaration.payloadSchemaVersion,
        entry.occurredAt, entry.recordedAt, entry.eventKind, entry.status, entry.actorKey,
        entry.moduleId ?? null, entry.triggerRuleId ?? null, entry.titleKey,
        jsonOf(normalized.titleParams), jsonOf(normalized.detailRef), jsonOf(normalized.payload)
      )
      seq = Number(result.lastInsertRowid)
      if (ownTransaction) database.exec('commit')
    } catch (error) {
      // 自己的事务自己收；外层事务抛出去，由外层回滚。
      if (ownTransaction) {
        try { database.exec('rollback') } catch { /* 保留原始失败 */ }
      }
      throw error
    }
    // 提交之后才叫醒（同事务的调用方由微任务兜住，见 `scheduleAfterCommit`）。
    if (ownTransaction) emitNow(seq)
    else scheduleAfterCommit(seq)
    return appendedEntry(entry, { seq, id, payloadSchemaVersion: declaration.payloadSchemaVersion })
  }

  const newsJudgementOf = options.newsJudgementOf
  const isDeepReviewTransferred = options.isDeepReviewTransferred
  let detailReaders: WorkLogDetailReaders = Object.freeze({
    ...(newsJudgementOf === undefined ? {} : { newsJudgementOf }),
    ...(isDeepReviewTransferred === undefined ? {} : { isDeepReviewTransferred })
  })
  // 读者注入之前恒假＝不画那一行；注入之后按判据给字段。
  const reader = createWorkLogReader(database, {
    isDeepReviewTransferred: (runId: string) => detailReaders.isDeepReviewTransferred?.(runId) === true,
    ...(options.readerTimeZoneOf === undefined ? {} : { readerTimeZoneOf: options.readerTimeZoneOf })
  })
  /**
   * 申猴新闻分析那一页（用户 2026-12-12）：投影只认「这一次运行」的指针，判定读口由装配根注入。
   * 不接读口＝不知道，字段缺席；读失败也只缺这一块，详情其余照出（不抛）。
   */
  function detailWithNewsAnalysis(workKey: string): WorkLogDetail {
    const base = reader.detail(workKey)
    const latest = base.items.at(-1)
    const judgementOf = detailReaders.newsJudgementOf
    if (base.bodyState !== 'ok' || latest === undefined || judgementOf === undefined) return base
    const runId = latest.detailRef.runId
    if (typeof runId !== 'string' || runId === '') return base
    let newsAnalysisDetail: import('./newsAnalysisDetail').NewsAnalysisDetail | undefined
    try {
      const magnitudeOf = detailReaders.magnitudeOf
      newsAnalysisDetail = newsAnalysisDetailOf(database, runId, {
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
  return Object.freeze({
    appendWorkLog,
    ...reader,
    detail: detailWithNewsAnalysis,
    setDetailReaders: (next: WorkLogDetailReaders): void => {
      detailReaders = Object.freeze({ ...detailReaders, ...next })
    }
  })
}

/**
 * 旧四档 → 五档的重建：同事务建新表 → 全量搬行 → 删旧表 → 改名。
 * 行数与 `seq` 一条不少（`AUTOINCREMENT` 续着走）；索引由调用方在改名之后重建。
 */
function rebuildWorkLogTable(database: DatabaseSync): void {
  const own = !database.isTransaction
  if (own) database.exec('begin immediate')
  try {
    database.exec(`CREATE TABLE ${workLogPolicy.table}_rebuild (
      seq                    INTEGER PRIMARY KEY AUTOINCREMENT,
      id                     TEXT    NOT NULL UNIQUE,
      work_key               TEXT    NOT NULL,
      revision               INTEGER NOT NULL CHECK (revision >= 1),
      schema_version         INTEGER NOT NULL,
      payload_schema_version INTEGER NOT NULL,
      occurred_at            TEXT    NOT NULL,
      recorded_at            TEXT    NOT NULL,
      event_kind             TEXT    NOT NULL CHECK (event_kind IN (${EVENT_KINDS_SQL})),
      status                 TEXT    NOT NULL CHECK (
                               (event_kind = 'rule-trigger' AND status IN (${RULE_TRIGGER_STATUSES_SQL}))
                            OR (event_kind = 'ai-action'    AND status IN (${AI_ACTION_STATUSES_SQL}))
                            OR (event_kind = 'web-backfill' AND status IN (${WEB_BACKFILL_STATUSES_SQL}))),
      actor_key              TEXT    NOT NULL CHECK (actor_key IN (${ACTOR_KEYS_SQL})),
      module_id              TEXT,
      trigger_rule_id        TEXT,
      title_key              TEXT    NOT NULL,
      title_params_json      TEXT    NOT NULL DEFAULT '{}',
      detail_ref_json        TEXT    NOT NULL DEFAULT '{}',
      payload_json           TEXT    NOT NULL DEFAULT '{}'
    )`)
    database.exec(`INSERT INTO ${workLogPolicy.table}_rebuild
      (seq,id,work_key,revision,schema_version,payload_schema_version,occurred_at,recorded_at,
       event_kind,status,actor_key,module_id,trigger_rule_id,title_key,title_params_json,detail_ref_json,payload_json)
      SELECT seq,id,work_key,revision,schema_version,payload_schema_version,occurred_at,recorded_at,
             event_kind,status,actor_key,module_id,trigger_rule_id,title_key,title_params_json,detail_ref_json,payload_json
        FROM ${workLogPolicy.table}`)
    database.exec(`DROP TABLE ${workLogPolicy.table}`)
    database.exec(`ALTER TABLE ${workLogPolicy.table}_rebuild RENAME TO ${workLogPolicy.table}`)
    if (own) database.exec('commit')
  } catch (error) {
    if (own) {
      try { database.exec('rollback') } catch { /* 保留原始失败 */ }
    }
    throw error
  }
}

/** 行身份：`${work_key}:${revision}`（设计 §2 的 `id` 定义）。 */
export function workLogRowId(entry: Readonly<{ workKey: string; revision: number }>): string {
  return `${entry.workKey}:${entry.revision}`
}

/** 写进去的那一行：入参 + 库给的游标 + 登记表决定的版本（调用方不许自报这两样）。 */
function appendedEntry(
  entry: WorkLogEntryInput,
  base: Readonly<{ seq: number; id: string; payloadSchemaVersion: number }>
): WorkLogAppendedEntry {
  return entry.eventKind === 'rule-trigger'
    ? { ...entry, ...base }
    : { ...entry, ...base }
}

/**
 * 一次写入的契约校验。**库里的 CHECK 是最后一道**，这里先给出说得清的错误码：
 * 写点接错人、拿别只的标题键、状态与类别不配对，都应该在写之前就炸出名字，而不是等 SQLite 报
 * `CHECK constraint failed` 让人去猜是哪一列。
 */
function validateWrite(entry: WorkLogEntryInput): void {
  const declaration = workLogActorOf(entry.actorKey)
  // 未启用的两只没有写点：有人给它们写行就是写点接错了。
  if (!declaration.enabled) throw new Error(`work-log-actor-disabled:${entry.actorKey}`)
  if (typeof entry.workKey !== 'string' || entry.workKey.trim() === '') throw new Error('work-log-work-key-missing')
  if (!Number.isInteger(entry.revision) || entry.revision < 1) throw new Error(`work-log-revision-invalid:${entry.revision}`)
  // 这只登记了哪几类事件：登记表是「它会写什么」的唯一出处，写别类就是接错线。
  if (!declaration.eventKinds.includes(entry.eventKind)) {
    throw new Error(`work-log-actor-kind-undeclared:${entry.actorKey}:${entry.eventKind}`)
  }
  // 状态必须属于这一类事件（库里的 CHECK 与这里同源）。
  if (!workLogStatusesOf(entry.eventKind).includes(entry.status)) {
    throw new Error(`work-log-status-kind-mismatch:${entry.eventKind}:${entry.status}`)
  }
  // 规则触发必须说清是哪条规则；AI 动作可空。
  if (entry.eventKind === 'rule-trigger' && (entry.triggerRuleId ?? '').trim() === '') {
    throw new Error(`work-log-trigger-rule-missing:${entry.workKey}`)
  }
  // 行标题只许用这只登记过的键：写句子、或抄别只的键都不行（可见文案零字面量）。
  if (typeof entry.titleKey !== 'string' || entry.titleKey === '') {
    throw new Error(`work-log-title-key-missing:${entry.actorKey}`)
  }
  if (!declaration.titleKeys.includes(entry.titleKey)) {
    throw new Error(`work-log-title-key-undeclared:${entry.actorKey}:${entry.titleKey}`)
  }
  requireUtcInstant(entry.occurredAt, 'occurred-at')
  requireUtcInstant(entry.recordedAt, 'recorded-at')
}

/**
 * 时刻必须是 `Date.prototype.toISOString()` 的形状。
 *
 * 不是为了好看：`occurred_at` 的倒序索引与游标比较都靠**字符串直接比**，混进
 * `2026-12-09T05:00:00Z`（没有毫秒）会让同一天的排序出错。UTC 也在这里钉死——读者看不见的
 * 记账一律 UTC（团队时区口径），本地时区字符串会在排序里排到错误的一天。
 */
function requireUtcInstant(value: string, field: string): void {
  if (typeof value !== 'string' || value === '') throw new Error(`work-log-${field}-missing`)
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== value) {
    throw new Error(`work-log-${field}-not-utc:${value}`)
  }
}

function jsonOf(value: Readonly<Record<string, unknown>> | undefined): string {
  return JSON.stringify(value ?? {})
}

export type { WorkLogDetail, WorkLogListItem, WorkLogPage } from './workLogReader'
export { WORK_LOG_BODY_RETENTION_DAYS } from './workLogReader'
