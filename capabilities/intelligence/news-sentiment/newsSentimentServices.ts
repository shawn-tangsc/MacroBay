import { join } from 'node:path'

import type { ProviderState } from '@platform/ai/providers/modelProviderTypes'
import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'
import type { WebSearchResponse, WebSearchSearchKeywordsRequest } from '@platform/ai/web-search'
import type { RuntimeStateRecord } from '@platform/jobs'
import type { createStructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { IntelligenceSourceDefinition, SourceProfileStore } from '@capabilities/data-sources'
import { INTELLIGENCE_DEFAULT_USER_AGENT, intelligenceHttpRequest, resolveRuntimeConfig } from '@capabilities/data-sources'

import { NEWS_SENTIMENT_SOURCE_IDS } from '../schema/newsSentiment'
import type { IntelligenceItem } from '../schema/intelligenceItem'
import type { NewsMaterialRow } from '../contracts/newsMaterialFields'
import type { SourceCoveragePort, SourceInjectionPort } from '../contracts/newsSentimentPorts'
import { extractNewsBody } from './newsDocumentExtractor'
import { createNewsBodyUrlFailuresStore } from './newsBodyUrlFailuresStore'
import { createNewsSentimentEnrichmentService } from './newsSentimentEnrichmentService'
import { createNewsSentimentQuery } from './newsSentimentQuery'
import { readNewsInterpretationMaterial } from './newsInterpretationMaterialRead'
import { summarizeNewsSentimentReadiness } from './newsSentimentReadiness'
import { createNewsSentimentScoringService } from './newsSentimentScoringService'
import { createNewsSentimentSourcePorts } from './newsSentimentPortAdapters'
import { createNewsMaterialStoreOrUndefined } from '../store/newsMaterialStore'
import { resolveNewsSentimentModel } from './newsSentimentSettings'
import type { createNewsSentimentSettingsStore } from './newsSentimentSettingsStore'
import type { createNewsSentimentSqliteStore } from './newsSentimentStore'
import type { NewsSentimentAutoAnalysisRead } from './newsSentimentAutoAnalysis'
import type { NewsAnalysisReadView } from '../contracts/newsAnalysisRead'

/** 管道只读面（能力自持的结构类型；产品 pipeline 结构满足，不 import 产品类型）。 */
export type NewsSentimentPipelinePort = Readonly<{
  listItems(): readonly IntelligenceItem[]
  listRuntimeStatesAsOf(asOf: string): readonly RuntimeStateRecord[]
}>

/** 服务用到的平台钩子最小面（产品的平台 hooks 对象结构满足）。 */
export type NewsSentimentServiceHooks = Readonly<{
  searchWeb?: (request: WebSearchSearchKeywordsRequest) => Promise<Pick<WebSearchResponse, 'results'>>
  getProviderState?: () => Promise<ProviderState>
  submitNotification?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  getTimeZone: () => string
}>

export type NewsSentimentServiceDeps = Readonly<{
  pipeline: NewsSentimentPipelinePort
  settingsStore: ReturnType<typeof createNewsSentimentSettingsStore>
  invoke: ReturnType<typeof createStructuredModelInvocationService>['invoke']
  /**
   * 纯文本调用口：给了就走四问字段流（一次一条、逐问短答），不给就留在旧的整块 JSON 分支。
   * 两个口都透传下去，**评分服务自己决定**用哪一支，装配处不替它判断。
   */
  invokeText?: ReturnType<typeof createStructuredModelInvocationService>['invokeText']
  /** 语言唯一来源：通用设置的界面语言（`getAppLanguage()`）。 */
  getAppLanguage?: () => Promise<'zh-CN' | 'en-US'>
  /** `resolveProfile` 也放进来：广场热门话题的调度要按「币安广场源开着没有」决定注册与否。 */
  profileStore: Pick<SourceProfileStore, 'listProfiles' | 'resolveProfile'>
  hooks?: NewsSentimentServiceHooks
  /**
   * 自动分析状态读口（可选）：回答「这条为什么没自动分析」。不给就整块不出现——
   * 装配方不碰这条线时，卡片也不许编一个原因。
   */
  readAutoAnalysis?: NewsSentimentAutoAnalysisRead
  /** 按 itemId 取最近成功判读的分析投影（解读线提供）。 */
  readNewsAnalysis?: (itemId: string) => Promise<NewsAnalysisReadView>
  /** 源目录/覆盖端口：缺省用本包按 data-sources 已配置源注册表构建的端口。 */
  sourcePorts?: Readonly<{ injection: SourceInjectionPort; coverage: SourceCoveragePort }>
  /** 轮询周期解析：缺省用 data-sources 的 `resolveRuntimeConfig`（与调度同一份解析）。 */
  resolvePollingIntervalSec?: (input: Readonly<{
    definition: IntelligenceSourceDefinition
    profile: Awaited<ReturnType<SourceProfileStore['listProfiles']>>[number] | undefined
  }>) => number | undefined
  /** 任务 id 前缀：缺省取平台经 runtime.configure 注入的产品身份（能力包不写死产品 id）。 */
  taskIdPrefixes?: Readonly<{ sentiment: string; admission: string }>
  dataDir: string
  now?: () => string
}>

/** 内容抓取与打分共用的「现在」；测试可注入，生产走系统时钟。 */
/**
 * Publishers disagree about who may read them: SEC.gov returns 403 to a browser user agent but 200
 * to the identified collector, while CoinDesk hands a body-less variant to the collector UA. Pick
 * the headers per host instead of one global article fingerprint.
 */
/**
 * Electron's net.fetch shares Chromium's HTTP cache. A body-less variant fetched once can be
 * served again to every later request for the same URL, even with different headers, so article
 * reads carry a unique query key as well as no-store.
 */
function articleFetchUrl(url: string): string {
  try {
    const parsed = new URL(url)
    if (parsed.hostname.endsWith('coindesk.com') || parsed.hostname.endsWith('okx.com')) {
      parsed.searchParams.set('mb_nocache', String(Date.now()))
    }
    return parsed.toString()
  } catch {
    return url
  }
}
function articleFetchHeaders(url: string): Record<string, string> {
  if (url.includes('sec.gov')) {
    return { Accept: 'text/html', 'User-Agent': INTELLIGENCE_DEFAULT_USER_AGENT, 'Cache-Control': 'no-cache' }
  }
  if (url.includes('binance.com/bapi')) {
    return { Accept: 'application/json', 'User-Agent': INTELLIGENCE_DEFAULT_USER_AGENT, 'Cache-Control': 'no-cache' }
  }
  return {
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache'
  }
}

/**
 * 舆情服务的唯一装配处：内容抓取、打分、读取查询。
 *
 * 从组合根抽出来（0.4.2 体积门禁）：组合根只该有「把什么拼成什么」。重建入口也要用同一份
 * 装配，所以这里必须是唯一实现，不能在组合根和重建路径各写一份。
 *
 * 2026-12-06：正文翻译装配已删（用户定：读者直接看原文）。
 */
export function createNewsSentimentServices(
  store: ReturnType<typeof createNewsSentimentSqliteStore>,
  deps: NewsSentimentServiceDeps
) {
  const {
    pipeline,
    profileStore,
    hooks,
    dataDir,
    settingsStore: newsSentimentSettingsStore
  } = deps
  const structuredModelInvocation = { invoke: deps.invoke }
  const now = deps.now ?? ((): string => new Date().toISOString())
  const sourcePorts = deps.sourcePorts ?? createNewsSentimentSourcePorts()
  const xArticlesApiBase = sourcePorts.injection.catalog.list()
    .find((definition) => definition.sourceId === 'x-articles')
    ?.adapterConfig.apiBaseUrl
  const xArticlesApiBaseUrl = typeof xArticlesApiBase === 'string' ? xArticlesApiBase : undefined
  const resolvePollingIntervalSec = deps.resolvePollingIntervalSec ?? ((input: Readonly<{
    definition: IntelligenceSourceDefinition
    profile: Awaited<ReturnType<SourceProfileStore['listProfiles']>>[number] | undefined
  }>) => resolveRuntimeConfig({
    definition: input.definition,
    ...(input.profile === undefined ? {} : { profile: input.profile })
  }, sourcePorts.injection.sourceItems).pollingIntervalSec)
  const enrichment = createNewsSentimentEnrichmentService({
    pipeline,
    store,
    ...(xArticlesApiBaseUrl === undefined ? {} : { xArticlesApiBaseUrl }),
    // 坏链接按 URL 退避（2026-12-10）：装配处注入，不注入就等于不退避。
    urlFailures: createNewsBodyUrlFailuresStore(join(dataDir, 'news-body-url-failures.sqlite')),
    // ② 按标题搜同一件事的其它报道（用户 2026-12-10 三条路的第二条）：
    // 用平台的搜索口（代理感知、供应商与授权由平台管），搜到取第一条链接、走与原文同一条抓取与抽取；
    // **一次运行最多 1 次**由补正文服务内部保证，这里只负责这一次调用。
    ...(hooks?.searchWeb === undefined
      ? {}
      : {
          searchArticle: async ({ title }: { title: string }) => {
            try {
              const searched = await hooks.searchWeb!({ keywords: [title] })
              const first = searched.results?.[0]?.url
              if (first === undefined || !/^https?:\/\//iu.test(first)) return undefined
              const response = await intelligenceHttpRequest(
                { url: articleFetchUrl(first), method: 'GET', headers: articleFetchHeaders(first), cache: 'no-store', credentials: 'omit', timeoutMs: 15_000 },
                { retryPolicy: { maxAttempts: 1 } }
              )
              if (response.status < 200 || response.status >= 300) return undefined
              const extracted = extractNewsBody({ sourceId: 'search-result', html: response.bodyText })
              return extracted.state === 'available' ? extracted.text : undefined
            } catch {
              return undefined
            }
          }
        }),
    fetchArticle: async (url) => {
      const response = await intelligenceHttpRequest(
        {
          url: articleFetchUrl(url),
          method: 'GET',
          headers: articleFetchHeaders(url),
          cache: 'no-store',
          credentials: 'omit',
          timeoutMs: 15_000
        },
        { retryPolicy: { maxAttempts: 1 } }
      )
      return { status: response.status, bodyText: response.bodyText }
    },
    now
  })
  const newsMaterialStore = createNewsMaterialStoreOrUndefined(join(dataDir, 'intelligence-news-material.sqlite'))
  const scoring = createNewsSentimentScoringService({
    pipeline,
    store,
    // 本地只保留标题翻译（2026-12-16）：权重评分与其余判读从申猴第一问开始做。
    translationOnly: true,
    ...(deps.taskIdPrefixes === undefined ? {} : { taskIdPrefixes: deps.taskIdPrefixes }),
    ...(newsMaterialStore === undefined ? {} : { recordNewsMaterials: (rows: readonly NewsMaterialRow[]) => { newsMaterialStore.append(rows) } }),
    settingsStore: newsSentimentSettingsStore,
    ...(hooks?.getProviderState ? { getProviderState: hooks.getProviderState } : {}),
    invoke: structuredModelInvocation.invoke,
    ...(deps.invokeText === undefined ? {} : { invokeText: deps.invokeText }),
    ...(deps.getAppLanguage === undefined ? {} : { getAppLanguage: deps.getAppLanguage }),
    ...(hooks?.submitNotification
      ? {
          notificationDelivery: {
            submit: hooks.submitNotification,
            // 桌面提醒正文里的时刻按读者设置时区写（`IntelligenceModulePlatformHooks` 必填项）。
            timeZone: hooks.getTimeZone
          }
        }
      : {}),
    now
  })
  const query = createNewsSentimentQuery({
    store,
    pipeline,
    ...(newsMaterialStore === undefined
      ? {}
      : { readInterpretationMaterial: (itemId: string) => readNewsInterpretationMaterial(newsMaterialStore, itemId) }),
    ...(deps.readNewsAnalysis === undefined ? {} : { readNewsAnalysis: deps.readNewsAnalysis }),
    // The four sources' readiness, read from the one projection that already answers "what is
    // this source doing": the card needs it to name the cause of an empty window.
    /**
     * 空列表的第二种原因（2026-11-18）：有新闻、但都还没判定。要说出「为什么」就得知道模型状态：
     * 没开启 / 不可用 / 就绪。与评分用的是同一份设置与同一个模型解析，不另立判断。
     */
    ...(deps.readAutoAnalysis === undefined ? {} : { readAutoAnalysis: deps.readAutoAnalysis }),
    readJudgingState: async () => {
      const settings = await newsSentimentSettingsStore.getSettings()
      if (!settings.modelScoringEnabled) return 'model-off' as const
      const model = resolveNewsSentimentModel({ settings })
      return model.providerId && model.modelId ? 'ready' as const : 'model-unavailable' as const
    },
    readSourceReadiness: async (asOf) => {
      const profiles = await profileStore.listProfiles()
      const enabledSourceIds = new Set(profiles.filter((profile) => profile.enabled).map((profile) => profile.sourceId))
      const profileBySource = new Map(profiles.map((profile) => [profile.sourceId, profile]))
      const { injection, coverage } = sourcePorts
      const definitions = injection.catalog.list().filter((definition) =>
        (NEWS_SENTIMENT_SOURCE_IDS as readonly string[]).includes(definition.sourceId)
      )
      const coverageRows = coverage({
        definitions,
        runtimeStates: pipeline.listRuntimeStatesAsOf(asOf),
        items: pipeline.listItems(),
        asOf,
        enabledSourceIds
      })
      return summarizeNewsSentimentReadiness(coverageRows.map((row) => {
        // The cycle comes from the resolver the scheduler itself uses, so the card's idea of
        // "old" cannot drift away from how often this source is really collected.
        const definition = definitions.find((entry) => entry.sourceId === row.sourceId)
        const pollingIntervalSec = definition
          ? resolvePollingIntervalSec({ definition, profile: profileBySource.get(row.sourceId) })
          : undefined
        return {
          ...row,
          ...(pollingIntervalSec ? { collectionIntervalMs: pollingIntervalSec * 1_000 } : {})
        }
      }))
    },
    now
  })
  return { enrichment, scoring, query, newsMaterialStore }
}
