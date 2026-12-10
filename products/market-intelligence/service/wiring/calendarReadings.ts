import type { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'

import type { JobRuntime } from '@platform/jobs'
import type { NotificationSubmitRequest } from '@platform/notifications'

import { marketCalendarPublicPolicy } from '../../contracts/macro/marketCalendarQueryContracts'
import { eventTypeNameByCode, nameByMetricKey, nameForMetricKey, registeredSourceIdentityName }
  from '../intelligence/macro-calendar/marketCalendarCodeNames'
import { isDecisionEventMetricKey } from '../intelligence/macro-calendar/marketCalendarTierVisibility'
import { createStandardMonthPageReader } from '../intelligence/macro-calendar/marketCalendarStandardMonthPage'
import type { WorkLogWritePoints } from '../intelligence/store/workLogWritePoints'
import { calendarValueKey } from '../intelligence/macro-calendar/macroCalendarManualValues'
import { webBackfillAlternates } from '../intelligence/macro-calendar/marketCalendarWebBackfill'
import { officialSourceOverrideFor } from './calendarOfficialSourceOverrides'
import { getPlatformFetch } from '@platform/network/platformFetch'

import { registerNarwhalHolidaysJob } from '../intelligence/macro-calendar/narwhal-holidays/narwhalHolidaysRuntime'
import { narwhalCalendarCredentialRef } from '../intelligence/macro-calendar/narwhal-calendar/narwhalCalendarAssembly'
import { loadUsEquityTradingDayClosures } from '../intelligence/macro-calendar/narwhal-holidays/calendarDayNotesStore'
import { createOptionExpiryDayListReader } from '../intelligence/macro-calendar/calendarOptionExpiryDayList'
import { narwhalHolidaysPolicy } from '../intelligence/macro-calendar/narwhal-holidays/narwhalHolidaysPolicy'
import { createCalendarMonthLevelProviders, type CalendarMonthLevelProviders } from '../intelligence/macro-calendar/macroCalendarMonthLevelProviders'
import { optionsExpirySnapshotPolicy } from '../intelligence/macro-calendar/options-expiry/optionsExpiryAggregator'
import { readCalendarFreshnessFromJobRuns, readStandardTableLastWrittenAt } from '../intelligence/macro-calendar/marketCalendarFreshnessFromJobs'
import { zeroXRouterCalendarSchedulerFeeds, zeroXRouterCalendarSchedulerPolicy }
  from '../intelligence/macro-calendar/0xrouter-calendar/zeroXRouterCalendarScheduler'
import { createMarketCalendarBriefingRefresh } from '../intelligence/macro-calendar/macroCalendarBriefingCatchUp'
import { createCalendarInterpretationGenerator } from '../intelligence/macro-calendar/interpretation/calendarEventInterpretationGenerator'
import { createMacroCalendarInterpretationService, type MacroCalendarInterpretationService }
  from '../intelligence/macro-calendar/macroCalendarEventInterpretationService'
import { registerCalendarEventInterpretationBackfill } from '../intelligence/macro-calendar/interpretation/calendarEventInterpretationBackfillJob'
import { createDayTypeSourceReader, registerCalendarEventReminder } from '../intelligence/macro-calendar/registerCalendarEventReminder'
import { createCalendarPushUpcomingService } from '../intelligence/macro-calendar/calendarPushUpcomingService'
import { calendarBroadcastReadout, createCalendarBroadcastLog, type CalendarBroadcastReadout } from '../intelligence/macro-calendar/calendarBroadcastLog'
import { registerCalendarIntegrityJob } from '../intelligence/macro-calendar/marketCalendarIntegrityJob'
import { latestCurrentWriteFailure, type CalendarStandardWriteLayer }
  from '../intelligence/macro-calendar/calendarStandardWriteLayer'

import type { CalendarReminderSettingsStore } from '../intelligence/macro-calendar/calendarEventReminderSettingsStore'

import type { IntelligenceModule } from '../intelligence/intelligenceModule'
import { createReleaseValueLookupFromHooks } from '../intelligence/release-lookup/releaseValueLookupPort'
import { wireWebMetadataAnalyst } from './calendarWebMetadata'
import type { CalendarReleaseValueLookup } from '../intelligence/release-lookup/calendarReleaseValueLookup'
import { getModulePlatformHooks } from '../intelligence/intelligenceModuleEnvironment'

/**
 * 到期页那份「源状态」只由两件事构成：**开关**，以及**链有没有抓到**（`fetchFailureCode`）。
 *
 * 偏斜卡的失败码不进来：那一侧还包括「链抓到了、25Δ 括号没凑出来」，而这一轮到期规模
 * 已经写进表了——把它当采集失败，读者看到的是「暂时读不到」，而表里明明有数。
 * 导出成具名函数是为了让用例直接判它，而不是在用例里复刻一遍取值规则。
 */
/**
 * 供应商移到 `macroCalendarMonthLevelProviders`（渲染口的 IPC 也要同一份）；这里保留导出，
 * 既有调用点与用例不用改。
 */
export { optionsExpirySourceState } from '../intelligence/macro-calendar/macroCalendarMonthLevelProviders'

/**
 * 日历的**读侧**：标准表月查询 + 新鲜度 + 事件提醒 + 日报的补跑命令（方案 W5 的余下部分）。
 *
 * 三件事绑在同一次装配里，是因为它们共用同一个月读取器与同一个「最后写入时刻」：
 * 拆开会让两个读者各自算一次新鲜度，日报和日历页就会互相打架。
 *
 * **只搬不改**：新鲜度仍从作业记录算（`lastRunAt` 与 `lastCollectedAt` 分开）、
 * 补跑仍是「排一次 tick、最多等 20 秒、按终态回答」，提醒仍走同一份设置与同一个提交口。
 */
/**
 * **标准表行的标题（按 locale）**（用户 2026-11-20）：原来装配处写死 `zhShort`，界面切英文后
 * 数据侧仍给中文。码表每条都有 `enShort`，取它即可；**返回值 `undefined` 表示「名表里没有」**，
 * 由适配器的回退链接手（英文不许出中文原文名）。
 *
 * 导出成具名函数只为一个理由：**让用例直接调它**，而不是在测试里复刻一遍规则——
 * 复刻的规则一旦和线上分叉，用例仍然全绿（今晚已经出现过这种「代码对了没人守」）。
 */
export function resolveStandardRowTitle(
  row: Readonly<{ metricKey: string; seriesId?: string }>,
  locale: 'zh' | 'en',
  tables: Readonly<{
    metric: typeof nameByMetricKey
    event: typeof eventTypeNameByCode
    /** 源内身份的登记表（第三档，默认用唯一登记处）；参数是**源的稳定指标 id**。 */
    identity?: (seriesId: string | undefined) => Readonly<{ zh: string; en: string }> | undefined
  }> = { metric: nameByMetricKey, event: eventTypeNameByCode, identity: registeredSourceIdentityName }
): string | undefined {
  /**
   * **决议类事件的码形**（`US.FOMC.<日期>`）用 `evt.fomc` 那个名字：官方 Fed 的议息行落库时是
   * 源内身份，码里带日期，名表里没有「码 + 日期」这一条——不回落到这里，格子里会显示一串码，
   * 读者看不到「这天有议息」。判据只有一处（`isDecisionEventMetricKey`），这里只做取名。
   */
  const decisionCode = isDecisionEventMetricKey(row.metricKey)
    && tables.metric[row.metricKey] === undefined && tables.event[row.metricKey] === undefined
    ? 'evt.fomc' : undefined
  const decisionName = decisionCode === undefined ? undefined : (tables.metric[decisionCode] ?? tables.event[decisionCode])
  const metric = decisionCode === undefined ? tables.metric[row.metricKey] : decisionName
  if (metric !== undefined) return locale === 'en' ? metric.enShort : metric.zhShort
  const event = tables.event[row.metricKey]
  if (event !== undefined) return locale === 'en' ? event.enShort : event.zhShort
  /**
   * **码表另一份：按国家建的那 616 条**（2026-12-06 实查）。
   *
   * `nameByMetricKey` 只有手写的 189 个美国码；CN/JP/SG/GB/DE 这些码的名字在
   * `marketCalendarCountryCodeTable.json` 里（真库 616 条），而这里以前只查手写表，
   * 于是「中国外汇储备」这类行拿到的是码本身，播报上就成了「未命名指标」。
   * `nameForMetricKey` 是既有取名入口（先码表、再手写表、最后族名+测度），**不新写一套规则**。
   */
  const named = nameForMetricKey(row.metricKey)
  if (named !== undefined) return locale === 'en' ? named.enShort : named.zhShort
  /**
   * **第三档：登记过的源内身份**（没有指标码的数组身份行）。
   *
   * 键是**源的稳定指标 id**（`series_id`），不是身份第一段：第一段每次发布都换一个，
   * 拿它查登记永远落空（真库 1943 行对应 1544 个第一段）。这张表原来还只有「事件清单」页在用，
   * 日历月视图根本不查——同一行在两处两个名字。判据只问「这一条登记了没有」：登记了用我们
   * 起的名；没登记返回 `undefined`，由适配器回退源原文名（**绝不拿源原文冒充「我们起的名字」**）。
   */
  const identity = (tables.identity ?? registeredSourceIdentityName)(row.seriesId)
  if (identity !== undefined) return locale === 'en' ? identity.en : identity.zh
  return undefined
}

export function wireCalendarReadings(input: Readonly<{
  database: DatabaseSync
  jobRuntime: JobRuntime
  calendarReminderSettings: CalendarReminderSettingsStore
  intelligenceModule: IntelligenceModule
  submitNotification: (request: NotificationSubmitRequest) => Promise<unknown>
  timeZone: () => string
  /** 产品日志口（主进程 stdout 不进 `app.log`，要留痕必须走它）。 */
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
  /** 写入层（用户 2026-11-19）：freshness 的 `writeFailure` 从它取值，不再从健康 revision。 */
  writeLayer?: Pick<CalendarStandardWriteLayer, 'all'>
  /**
   * 登记「某个源的开关变了」的回调（装配根已有一张 listener 表，这里只借用，不另建一份）。
   * 月查询是同步口（契约没改成异步），所以三态里的 `disabled` 读的是本进程的启用快照。
   */
  onSourceToggle?: (sourceId: string, refresh: () => void) => void
  /**
   * 期权到期那个源的**最近一轮失败码**（R46 阻断 1）：取自既有 option-skew 健康读口，
   * **不按快照年龄拍阈值**。`undefined` = 最近一轮没有失败。
   */
  /**
   * 到期规模的「这一轮采没采到」：**只给链没抓到的原因**（`lastFetchFailureCode`）。
   *
   * 偏斜那个 `lastFailureCode` 还包括「链抓到了、25Δ 括号没凑出来」——那不是采集失败，
   * 到期规模那一轮已经写进表了（架构师 2026-11-25）。
   */
  readOptionsExpiryFetchFailure?: () => string | undefined
  /**
   * 读者自己填的数（用户 2026-12-01「编辑了改不了」）：**键由 `calendarValueKey` 算**，与写入口
   * 同一个拼法。不传＝这条装配没带上覆盖层，保存过的值在界面上永远不会出现。
   */
  valueOverrides?: Readonly<{ get: (valueKey: string) =>
    Readonly<{ consensus?: { displayValue: string }; actual?: { displayValue: string }; updatedAt: string }> | undefined }>
  /**
   * 读者改过的**发布时刻**（用户 2026-12-10）：键是标准表的行派生 `eventKey`，与写入口同一个键。
   * 不传＝这条装配没带上覆盖层，读者改过的时间在月格、当日列表与播报里都读不回来。
   */
  releaseTimeOverrides?: Readonly<{ get: (eventKey: string) =>
    Readonly<{ scheduledAt: string; scheduledDate: string }> | undefined }>

}>): Readonly<{
  standardCalendarReader: ReturnType<typeof createStandardMonthPageReader>
  calendarReminder: ReturnType<typeof registerCalendarEventReminder>
  /** 月级字段的两个供应商：渲染口的 IPC 与标准月读共用这一份（`bootstrap` 负责转交）。 */
  monthLevelProviders: CalendarMonthLevelProviders
  /** 手动触发丑牛播报（用户 2026-12-04）：与自动播报同一份 readEvents。 */
  pushUpcomingToPhone: ReturnType<typeof createCalendarPushUpcomingService>
  /**
   * 播报记录行的**只读**视图（分析线的时间轴读它）：`list` 只给已发布，`listAttempts` 给全部尝试。
   * 两把口子一起交（`calendarBroadcastReadout`）——只给 `list` 时，失败了的那一场在殿上等于没发生过。写口仍归这条线。
   */
  calendarBroadcasts: CalendarBroadcastReadout
  /** 日历侧到点用的检索口（Chief 2026-12-07）：`undefined` = 宿主没给 `searchWeb`，记 `no-means`。 */
  releaseValueLookup: CalendarReleaseValueLookup | undefined
  /** 时间补齐的取证口（用户 2026-12-10 第③句）：没有检索口时它自己回 `no-means`，装配见 `calendarWebMetadata`。 */
  webMetadataAnalyst: ReturnType<typeof wireWebMetadataAnalyst>
}> {
  // **S2：月查询改读标准表**（`mi_calendar_releases` 视图）。对外仍是 `MarketCalendarPage`，
  // 上面的分析与日报因此不用改一行。旧观测那条路径保留给新鲜度与证据观察，读数据不再经过它。
  // 来源由「行 → feed id」的映射算出来（适配器内），装配处不再保留那条
  // 「其余 → 0xRouter」的死分支——旧源删掉之后它会把认不出的 provider 说成一个不存在的来源。
  /**
   * 「休市源被关掉」与「休市源挂了」是两句不同的话（PRD §4.3），而月查询是同步口：
   * 这里只缓存**那个开关**，表本身的状态每次查询现读（那是数据，不是开关）。
   * 没建过档案默认开——与日历域既有口径一致（「没有档案 ≠ 关掉了」）。
   */
  let dayNotesSourceEnabled = true
  const refreshDayNotesSourceEnabled = async () => {
    try {
      const profiles = await input.intelligenceModule.sourceProfileStore.listProfiles()
      dayNotesSourceEnabled = profiles.find((profile) => profile.sourceId === narwhalHolidaysPolicy.sourceId)?.enabled ?? true
    } catch {
      // 读档案失败不改变开关的已知值：把「读不到档案」当成「关掉了」，会把开着的源画成关掉。
    }
  }
  void refreshDayNotesSourceEnabled()
  /**
   * 期权到期的源开关（R46 阻断 1）：读者关掉这个源时，卡上必须是「未接入」、**不带任何金额**——
   * 库里最后一行只说明「以前采到过」，不说明这一轮有数。
   */
  let optionsExpirySourceEnabled = true
  const refreshOptionsExpirySourceEnabled = async () => {
    try {
      const profiles = await input.intelligenceModule.sourceProfileStore.listProfiles()
      optionsExpirySourceEnabled = profiles.find((profile) => profile.sourceId === optionsExpirySnapshotPolicy.sourceId)?.enabled ?? true
    } catch {
      // 读档案失败不改变已知值：把「读不到档案」当成「关掉了」，会把开着的源画成关掉。
    }
  }
  void refreshOptionsExpirySourceEnabled()
  // 开关一拨就重读档案（`onSourceToggle` 在装配处是**链式**的：不会把期权偏斜那条挤掉）。
  input.onSourceToggle?.(optionsExpirySnapshotPolicy.sourceId, () => { void refreshOptionsExpirySourceEnabled() })
  /**
   * 月级字段的**两个供应商，一份实现**（R47 休市标记 + R46 到期规模）：标准月读与渲染口 IPC
   * 都从这里取。以前它们只内联地喂给标准月读，渲染口那一路（观测重建的页）从头到尾没有这两个字段
   * ——月格因此没有短词、也没有「读不到」那句（真机缺陷 2026-11-26）。
   */
  const monthLevelProviders = createCalendarMonthLevelProviders({
    database: input.database,
    isDayNotesSourceEnabled: () => dayNotesSourceEnabled,
    isOptionsExpirySourceEnabled: () => optionsExpirySourceEnabled,
    ...(input.readOptionsExpiryFetchFailure === undefined ? {} : { readOptionsExpiryFailureCode: input.readOptionsExpiryFetchFailure }),
    ...(input.log === undefined ? {} : { log: input.log })
  })
  const standardCalendarReader = createStandardMonthPageReader({
    database: input.database,
    // 装配处只转调这一行——取名规则在 `resolveStandardRowTitle` 里，用例直接调它。
    resolveTitle: (row, locale) => resolveStandardRowTitle(row, locale),
    dayNotes: monthLevelProviders.dayNotes,
    // 期权到期的规模（R46 §6）：只问到期的那些天；空表就是「还没采到」，不是「没有到期」。
    optionsExpiry: monthLevelProviders.optionsExpiry,
    // 读者的数贴在**读**这一侧：写入口早就在存了，缺的是读回来这一步。
    ...(input.valueOverrides === undefined ? {} : {
      readManualValue: (identity: Readonly<{ countryCode: string; metricKey: string; periodKey: string }>) => {
        const key = calendarValueKey(identity)
        return key === undefined ? undefined : input.valueOverrides!.get(key)
      }
    }),
    // 同一层覆盖、同一处贴上：月格/当日列表/播报读的都是这里出去的这一刻。
    ...(input.releaseTimeOverrides === undefined ? {} : {
      readManualReleaseTime: (eventKey: string) => input.releaseTimeOverrides!.get(eventKey)
    }),
    /**
     * **官网页的运行时补录层**（Chief 2026-12-10）：码表 JSON 是构建期文件，运行时不写；
     * 补录进这个独立文件，读侧按「码表 > 补录 > pending」取。建在这里而不是 bootstrap：
     * 那个文件顶在体积基线上，只许变小。
     */
    readOfficialSourceOverride: officialSourceOverrideFor,
    /**
     * 共识的「另一个数」（Chief 2026-12-10 §2.4）：同一格上被拒的那几次抓取并列给读者看。
     * 读的是值回补那张审计表，键与写入口同一个（`calendarValueKey`）。
     */
    readWebConsensusAlternates: (identity: Readonly<{ countryCode: string; metricKey: string; periodKey: string;
      effective?: string }>) => {
      const valueKey = calendarValueKey(identity)
      return valueKey === undefined ? undefined : webBackfillAlternates(input.database, {
        valueKey, measure: 'consensus', ...(identity.effective === undefined ? {} : { effective: identity.effective })
      })
    }
  })
  /**
   * 渲染口那条读口要的一份补充：**观测里没有、标准表里有的到期事件族**（整月、不分页）。
   * 与标准月页同一个 reader：事件码与行→事件的适配都只有一处，不另建第二个读法。
   */
  const monthLevelWithVenue: CalendarMonthLevelProviders = Object.freeze({
    ...monthLevelProviders,
    venueEvents: (scope) => standardCalendarReader.queryOptionsExpiryEvents(scope)
  })
  /**
   * **判定只读一个数**：标准表 `max(observed_at)`（用户 2026-11-16 定死）。
   * 曾经这里写着「新鲜度从作业记录算」，换源时那次 68 小时的误判就是照那段话实现的——
   * 作业会改名、会停跑，数据不会。注释与代码相反比死代码更危险，所以这段按实际写。
   */
  const readCalendarLastWrittenAt = () => readStandardTableLastWrittenAt(input.database)
  /**
   * **展示输入**：「最近一次采集尝试」（attempts 表，按当前三条描述符取最新一条）。
   * 它不参与判定，但必须真的喂进去——否则简报里「最近一次采集失败」那句话永远不出现，
   * 而且不报错、只会静默消失（能力在、喂输入的人不在，这种最难发现）。
   */
  const readLatestAttempts = (): readonly { descriptorId: string
    latestAttempt?: { attemptedAt: string; state: string } }[] => {
    try {
      const pick = input.database.prepare(`select descriptor_id, attempted_at, state
        from mi_macro_calendar_market_refresh_attempts where descriptor_id = ?
        order by attempted_at desc limit 1`)
      return marketCalendarPublicPolicy.collectionFeeds.map((descriptorId) => {
        const row = pick.get(descriptorId) as { attempted_at?: string; state?: string } | undefined
        return { descriptorId, ...(row?.attempted_at === undefined || row.state === undefined
          ? {} : { latestAttempt: { attemptedAt: row.attempted_at, state: row.state } }) }
      })
    } catch { return [] }
  }
  input.intelligenceModule.publicQueryService.setMarketCalendarQuery({
    queryMonth: standardCalendarReader.queryMonth,
    // 交易日口径（R47 §6）：表里有那一年就用表，没有就是 `undefined`——日报行据此走规则兜底，
    // 并在 `tradingDayBasis` 里说 `'rule'`，不把近似冒充成源给的事实。
    // 源开关与页面同一份缓存：关掉源时两处同时退回规则（§6.3 明文），日志会说 basis='rule'。
    readUsEquityTradingDayClosures: (years) => loadUsEquityTradingDayClosures(
      input.database, years, { sourceEnabled: dayNotesSourceEnabled }),
    // **判定只有一个数**：标准表 `max(observed_at)`；作业记录不参与（用户 2026-11-16 定死）。
    readCollectionFreshness: async () => {
      const writeFailure = input.writeLayer === undefined ? undefined : latestCurrentWriteFailure(input.writeLayer)
      return readCalendarFreshnessFromJobRuns({
        lastWrittenAt: readCalendarLastWrittenAt(),
        latestAttempts: readLatestAttempts(),
        asOf: new Date().toISOString(),
        ...(writeFailure === undefined ? {} : {
          lastWriteFailure: { at: writeFailure.at, firstErrorCode: writeFailure.code,
            ...(writeFailure.lastSuccessAt === undefined ? {} : { lastSuccessAt: writeFailure.lastSuccessAt }) }
        })
      })
    }
  })
  // **休市表年度拉取**（R47 §4）：和上面三件作业同一处注册——日历自己的装配点。
  // 启用才注册；启动补拉一次（表新鲜时 0 请求，判据与计数在 runtime 里）。
  const narwhalHolidaysJob = registerNarwhalHolidaysJob(input.jobRuntime, {
    database: input.database,
    // 平台代理感知 fetch：产品代码不直接调全局 fetch（守卫盯着这一点）。
    request: async ({ url, headers }) => {
      const response = await getPlatformFetch()(url, { headers, redirect: 'error' })
      const text = await response.text()
      let body: unknown = text
      try { body = JSON.parse(text) } catch { /* 非 JSON 交给解析器判 shape-invalid */ }
      return { status: response.status, body }
    },
    // 密钥与 Narwhal 日历同一条（挂在第一 feed 上）；这一层只借出口，不缓存。
    readApiKey: async () => (await input.intelligenceModule.sourceCredentials.getByRef(narwhalCalendarCredentialRef))?.apiKey,
    isSourceEnabled: async () => (await input.intelligenceModule.sourceProfileStore.listProfiles())
      .find((profile) => profile.sourceId === narwhalHolidaysPolicy.sourceId)?.enabled ?? true,
    ...(input.log === undefined ? {} : { log: input.log }),
    announce: (message) => {
      input.log?.('info', 'macro-calendar.job-registered', { message })
      console.warn(message)
    }
  })
  void narwhalHolidaysJob.syncSchedule()
    .then((registered) => registered ? narwhalHolidaysJob.runtime.run({ backfillNames: true }) : undefined)
    .catch(() => undefined)
  input.onSourceToggle?.(narwhalHolidaysPolicy.sourceId, () => {
    void refreshDayNotesSourceEnabled()
    // 与启动同构：升级时源是关着的话，启动那次补名不会发生；读者之后把它打开时补一次，
    // 否则老库那 12 行要等到下次重启才补（日常 tick 只认 `ok`）。这是用户主动、一次性。
    void narwhalHolidaysJob.syncSchedule()
      .then((registered) => registered ? narwhalHolidaysJob.runtime.run({ backfillNames: true }) : undefined)
      .catch(() => undefined)
  })
  /** 播报记录行（殿上那一栏）：写在日历库，分析线只读。 */
  // 十二生肖殿 W5：播报先落日历库，再补殿上一行（跨库、事后补；日志失败不许影响播报）。
  const workLogWrites = input.intelligenceModule.marketAnalysisRuntime.repository.workLogWrites
  const broadcastLog = createCalendarBroadcastLog(input.database, (row) => {
    workLogWrites.broadcastSaved({ batchId: row.batchId, occurredAt: row.submittedAt, ...(row.failureCode === undefined ? {} : { failureCode: row.failureCode }) })
  })
  // W5 启动对账：日历库里已经有行、殿上还缺的补一次（幂等；失败不影响日历）。
  try {
    // 窗口是显式参数（50 条），扫到边界会留 MI_WORK_LOG_BACKFILL_WINDOW_REACHED。
    const recent = broadcastLog.list()
    workLogWrites.backfillBusinessRows('broadcast', recent.map((row) => ({
      key: row.id, occurredAt: row.submittedAt,
      ...(row.failureCode === undefined ? {} : { failureCode: row.failureCode })
    })), { limit: 50, scanned: recent.length, oldestAt: recent.at(-1)?.submittedAt ?? null })
  } catch {
    // 补记是记录：读不到就下一次启动再补，不阻断日历装配。
  }
  /**
   * 日期类那一路的**唯一一份读口**：期权到期当日列表只在这里建一次。
   *
   * 2026-12-06 的教训：手动「未来 24 小时」曾经把装配入参整个交给 `createDayTypeSourceReader`，
   * 而入参里没有这个读口 → 期权到期恒判「未接线」→ 手动那条在提交前就失败，既没通知记录也没日志。
   * 现在自动 20:00 与手动共用这一个实例，**不可能只接上一半**。
   */
  const optionExpiryDayList = createOptionExpiryDayListReader({
    database: input.database,
    now: () => new Date().toISOString()
  })
  const dayTypeSources = createDayTypeSourceReader({
    database: input.database,
    isHolidaySourceEnabled: () => dayNotesSourceEnabled,
    readOptionExpiryDayList: optionExpiryDayList
  })
  // 「日历事件开始前」提醒：接线细节在独立模块里（bootstrap 的体积基线只许变小）。
  const calendarReminder = registerCalendarEventReminder({ jobRuntime: input.jobRuntime, settings: input.calendarReminderSettings,
    queryMonth: standardCalendarReader.queryMonth, submit: (request) => input.submitNotification(request), timeZone: () => input.timeZone(),
    // 日期类播报三路都接线了：市场结构日 / 休市读既有读口，期权到期读**最近一轮**当日列表
    // （架构师 2026-12-04 仲裁：max(observed_at)、不分日期桶、行数必须等于 scope_row_count）。
    database: input.database,
    isHolidaySourceEnabled: () => dayNotesSourceEnabled,
    recordBroadcast: (row) => broadcastLog.record(row),
    // 单档错过补 `skipped` 行之前先问「这一批记过没有」（已发过的档位不再补「错过」）。
    hasBroadcastRecorded: (idPrefix) => broadcastLog.hasAnyFor(idPrefix),
    readOptionExpiryDayList: optionExpiryDayList })
  /**
   * 手动触发丑牛播报（用户 2026-12-04）：与自动播报**同一份 readEvents**，所以「同一场发布」
   * 两边看到的是同一行、同一份措辞；手动那条只送手机、不占自动播报的键。
   */
  const pushUpcomingToPhone = createCalendarPushUpcomingService({
    readEvents: calendarReminder.readEvents,
    submit: (request) => input.submitNotification(request),
    timeZone: () => input.timeZone(),
    now: () => new Date().toISOString(),
    // 日期类（期权到期 / 休市 / 结构日）与自动 20:00 那一拍**同一个实例**（见上面的 `dayTypeSources`）。
    readDayTypeSources: dayTypeSources,
    recordBroadcast: (row) => broadcastLog.record(row),
    // 每点一次都留一行（用户 2026-12-06：「原因还不认识」那次群里查不到任何痕迹）。
    log: (line) => input.log?.('info', 'MI_CALENDAR_MANUAL_PUSH', line)
  })
  // **数据一致性巡检**（用户 2026-11-19 定）：每天跑一次五项扫描，任一不为 0 就报出来。
  // 只读、零网络、不改数据；启动时的那一次盘点在 `syncOfficialStandardRowsAtStartup` 里。
  registerCalendarIntegrityJob(input.jobRuntime, {
    database: input.database,
    log: (line) => { console.log(JSON.stringify(line)) },
    // 注册那一行要能在 `app.log` 里 grep 到（用户 2026-11-19）：两个口都写。
    announce: (message) => {
      input.log?.('info', 'macro-calendar.job-registered', { message })
      console.warn(message)
    }
  })
  // The one calendar *command* the brief needs: a bounded catch-up before it judges freshness.
  // A command, not a query — it opens network requests and writes attempts — so it is injected
  // separately from the read surface above, and the brief never constructs a client of its own.
  // 日报的「跑一次采集」＝按 `sourceIds` 逐个排 0xRouter 三路的作业（与 `triggerCollection` 同一条路）。
  // 语义没变：排上作业才算触发，排不上就如实说失败。
  // 「排上了」不等于「采到了」：排完等作业到终态（最多 20 秒），按终态回答；超时就是超时，
  // 不写成失败。判 `collected` 与 `unchanged` 看**数据有没有真的写进来**，不看作业跑没跑。
  input.intelligenceModule.bindBriefingCalendarRefresh(createMarketCalendarBriefingRefresh({
    jobRuntime: input.jobRuntime,
    // **补采必须按**下发名单**排**（不是写死一路）：名单来自 `listSchedules()`，这里给出
    // sourceId → 作业定义的映射；名单里没有的源跳过，删源时这份映射自然变短。
    definitionId: `${zeroXRouterCalendarSchedulerPolicy.definitionId}.economic-data`,
    definitionForSourceId: (sourceId) => {
      const feed = zeroXRouterCalendarSchedulerFeeds.find((entry) => entry.sourceId === sourceId)
      return feed === undefined ? undefined : `${zeroXRouterCalendarSchedulerPolicy.definitionId}.${feed.key}`
    },
    readLastWrittenAt: readCalendarLastWrittenAt
  }))

  /**
   * **日历侧到点 → 调检索**这一环的口子（Chief 2026-12-07）：与日报那条 `macroWebReadFromHooks`
   * 同一个 hooks、同一份联网设置（开关 / 授权 / 供应商就绪）。没有 `searchWeb` 时它返回
   * `undefined`——日历侧据此记 `no-means`，不把「没有手段」写成「网上没有」。
   */
  const releaseValueLookup = createReleaseValueLookupFromHooks({
    hooks: getModulePlatformHooks(),
    getSettingsView: () => input.intelligenceModule.dailyBriefingAiSettings.getView()
  })
  const webMetadataAnalyst = wireWebMetadataAnalyst(input.intelligenceModule)

  return Object.freeze({
    standardCalendarReader, calendarReminder, monthLevelProviders: monthLevelWithVenue, pushUpcomingToPhone,
    // 检索口交给后台作业装配（`createMacroCalendarJobsWiring`）：`undefined` 是「没有手段」，不是「没有内容」。
    releaseValueLookup,
    webMetadataAnalyst,
    // 播报记录行的**只读**视图（分析线的时间轴读它）：`list`（已发布）＋`listAttempts`（全部尝试，复盘用）。
    // 读失败由调用方按错误态处理（读口会抛），不在这里吞成空数组。
    calendarBroadcasts: calendarBroadcastReadout(broadcastLog)
  })
}

/**
 * 装配「事件解读」（R36 #34 第二半）：用哪份库、哪个模型实例、哪个读口。
 *
 * 放在这里而不是 `bootstrap.ts`：主装配文件已经过 500 行，接线上限只许降；
 * 判据与文案都不在这里（`macroCalendarEventInterpretationService` 负责）。
 * **模型实例共用情报模块那一个**：`maxConcurrent` 是每实例的闸，另建一份会让两条线互相看不见。
 */
export function wireMacroCalendarEventInterpretation(deps: Readonly<{
  repository: Pick<import('../intelligence/macro-calendar/macroCalendarRepository').MacroCalendarRepository, 'getEffectiveEventAsOf' | 'listEffectiveMonthAsOf'>
  database: DatabaseSync
  invoke: Parameters<typeof createCalendarInterpretationGenerator>[0]['invoke']
  now?: () => string
  /** 用量计数落一行结构化日志（仓库里没有用量报告设施，报告按这个 marker 聚合）。 */
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
  /** 高档自动补生成：没有作业运行时就不注册（测试与演示装配可以不排作业）。 */
  jobRuntime?: Parameters<typeof registerCalendarEventInterpretationBackfill>[0]
  readLocale?: () => Promise<'zh-CN' | 'en-US'>
}>): MacroCalendarInterpretationService {
  const now = deps.now ?? (() => new Date().toISOString())
  /** 没试的那条一天只记一次（事件 × UTC 日 × 结果）：后台每 10 分钟重看同一批。 */
  const interpretationNotAttemptedSeen = new Set<string>()
  const interpretation = createMacroCalendarInterpretationService({
    repository: deps.repository, database: deps.database,
    generator: createCalendarInterpretationGenerator({
      database: deps.database, now, invoke: deps.invoke,
      /**
       * **「用了模型」和「没试」分成两条 marker**（2026-12-10 真机）：同一天内已失败过的事件，
       * 生成器直接返回缓存失败、一次模型都没调。以前照样记 `USAGE ... state: failed`，
       * 运维看到「有失败、没有运行」，分不清是调度坏了还是本来就没试。
       *
       * 没试的那条按 **事件 × UTC 日** 去重：后台补生成每 10 分钟重看同一批，不去重就是一天上百行。
       */
      count: (line) => {
        if (line.attempted) {
          deps.log?.('info', 'MI_CALENDAR_INTERPRETATION_USAGE', { ...line })
          return
        }
        const day = new Date().toISOString().slice(0, 10)
        const key = `${line.eventKey}|${day}|${line.state}`
        if (interpretationNotAttemptedSeen.has(key)) return
        interpretationNotAttemptedSeen.add(key)
        deps.log?.('info', 'MI_CALENDAR_INTERPRETATION_NOT_ATTEMPTED', { ...line, day })
      }
    }),
    now
  })
  // 「实际值落库后自动生成一次」的自动那半：按轮扫已发布的高档行，一轮有上限。
  if (deps.jobRuntime !== undefined && deps.readLocale !== undefined) {
    registerCalendarEventInterpretationBackfill(deps.jobRuntime, {
      repository: deps.repository, interpretation, now, readLocale: deps.readLocale
    })
  }
  return interpretation
}
