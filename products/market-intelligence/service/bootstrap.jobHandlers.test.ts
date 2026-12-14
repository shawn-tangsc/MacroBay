import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { beforeEach, describe, expect, it, vi } from 'vitest'

// bootstrap 的存储路径来自 `app.getPath('userData')`：这里给一个临时目录，不碰用户数据。
vi.mock('electron', () => ({
  app: { getPath: () => join(tmpdir(), 'market-intelligence-job-handler-guard') },
  net: { fetch: vi.fn(async () => new Response('{}', { status: 200 })) }
}))

import type { JobRuntime } from '@platform/jobs'
import { createEventBusRuntime } from '@platform/message-bus'

import { registerServices } from './bootstrap'
import { CROSS_ASSET_INDEX_COLLECT_JOB_ID } from './intelligence/cross-asset/crossAssetIndexJob'
import { crossAssetPolicy } from './intelligence/cross-asset/crossAssetPolicy'
import { resetIntelligenceModuleForTests } from './intelligence/intelligenceModule'

/**
 * 第 0 笔守卫：**boot 级 job handler 表面快照**（架构师方案 §3 J6）。
 *
 * 为什么需要它：`registerHandler` 只在重复注册时抛；`setSchedule` 不校验 handler 存在；
 * 只有 `enqueue*` 才会发现「这个 id 没有 handler」。所以拆分时少搬一处注册，
 * 要到那个作业第一次跑才炸——可能是几小时后。IPC 那一面有 `seal()` 的 87 条硬判据兜着，
 * job handler 这一面今天什么都没有。
 *
 * 做法：包一层真 `createJobRuntime()`，只拦 `registerHandler` 记 id，然后断言**排序后的集合逐字相等**。
 * 任何一处注册被漏掉/改名，这条就红，而且直接点出少了哪一个。
 */
/**
 * **覆盖边界（读这条守卫的人先看这段）**：
 * 它只断言「注册到 **boot 主 job runtime** 上的 handler 集合」。`sourceRuntimeOrchestrator.ts:6` 的
 * `market-intelligence.streamWorker` 注册在 **worker runtime** 上，不在下面这 29 个里——
 * 这里全绿不等于「全产品 handler 一个不少」，那条另一处另有它的守卫。
 *
 * **这条用例不干活**：`jobRuntime` 用的是**不调度任何作业的替身**（`setSchedule` / `enqueue*` 都是空实现），
 * 所以它不会真的跑一次采集、不发网请求、不写用户库；存储路径也被 `electron` 的
 * `app.getPath` 指到临时目录。曾经用真 `createJobRuntime()` 时，它在装配过程中触发过一条
 * `[macro-calendar] … parser-output-empty` 的采集失败日志——网络一抖这条守卫就会 flaky，故改为替身。
 *
 * 装配过程本身还会打一条 `[macro-calendar] 官方发布入标准表：… 读到 0 条、写入 0 条`：
 * 那是启动时的标准表同步，读写的库在**临时目录**、`platformFetch` 是 `vi.fn()`（永不发真请求），
 * 所以它不碰用户数据、不依赖网络；这条断言也不看它的结果。
 */
function inertJobRuntime(onRegister: (handlerId: string) => void): JobRuntime {
  return {
    registerHandler: (handlerId: string) => { onRegister(handlerId) },
    setSchedule: () => undefined,
    removeSchedule: () => undefined,
    listSchedules: () => [],
    /* 下面这些在装配阶段不会被调用；真调到了也不许真跑作业——直接抛，让「装配顺手跑一次采集」当场暴露。 */
    enqueueManual: async () => { throw new Error('guard: enqueueManual is not allowed while snapshotting handlers') },
    enqueueStartup: async () => { throw new Error('guard: enqueueStartup is not allowed while snapshotting handlers') },
    enqueueDefinition: async () => { throw new Error('guard: enqueueDefinition is not allowed while snapshotting handlers') },
    waitForRunTerminal: async () => ({ state: 'timeout' }),
    cancel: () => undefined,
    getRun: () => undefined,
    listRecentRuns: () => [],
    listRuns: () => [],
    listRunPage: () => ({ items: [], nextCursor: undefined }),
    listRunAggregates: () => ({ state: 'unavailable', reasonCode: 'run-history-unavailable' }),
    recover: () => [],
    stopAll: () => undefined,
    createQueuedRun: () => { throw new Error('guard: createQueuedRun is not allowed while snapshotting handlers') },
    markRunningForTest: () => undefined
  } as unknown as JobRuntime
}

/**
 * 采集档位按联合类型取出来再比：策略对象是 `as const`，字段类型被收窄成字面量
 * `'unsupported-by-plan'`，直接和 `'scheduled'` 比会被 TS 判成「两类型不相交」。
 */
const crossAssetIndexCollection = crossAssetPolicy.index.collection as 'scheduled' | 'unsupported-by-plan'

const EXPECTED_HANDLER_IDS: readonly string[] = [
  'market-intelligence.analysisSessionSlots',
  'market-intelligence.archiveCompaction',
  'market-intelligence.assessChangedItems',
  // AI 解读的「补生成」作业已撤（用户 2026-12-15：「我不需要你补生成」）：
  // 自动解读改由「发布到点」那条链触发（播报那一拍），不再有独立作业——这一格里不该出现它。
  'market-intelligence.calendar-event-reminder',
  // 下面三条是**HEAD 上已注册**、而这份快照当初漏登记的（2026-12-15 补）：
  // 快照的价值是「缺/多皆空」，不是「恰好我记得的那几条」。
  'market-intelligence.marketStateWeekly',
  'market-intelligence.refreshMacroCalendar.webEvidence',
  'platform.groupTaskMonitor',
  'market-intelligence.calendar-integrity-audit',
  // 日历发布分析：发布时写待跑行、到点由一分钟扫描入队（2026-11-27 接上）。
  'market-intelligence.calendarReleaseAnalysis',
  /**
   * 纳指真实指数的采集作业**跟着策略开关走**，不手抄 id：今天套餐不含 USTEC
   * （`collection: 'unsupported-by-plan'`，`cf2474277`），装配就 deliberately 不注册它；
   * 换到能采 USTEC 的套餐后把 `collection` 改回 `'scheduled'`，作业与这条期望一起回来。
   *
   * 读同一处开关而不是删掉这一行：删掉之后，将来恢复采集时没人会想起把期望加回来，
   * 这条守卫就永久少盯一个 handler。恢复路径的形状另有 `crossAssetIndexRuntime.test.ts` 钉着。
   */
  ...(crossAssetIndexCollection === 'scheduled' ? [CROSS_ASSET_INDEX_COLLECT_JOB_ID] : []),
  // 合约拥挤度落库（2026-12-07）：三个能力各一个每小时定义，读者关掉哪项就摘掉哪个。
  'market-intelligence.collect-futures-crowding-footprint',
  'market-intelligence.collect-futures-crowding-liquidation',
  'market-intelligence.collect-futures-crowding-ratio',
  'market-intelligence.collect-macro-market',
  'market-intelligence.collect-policy-path',
  'market-intelligence.collect-realmarketapi-dxy',
  'market-intelligence.collectSource',
  // 广场热门话题采集（2026-12-06，`bdb7ae908`）：30 分钟一条，注册在 boot 主 runtime 上。
  // 那条线提交时漏了这里，快照把它当「多出来的一个 handler」报出来——补登记，不是放宽断言。
  'market-intelligence.collectSquareHotTopics',
  'market-intelligence.dailyBriefing',
  // 每日宏观（2026-12-08 用户定）：辰龙每天 22:15Z 一次，UTC 日桶。
  'market-intelligence.dailyMacroAnalysis',
  'market-intelligence.enrichNewsDocuments',
  'market-intelligence.freezeMarketAnalysisSnapshot',
  'market-intelligence.normalizeRawRecords',
  'market-intelligence.parquetExport',
  'market-intelligence.purge',
  'market-intelligence.recoverMarketAnalysisRuns',
  // 原始记录回捞（0.4.5 #44，`53a6b9f47`）：定时把积压的原始记录拉回来，注册在 boot 主 runtime 上。
  // 那条线提交时漏了这里，快照把它当「多出来的一个 handler」报出来——补登记，不是放宽断言。
  'market-intelligence.recoverPendingRawRecords',
  'market-intelligence.reevaluateClusters',
  'market-intelligence.reevaluateSentimentScopes',
  'market-intelligence.refreshBeaOfficialReleases',
  'market-intelligence.refreshMacroCalendar',
  // 0xrouter 三路日历：每条 feed 一个定义（2026-11-16 接回装配；此前全仓没有生产调用点，
  // 所以「设置里打开了」并不等于「有作业在跑」）。
  'market-intelligence.refreshMarketCalendar.central-bank-activities',
  'market-intelligence.refreshMarketCalendar.economic-data',
  'market-intelligence.refreshMarketCalendar.financial-events',
  // 休市表年度拉取（R47）：注册在日历读侧装配（`wiring/calendarReadings.ts`），
  // 启用才排期；漏登记＝这条作业第一次跑才会炸。
  'market-intelligence.refreshNarwhalHolidays',
  'market-intelligence.refreshSentimentAggregates',
  'market-intelligence.reindex',
  'market-intelligence.replayWindow',
  'market-intelligence.retain-market-history',
  'market-intelligence.runMarketAnalysis',
  'market-intelligence.scoreNewsSentiment',
  // 分析线的收尸作业（`SWEEP_STALLED_ANALYSIS_RUNS_JOB`）：它确实在注册面上，
  // 快照没登记就会红——补上是让快照与注册面一致，不是放宽断言。
  'market-intelligence.sweepStalledAnalysisRuns',
  // 发布落地后的一次性同步（2026-11-25）：BEA 作业 `updated` 时入队，**不进调度表**
  // （一次性定义没有 `audience`）。不登记它，这条链路要等真机第一次发布才会被发现没接线。
  'market-intelligence.syncLandedRelease',
  'market-intelligence.translateItems',
  'market-intelligence.verifyMarketAnalysisPredictions',
]

beforeEach(() => {
  resetIntelligenceModuleForTests()
})

function bootAndCaptureHandlerIds(): readonly string[] {
  const ids: string[] = []
  const spying = inertJobRuntime((handlerId) => ids.push(handlerId))
  registerServices({
    getTimeZone: () => 'Asia/Shanghai',
    register: () => undefined,
    jobRuntime: spying,
    eventBusRuntime: createEventBusRuntime(),
    registerProductAgentToolHandler: vi.fn(),
    registerProductCache: vi.fn(),
    platformFetch: vi.fn(async () => '{}' as never)
  })
  return Object.freeze([...ids].sort())
}

describe('boot 级 job handler 表面快照', () => {
  it('registers exactly this set of job handlers', () => {
    const actual = bootAndCaptureHandlerIds()
    // 失败信息直接点出「少了谁 / 多了谁」，而不是只报长度不等。
    const missing = EXPECTED_HANDLER_IDS.filter((id) => !actual.includes(id))
    const extra = actual.filter((id) => !EXPECTED_HANDLER_IDS.includes(id))
    expect({ missing, extra }).toEqual({ missing: [], extra: [] })
    // **集合相等**，不比注册顺序：快照要钉的是「哪些 handler 在」，顺序属于装配实现细节，
    // 换个注册先后就红会把这条判据变成噪声。
    expect([...actual].sort()).toEqual([...EXPECTED_HANDLER_IDS].sort())
  })
})
