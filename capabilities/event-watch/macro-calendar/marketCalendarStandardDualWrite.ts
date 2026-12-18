import type { DatabaseSync } from 'node:sqlite'

import { narwhalCanonicalIdentityKey, toAlpha2Country } from './marketCalendarMetricIdentity'
import { eventCodeBySourceType } from './marketCalendarEventCodeTable'
import { nameForMetricKey } from './marketCalendarCodeNames'

/** 事件型身份的第二段：不是指标码，`evt.*` 映射还没接。 */
const EVENT_KINDS: readonly string[] = ['central-bank-activity', 'financial-event']
import { describeCalendarWriteError } from './marketCalendarWriteErrorText'
import { resolveSameSourceIdentityTarget } from './marketCalendarSameIdentityWrite'
import { duplicatePeriodVerdict } from './marketCalendarStandardDuplicateGuard'
import { calendarStandardTablePolicy, findCalendarStandardRowBySource, promoteCalendarStandardRowToCode,
  recordCalendarSourceId, recordCalendarUnmapped, upsertCalendarStandardRow,
  CalendarValueShapeError, type CalendarIdentityKind, type CalendarReleaseStatus,
  type CalendarUnmappedReason } from './marketCalendarStandardTable'
import { logSourceIdOverwriteSummary, type SourceIdOverwritePayload } from './marketCalendarSourceIdAudit'
import { planCalendarStandardValueMerge, recordCalendarStandardValueAudit } from './calendarStandardValueMerge'
import { contentUnchanged, readStoredStandardRow, touchCalendarStandardRowSeen }
  from './marketCalendarStandardRowSnapshot'

/**
 * 观测行 → 标准行的**双写**（S1：只写不读，读取路径一个字节不动）。
 *
 * 三条边界：
 * 1. 身份解析成功 → upsert 标准行（`values_json` 覆盖，首发布两列与 `first_seen_at` 冻结）；
 * 2. 解析失败 → 写 `unmapped` + `reason`（闭集），**不进日历**；
 * 3. **任何失败都不许拖停采集**：写标准表失败只记日志 + 计数，旧路径照走。
 *
 * 「写标准表失败」与「映射不上」是两件事，分开计数——前者说明代码/存储有问题，
 * 后者说明缺映射，混成一个数就没法判断该修哪边。
 */
export type DualWriteCounts = Readonly<{
  written: number
  unmapped: Readonly<Record<CalendarUnmappedReason, number>>
  failed: number
  /**
   * 同一身份、同一天被**两份不同发布**写进来的次数（源重发）。
   * 不算失败也不算丢行：值取并集（空值不覆盖有值）、两个 `source_event_id` 都留在映射表里。
   * 但**必须数出来**——今天能合，明天换个期次就可能露出来。
   */
  mergedSameDay: number
  /**
   * **无法判别的旧行**（`source_release_id` 为 NULL）：这次写入撞上了「同身份、不同排期、旧行没有判别器」，
   * 只能按老行为（新日期新行）。**必须计数、不许静默**——它是这套修法唯一的退化口。
   */
  legacyUnjudged: number
  /**
   * 这一批**第一次**写入失败的码（闭集）：没有失败就不带这个键，不写 `null`。
   * 只作上报用——**不改来源健康状态**（写入失败不是来源失败）。
   */
  firstErrorCode?: 'standard-write-failed' | 'value-shape-rejected'
  /** 第一条失败的**错误原文**（截断 200 字符、压成一行）：只有码没有原文时，五天里没人看得出是 UNIQUE。 */
  firstErrorMessage?: string
  /**
   * 库里这一行**内容没变**、因此一笔都没写的行数（2026-12-14）。
   *
   * 为什么要它：启动那次全量回填 3304 行里只有约 44 行值真的变了，其余 98.7% 是空写
   * （真库实测：连跑两轮都 `written: 3304`、`skippedExisting: 0`）。空写不但慢，
   * 还会把修订表的 `last_seen_at` 与标准行的 `observed_at` 一起推着走，让「更新于」看着一直在动。
   * 它与 `skippedExisting`（**别的来源**已经写过这一格）是两个不同的事实，分开计数。
   */
  skippedUnchanged: number
}>

/**
 * **按 measure 拆行**的写入（S1 正式路径）：一次发布里的每个 measure 各一行，身份各算各的。
 * （旧形状回放那条 `dualWriteObservationBatch` 已删除：全仓 0 个生产调用者、且没有零值判据，
 * 留着就是绕过零值规则的第二个写入入口。）
 */
export function dualWriteMeasureRows(
  database: DatabaseSync,
  input: Readonly<{ providerId: string; parserVersion: string; observedAt: string
    rows: readonly Readonly<{ countryCode: string; metricKey: string; periodKey: string
      scheduledDate: string
      /** 源没给时刻就**不写**（`time_precision = 'date'`）——绝不推算一个「惯例的 8:30」。 */
      scheduledAt?: string
      sourceEventId: string
      timePrecision?: 'minute' | 'date'
      /**
       * **数据自身的观测时刻**：来源说了这条值是什么时候看到的（官方 revision 的 `detected_at`、
       * 观测行的 `last_seen_at`）。覆盖门按它比，不按写入时刻；不传才退化成 `observedAt`。
       */
      dataObservedAt?: string
      rowKind?: 'release' | 'estimate'
      identityKind?: CalendarIdentityKind
      /** `source` 身份行要带源原文名（标准码去名表查，源内 id 查不到）。 */
      sourceLabel?: string
      /** 源的 series_id（转正时重算身份用）。 */
      seriesId?: string
      /** 源给的重要性；没有就不写（读侧显示「未分级」）。 */
      importance?: 'high' | 'medium' | 'low'
      /** 行已存在时保留来源两列（回放补值专用，见 `CalendarStandardRow.preserveProvenance`）。 */
      preserveProvenance?: boolean
      /** 源内发布 id：判别「同一发布改排期」与「同期第二次真实发布」（架构师 2026-11-21 批 (b)）。 */
      sourceReleaseId?: string
      status?: CalendarReleaseStatus
      /** 由值自己算出来：有 actual/previous/consensus 之一即 present。 */
      valueState?: 'present' | 'missing'
      /** 源适配器解析好的 numeric_json（架构师方案 §2）；写入口只校验、不解析。 */
      numericJson?: string
      previous?: string; consensus?: string; actual?: string }>[] }>,
  options?: Readonly<{ onError?: (message: string) => void }>
): DualWriteCounts {
  const reasons = emptyReasons()
  let written = 0
  let failed = 0
  let mergedSameDay = 0
  let legacyUnjudged = 0
  let firstErrorCode: 'standard-write-failed' | 'value-shape-rejected' | undefined
  let firstErrorMessage: string | undefined
  // 「真的把行上的发布 id 改掉了」的次数：**每轮汇总一行**，不逐行打（启动日志一分钟 1190 条就是逐行打出来的）。
  const sourceIdOverwrites: SourceIdOverwritePayload[] = []
  let skippedUnchanged = 0
  /**
   * **整批一个事务**（2026-12-14）。
   *
   * autocommit 下每条语句各自一次提交、各自一次 fsync：真库副本实测这一批 4617 条发布 /
   * 3304 行要 **11,189 次提交、10.5 秒**；包成一个事务后同一批 **5.8 秒**（关掉 fsync 只省 4.1 秒，
   * 说明慢的正是「每条语句一次提交」这件事，不是解析映射——dry-run 只花 159ms）。
   *
   * **失败语义不变**：单行失败仍然只记 `failed` 后继续，**不整批回滚**——单行坏不能把好行一起丢掉。
   * 行级 try/catch 已经兜住了行级失败；能穿到这里的只有非行级错误（例如库被关掉），
   * 那种情况回滚并原样抛出。
   *
   * 已经在别的事务里时（`marketCalendarOfficialHistoryReplay` 就整段包着事务调这里）不另开一层：
   * SQLite 不支持嵌套 `begin`，也不该在这里替调用方决定何时提交。
   */
  const ownsTransaction = database.isTransaction !== true
  if (ownsTransaction) database.exec('begin')
  try {
  for (const incoming of input.rows) {
    try {
      let row = incoming
      // 源内身份的行没有标准码可查：它是「源里确实有这次发布」，不是缺映射。
      const isSourceIdentity = row.identityKind === 'source'
      const isEventCode = row.metricKey.startsWith('evt.')
      // **与读侧同一把尺**（Chief 2026-11-19）：用 `nameForMetricKey`（含「族名+测度」兜底），
      // 只看显式名表会把靠族名合成名字的码误判成 `unknown-measure`——今晚 78 行就是这么被挡回去的。
      if (!isSourceIdentity && !isEventCode && nameForMetricKey(row.metricKey) === undefined) {
        reasons['unknown-measure'] += 1
        recordCalendarUnmapped(database, { providerId: input.providerId, sourceKey: row.sourceEventId,
          detectedAt: input.observedAt, rawJson: JSON.stringify({ metricKey: row.metricKey }), reason: 'unknown-measure' })
        continue
      }
      /**
       * **同一发布改了排期 → 仍是同一行**（架构师 2026-11-21 批 (b)，方案 §2.4）。
       *
       * 判别器只有源内 `release_id`：身份改成四段后，日期变了 id 就变，只按 id 找不到旧行。
       * 找到同一 `release_id` 的行 → **沿用它的 `first_scheduled_date`（冻结）**，
       * 身份按冻结的日期重算；显示用的 `scheduled_date` 照常更新成最新排期（两个日期各管一件事）。
       *
       * 旧行（`source_release_id` 为 NULL）**无法判别**：按老行为（新日期新行），并计数，
       * 不许静默——这套修法唯一的退化口就是它。
       */
      const frozen = resolveFrozenRow(database, input.providerId, row)
      if (frozen !== undefined) {
        // **复用旧行自己的 id**：这里不重算编码——本函数是 provider 无关的，重算会把 narwhal 的
        // 编码形状套到别家（下一个传 release id 的来源会写出 narwhal 形状的 id，台账当场全成孤儿）。
        row = { ...row, sourceEventId: frozen.sourceEventId }
      } else if (legacyUnjudgedBy(database, row)) {
        legacyUnjudged += 1
      }
      /**
       * **按发布 id 找行，但只认「同一条」**（Chief 2026-12-15，真缺陷）。
       *
       * 一次发布按发布组展开成多行时，兄弟行共用同一个 `sourceEventId`
       * （`siblingSourceEventId`：发布 id 对整族只有一条，例如 `US.CORE_PCE.2026-10`）。
       * 只按发布 id 找，第二只兄弟行会认到第一只身上——`targetIdentity` 被改写成它的码，
       * `stored` 读到它的内容，于是这一行被判定「与已落库那行相同」整行跳过。后果是真库里
       * **月率那一格永远没有行**（实测批 A `written=6 / skippedUnchanged=2`，缺
       * `US.CORE_PCE.SA.YOY` 与 `US.CORE_PCE.SA.MOM`），卡片四格凑不齐。
       *
       * 发布 id 说的是「同一次发布」，不是「同一行」：码或期次对不上就不是这一行的目标，
       * 按「库里还没有这一行」处理，由 upsert 建出它自己那一行。
       *
       * **一个例外照旧认**：源内身份行（`identity_kind='source'`）按构造就是「一条发布一行」，
       * 它被映射成标准码时是**原地转正**（`promoteCalendarStandardRowToCode`），不是新建一行——
       * 那种情况码本来就对不上，必须继续认它。
       */
      const bySource = findCalendarStandardRowBySource(database, {
        sourceProviderId: input.providerId, sourceEventId: row.sourceEventId
      })
      const sameRow = bySource !== undefined
        && ((bySource.metricKey === row.metricKey && bySource.periodKey === row.periodKey)
          || bySource.identityKind === 'source')
      const existing = sameRow ? bySource : undefined
      /**
       * **同一 (国家, 码, 期次) 只许一行**（用户 2026-12-09 拍板，Chief 定「先做数据正确」）。
       *
       * 源换一个 `source_event_id` 重发同一期、排期也变了时，主键（含 `first_scheduled_date`）
       * 会把它当「新的一行」插进来——真库 12-10 那三条同名行就是这么来的（10 月数据早已发布，
       * 源在 12 月又发了一遍，两条都留在日历上）。
       *
       * 两种后果分开处理：
       * - 这一期**已经发布**（有 actual）→ 判定为重复，停靠进未映射（`reason=duplicate`），不插第二行；
       * - 这一期**还没发布** → 视为同一次发布改期：把这一笔指向已有行，只更新显示日期，不新增行。
       * 事件码（`evt.*`）与源内身份不走这道闸：它们本来就不共享「期次」这个身份。
       */
      /**
       * **同一 (国家, 码, 期次) 只许一行**：判据搬去 `duplicatePeriodVerdict`（这一处只做三件事：
       * 停靠重复、把改期指向已有行、其余照写）。那里的注释解释「为什么跨来源同值也算重复」。
       */
      const verdict = existing === undefined && !isSourceIdentity && !isEventCode
        ? duplicatePeriodVerdict(database, {
            providerId: input.providerId, countryCode: toAlpha2Country(row.countryCode),
            metricKey: row.metricKey, periodKey: row.periodKey, sourceEventId: row.sourceEventId,
            scheduledDate: row.scheduledDate,
            ...(row.actual === undefined ? {} : { actual: row.actual }),
            ...(row.previous === undefined ? {} : { previous: row.previous }),
            ...(row.consensus === undefined ? {} : { consensus: row.consensus })
          })
        : Object.freeze({ kind: 'fresh' as const })
      if (verdict.kind === 'duplicate') {
        reasons.duplicate += 1
        recordCalendarUnmapped(database, {
          providerId: input.providerId, sourceKey: row.sourceEventId, detectedAt: input.observedAt,
          rawJson: JSON.stringify({
            metricKey: row.metricKey, periodKey: row.periodKey, countryCode: toAlpha2Country(row.countryCode),
            scheduledDate: row.scheduledDate, duplicateOf: verdict.duplicateOf
          }),
          reason: 'duplicate'
        })
        continue
      }
      const rescheduledTo = verdict.kind === 'reschedule' ? verdict.rescheduledTo : undefined
      // 同身份同日的**另一份发布**：先数出来再写（值取并集、两个 id 都留痕）。
      if (existing === undefined) {
        const collision = database.prepare(`select source_event_id from ${calendarStandardTablePolicy.eventsTable}
          where country_code = ? and metric_key = ? and period_key = ? and first_scheduled_date = ?
            and source_event_id <> ? limit 1`)
          .get(toAlpha2Country(row.countryCode), row.metricKey, row.periodKey, row.scheduledDate, row.sourceEventId) as
          { source_event_id: string } | undefined
        if (collision !== undefined) mergedSameDay += 1
      }
      /**
       * **空值不写、占位 0 当缺失、真 0 照写**（用户口径 2026-11-15）。
       *
       * 判据必须落在这一处：字段缺席 / 空串 → 不写（不清空已有值）；值是 0 且该来源这一行还没发布
       * （`status !== 'published'`）→ 当成占位，不写；**已发布行的 0 是合法值**（新增就业 0K、
       * 环比 0.0%），照常写入——否则真实的零增长永远显示成「未提供」。
       */
      /**
       * **旧值必须在 upsert 之前取**（用户 2026-11-20，Chief 钉死）：upsert 之后再从表里读，
       * 拿到的就是刚写进去的新值，`value_before === value_after` 恒成立，按「值变了才写」的规则
       * 一条审计都不会写，而系统看起来完全正常——最难发现的空转。
       */
      /**
       * **先认回「这一笔最后会写进哪一行」**（2026-12-09 修）：源对同一件事发中英两条时，
       * `findCalendarStandardRowBySource` 只认自己那条 `source_event_id`——另一条身份找不到行，
       * 于是「改前值」按**自己的**身份去读，读不到对方写下的数，每次都判成第一次写
       * （真库实测：98.9% 的 write 行 value_before 是 NULL，单格 1126 条审计全是 `∅ → 同一个值`）。
       * `upsertCalendarStandardRow` 本来就会用 `resolveSameSourceIdentityTarget` 认回到同一行；
       * 判定必须**按那一行**比，不能各按各的视角。
       */
      const resolved = existing === undefined
        ? resolveSameSourceIdentityTarget(database, {
          countryCode: toAlpha2Country(row.countryCode), sourceProviderId: input.providerId,
          metricKey: row.metricKey, periodKey: row.periodKey
        })
        : undefined
      const targetIdentity = {
        countryCode: toAlpha2Country(row.countryCode),
        metricKey: resolved?.metricKey ?? existing?.metricKey ?? row.metricKey,
        periodKey: resolved?.periodKey ?? existing?.periodKey ?? row.periodKey,
        firstScheduledDate: resolved?.firstScheduledDate ?? existing?.firstScheduledDate
          ?? rescheduledTo ?? row.scheduledDate
      }
      /**
       * **一次读齐「库里这一行现在长什么样」**（2026-12-14）。
       *
       * 审计用的旧值必须按**目标身份**取，不是按源内发布 id（用户 2026-11-20）：不同来源写同一格时
       * `findCalendarStandardRowBySource` 找不到（sourceEventId 不同），按 id 取会把 before 记成 null。
       * 这里原本连着读两次同一个查询（其中 `priorValues` 算了但从未被用到），一轮 3304 行就是
       * 6608 次多余查询。现在一次读回「值 + 值区状态 + 排期 + 档 + 来源两列 + 数值列 + 值来源集合」，
       * 既喂合并判定，也喂下面「内容没变就不写」——同一把尺，不各读一份。
       */
      const stored = readStoredStandardRow(database, targetIdentity)
      const existingValues = stored?.values ?? {}
      /**
       * 字段级判定**只此一处**（`calendarStandardValueMerge`）：值与 decision 同一处产出，
       * 不许「算一次值、再猜一次为什么没写」。补值那条路走的是同一个函数。
       */
      const plan = planCalendarStandardValueMerge({
        database, providerId: input.providerId, sourceEventId: row.sourceEventId,
        parserVersion: input.parserVersion, observedAt: input.observedAt,
        identity: targetIdentity,
        incoming: { actual: row.actual, previous: row.previous, consensus: row.consensus },
        existingValues,
        ...(row.status === undefined ? {} : { status: row.status }),
        ...(options?.onError === undefined ? {} : { onError: options.onError })
      })
      const writable = plan.values
      /**
       * **内容没变就不写**（2026-12-14，Chief 定）。
       *
       * 判据是「把这一笔写下去，库里这一行会不会有任何**内容**变化」。不变就整行跳过：不 upsert、
       * 不写台账、不补审计——真库实测这一批 3304 行里只有约 44 行值真的变了，其余都是空写。
       *
       * 判据必须**保守**：任何一条说不准（读不出来、JSON 解不开、身份要动、来源要换）都退回写入。
       * 「多写一次」只是慢，「少写一次」是丢数据，两者代价不对称。
       *
       * `observed_at` 是唯一例外：它是**写入时刻**，跳过时另用一条 UPDATE 推它（见下面的
       * `touchCalendarStandardRowSeen`）——新鲜度判定只读 `max(observed_at)`（用户 2026-11-16 定死），
       * 不推就等于把「刚确认过的日历」判成过期。`parser_version` 同理，只随真正写入前进。
       */
      const unchanged = stored !== undefined && frozen === undefined && rescheduledTo === undefined
        && !(existing !== undefined && existing.identityKind === 'source' && row.identityKind !== 'source')
        && existing?.metricKey === targetIdentity.metricKey
        && existing?.periodKey === targetIdentity.periodKey
        && contentUnchanged({
          stored, row, plan,
          providerId: input.providerId,
          parserVersion: input.parserVersion,
          identity: targetIdentity,
          timePrecision: row.timePrecision ?? (row.scheduledAt === undefined || row.scheduledAt.endsWith('T00:00:00.000Z') ? 'date' : 'minute'),
          // 写入口的兜底同一个：没给数据时刻就按本次观察时刻算（`upsertCalendarStandardRow` 里那一行）。
          dataObservedAt: row.dataObservedAt ?? input.observedAt
        })
      if (unchanged) {
        touchCalendarStandardRowSeen(database, targetIdentity, input.observedAt)
        skippedUnchanged += 1
        continue
      }
      // **原地转正**：原来用源内 id 撑着的那一行，现在有标准码了 → 改这一行的码，不新增行。
      //
      // 但**只在能证明这一改不会撞身份时**才做（真库 11-24 起每天 222 次写库失败的根因）：
      // - 目标身份已经有行（不管哪种身份）→ 那一行就是这场发布的正身，交给下面的 upsert 合并；
      // - 同一个源内 id 撑着好几行（历史残留的重复）→ 盲 UPDATE 会把这几个一起推到同一身份。
      // 两种都**不转正、也不抛**；只剩源身份的那几条**不就地删**（要删是独立一笔，带审计与对账）。
      if (existing !== undefined && existing.identityKind === 'source' && row.identityKind !== 'source'
        && existing.metricKey !== row.metricKey) {
        const promotion = database.prepare(`select
            (select count(*) from ${calendarStandardTablePolicy.eventsTable}
              where source_provider_id = ? and source_event_id = ? and identity_kind = 'source') as source_rows,
            (select count(*) from ${calendarStandardTablePolicy.eventsTable}
              where country_code = ? and metric_key = ? and period_key = ? and first_scheduled_date = ?) as identity_rows`)
          // 国家码按**库里存的那个**比：老行还有 `USA` 写法，用归一后的 `US` 会漏（副本实测就漏 1 行）。
          .get(input.providerId, row.sourceEventId, existing.countryCode, row.metricKey,
            row.periodKey, existing.firstScheduledDate) as { source_rows: number; identity_rows: number }
        if (promotion.source_rows === 1 && promotion.identity_rows === 0) {
          promoteCalendarStandardRowToCode(database, { sourceProviderId: input.providerId,
            sourceEventId: row.sourceEventId, metricKey: row.metricKey })
        }
      }
      const placed = upsertCalendarStandardRow(database, {
        countryCode: row.countryCode, metricKey: row.metricKey, periodKey: row.periodKey,
        scheduledDate: row.scheduledDate,
        ...(row.scheduledAt === undefined ? {} : { scheduledAt: row.scheduledAt }),
        ...(frozen === undefined && existing === undefined && rescheduledTo === undefined
          ? {}
          : { firstScheduledDate: frozen?.firstScheduledDate ?? existing?.firstScheduledDate ?? rescheduledTo! }),
        ...(row.sourceReleaseId === undefined ? {} : { sourceReleaseId: row.sourceReleaseId }),
        timePrecision: row.timePrecision ?? (row.scheduledAt === undefined || row.scheduledAt.endsWith('T00:00:00.000Z') ? 'date' : 'minute'),
        ...(row.rowKind === undefined ? {} : { rowKind: row.rowKind }),
        ...(row.status === undefined ? {} : { status: row.status }),
        ...(row.identityKind === undefined ? {} : { identityKind: row.identityKind }),
        ...(row.sourceLabel === undefined ? {} : { sourceLabel: row.sourceLabel }),
        ...(row.seriesId === undefined ? {} : { seriesId: row.seriesId }),
        ...(row.numericJson === undefined ? {} : { numericJson: row.numericJson }),
        ...(row.importance === undefined ? {} : { importance: row.importance }),
        ...(row.preserveProvenance === undefined ? {} : { preserveProvenance: row.preserveProvenance }),
        /**
         * **只有拿到这一期的实际值才算「有值」**（用户 2026-11-19 定，Chief 复核）：
         * 只有 `previous` 或 `consensus` 一律 `missing`。
         *
         * 旧定义是「三者有一个就算 present」，于是某期只有前值时读者看到的是「有值」，而界面上根本没数——
         * 全库 496 行（占 present 的 19%）就是这么来的。**空串与 null 也算没值**（比缺失更糟：
         * 看起来像「有值但是空的」）。
         */
        valueState: plan.valueState,
        valuesJson: JSON.stringify({
          ...(writable.consensus === undefined ? {} : { consensus: writable.consensus }),
          ...(writable.previous === undefined ? {} : { previous: writable.previous }),
          ...(writable.actual === undefined ? {} : { actual: writable.actual })
        }),
        sourceProviderId: input.providerId, sourceEventId: row.sourceEventId,
        parserVersion: input.parserVersion, observedAt: input.observedAt, firstSeenAt: input.observedAt,
        ...(row.dataObservedAt === undefined ? {} : { dataObservedAt: row.dataObservedAt }),
        ...(row.actual === undefined ? {} : { firstPublishedActual: row.actual }),
        ...(row.previous === undefined ? {} : { firstPublishedPrevious: row.previous })
      })
      // 记下「这次发布落到了哪一行」：同一行被源重发时前一个 id 会被覆盖，
      // 但溯源清单要能查到每一次发布。**身份取 upsert 真正写进去的那一组**：中英两条会被认回到
      // 同一行（迁移 18），写这一笔带来的 id 会让台账指向一个不存在的身份。
      if (placed.sourceIdOverwrite !== undefined) sourceIdOverwrites.push(placed.sourceIdOverwrite)
      // 来源审计：与补值同一条实现（`recordCalendarStandardValueAudit`），落库身份用转正后的那一组。
      recordCalendarStandardValueAudit({
        database, providerId: input.providerId, sourceEventId: row.sourceEventId,
        parserVersion: input.parserVersion, observedAt: input.observedAt,
        identity: { countryCode: toAlpha2Country(row.countryCode), metricKey: placed.metricKey,
          periodKey: row.periodKey, firstScheduledDate: placed.firstScheduledDate },
        incoming: { actual: row.actual, previous: row.previous, consensus: row.consensus },
        plan,
        ...(options?.onError === undefined ? {} : { onError: options.onError })
      })
      recordCalendarSourceId(database, { providerId: input.providerId, sourceEventId: row.sourceEventId,
        countryCode: placed.countryCode, metricKey: placed.metricKey, periodKey: placed.periodKey,
        firstScheduledDate: placed.firstScheduledDate, observedAt: input.observedAt })
      written += 1
    } catch (error) {
      failed += 1
      // 第一个失败码就是上报的那个：行不合格与库写不进去要分开（架构师 2026-11-19）。
      if (firstErrorCode === undefined) {
        firstErrorCode = error instanceof CalendarValueShapeError ? 'value-shape-rejected' : 'standard-write-failed'
        firstErrorMessage = describeCalendarWriteError(error)
      }
      options?.onError?.((error as Error)?.message ?? 'unknown')
    }
  }
  } catch (error) {
    if (ownsTransaction) {
      try { database.exec('rollback') } catch { /* 保留原始错误 */ }
    }
    throw error
  }
  if (ownsTransaction) {
    try {
      database.exec('commit')
    } catch (error) {
      try { database.exec('rollback') } catch { /* 保留原始错误 */ }
      // 整批没提交成功＝这一批一行都没进库。不抛（会打断采集回调、把「写库失败」变成「采集失败」），
      // 但必须看得见：记成这一批全部失败，调用方照常上报。
      failed += written
      written = 0
      firstErrorCode ??= 'standard-write-failed'
      firstErrorMessage ??= describeCalendarWriteError(error)
    }
  }
  logSourceIdOverwriteSummary(sourceIdOverwrites)
  // 无法判别的旧行：一轮一行，不静默（它是「改排期冻结」唯一的退化口）。
  if (legacyUnjudged > 0) {
    console.warn(`[macro-calendar] 旧行无判别器 ${legacyUnjudged} 笔：同身份不同排期但 source_release_id 为 NULL，按老行为新建行`)
  }
  return { written, unmapped: reasons, failed, mergedSameDay, legacyUnjudged,
    skippedUnchanged,
    ...(firstErrorCode === undefined ? {} : { firstErrorCode }),
    ...(firstErrorMessage === undefined ? {} : { firstErrorMessage }) }
}

const emptyReasons = (): Record<CalendarUnmappedReason, number> =>
  ({ 'unknown-measure': 0, 'unknown-event-type': 0, 'bad-period': 0, 'bad-identity': 0, duplicate: 0,
    'unknown-release-group': 0, 'ambiguous-same-day': 0, 'no-values': 0, 'missing-country': 0, 'no-code': 0, 'no-standard-row': 0, 'period-unresolved': 0 })

/**
 * 同一发布已有一行时返回**它自己的 `source_event_id` 与冻结的 `first_scheduled_date`**
 * （架构师 2026-11-21 批 (b)）。
 *
 * 判别器只有源内 `release_id`：身份含排期日，日期一变 id 就变，只按 id 找不到旧行。
 * 查询条件带上 `(provider, release_id, metric_key, period_key)`：**多 measure 的发布里
 * 每个指标位各有一行，只按 release_id 取 `limit 1` 是碰巧对**——带上 `metric_key` 才是确定行为。
 *
 * 返回旧行的 id 而不是重算编码：本函数 provider 无关，重算会把某一家的编码形状套给别家。
 * 找不到 → `undefined`，调用方按老行为（新日期新行）。
 */
function resolveFrozenRow(
  database: DatabaseSync,
  providerId: string,
  row: Readonly<{ sourceReleaseId?: string; identityKind?: string; metricKey: string; periodKey: string }>
): Readonly<{ sourceEventId: string; firstScheduledDate: string }> | undefined {
  if (row.sourceReleaseId === undefined || row.identityKind === 'source' || row.metricKey.startsWith('evt.')) return undefined
  const prior = database.prepare(`select source_event_id, first_scheduled_date
    from ${calendarStandardTablePolicy.eventsTable}
    where source_provider_id = ? and source_release_id = ? and metric_key = ? and period_key = ? limit 1`)
    .get(providerId, row.sourceReleaseId, row.metricKey, row.periodKey) as
    { source_event_id: string; first_scheduled_date: string } | undefined
  return prior === undefined ? undefined : {
    sourceEventId: String(prior.source_event_id), firstScheduledDate: String(prior.first_scheduled_date)
  }
}

/**
 * 这一笔是不是「撞上了没有判别器的旧行」：同身份（国家+码+期）已有行、`source_release_id` 为 NULL、
 * 且排期与本次不同。是 → 只能按老行为新建行，**计数上报**（这套修法唯一的退化口）。
 */
function legacyUnjudgedBy(
  database: DatabaseSync,
  row: Readonly<{ countryCode: string; metricKey: string; periodKey: string; scheduledDate: string
    sourceReleaseId?: string; identityKind?: string }>
): boolean {
  if (row.sourceReleaseId === undefined || row.identityKind === 'source' || row.metricKey.startsWith('evt.')) return false
  const legacy = database.prepare(`select 1 from ${calendarStandardTablePolicy.eventsTable}
    where source_provider_id is not null and country_code = ? and metric_key = ? and period_key = ?
      and source_release_id is null and first_scheduled_date <> ? limit 1`)
    .get(toAlpha2Country(row.countryCode), row.metricKey, row.periodKey, row.scheduledDate)
  return legacy !== undefined
}
