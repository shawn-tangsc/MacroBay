import type { DatabaseSync } from 'node:sqlite'

import type { createNarwhalCalendarAssembly } from './narwhal-calendar/narwhalCalendarAssembly'
import { calendarStandardConservation } from './marketCalendarStandardConservation'
import { dualWriteMeasureRows } from './marketCalendarStandardDualWrite'
import { readFredObservationForPeriod, readFredSeriesByPeriod } from './fredIndicatorYoY'
import { calendarNumericJsonFor } from './marketCalendarNumericParse'
import { calendarNumericUnitHintForMetricKey } from './marketCalendarNumericUnits'
import { ensureCalendarStandardTables } from './marketCalendarStandardTable'
import { recordCalendarUnmapped } from './marketCalendarStandardRowLookups'
import { promoteSourceIdentities } from './marketCalendarSourcePromotion'
import { recomputeUnmappedReasons } from './marketCalendarUnmappedReasonBackfill'
import type { JobRuntime } from '@platform/jobs'
import { deferUntilAfterFirstFrame, startupDeferralPolicy } from '@platform/desktop/window/startupDeferral'
import { waitForRendererFirstFrame } from '@platform/desktop/window/rendererFirstFrame'
import { waitForRendererFirstRead } from '@platform/desktop/window/rendererFirstRead'

import type { MacroCalendarProviderProfileStore } from './macroCalendarProviderProfileStore'
import { scheduleLandedReleaseAlignment, syncOfficialStandardRowsAtStartup } from './calendarStartupMigration'
import { requeueWebBackfillAbsences } from './marketCalendarWebBackfillAbsence'
import { createLandedReleaseSyncJob, landedReleaseSyncJobPolicy } from './landedReleaseSyncJob'

/**
 * 日历标准行的两条接线：启动时同步官方发布、采集时写标准行。
 *
 * 从 `bootstrap.ts` 原样搬出（2026-11-18，体积门禁：bootstrap 只许变小）：
 * - **顺序契约不变**：先转正存量身份，再重算未映射原因——转正会删掉清单里的过期条目，
 *   先重算会把「已转正」算成缺码；
 * - **日志不变**：每一步仍是 `console.warn` 的原文；
 * - **失败行为不变**：标准行写入整段吞错并留一行「接线异常（已忽略）」，不阻断采集与启动。
 *
 * `startCalendarStandardRows` 只负责把惰性的 `readLatest` 闭包建在这里，启动同步与历史
 * 补值的吞错语义仍归 `wiring/calendarStandardRows.ts`。
 */
export type NarwhalStandardRowsAppend = NonNullable<
  Parameters<typeof createNarwhalCalendarAssembly>[0]['appendStandardRows']
>

/** 采集时的标准行写入：同一份 `appendStandardRows` 回调，行为逐字未改。 */
export function createNarwhalStandardRowsWriter(
  input: Readonly<{ database: () => DatabaseSync }>
): NarwhalStandardRowsAppend {
  return (rows, unmapped, sourceTotals) => {
    try {
      // 与搬家前一致：每次回调都现取当前库句柄，而不是在装配时固化。
      const database = input.database()
      ensureCalendarStandardTables(database)
      const observedAt = new Date().toISOString()
      // **启动/采集前先转正存量**：补映射之前写进去的 `source` 行，现在算得出身份的就地改码。
      // 只报三个数、不上界面；dryRun 的入口给补完映射后先看数用。
      const promotion = promoteSourceIdentities(database)
      if (promotion.scanned > 0) {
        console.warn(`[macro-calendar] 源内身份转正：扫描 ${promotion.scanned} / 转正 ${promotion.promoted} / 仍无身份 ${promotion.stillSource}`)
      }
      // **原因也要自己保持正确**（2026-11-18 用户定）：`missing-country` 是写入那一刻的原因，
      // 国家后来补上、码后来建出来，那一行却还挂着旧原因，盘点读到的永远是假数。转正之后再重算，
      // 顺序不能反：转正会删掉清单里的过期条目，先重算会把「已转正」算成缺码。幂等，跑前备份。
      const reasons = recomputeUnmappedReasons(database)
      if (reasons.deleted > 0 || reasons.updated > 0) {
        const detail = Object.entries(reasons.counts).map(([reason, count]) => `${reason} ${count}`).join(' / ')
        console.warn(`[macro-calendar] 未映射原因重算：扫描 ${reasons.scanned} / 删过期 ${reasons.deleted} / 改判 ${reasons.updated}（${detail}）`)
      }
      for (const item of unmapped) {
        // `reason` **原样落库**：这里曾用三段白名单映射，任何新原因都会被悄悄改写成
        // `unknown-event-type`（`no-values` 就会以「未知事件类型」的样子出现，指向错误的修法）。
        recordCalendarUnmapped(database, { providerId: 'narwhal', sourceKey: item.sourceKey,
          detectedAt: observedAt, rawJson: JSON.stringify({ name: item.name, measureKeys: item.measureKeys ?? [] }),
          reason: item.reason })
      }
      /**
       * **N1：narwhal 适配器在这里解析数值**（架构师方案 §2/§6）：解析只发生在源适配器，
       * 写入口 `dualWriteMeasureRows`/`upsertCalendarStandardRow` 只校验形状、不解析展示串。
       * `unparsed` 是本轮计数（我们的问题），与「源没给值」分开。
       */
      let numericUnparsed = 0
      const rowsWithNumeric = rows.map((row) => {
        // 单位按该码的量纲补（同一张闭集表，N2）：Narwhal 给的展示串常常没有百分号。
        const hint = calendarNumericUnitHintForMetricKey(row.metricKey)
        const numeric = calendarNumericJsonFor({
          actual: row.actual, previous: row.previous, consensus: row.consensus
        }, hint === undefined ? undefined : { unit: hint })
        // 按**值**计（一行三个值分别计）：半截行也看得见。
        numericUnparsed += numeric.unparsedFields
        return { ...row, numericJson: numeric.json }
      })
      const counts = dualWriteMeasureRows(database, {
        providerId: 'narwhal', parserVersion: 'narwhal-calendar-mc1-v3', observedAt, rows: rowsWithNumeric
      }, { onError: (message) => console.warn(`[macro-calendar] 标准表写入失败：${message}`) })
      // 算式只有一份实现（`calendarStandardConservation`，带能跑红的用例）：写在这里的
      // 闭包里没人能测，而它已经错过两版（恒平、恒红）。
      const conservation = calendarStandardConservation({ sourceTotals, rows, unmapped, failed: counts.failed })
      const { releaseDiff, measureDiff } = conservation
      // 「旧行无法判别」进本轮同一行汇总：只写进返回值的话，问「这轮撞了几笔旧行」还得翻日志。
      console.warn(`[macro-calendar] 标准行一批：发布层 输入 ${sourceTotals.releases} = 认领 ${conservation.creditedReleases}（落表∪未映射，按 id 去重）+ 失败 ${counts.failed}（差 ${releaseDiff}）；测度层 输入 ${sourceTotals.measures} = 指标行 ${conservation.landedMeasures} + 未映射 measure ${conservation.unmappedMeasures} + 事件型随行 ${conservation.excludedMeasures}（差 ${measureDiff}）；旧行无法判别 ${counts.legacyUnjudged} 笔；数值解析不出 ${numericUnparsed} 条`)
      if (releaseDiff !== 0) console.warn(`[macro-calendar] 发布层守恒式不成立：${releaseDiff} 条既没落表也没记未映射`)
      if (measureDiff !== 0) console.warn(`[macro-calendar] 测度层守恒式不成立：${measureDiff} 个 measure 没对上`)
      if (counts.failed > 0) console.warn(`[macro-calendar] 标准行写入失败 ${counts.failed} 条（已计入守恒式）`)
      // 三种「没有值」必须分开数：源标了已发布却没值（真缺口）、还没到发布日（排期先行）、
      // 以及**按源内身份显示**的行。混成一个数就会报出一个假缺口——今天已经数错过两次。
      const publishedNoValue = rows.filter((row) => row.status === 'published' && row.fromMeasure !== true).length
      const scheduledAhead = rows.filter((row) => row.status === 'scheduled' && row.fromMeasure !== true).length
      const sourceIdentityRows = rows.filter((row) => row.identityKind === 'source').length
      console.warn(`[macro-calendar] 身份：标准码 ${rows.length - sourceIdentityRows} 行 / 源内 ${sourceIdentityRows} 行（源内不参与跨源合并）；无值：已发布 ${publishedNoValue} 行 / 排期 ${scheduledAhead} 行；工作清单 ${unmapped.length} 条`)
    } catch (error) {
      console.warn(`[macro-calendar] 标准行接线异常（已忽略）：${(error as Error)?.message ?? 'unknown'}`)
    }
  }
}

/**
 * 启动同步官方发布 + 一次性历史补值。
 *
 * `readLatest` 是惰性闭包：真正取值发生在 `after`（模块启动完成信号）兑现之后，那时 FRED
 * fetcher 已建好。两件事都不是微任务，理由见 `calendarStandardRows.ts` 顶部。
 */
/**
 * 等首帧的上界（**本处专用**，不改平台那份 20 秒）：2026-12-13 本机实测
 * `window-created → renderer-loaded` 23.42 s，而 20 s 上界会在首帧之前就放行——启动迁移于是
 * 20.26 s 起跑、同步 1.86 s，正挡在 renderer-loaded 前面。上界抬到 30 s 留足余量，
 * 同时保留上界本身（渲染失败也必须继续启动）。
 *
 * 为什么不改成「等 renderer-loaded 信号」：那个打点在 `platform/desktop/main/window/mainWindow.ts`
 * 里只是观测（`markBoot`），既没有等待口也只有主进程内部能触发；把它变成可等待信号是平台改动，
 * 超出「只动这一个文件」的边界。
 */
export const calendarStartupFirstFrameTimeoutMs = 30_000

/**
 * 等看板首轮读落定的上界（2026-12-25）：首帧之后看板挂载在实测 ~2.1s，首读落定紧跟其后；
 * 10 秒既覆盖慢机器，也不把迁移无限挂着——看板没开（打点不来）时到点照跑。
 */
export const calendarStartupFirstReadTimeoutMs = 10_000

export function startCalendarStandardRows(input: Readonly<{
  database: DatabaseSync
  /** 分析库连接：发布分析的待跑表住那里，写入口只接收注入（见 `landedReleaseSyncJob`）。 */
  analysisDatabase: DatabaseSync
  listEffectiveMonthAsOf: Parameters<typeof syncOfficialStandardRowsAtStartup>[0]['listEffectiveMonthAsOf']
  after: Promise<unknown>
  readFredObservationForPeriod: typeof readFredObservationForPeriod
  /** 惰性：`fredObservations` 在 `after` 兑现前的启动段里还没建好，取值必须推迟到 `readLatest` 里。 */
  fredObservations: () => Parameters<typeof readFredObservationForPeriod>[2]
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
  /** 写入层：成功/失败都记一笔。 */
  writeLayer?: Parameters<typeof syncOfficialStandardRowsAtStartup>[0]['writeLayer']
  /** 落地后那条一次性同步要用它：只入队、不起周期（架构师 2026-11-25）。 */
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'enqueueDefinition'>
  /** 一次性同步运行前重查开关：读者关掉了这条源就不花这次请求。 */
  profiles: Pick<MacroCalendarProviderProfileStore, 'list'>
  /**
   * 启动期「补种 + 值修订盘点」（后端自己的能力）：挪到首帧之后连同迁移一起跑。
   * 值修订表 `count(*)` 在真库 174 万行上实测 9.6 秒（2026-12-04）。
   */
  reportStartupInventory?: () => void
  /** 用例注入假首帧；生产默认等真实首帧（**30 秒**上界，见 `calendarStartupFirstFrameTimeoutMs`）。 */
  waitForFirstFrame?: () => Promise<'reached' | 'timeout'>
  /** 用例注入首屏读信号；生产默认等渲染层第一张卡的首轮读落定（上界 `calendarStartupFirstReadTimeoutMs`）。 */
  waitForFirstRead?: () => Promise<'reached' | 'timeout'>
}>): () => Promise<void> {
  /**
   * **首帧 → 首屏读落定 → 再等延迟**（2026-12-25）。
   *
   * 首帧只说明界面画出来了：2026-12-24 21:05 实测首帧 34.601、看板挂载 36.722，而「首帧 + 2 秒」
   * 的迁移在 37.773 起跑、同步 1037ms，主进程侧首个 ust-rates 读直到 44.762 才进来。首读落定
   * （`read-settle`）才是「读者等着的那一读已经有人应答」；等到它之后仍保留原 2 秒延迟给其余
   * 卡片首读收尾。读信号超时只记一行、照常放行：看板没开时不许把迁移永远挂着。
   */
  const waitForFirstScreenRead = async (): Promise<'reached' | 'timeout'> => {
    const frame = await (input.waitForFirstFrame
      ?? (() => waitForRendererFirstFrame({ timeoutMs: calendarStartupFirstFrameTimeoutMs })))()
    if (frame !== 'reached') return frame
    const startedAt = Date.now()
    const read = await (input.waitForFirstRead
      ?? (() => waitForRendererFirstRead({ timeoutMs: calendarStartupFirstReadTimeoutMs })))()
    input.log?.('info', 'macro-calendar.startup-first-read', { outcome: read, waitedMs: Date.now() - startedAt })
    return 'reached'
  }
  /**
   * 启动迁移（写标准行 + 对账 + 回放 + 规范化 + 盘点 + 历史补值调度）。
   *
   * **顺序契约不变**：整段原样一起搬，内部那几条先后（历史回放早于启动规范化）没有动；
   * 只是把「什么时候开始」从「启动链上」改成「首帧之后 2 秒」。一条都不少跑。
   */
  const runStartupMigrations = (): void => {
    const startedAt = Date.now()
    syncOfficialStandardRowsAtStartup({
      database: input.database,
      listEffectiveMonthAsOf: input.listEffectiveMonthAsOf,
      after: input.after,
      readLatest: (metricKey, periodKey) =>
        input.readFredObservationForPeriod(metricKey, periodKey, input.fredObservations()),
      ...(input.log === undefined ? {} : { log: input.log }),
      ...(input.writeLayer === undefined ? {} : { writeLayer: input.writeLayer })
    })
    /**
     * **存量治愈**（2026-12-10）：把「没手段」写成 `unavailable` 的那些队列行重开成 `pending`，
     * 否则 `searchWeb` 修好后它们也不会再被派。幂等：第二次跑改 0 行；次数用满的行一条不动。
     */
    try {
      const requeued = requeueWebBackfillAbsences(input.database, { nowMs: Date.now() })
      if (requeued.backfill > 0 || requeued.metadata > 0) {
        input.log?.('info', 'macro-calendar.web-backfill-absence-requeued',
          { backfill: requeued.backfill, metadata: requeued.metadata })
      }
    } catch (error) {
      input.log?.('warn', 'macro-calendar.web-backfill-absence-requeue-failed',
        { message: error instanceof Error ? error.message : 'unknown' })
    }
    input.log?.('info', 'macro-calendar.startup-migrations-ran', { durationMs: Date.now() - startedAt })
    // 启动**不**扫全表回刷（架构师 2026-11-25）；但对「最近一次落地那一族」对齐一次——
    // 上一场发布留下的修订不然要等到下一场（Chief 2026-11-25 批准，边界见那个函数）。
    void scheduleLandedReleaseAlignment({
      database: input.database,
      after: input.after,
      readSeries: (metricKey) => readFredSeriesByPeriod(metricKey, input.fredObservations()),
      providerId: landedReleaseSyncJobPolicy.providerId
    })
  }
  deferUntilAfterFirstFrame({
    waitForFirstFrame: waitForFirstScreenRead,
    task: runStartupMigrations,
    onOutcome: (outcome, waitedMs) => {
      input.log?.('info', 'macro-calendar.startup-migrations-deferred', {
        outcome, waitedMs, delayMs: startupDeferralPolicy.delayMs
      })
    },
    onError: (error) => {
      input.log?.('warn', 'macro-calendar.startup-migrations-failed', {
        message: error instanceof Error ? error.message : String(error)
      })
    }
  })
  /**
   * **盘点单独一拍**（2026-12-18）：整表 `count(*)`（真库 178 万行）与迁移链同拍时，主线程是一次
   * 长时间块；它只是一句账，不需要紧挨着迁移跑完。拆成自己的 deferral 后，即使它慢，也不放大
   * 「迁移那一段」的停顿，两段各自有 `durationMs`（盘点那一行由后端自己记）。
   */
  deferUntilAfterFirstFrame({
    waitForFirstFrame: waitForFirstScreenRead,
    task: () => { input.reportStartupInventory?.() },
    onOutcome: (outcome, waitedMs) => {
      input.log?.('info', 'macro-calendar.startup-inventory-deferred', {
        outcome, waitedMs, delayMs: startupDeferralPolicy.delayMs
      })
    }
  })
  const landedSync = createLandedReleaseSyncJob({
    jobRuntime: input.jobRuntime,
    database: () => input.database,
    analysisDatabase: () => input.analysisDatabase,
    listEffectiveMonthAsOf: input.listEffectiveMonthAsOf,
    readSeries: (metricKey) => readFredSeriesByPeriod(metricKey, input.fredObservations()),
    readEnabled: async () => (await input.profiles.list())
      .some((profile) => profile.providerId === landedReleaseSyncJobPolicy.providerId && profile.enabled === true),
    ...(input.log === undefined ? {} : { log: input.log })
  })
  // 采集 handler 只入队：同步的耗时与失败不拖住采集结果（见 `landedReleaseSyncJob` 顶部）。
  return landedSync.enqueueNow
}
