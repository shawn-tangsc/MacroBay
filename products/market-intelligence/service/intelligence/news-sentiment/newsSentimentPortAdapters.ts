import { buildSourceCoverageAsOf } from '@capabilities/shared-contracts'
import { DEFAULT_SOURCE_FRESHNESS_MS, isSourceStaleAsOf } from '@capabilities/macro-research'
import { isDefillamaStablecoinRetiredPath } from '@capabilities/data-sources'
import { productSourceCatalogReader, productSourceItemReader } from '../../../application/sourceRegistryPorts'

import type { AnalysisRunPort, NotificationEventPort, SignalLedgerPort } from '@capabilities/intelligence'
import type { NotificationAction } from '@platform/notifications/contracts/notificationContracts'
import {
  MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS,
  OPEN_SENTIMENT_ACTION_KEY
} from '../../../catalogs/notificationEventKeys'
import type { SourceCoveragePort, SourceInjectionPort } from '@capabilities/intelligence'
import type { MarketAnalysisRepository } from '../../../store/marketAnalysisRepository'
import type { PipelineReadPort } from '@capabilities/intelligence'
import type { IntelligencePipeline } from '../../../application/intelligencePipeline'

const sourceCoveragePolicy = {
  isSourceStale: (input: {
    sourceId: string
    adapterConfig?: Record<string, unknown>
    lastSuccessAt: string
    asOf: string
  }) => isSourceStaleAsOf({
    ...input,
    defaultFreshnessMs: DEFAULT_SOURCE_FRESHNESS_MS
  }),
  isRetiredSource: isDefillamaStablecoinRetiredPath
} as const

/**
 * 舆情能力的 P1 适配器：把产品侧真实的源目录与覆盖构建交给能力包。
 *
 * 生产调用点（搬移后仍在产品侧的那几处）：
 * - `newsSentimentServices.ts:195-205`（`listIntelligenceSourceDefinitions` + `buildSourceCoverageAsOf`）
 * - `newsSentimentServices.ts:210`（`resolveRuntimeConfig` 的 `pollingIntervalSec`）
 * - `newsSentimentQuery.ts:187`/`:346`、`newsSentimentScoringService.ts:398`（取源显示名）
 *
 * 形状说明（架构师终审）：
 * - `productSourceCatalogReader` / `productSourceItemReader` 本来就是 data-sources 的公开类型，
 *   这里只做装配，不再造第二份形状。
 * - 真实 `SourceCoverageInput` 要**可变容器**（`IntelligenceSourceDefinition[]`、
 *   `RuntimeStateRecord[]`、`IntelligenceItem[]`、`Set<string>`），端口给的是 readonly 视图，
 *   所以这里复制。看到适配器里 `[...]` / `new Set(…)` 是刻意的，别去改端口形状。
 * - 返回值类型受 `SourceCoveragePort` 约束（`readonly NewsSentimentCoverageRow[]`），
 *   形状漂了在这一行编译红，不靠人看。
 * - `collectionIntervalMs` 不在这里填：它要用 `resolveRuntimeConfig` 的轮询周期，
 *   由调用方（`newsSentimentServices`）按源定义补上，与今天的行为一致。
 */
export function createNewsSentimentSourcePorts(
  overrides: Readonly<{ sourceItems?: typeof productSourceItemReader }> = {}
): Readonly<{ injection: SourceInjectionPort; coverage: SourceCoveragePort }> {
  return {
    injection: {
      catalog: productSourceCatalogReader,
      sourceItems: overrides.sourceItems ?? productSourceItemReader
    },
    coverage: (input) =>
      buildSourceCoverageAsOf({
        definitions: [...input.definitions],
        runtimeStates: [...input.runtimeStates],
        items: [...input.items],
        asOf: input.asOf,
        ...(input.enabledSourceIds === undefined
          ? {}
          : { enabledSourceIds: new Set(input.enabledSourceIds) })
      }, sourceCoveragePolicy)
  }
}

/**
 * 舆情能力的 P2 适配器：账本读口与运行状态读口。
 *
 * 生产调用点：`newsSentimentAutoAnalysisReader.ts:26`（`listLatestSignalLedgerStates`，
 * 参数是故事键与 `storyKey + '#backoff'`，**不许规范化**成纯 hash）与 `:39`（`getRun`，
 * 只读 `status`）。
 *
 * 两个口分开：账本属分析信号库、运行状态属分析 repository；合并会让「这条为什么没自动分析」
 * 少掉一半解释。`getRun` 这里只放行 `status`，不把整条运行记录递给能力包。
 */
export function createNewsSentimentAnalysisPorts(repository: MarketAnalysisRepository): Readonly<{
  ledger: SignalLedgerPort
  runs: AnalysisRunPort
}> {
  return {
    ledger: {
      listLatestSignalLedgerStates: (changeHashes) => repository.listLatestSignalLedgerStates(changeHashes)
    },
    runs: {
      getRun: (runId) => {
        const run = repository.getRun(runId)
        return run === undefined ? undefined : { status: run.status }
      }
    }
  }
}

/**
 * 舆情能力的 P5 适配器：到达提醒的事件身份。
 *
 * 生产调用点：`analysisNewsPushMagnitudeWiring.ts` 的 `notifyNewsArrival(submit, input, grade, event)`
 * ——判定首次落库且量级过门槛时弹桌面。事件目录只留在产品的 `notificationEventKeys`，
 * 能力包只收这里给出的 id 与动作描述（含 productId/pageId），自己不再编第二个「打开舆情」。
 */
export function createNewsSentimentNotificationEvent(): NotificationEventPort {
  return {
    eventTypeId: MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS.newsItemArrived,
    action: OPEN_SENTIMENT_ACTION
  }
}

/**
 * 「打开舆情」动作：**这一版只到舆情页、不定位到某一条**。
 *
 * 壳层的通知跳转今天只认产品页与设置分区，产品实体（新闻条目）定位能力还没落；所以标签写
 * 「打开舆情」。等那笔落地、标签改成「查看这条」的那一天，这里与文案键一起改。
 */
const OPEN_SENTIMENT_ACTION: NotificationAction = Object.freeze({
  id: 'open-sentiment',
  kind: 'open' as const,
  labelRef: Object.freeze({
    scope: 'product' as const,
    productId: 'market-intelligence',
    key: OPEN_SENTIMENT_ACTION_KEY
  }),
  deeplink: Object.freeze({
    scope: 'product' as const,
    productId: 'market-intelligence',
    // 产品只有一个一级页（情报），壳层按 productId 把它解析成那条 routePath。
    pageId: 'intelligence'
  })
})

/**
 * 舆情能力的 P2 读口适配器：整条管道的只读面。
 *
 * 生产调用点：`newsSentimentEnrichmentService.ts:61` 的 `pipeline.listItems()`（补正文时取候选）
 * 与 `newsSentimentServices.ts:200-202` 的 `listRuntimeStatesAsOf`/`listItems`。
 * 只给搬进能力包的那批用；`query`/`scoringService`/`services` 留产品，直接用自己的 pipeline。
 */
export function createNewsSentimentPipelineReads(pipeline: IntelligencePipeline): PipelineReadPort {
  return {
    listItems: () => pipeline.listItems(),
    listRuntimeStatesAsOf: (asOf) => pipeline.listRuntimeStatesAsOf(asOf)
  }
}
