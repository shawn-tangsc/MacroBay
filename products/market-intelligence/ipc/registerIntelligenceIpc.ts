import { join } from 'node:path'

import type { JobRuntime } from '@platform/jobs'

import type { IntelligenceModule } from '../service/intelligence/intelligenceModule'
import { MARKET_ANALYSIS_IPC_METHODS } from '../contracts/marketAnalysisIpcContracts'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import { app } from 'electron'

import type { NormalizedMarketEvent } from '@capabilities/event-watch/browser'
import {
  createIntelligenceService,
  type IntelligenceWorkspaceFilters,
  type IntelligenceWorkspaceView,
  type NewsSentimentQuery
} from '@capabilities/intelligence'
import { createMarketEventJsonStorage, createMarketEventStore } from '@capabilities/event-watch'
import { getIntelligenceSourceDefinition, listIntelligenceSourceDefinitions } from '@capabilities/data-sources/browser'
import { buildSourceCoverage } from '../application/intelligenceSourceCoverage'
import { enqueueIntelligencePipelineJobs } from '../jobs/enqueueIntelligencePipelineJobs'
import { INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB, INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB } from '@capabilities/data-sources'
import { INTELLIGENCE_IPC_METHODS } from '../contracts/intelligenceIpcMethods'
import type { PushChannelsResolution } from '@platform/notifications/delivery/pushChannelResolution'
import { parseIntelligenceTestRequest } from '@platform/notifications/contracts/intelligenceNotificationTest'
import { sendIntelligenceTestNotification } from '../service/intelligence/sendIntelligenceTestNotification'
import type { CalendarEventReminderWiring } from '@capabilities/event-watch'
import type { IntelligenceNotificationTestWiring } from './notificationTestWiring'
import { createCellEnabledStore, registerCellEnabledIpc, type CellEnabledStore } from '@capabilities/data-sources'
import {
  createCoreIndicatorSourcePrefsStore,
  registerCoreIndicatorSourcePrefsIpc,
  type CoreIndicatorSourcePrefs
} from '@capabilities/macro-research'
import { registerOxCalendarTaskIpc } from '@capabilities/event-watch'
import { runCalendarInterpretationReleaseNow } from '@capabilities/event-watch/browser'
import type { MacroCalendarScheduleJobRuntime } from '@capabilities/event-watch'

const PRODUCT_ID = 'market-intelligence'

let sharedCellEnabledStore: CellEnabledStore | undefined
function getCellEnabledStore(): CellEnabledStore {
  sharedCellEnabledStore ??= createCellEnabledStore(join(getProductDataDir(), 'intelligence-cell-enabled.json'))
  return sharedCellEnabledStore
}

let sharedCoreIndicatorSourcePrefsStore: CoreIndicatorSourcePrefs | undefined
function getCoreIndicatorSourcePrefsStore(): CoreIndicatorSourcePrefs {
  sharedCoreIndicatorSourcePrefsStore ??= createCoreIndicatorSourcePrefsStore(
    join(getProductDataDir(), 'intelligence-core-indicator-sources.json')
  )
  return sharedCoreIndicatorSourcePrefsStore
}

let intelligenceService: ReturnType<typeof createIntelligenceService> | null = null

function getProductDataDir(): string {
  return join(app.getPath('userData'), 'products', PRODUCT_ID)
}

export function getIntelligenceService(intelligenceModule: IntelligenceModule) {
  if (!intelligenceService) {
    const module = intelligenceModule
    intelligenceService = createIntelligenceService({
      marketEventStore: createMarketEventStore(
        createMarketEventJsonStorage(join(getProductDataDir(), 'market-events.json'))
      ),
      pipeline: module.pipeline,
      sourcesService: module.sourcesService,
      translationService: module.translationService,
      sourceCatalog: {
        list: listIntelligenceSourceDefinitions,
        get: getIntelligenceSourceDefinition
      },
      buildSourceCoverage: (input) => buildSourceCoverage({
        profileById: input.profileById,
        pipeline: input.pipeline
      })
    })
  }
  return intelligenceService
}

export function registerIntelligenceIpc(
  register: ProductIpcRegistrar,
  jobRuntime: JobRuntime,
  intelligenceModule: IntelligenceModule,
  /** 「日历事件 · 开始前」的配置与排程接口；页面只读它、写它，不自己算。 */
  calendarReminder?: Readonly<{
    read: () => unknown
    write: (patch: Readonly<Record<string, unknown>>) => unknown
    /** 读不到与"没存上"各自成结果；页面据此区分，不拿默认值冒充读到。 */
    readWithStatus: CalendarEventReminderWiring['readWithStatus']
    writeWithStatus: CalendarEventReminderWiring['writeWithStatus']
    applySchedule: (enabled: boolean) => void
    /** 提醒作业**原样暴露**的那一份事件读取：测试样例必须与真实提醒同源。 */
    readEvents: CalendarEventReminderWiring['readEvents']
    /** 手动跑一拍播报（用户 2026-12-15 殿上测试按钮）：`job.runOnce` 原样转发。 */
    runNow: CalendarEventReminderWiring['runNow']
  }>,
  /**
   * 三枚测试按钮要的平台侧接缝：通道解析、提交入口、数据源状态、读者时区。
   *
   * 由装配处（`bootstrap.ts`）注入，不在这里 import：注册器保持纯转发，用例可以只喂这几个函数。
   * 缺它是允许的（某些装配不接通知），但那时**这个方法不注册**——不会留下一个点了报错的入口。
   */
  notificationTest?: IntelligenceNotificationTestWiring & Readonly<{ now?: () => string }>,
  /**
   * 点击前的通道可用性：平台唯一那一份派生（`resolvePushChannels`），由装配处注射。
   * 这里只**去掉通道名**再交出去——渲染层拿不到名字，就不会拿它去拼「已发到 X」。
   */
  readPushChannel?: () => Promise<PushChannelsResolution>,
  /**
   * 丑牛四个任务的手动测试按钮（用户 2026-12-15 06:1x）：事前补值 / 事后取数两拍从作业运行时取。
   * 缺它就只注册播报与解读两颗能跑的实现，不注册会报错的入口。
   */
  oxCalendarJobs?: Pick<MacroCalendarScheduleJobRuntime, 'runWebEvidenceNow' | 'runReleaseValueBackfillNow'> &
    Readonly<{ log?: (level: 'info' | 'warn', event: string, fields: Record<string, unknown>) => void }>
): void {
  /* 格级启用：一份存储 + 两个动作（读显式写过的格子 / 写一个格子）。
     之前这里只 import 了 `registerCellEnabledIpc` 却没调用它——渲染层拿到的是「方法不存在」，
     真机日志里就是 `Unknown product IPC method "market-intelligence.intelligence.readCellEnabled"`。 */
  registerCellEnabledIpc(PRODUCT_ID, register, getCellEnabledStore())
  /* 「指标 × 源」第二层配置：与格级开关同一个装配点，两个存储互不相干。 */
  registerCoreIndicatorSourcePrefsIpc(PRODUCT_ID, register, getCoreIndicatorSourcePrefsStore())

  /**
   * 丑牛四个任务的测试按钮：**跑的都是各任务现成的那一拍**（用户 2026-12-15）。
   * 播报 → `calendarReminder.runNow`；事前补值 → 网上取证那一拍；事后取数 → 值回补扫描；
   * 解读 → 发布到点那条运行器（与自动出稿同一实例）。
   */
  if (calendarReminder && oxCalendarJobs) {
    registerOxCalendarTaskIpc(register, {
      broadcast: async () => (await calendarReminder.runNow()).submitted.length,
      preReleaseBackfill: async () => (await oxCalendarJobs.runWebEvidenceNow()).dispatched,
      postReleaseValues: async () => (await oxCalendarJobs.runReleaseValueBackfillNow())?.filled ?? 0,
      interpretation: async () => {
        const report = await runCalendarInterpretationReleaseNow() as { generated?: unknown } | undefined
        return typeof report?.generated === 'number' ? report.generated : 0
      }
    }, oxCalendarJobs.log)
  }

  if (notificationTest && calendarReminder) {
    // 注册器这一侧的 `read` 只声明成 `unknown`（它给设置页读整份视图）；测试样例要的是**类型化**的
    // 那一份。两者是同一个存储的同一次读取——这里按契约收窄，不另读一次。
    const testDeps = {
      ...notificationTest,
      intelligence: intelligenceModule,
      calendarReminder: calendarReminder as unknown as Pick<CalendarEventReminderWiring, 'readWithStatus' | 'readEvents'>
    }
    register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.sendTestNotification, async (payload) =>
      sendIntelligenceTestNotification(parseIntelligenceTestRequest(payload), testDeps)
    )
  }

  if (calendarReminder) {
    register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.getCalendarReminderSettings, async () => {
      const result = calendarReminder.readWithStatus()
      // 「读不到」必须能被页面看见，不能拿默认值冒充读到。
      if (result.state === 'unreadable') throw new Error('calendar-reminder-settings-unreadable')
      return result.settings
    })
    register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.setCalendarReminderSettings, async (payload) => {
      const patch = (payload ?? {}) as Readonly<Record<string, unknown>>
      const result = calendarReminder.writeWithStatus(patch as never)
      // 写设置的人就是让排程生效的人：不留「设置开了、作业没排上」的中间态。
      // 读不到时写被拒（`unreadable`），此时**不动排程**——我们不知道盘上原来是什么，编不得。
      if (result.state === 'saved') calendarReminder.applySchedule(result.settings.enabled === true)
      else if (result.reason === 'write-failed') calendarReminder.applySchedule(result.settings.enabled === true)
      // 「没存上」作为一个结果回给页面，不抛：抛出去页面只剩一句笼统失败，旧值也没法留在界面上。
      return result
    })
  }

  if (readPushChannel !== undefined) {
    register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.getAnalysisConclusionSendChannel, async () => {
      const resolved = await readPushChannel()
      // 多通道是合法状态：`multiple` 只为旧读法留到第 3 笔，恒为 false（不再有「配置冲突」这回事）。
      return resolved.ok
        ? { state: 'ready' as const }
        : { state: 'unavailable' as const, enabledChannelCount: resolved.enabledChannelCount, multiple: false }
    })
  }

  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.getTimeline, async (payload) => {
    const query = (payload ?? {}) as { filter?: 'active-exposure' | 'watchlist' | 'both' | 'all'; limit?: number }
    return getIntelligenceService(intelligenceModule).getTimeline(query)
  })

  /**
   * 「发送到频道」的载荷校验：**只有运行 id 一个字段**，写在这里而不是复用别人的读取器
   * （推送请求被拿去按删除规矩校验过一次，那条 bug 就是复用造成的）。
   * 结论句、去重键、通道全部由主进程按 id 现取，渲染层传不了内容。
   */
  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.sendAnalysisConclusion, async (payload) => {
    const analysisRunId = (payload as { analysisRunId?: unknown } | undefined)?.analysisRunId
    if (typeof analysisRunId !== 'string' || analysisRunId.trim().length === 0 || analysisRunId.length > 200) {
      throw new Error('analysisRunId must be a non-empty string of at most 200 characters.')
    }
    return intelligenceModule.marketAnalysisRuntime.sendConclusion({ analysisRunId })
  })

  // 宏观抽屉右上角两个动作（Chief 2026-12-07）：解读不要求组 id，推送按 runId 走上面那条发送路。
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.startManualMacroRead, async () =>
    intelligenceModule.manualMacroReads.start())
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getManualMacroState, async () =>
    intelligenceModule.manualMacroReads.state())
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.pushManualMacroConclusion, async () =>
    intelligenceModule.manualMacroReads.push())

  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.getMonitoringScope, async () =>
    getIntelligenceService(intelligenceModule).getMonitoringScope()
  )

  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.ingestEvent, async (payload) => {
    const event = (payload ?? {}) as NormalizedMarketEvent
    if (!event.id?.trim() || !event.title?.trim() || !event.publishedAt || !event.detectedAt) {
      throw new Error('id, title, publishedAt, and detectedAt are required.')
    }
    return getIntelligenceService(intelligenceModule).ingestNormalizedEvent(event)
  })

  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.getWorkspaceState, async (payload) => {
    const input = (payload ?? {}) as {
      view?: IntelligenceWorkspaceView
      filters?: IntelligenceWorkspaceFilters
      textMode?: 'translated' | 'original'
    }
    if (input.view && !['overview', 'timeline', 'sentiment'].includes(input.view)) {
      throw new Error(`Unknown workspace view "${input.view}".`)
    }
    return getIntelligenceService(intelligenceModule).getWorkspaceState(input)
  })

  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.getWorkspaceTimeline, async (payload) => {
    return getIntelligenceService(intelligenceModule).getWorkspaceTimeline((payload ?? {}) as IntelligenceWorkspaceFilters)
  })

  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.getSentimentAggregates, async (payload) => {
    return getIntelligenceService(intelligenceModule).getSentimentAggregates((payload ?? {}) as IntelligenceWorkspaceFilters)
  })

  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.getNewsSentiment, async (payload) => {
    const module = intelligenceModule
    if (!module.newsSentiment.query) throw new Error('News sentiment is unavailable.')
    return module.newsSentiment.query.query((payload ?? {}) as NewsSentimentQuery)
  })

  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.getNewsSentimentPatrol, async () => {
    // 这条读口只加不改：模块的装配返回带 readPatrol，但 IntelligenceModule 的公共形状不扩，
    // 避免动到既有装配接口；缺失时明确报不可用。
    const module = intelligenceModule as typeof intelligenceModule & {
      squareHotTopics?: { readPatrol?: () => import('@capabilities/intelligence').NewsSentimentPatrolView }
    }
    if (module.squareHotTopics?.readPatrol === undefined) throw new Error('Hot topics patrol is unavailable.')
    return module.squareHotTopics.readPatrol()
  })

  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.getNewsSentimentItem, async (payload) => {
    const input = (payload ?? {}) as { itemId?: string; asOf?: string }
    if (!input.itemId?.trim() || !input.asOf?.trim()) throw new Error('itemId and asOf are required.')
    const module = intelligenceModule
    if (!module.newsSentiment.query) throw new Error('News sentiment is unavailable.')
    return module.newsSentiment.query.getItem({ itemId: input.itemId, asOf: input.asOf })
  })

  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.getNewsSentimentSettings, async () =>
    intelligenceModule.newsSentiment.settings.get()
  )

  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.rebuildNewsSentiment, async () => {
    const module = intelligenceModule
    // Reader-initiated only. A working store is cleared and refetched; a store that cannot be
    // opened is first kept as a `.corrupt-*` copy and only then replaced by a new one.
    const rebuilt = module.newsSentiment.rebuildStorage()
    await enqueueIntelligencePipelineJobs(jobRuntime, [INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB], { rebuild: true })
    return rebuilt.quarantinedCopy
      ? { queued: true, quarantinedCopy: rebuilt.quarantinedCopy }
      : { queued: true }
  })

  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.rescoreNewsSentiment, async () => {
    const module = intelligenceModule
    if (!module.newsSentiment.scoring) throw new Error('News sentiment is unavailable.')
    await enqueueIntelligencePipelineJobs(jobRuntime, [INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB], {})
    return { queued: true }
  })

  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.saveNewsSentimentSettings, async (payload) => {
    const patch = (payload ?? {}) as Record<string, unknown>
    if (typeof patch !== 'object' || Array.isArray(patch)) throw new Error('A settings patch is required.')
    const result = await intelligenceModule.newsSentiment.settings.save(patch as never)
    // A new model or switch only affects items judged after it; rescore the recent ones now so the
    // card does not keep showing rule judgments until the next collection happens to run.
    await enqueueIntelligencePipelineJobs(jobRuntime, [INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB], {}).catch(() => undefined)
    return result
  })

  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.getDetail, async (payload) => {
    const input = (payload ?? {}) as {
      clusterId?: string
      itemId?: string
      aggregateId?: string
      textMode?: 'translated' | 'original'
    }
    if (!input.clusterId && !input.itemId && !input.aggregateId) {
      throw new Error('clusterId, itemId, or aggregateId is required.')
    }
    return getIntelligenceService(intelligenceModule).getDetail(input)
  })

  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.getOperationsHealth, async () =>
    getIntelligenceService(intelligenceModule).getOperationsHealth()
  )

  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.retryItemAssessment, async (payload) => {
    const input = (payload ?? {}) as { itemId?: string }
    if (!input.itemId?.trim()) {
      throw new Error('itemId is required.')
    }
    return getIntelligenceService(intelligenceModule).retryItemAssessment({ itemId: input.itemId })
  })
}

export function resetIntelligenceServiceForTests(): void {
  intelligenceService = null
}
