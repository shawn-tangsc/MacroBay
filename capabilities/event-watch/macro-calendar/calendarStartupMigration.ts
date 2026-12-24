import type { DatabaseSync } from 'node:sqlite'

import { ensureCalendarStandardTables } from './marketCalendarStandardTable'
import { syncOfficialStandardRows } from './marketCalendarOfficialSourceRows'
import { ensureOfficialHistoryReplayed } from './marketCalendarOfficialHistoryReplay'
import { mergeMPeriodStandardRows } from './marketCalendarPeriodKeyMerge'
import { normalizeCalendarCountryCodes } from './marketCalendarCountryNormalization'
import { normalizeObservationCountryAliases } from './marketCalendarObservationCountryAliasNormalization'
import { promoteSourceIdentities } from './marketCalendarSourcePromotion'
import { recomputeUnmappedReasons } from './marketCalendarUnmappedReasonBackfill'
import { normalizeSourcePeriods, normalizeSourcePeriodsByShape } from './marketCalendarSourcePeriodMigration'
import { backfillObservationCountries } from './marketCalendarObservationCountryBackfill'
import { fillObservationCountriesByName } from './marketCalendarObservationCountryNameFill'
import { correctSourceRecordedCountries } from './marketCalendarSourceCountryCorrection'
import { backfillCalendarEventTypes } from './marketCalendarEventTypeBackfill'
import { runCalendarStartupStep } from './calendarStartupStep'
import { mergeCrossSourceCalendarRows } from './marketCalendarCrossSourceMerge'
import { markCrossSourceConflicts } from './marketCalendarCrossSourceConflictAudit'
import { mergeSameSourceNameRows } from './marketCalendarSameIdentityMerge'
import { fixCalendarEventCountries } from './marketCalendarEventCountryFix'
import { fixFomcEventTypes } from './marketCalendarFomcEventTypeFix'
import { ensureReleaseStatusCheckExtended } from './marketCalendarReleaseStatusMigration'
import { reconcileExpiredReleaseStatuses } from './marketCalendarReleaseStatusReconcile'
import {
  ensureHistoricalValuesFilled, landedReleaseScope, reconcileReleaseSeriesValues
} from './marketCalendarHistoricalValueFill'
import { fillStandardSeriesIds } from './marketCalendarStandardSeriesIdFill'
import { auditCalendarIntegrity, calendarIntegrityGaps } from './marketCalendarIntegrityAudit'
import { normalizeCalendarStandardRows } from './marketCalendarStartupNormalization'
import { backfillCalendarImportanceGrades } from './marketCalendarImportanceGradeBackfill'
import { mergePcePriceIndexRows } from './marketCalendarPceCodeMerge'
import { optionsExpiryScheduleDifferenceLine, writeOptionsExpirySchedule } from './options-expiry/optionsExpirySchedule'
import { writeMarketStructureSchedule } from './marketStructureWrite'
import { readOptionsExpiryMonthSchedule } from './options-expiry/optionsExpiryMonthScheduleStore'
import type { OptionsExpirySourceMonth } from './options-expiry/optionsExpiryAggregator'
import type { CalendarStandardWriteLayer } from './calendarStandardWriteLayer'

/**
 * **一次性历史补值**的接线（管欠账，管未来的是采集作业末尾那次扫描）。
 *
 * 两件事必须分清楚：
 * - `after` 是**模块的启动完成信号**（`intelligenceModule.startupReady`），不是微任务：
 *   `registerServices` 里 FRED fetcher 的创建晚于启动同步，裸 `queueMicrotask` 会被中途任何
 *   一个 `await` 边界提前冲刷，于是补值跑在 fetcher 之前、报错又被启动链的吞错吃掉——
 *   表现和「没接线」一模一样，且最难查。
 * - `readLatest` 是**惰性 getter 的结果**：真正取值发生在 `after` 兑现之后，那时 fetcher 已建好。
 *
 * 失败不阻断启动：`ensureHistoricalValuesFilled` 自己吞错并留一行日志，这里再兜一层
 * （信号本身被拒时也一样），启动链永远不因补值失败而失败。
 */
export function scheduleHistoricalValueFill(input: Readonly<{
  database: DatabaseSync
  /** 启动完成信号；补值只在它兑现之后开始。 */
  after: Promise<unknown>
  readLatest: (metricKey: string, periodKey: string) => Promise<Readonly<{ period: string; value: string }> | undefined>
}>): void {
  void input.after
    .then(() => ensureHistoricalValuesFilled(input.database, {
      today: new Date().toISOString().slice(0, 10),
      nowMs: Date.now(),
      readLatest: input.readLatest
    }))
    .catch((error: unknown) => console.warn(`[macro-calendar] 历史补值调度失败（已忽略）：${(error as Error)?.message ?? 'unknown'}`))
}

/**
 * **启动时对齐「最近一次落地那一族」**（Chief 2026-11-25 批准，三条硬条件都在这里体现）。
 *
 * 为什么需要：修订回刷只挂在「发布落地」那一次。今晚 13:31 那次落地发生在修法之前，于是
 * 用户重启后只看到 10 月那期进来、9 月仍是修订前的 3.6%——要等 12-23 下一场才动。这一趟把
 * 「上一场留下的修订」在启动时补上。
 *
 * 三条边界：
 * 1. **范围只取最近一次落地那一族的码**（`landedReleaseScope`），不是扫表；
 * 2. 每个码的序列**只读一次**，第一次读失败就停（`stopAfterReadFailure`）——额度见底时退让；
 * 3. 与落地后那一次**共用** `reconcileReleaseSeriesValues`，这里不另写一份写法。
 *
 * 失败不阻断启动：吞错只留一行日志，下一次发布或下一次启动再对齐。
 */
export function scheduleLandedReleaseAlignment(input: Readonly<{
  database: DatabaseSync
  /** 启动完成信号：FRED fetcher 建好之后才取值（与历史补值同一个理由）。 */
  after: Promise<unknown>
  readSeries: (metricKey: string) => Promise<ReadonlyMap<string, string>>
  nowMs?: () => number
  providerId: string
}>): Promise<void> {
  return input.after
    .then(async () => {
      const scope = landedReleaseScope(input.database, { providerId: input.providerId })
      if (scope === undefined || scope.metricKeys.length === 0) return
      const report = await reconcileReleaseSeriesValues(input.database, {
        metricKeys: scope.metricKeys,
        readSeries: input.readSeries,
        nowMs: (input.nowMs ?? Date.now)(),
        landedPeriod: scope.period,
        stopAfterReadFailure: true,
        onError: (message) => console.warn(`[macro-calendar] 启动对齐（${scope.period}）：${message}`)
      })
      console.warn(`[macro-calendar] 启动对齐（${scope.period}）：扫描 ${report.scanned} 行、补 ${report.filled}、`
        + `覆盖 ${report.refreshed}、一致 ${report.unchanged}、跳过 ${JSON.stringify(report.skipped)}`)
    })
    .catch((error: unknown) => console.warn(`[macro-calendar] 启动对齐失败（已忽略，下次重试）：${(error as Error)?.message ?? 'unknown'}`))
}

/**
 * 启动时把**本月与下月**的官方发布写进标准表。
 *
 * 不写进去，切读侧那天 CPI、非农、FOMC 会从日历上消失；官方行按「发布键 → 标准码」写，
 * 拼不出码的落源内身份（照样显示）。
 *
 * **失败不阻断启动**（红线 1）：整段包在 `try/catch` 里、catch 只打日志不抛——一个源不可用
 * 不许把整个产品拖起来不了。搬家时这两条日志逐字保留（`console.warn` 是这条链唯一的现场）。
 */
export function syncOfficialStandardRowsAtStartup(input: Readonly<{
  database: DatabaseSync
  listEffectiveMonthAsOf: Parameters<typeof syncOfficialStandardRows>[1]['listEffectiveMonthAsOf']
  /** 测试可注入的时钟；生产不传，用当前时刻。 */
  now?: () => Date
  /**
   * 模块启动完成信号。给了才跑**一次性历史补值**（管欠账的那一笔）；没给就只做同步与回放。
   *
   * 为什么必须是信号而不是微任务：FRED fetcher 建在 `registerServices` 靠后的位置，裸微任务会被
   * 中途任何 `await` 边界提前冲刷，补值于是跑在 fetcher 之前、报错又被启动链的吞错吃掉——
   * 表现和「没接线」一模一样。
   */
  after?: Promise<unknown>
  /** 历史补值的读数口（惰性：真正取值在 `after` 兑现之后）。 */
  readLatest?: (metricKey: string, periodKey: string) => Promise<Readonly<{ period: string; value: string }> | undefined>
  /**
   * 产品日志口（`deps.log`）。**没有它这些告警只落在 `console.warn`**，而主进程的 stdout
   * 不写进 `app.log`——2026-11-18 排查「启动迁移一条日志都没有」时才发现：整份 3.3 MB 的
   * `app.log` 里 `[macro-calendar]` 出现 **0 次**，连那行无条件打印的「官方发布入标准表」都没有。
   * 于是「没日志」被误读成「没执行」。给了这个口子，每一步迁移都能在 `app.log` 里查到。
   */
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
  /** 写入层：成功/失败都记一笔（用户 2026-11-19）。 */
  writeLayer?: Pick<CalendarStandardWriteLayer, 'recordAttempt'>
}>): void {
  // 一条消息走两个口：产品日志（可查）+ 控制台（开发时看）。两者都要，缺一个就有人读错现场。
  const report = (message: string): void => {
    input.log?.('warn', 'macro-calendar.startup-migration', { message })
    console.warn(message)
  }
  /**
   * **每一步各自兜错**（2026-12-15）：这十来步是幂等补齐，任何一步抛错只跳过它自己、
   * 报一行带步骤名的话，后面的照跑。原来它们全包在一条 try 里，第一步撞主键就带停七步，
   * 而日志只有一句「官方历史回放失败」——既说不清哪一步，也看不出后面没跑。
   */
  const logStepDuration = (label: string, durationMs: number): void => {
    input.log?.('info', 'macro-calendar.startup-step', { label, durationMs })
    if (durationMs >= 100) input.log?.('info', 'macro-calendar.startup-step-slow', { label, durationMs })
  }
  const step = <T,>(label: string, run: () => T): T | undefined =>
    runCalendarStartupStep(label, run, report, (durationMs) => { logStepDuration(label, durationMs) })
  const timed = <T,>(label: string, run: () => T): T => {
    const startedAt = Date.now()
    try { return run() } finally { logStepDuration(label, Date.now() - startedAt) }
  }
  try {
    const database = input.database
    ensureCalendarStandardTables(database)
    const now = (input.now ?? (() => new Date()))()
    const months = [now.toISOString().slice(0, 7),
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 7)]
    const synced = timed('官方发布入标准表', () => syncOfficialStandardRows(database, {
      listEffectiveMonthAsOf: input.listEffectiveMonthAsOf,
      months, asOf: now.toISOString(), parserVersion: 'official-standard-rows-v1',
      onError: (message: string) => report(`[macro-calendar] 官方标准行写入失败：${message}`),
      ...(input.writeLayer === undefined ? {} : { writeLayer: input.writeLayer }),
      log: (level, event, fields) => { input.log?.(level, event, fields) }
    }))
    // **空写要单独报一个数**（2026-12-14）：内容没变就整行不写，所以「写入 0 条」是正常的收敛态，
    // 不是没干活——两件事必须在一行里分开说，否则下一个人会把它读成写库失败。
    report(`[macro-calendar] 官方发布入标准表：${months.join('/')} 读到 ${synced.revisions} 条、写入 ${synced.written} 条、内容未变跳过 ${synced.skippedUnchanged} 条、失败 ${synced.failed} 条、数值解析不出 ${synced.numericUnparsed} 条`)
    // **官方历史回放（S1）挂在这里**：同一个启动点、同一套「失败不阻断启动」的语义。
    // 带版本标记（迁移 12），跑过一次就跳过；bootstrap 一行都不用新增。
    try {
      // 状态 CHECK 四值 → 五值（重建表、旧表留作回滚点、视图显式重建）。与回放同一点、同事务语义。
      step('发布状态 CHECK 扩展', () => ensureReleaseStatusCheckExtended(database))
      // 过期却还挂着 `scheduled` 的行按五态规则对账（幂等：状态由日期+有没有值推导，跑两遍一致）。
      const reconciled = step('过期发布状态对账', () => reconcileExpiredReleaseStatuses(database,
        { today: now.toISOString().slice(0, 10), nowMs: now.getTime() }))
      // **对账要留下「往哪个方向翻」**：只说「改写 N 行」看不出是 published→backfilling 还是反过来。
      // 用户 2026-11-16 的验收样本就靠这一行：narwhal 那行 published→待补值、0xrouter 两行 backfilling→已发布。
      if (reconciled !== undefined && reconciled.updated > 0) {
        const delta = Object.fromEntries([...new Set([...Object.keys(reconciled.before), ...Object.keys(reconciled.after)])]
          .map((status) => [status, (reconciled.after[status] ?? 0) - (reconciled.before[status] ?? 0)])
          .filter(([, change]) => change !== 0))
        report(`[macro-calendar] 过期发布状态对账：扫描 ${reconciled.scanned} 行、改写 ${reconciled.updated} 行`
          + `、方向 ${JSON.stringify(delta)}、现状 ${JSON.stringify(reconciled.after)}`)
      }
      /**
       * **顺序钉住：官方历史回放必须早于启动规范化**（架构师 2026-11-24 复核）。
       *
       * 回放现在会补两类缺口（值缺、期次写坏），补的时候带 `preserveProvenance` 只更新值、不改来源；
       * 被旧回放写坏的期次（`SECOND` 这类）留给本函数末尾那次启动规范化收尾。两者颠倒就对不上：
       * 规范化先跑会把那行收掉、回放再去补也补不出正确期次。**别调换这两处的位置。**
       */
      step('官方历史回放', () => ensureOfficialHistoryReplayed(database))
      // 「这一行是什么」与重要性回填（迁移 16）：以前没存，读侧只能靠前缀猜（423 行被猜成经济指标）。
      // 跨源同名合并（迁移 17）：同一次发布两家各报一份不该是两行；值冲突的那组两条都留。
      const crossSource = step('跨源合并', () => mergeCrossSourceCalendarRows(database))
      if (crossSource !== undefined && crossSource.mergedGroups > 0) {
        report(`[macro-calendar] 跨源合并：${crossSource.groups} 组里合并 ${crossSource.mergedGroups} 组、`
          + `删 ${crossSource.removedRows} 行；值冲突保留 ${crossSource.conflictedGroups} 组`)
      }
      // 事件国家按机构归属（每次启动都跑，不是一次性迁移）：威廉姆斯归 US、拉加德/连恩归 EMU——按机构，不按开会地点。
      const countryFixed = step('事件国家修正', () => fixCalendarEventCountries(database))
      if (countryFixed !== undefined
        && (countryFixed.updated > 0 || countryFixed.merged > 0 || countryFixed.invalidIdentities > 0)) {
        report(`[macro-calendar] 事件国家修正：扫描 ${countryFixed.scanned} 行、改写 ${countryFixed.updated} 行、`
          + `撞主键合并删 ${countryFixed.merged} 行`
          + (countryFixed.invalidIdentities > 0
            ? `、数组身份非法 JSON ${countryFixed.invalidIdentities} 条（未按身份处理，也不删）`
            : ''))
      }
      // 待补清单：改正后仍有身份同一期挂在两个国家下，说明规则表漏了，下次启动还会冒。
      if (countryFixed !== undefined && countryFixed.ambiguousIdentities.length > 0) {
        report(`[macro-calendar] 事件国家待补：${countryFixed.ambiguousIdentities.length} 个身份仍挂在两个国家下`
          + `（${countryFixed.ambiguousIdentities.slice(0, 5).join('、')}）`)
      }
      // FOMC 各次会议被标成「经济指标」（迁移 20）：身份不变，只把类别改回事件。
      const fomcFixed = step('FOMC 类别修正', () => fixFomcEventTypes(database))
      if (fomcFixed !== undefined && fomcFixed.updated > 0) {
        report(`[macro-calendar] FOMC 类别修正：识别 ${fomcFixed.scanned} 行、改写 ${fomcFixed.updated} 行`)
      }
      // 同源中英两条合并（迁移 18）：源对同一件事发了中文名、英文名两条，身份第一段相同，库里是两行。
      // 合并后中文名做显示、英文原文进 `source_label_en` 仍可搜；台账改指到留下的那一行。
      const sameSourceNames = step('同源中英合并', () => mergeSameSourceNameRows(database))
      if (sameSourceNames !== undefined && sameSourceNames.mergedGroups > 0) {
        report(`[macro-calendar] 同源中英合并：${sameSourceNames.groups} 组里合并 `
          + `${sameSourceNames.mergedGroups} 组、删 ${sameSourceNames.removedRows} 行、`
          + `留下英文原文名 ${sameSourceNames.englishNameStored} 行、台账改指 ${sameSourceNames.ledgerRewritten} 条、`
          + `同月改期未合并 ${sameSourceNames.rescheduledKept} 组（两次排期记录，不是重复）`)
      }
      const eventTypes = step('事件类型回填', () => backfillCalendarEventTypes(database))
      if (eventTypes !== undefined && (eventTypes.eventTypeFilled > 0 || eventTypes.importanceFilled > 0)) {
        report(`[macro-calendar] 事件类型回填：待补 ${eventTypes.pending} 行、写入类型 `
          + `${eventTypes.eventTypeFilled} 行、写入重要性 ${eventTypes.importanceFilled} 行`)
      }
      // 期次归一（迁移 14）：历史上按 BLS 写法落成 `YYYY-MNN` 的行并回 `YYYY-MM`，幂等、有备份。
      const mergedPeriods = step('M 期次合并', () => mergeMPeriodStandardRows(database))
      // **期次归一（迁移 21）：按身份重算**；迁移 22：**按形状**重算（`period_key` 含发布时刻的一律重算，
      // 不吃「按名单筛、名单漏了」那个亏）。22 必须在 21 之后：21 只覆盖数组身份行，22 收剩下的码身份行。
      const periodByName = step('期次归一（按身份）', () => normalizeSourcePeriods(database))
      // 扫到就报一行：**跑过但没缺口** 与 **没跑/失败** 是两件事，日志要分得开（0 变更也是真实计数）。
      if (periodByName !== undefined && periodByName.scanned > 0) {
        report(`[macro-calendar] 期次归一：扫描 ${periodByName.scanned} 行、重算 ${periodByName.rewritten} 行、缺失 ${periodByName.unknown} 行、`
          + `撞行 ${periodByName.mergedGroups} 组、删 ${periodByName.droppedRows} 行`)
      }
      const periodByShape = step('期次归一（按形状）', () => normalizeSourcePeriodsByShape(database))
      if (periodByShape !== undefined && periodByShape.scanned > 0) {
        report(`[macro-calendar] 期次按形状归一：扫描 ${periodByShape.scanned} 行、重算 ${periodByShape.rewritten} 行、缺失 ${periodByShape.unknown} 行、`
          + `撞行 ${periodByShape.mergedGroups} 组、删 ${periodByShape.droppedRows} 行`)
      }
      // **按源给的国家名补 country_code（迁移 25）**：源一直给了名字，我们只是没做名字→码。
      // 必须先于「按 indicatorId 继承」跑——名字是源的一手事实，继承只是二手补法。
      const byName = step('观测国家按名补齐', () => fillObservationCountriesByName(database))
      if (byName !== undefined && (byName.updated > 0 || byName.unknownNames > 0)) {
        report(`[macro-calendar] 观测国家按名补齐：补 ${byName.updated} 条`
          + `、名字不在表里 ${byName.unknownNames} 条（不猜，需登记写法）`)
      }
      // **按 indicatorId 补观测的国家（迁移 24）**：同一个 id 就是同一个序列，它在别的观测里带过国家，
      // 这一条就该是那个国家——这是事实不是猜。必须先于国家码归一跑，否则补进来的三位写法当场又不规范。
      const observationCountries = step('观测国家补齐', () => backfillObservationCountries(database))
      if (observationCountries !== undefined && observationCountries.updated > 0) {
        report(`[macro-calendar] 观测国家补齐：补 ${observationCountries.updated} 条`
          + `（${observationCountries.indicatorIds} 个 indicatorId）、补不了 ${observationCountries.unresolvable} 条`)
      }
      /**
       * **源把南非记成 `SA` 的纠正**（0xrouter 作用域，2026-11-25）：源给 `SA` + `南非` 时以名为准。
       * 必须排在观测名补齐之后（名字是判据）、标准表国家码归一之前（改出来的是两位码，不用再归一）。
       */
      const sourceCountries = step('源内国家纠正', () => correctSourceRecordedCountries(database))
      if (sourceCountries !== undefined && sourceCountries.pending > 0) {
        report(`[macro-calendar] 源内国家纠正：待改 ${sourceCountries.pending} 条、观测 ${sourceCountries.observations} 行、`
          + `标准表 ${sourceCountries.events} 行、台账 ${sourceCountries.ledger} 条`
          + (sourceCountries.collisions.length > 0
            ? `、撞主键未合并 ${sourceCountries.collisions.length} 条（${sourceCountries.collisions.slice(0, 3).join('；')}）`
            : ''))
      }
      // **观测表国家码归一（迁移 26）**：UK/JPN/FRA… 这些别名与三位写法归成两位（Chief 2026-11-18）。
      // 幂等、跑前备份；`EMU` 不动。放在标准表国家归一之前：观测是上游，先把它洗干净。
      const observationAliases = step('观测国家码归一', () => normalizeObservationCountryAliases(database))
      if (observationAliases !== undefined && observationAliases.renamed > 0) {
        report(`[macro-calendar] 观测国家码归一：扫描 ${observationAliases.scanned} 行、改写 ${observationAliases.renamed} 行`)
      }
      // 国家码归一（迁移 15）：`USA` 这类历史写法并回 alpha-2，撞行合并、台账同归一，幂等、有备份。
      const normalizedCountries = step('国家码归一', () => normalizeCalendarCountryCodes(database))
      if (normalizedCountries !== undefined && (normalizedCountries.renamed > 0 || normalizedCountries.merged > 0)) {
        report(`[macro-calendar] 国家码归一：待归一 ${normalizedCountries.pending} 行、改名 `
          + `${normalizedCountries.renamed} 行、合并 ${normalizedCountries.merged} 行、台账改写 `
          + `${normalizedCountries.ledgerRewritten} 条`)
      }
      if (mergedPeriods !== undefined && (mergedPeriods.merged > 0 || mergedPeriods.renamed > 0)) {
        report(`[macro-calendar] 期次归一：合并 ${mergedPeriods.merged} 行、改名 ${mergedPeriods.renamed} 行`
          + `、台账改写 ${mergedPeriods.ledgerRewritten} 条 / 删重 ${mergedPeriods.ledgerDropped} 条`)
      }
    } catch (error) {
      report(`[macro-calendar] 官方历史回放失败（已忽略，下次启动重试）：${(error as Error)?.message ?? 'unknown'}`)
    }
    // **这两步写在上一段的 `try` 之外**（2026-11-18）：那一整段是一条 try，中间任何一步抛错
    // （实测 `mergeCrossSourceCalendarRows` 在缺 `mi_macro_calendar_migrations` 的库上会抛）
    // 都会让后面的步骤**一条都不跑**，而异常被 catch 吞掉——「写了但不会跑」就是这么来的。
    // 转正与原因重算是读者能看见结果的那两步，必须有自己的一次机会。
    try {
      /**
       * **源内身份转正**（把算得出身份的 `identity_kind='source'` 行就地改码）与**未映射原因重算**。
       *
       * 这两步原来接在 narwhal 的采集回调里，而 narwhal 观测表 2026-11-14 起停写——**那个回调
       * 永远不会触发**，所以映射补了 700 多条、转正数一直是 0，读者那边照旧显示未映射。
       * 接到启动链上：每次启动先转正、再重算，顺序不能反（转正会删掉清单里的过期条目，
       * 先重算会把「已转正」算成缺码）。
       */
      /**
       * **源内身份的稳定指标 id 补进标准表**（`series_id`）：显示名登记表按它查。
       * 放在转正之前：转正要靠 `series_id` 重算身份，这里补不上，那一步就更算不出来。
       * 判据是缺口（还有数组身份行没有 series_id 才跑），失败只记一行、不阻断启动。
       */
      try {
        const seriesIds = timed('源内身份稳定 id', () => fillStandardSeriesIds(database))
        if (seriesIds.filled > 0) {
          report(`[macro-calendar] 源内身份稳定 id：待补 ${seriesIds.pending} 行、补上 ${seriesIds.filled} 行`)
        }
      } catch (error) {
        report(`[macro-calendar] 源内身份稳定 id 补齐失败（已忽略，下次启动重试）：${(error as Error)?.message ?? 'unknown'}`)
      }
      // **PCE 旧码并回规范季调码**：映射补好之后，存量旧码行（含源内身份行）要并进
      // `US.PCE.SA.*`，否则读者在规范 PCE 行上只能看到排期，预期/前值留在另一条旧码行里。
      // 必须早于转正：转正遇主键冲突只删源内行、不含并值，会把 PCE 的预期/前值丢掉。
      const pceMerged = step('PCE 旧码并回规范码', () => mergePcePriceIndexRows(database))
      if (pceMerged !== undefined && pceMerged.scanned > 0) {
        report(`[macro-calendar] PCE 旧码并回规范码：扫描 ${pceMerged.scanned} 行、并值 ${pceMerged.merged} 行`
          + `、改名 ${pceMerged.renamed} 行、删旧码行 ${pceMerged.removedRows} 行`)
      }
      const promotion = timed('源内身份转正', () => promoteSourceIdentities(database))
      if (promotion.scanned > 0) {
        report(`[macro-calendar] 源内身份转正：扫描 ${promotion.scanned} / 转正 ${promotion.promoted}`
          + ` / 仍无身份 ${promotion.stillSource}`)
      }
      const reasons = timed('未映射原因重算', () => recomputeUnmappedReasons(database))
      if (reasons.scanned > 0) {
        report(`[macro-calendar] 未映射原因重算：扫描 ${reasons.scanned} 条、改写 ${reasons.updated} 条、`
          + `删除 ${reasons.deleted} 条、现状 ${JSON.stringify(reasons.counts)}`)
      }
    } catch (error) {
      report(`[macro-calendar] 转正/原因重算失败（已忽略，下次启动重试）：${(error as Error)?.message ?? 'unknown'}`)
    }
  } catch (error) {
    report(`[macro-calendar] 官方发布入标准表失败（已忽略）：${(error as Error)?.message ?? 'unknown'}`)
  }
  /**
   * **启动链幂等规范化**（用户 2026-11-19 批）：重算 `value_state` → 桶一 → 期次解析 → 桶二。
   *
   * 与盘点同样放在外层 `try` 之外：源不可用不该顺带把库里的存量整理也取消掉。
   * 顺序是**先清后验**（规范化在前、盘点在后），所以它必须单独一次 try：
   * 失败只记一行日志、写明原因，不阻断启动，也不能让后面的盘点跟着不跑。
   * 在真库 2908 行上实测首轮 ~340ms（脏库 3517 行）/ 第二轮 17ms，远低于 2 秒预算。
   */
  try {
    const startedAt = Date.now()
    const normalized = timed('启动规范化', () => normalizeCalendarStandardRows(input.database, { nowIso: new Date().toISOString() }))
    const elapsedMs = Date.now() - startedAt
    // **每次都打印**（用户 2026-11-19）：没有变更也要留一行，否则「没跑」和「跑了但没事可做」
    // 在 app.log 里长得一模一样。
    report(`[macro-calendar] 启动规范化：重算 ${normalized.valueStateToPresent + normalized.valueStateToMissing} 行`
      + `（转 present ${normalized.valueStateToPresent} / 转 missing ${normalized.valueStateToMissing}）、`
      + `并值 ${normalized.mergedRows} 行、解析期次 ${normalized.periodsResolved} 条、删重复 `
      + `${normalized.droppedRows} 行、仍待解 ${normalized.unresolvedPeriods} 条、耗时 ${elapsedMs}ms`
      // **改名的原值必须上日志**：只写「解析 N 条」看不出是哪种形状没被认出来，也看不出谁被改了名。
      + (normalized.renamedToUnknown > 0
        ? `；改名 unknown ${normalized.renamedToUnknown} 行（原期次 ${
          normalized.renamedFromPeriods.map((period) => JSON.stringify(period)).join('、') || '—'}`
          + `${normalized.renamedFromDistinct > normalized.renamedFromPeriods.length
            ? ` 等 ${normalized.renamedFromDistinct} 种` : ''}）`
        : '')
      // 撞车不再抛，但要看得见：它说明同一发布已经有了一条同名 unknown 行。
      + (normalized.renameCollisions > 0 ? `；改名撞车并入 ${normalized.renameCollisions} 行` : ''))
  } catch (error) {
    report(`[macro-calendar] 启动规范化失败（已忽略，不影响启动）：${(error as Error)?.message ?? 'unknown'}`)
  }
  /**
   * **重要性档的一次性回填**（Chief 2026-11-24）：`importance_grade` 是后加的列，写入端从今天起
   * 每次重写都重判，但**不在采集窗口里的未来行**不会被重写——它们会一直 `NULL`（＝未分级，
   * 日历不标档、提醒一律不推）。所以每次启动把仍是 `NULL` 的行按同一张表补一遍：
   * 只填空、不覆盖，判不出就留空。幂等：第二遍只剩「本来就没有族」的那批。
   *
   * 放在规范化之后：先让重复行合掉，再给留下来的行补档，避免给马上要删的行白写一次。
   */
  /**
   * **期权主到期的日程**（R46 §4）：日期由规则生成，**不依赖采集**——事件行永远在，
   * 数字只在快照表里（读不到时是数字位进入三态，不是这条事件消失）。
   * 每月一条、写未来 14 个月；同一身份 upsert 不新增行，失败只记一行、下次启动重试。
   * 放在档位回填之前：新写的行当次就能拿到档，不用等下一轮。
   */
  try {
    /**
     * **源优先、规则兜底**（用户 2026-11-26 拍）。源给的月度日程是上一轮采集写下来的；
     * 读不出来／还没有（采集没跑、代理不通、源没返回）都退回规则——**这条事件行永远在**。
     */
    let sourceMonths: readonly OptionsExpirySourceMonth[] = []
    let sourceBasis = 'source'
    try {
      sourceMonths = readOptionsExpiryMonthSchedule(input.database)
    } catch (error) {
      sourceBasis = 'rule'
      report(`[macro-calendar] 期权到期日程：源日程读不出来，本月全部按规则生成（${(error as Error)?.message ?? 'unknown'}）`)
    }
    const schedule = timed('期权到期日程', () => writeOptionsExpirySchedule(input.database, {
      now: (input.now ?? (() => new Date()))().toISOString(),
      source: sourceMonths
    }))
    report(`[macro-calendar] 期权到期日程：写 ${schedule.written} 条`
      + (sourceMonths.length === 0 ? '（源没有月度日程，按规则兜底）' : `（源给 ${sourceMonths.length} 个月，basis=${sourceBasis}）`)
      + (schedule.dates.length === 0 ? '' : `（${schedule.dates[0]!.day} → ${schedule.dates[schedule.dates.length - 1]!.day}）`))
    // 源与规则对不上：一条一记，两端值都在。**只报不删**——旧行的事另案（日历时序有审计要求）。
    for (const difference of schedule.differences) {
      input.log?.('warn', 'options-expiry.schedule-difference', optionsExpiryScheduleDifferenceLine(difference))
    }
  } catch (error) {
    report(`[macro-calendar] 期权到期日程写入失败（已忽略，下次启动重试）：${(error as Error)?.message ?? 'unknown'}`)
  }
  /**
   * **国际市场规则日程**（用户 2026-11 定，架构师裁形状）：四巫日、指数季度调整与年度重排、
   * 年度重构、中季调整、半日市——日期由规则算、不依赖采集。
   *
   * 与期权到期**同一处调度、同一种写法**（启动那次一次性写未来 14 个月，同一身份 upsert 不新增行）；
   * 不另起 timer。半日市那天来源已有标记（`early-close`/`closed`）就不写规则行——显示只出一次、来源优先。
   * 失败只记一行、下次启动重试：这条缺了不会让整页空，但会让读者把结构日当成普通交易日。
   */
  try {
    const structure = timed('规则日程', () => writeMarketStructureSchedule(input.database, { now: (input.now ?? (() => new Date()))().toISOString(), lookbackDays: 60 }))
    report(`[macro-calendar] 规则日程：写 ${structure.written} 条（覆盖 ${structure.ranges.length} 个区间、`
      + `${structure.overridden.length} 条来自覆盖行）`
      + (structure.skippedBySourceMarker.length === 0
        ? ''
        : `；${structure.skippedBySourceMarker.length} 条因来源当天已有标记未写（${structure.skippedBySourceMarker.map((entry) => entry.day).join('、')}）`))
  } catch (error) {
    report(`[macro-calendar] 规则日程写入失败（已忽略，下次启动重试）：${(error as Error)?.message ?? 'unknown'}`)
  }
  try {
    const grades = timed('重要性档回填', () => backfillCalendarImportanceGrades(input.database))
    report(`[macro-calendar] 重要性档回填：扫 ${grades.scanned} 行、补上 ${grades.filled} 行、`
      + `仍无族 ${grades.stillUngraded} 行（未分级）`)
  } catch (error) {
    report(`[macro-calendar] 重要性档回填失败（已忽略，下次启动重试）：${(error as Error)?.message ?? 'unknown'}`)
  }
  /**
   * **跨源冲突：采集批次这一侧也要扫**（Chief 2026-11-21）。启动链只覆盖「启动时有」的那批；
   * 两家在两次启动之间各写一行、值冲突，等下次启动之前读者已经看到两条矛盾行——采集末尾补一次。
   * 扫描只读标准表、幂等，同一份数据重扫记 0 条。
   */
  try {
    const conflicts = timed('跨源数值冲突', () => markCrossSourceConflicts(input.database))
    if (conflicts.recorded > 0 || conflicts.incomparable > 0 || conflicts.sameValueDifferentText > 0
      || conflicts.periodIncomparable > 0) {
      // **「冲突 0 条」必须能被区分**：按展示串判的、同值不同写法的、某家这一格没给的，各自计数，
      // 不能被读成「两家完全一致」。**按展示串判的那一类必须标注「未经数值校验」**——它只比了
      // 源给的原始串，没按数算过，别让读的人以为它和数值判定同一可信度。
      report(`[macro-calendar] 跨源数值冲突：记 ${conflicts.groups} 组（身份×字段）、本次新写 `
        + `${conflicts.recorded} 条；其中按展示串比较 ${conflicts.displayCompared} 组（未经数值校验）、`
        + `同值不同写法 ${conflicts.sameValueDifferentText} 组（不记冲突）、`
        + `不可比 ${conflicts.incomparable} 组（某家这一格没给）、`
        + `不可比·来源没有给统计期 ${conflicts.periodIncomparable} 组（不判冲突，与「没给值」是两件事）`)
    }
  } catch (error) {
    report(`[macro-calendar] 跨源冲突扫描失败（已忽略）：${(error as Error)?.message ?? 'unknown'}`)
  }
  /**
   * **启动零网络盘点**（用户 2026-11-19 定）：五项扫描只读，不和任何源打交道。
   *
   * **必须在上面那条 `try` 之外**：源不可用时 `syncOfficialStandardRows` 抛错会被外层 catch
   * 吞掉，写在里面就一条都不跑——而「网络不通时盘点照样给出欠账数」正是这一步的判据。
   * 单独一次 try：盘点自己失败（库被锁、表缺）也只留一行日志，不阻断启动。
   * 启动只**报告**缺口，不在这里补值——补值走后台（`scheduleHistoricalValueFill`），
   * 巡检走 `@platform/jobs` 每天一次。
   */
  try {
    const counts = timed('数据一致性盘点', () => auditCalendarIntegrity(input.database, {
      today: (input.now ?? (() => new Date()))().toISOString().slice(0, 10)
    }))
    const gaps = calendarIntegrityGaps(counts)
    report(`[macro-calendar] 数据一致性盘点：present无值 ${counts.presentWithoutActual}、`
      + `missing有值 ${counts.missingWithActual}、同期重复 ${counts.duplicateGroups}组/${counts.duplicateRows}行、`
      + `一二级过期欠账 ${counts.tierOverdueWithoutValueOrReason}、期次未解 ${counts.unresolvedPeriodRows}、`
      + `类型名当身份 ${counts.typeNameIdentities}`
      // >0 时把「为什么保留」一起打出来：不迁是决定，不是忘了。
      + (counts.typeNameIdentities > 0
        ? '（保留不迁：源侧没有稳定 id，改身份等于编一个；等源给出真实 id 再迁）' : '')
      + (gaps.length > 0 ? ` ← 有缺口：${gaps.join('、')}` : ''))
  } catch (error) {
    report(`[macro-calendar] 数据一致性盘点失败（已忽略，不影响启动）：${(error as Error)?.message ?? 'unknown'}`)
  }
  // 补值排在上面全部之后：同步、回放、状态对账都落完，欠账那批才按「这一期有没有官方观测」补。
  if (input.after !== undefined && input.readLatest !== undefined) {
    scheduleHistoricalValueFill({ database: input.database, after: input.after, readLatest: input.readLatest })
  }
}
