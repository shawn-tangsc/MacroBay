/**
 * sentiment（寅虎 · 情绪交易所）的能力包声明（设计 §11.5，W1 / §3.4.4，S5）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（2026-12-19，⑦ 建包收口）：
 * - `agents` 的**唯一真源是本包的 `agents/roles.ts`**；产品与平台读同一份能力注册表，
 *   漂移由产品侧 `sentimentPackageManifest.test.ts` 钉住。
 * - `sources` 声明本包名下的两条源项：`alternative-fear-greed`（G11-4 搬入包内的解析器）与
 *   `deribit-options`（期权偏斜的取数/解析/存储/jobs 已随包，作业装配仍由产品注入身份与 jobId）；
 *   两者的站点底座都在 `capabilities/data-sources`。
 * - `settings` 只有本批的 fear-greed 两格源项配置（恐惧与贪婪 / 期权偏斜）；组件在包内 `settings/`，
 *   公开组件经 `ui/index.ts` 转出（`component` 文件名即导出名）。
 * - `entrypoints` 只声明本能力自己的读口：两条带 `tool`+`handler` 的工具入口
 *   （`query_sentiment_snapshot` / `query_sentiment_series`），加 `queryFearGreedSnapshot` /
 *   `querySentimentOptionsCard`（§4.1.20.2 读口）；`get_daily_pulse` / `get_latest_conclusion` /
 *   `get_evidence_excerpt` 是产品跨能力聚合读口，留产品，不在这里认领。
 * - `readPorts` 指向 `sentimentReadPorts`；`ipc` 按新形 `{ id, channel }[]` 声明两条情绪查询通道
 *   （channel 取产品 `productServiceRoutes` 里既有值；注册入口在 `./ipc/`）。
 * - `cards` 声明看板上的恐贪合并卡；`surfaces` 声明殿里寅虎的运行详情抽屉（内容由
 *   `registerFearGreedDetail` 注册到平台抽屉，壳的部分不在包内）。
 * - `texts` 指向包内两语码表（设置、卡片、详情、workLog 文案都从包内取）。
 */
import type { CapabilitySourceEntry } from '@capabilities/data-sources/browser'
import type { CapabilityAnalysisDeclaration, CapabilityEntrypointDeclaration } from '@platform/capability-registry/types'
import { sentimentSourceEntries } from './sources/entries'
import { OPTION_SKEW_COLLECT_JOB_ID } from './option-skew/optionSkewJobId'
import { SENTIMENT_PUBLIC_QUERY_METHODS } from './contracts/publicQueryMethods'
import {
  SENTIMENT_TIGER_AGENT_ID, sentimentAgentDeclarations, type SentimentAgentDeclaration
} from './agents/roles'

export { SENTIMENT_TIGER_AGENT_ID, sentimentAgentDeclarations, type SentimentAgentDeclaration }

export type SentimentCapabilityManifest = Readonly<{
  id: string
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  dependsOn: readonly string[]
  agents: readonly SentimentAgentDeclaration[]
  sources: readonly SentimentSourceDeclaration[]
  settings: readonly SentimentSettingDeclaration[]
  entrypoints: readonly SentimentEntrypointDeclaration[]
  internalTools?: readonly SentimentEntrypointDeclaration[]
  jobs?: readonly Readonly<{ id: string }>[]
  analysis?: CapabilityAnalysisDeclaration
  cards: readonly SentimentCardDeclaration[]
  surfaces: readonly SentimentSurfaceDeclaration[]
  texts?: Readonly<{ module: string }>
  runtime?: Readonly<{ configure: Readonly<{ module: string; export: string }> }>
  readPorts?: Readonly<{ module: string; export: string }>
  ipc?: readonly Readonly<{ id: string; channel: string }>[]
}>

export type SentimentSourceDeclaration = CapabilitySourceEntry

export type SentimentSettingDeclaration = Readonly<{
  id: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  /** 相对包根的 `./settings/...`，文件名（去扩展名）即 `@capabilities/sentiment/ui` 的导出名。 */
  component: string
  /** 这个设置面配置本包的哪些源项；非空、去重，且必须是本包 `sources` 的子集。 */
  sources?: readonly string[]
}>

export type SentimentEntrypointDeclaration = CapabilityEntrypointDeclaration

export type SentimentCardDeclaration = Readonly<{
  id: string
  component: string
}>

export type SentimentSurfaceDeclaration = Readonly<{
  id: string
  kind: 'drawer'
  primary?: boolean
}>

export const sentimentCapabilityManifest: SentimentCapabilityManifest = Object.freeze({
  runtime: Object.freeze({ configure: Object.freeze({ module: './entry/configureSentimentRuntime.ts', export: 'configureSentimentRuntime' }) }),
  id: 'sentiment',
  version: 4,
  name: Object.freeze({ 'zh-CN': '情绪交易所', 'en-US': 'Sentiment exchange' }),
  /**
   * 校验与 buildSnapshot 的读口经公开入口引依赖能力：
   * market-watch（价格窗口/背离）、derivatives（资金费率与持仓）、funds-ledger（稳定币与 ETF 净流）。
   * briefing 仍按迁移期存量。
   */
  dependsOn: Object.freeze(['market-watch', 'derivatives', 'funds-ledger', 'event-watch']),
  agents: sentimentAgentDeclarations,
  sources: sentimentSourceEntries,
  settings: Object.freeze([
    Object.freeze({
      id: 'fear-greed-sources',
      title: Object.freeze({ 'zh-CN': '恐惧与防跌溢价', 'en-US': 'Fear & Greed and Downside Premium' }),
      component: './settings/FearGreedSourcesSettings.tsx',
      sources: Object.freeze(['alternative-fear-greed', 'deribit-options'])
    })
  ]),
  entrypoints: Object.freeze([
    Object.freeze({
      id: 'query_sentiment_snapshot',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/sentimentQueryTools.ts', export: 'querySentimentSnapshotTool' }),
      handler: Object.freeze({ module: './tools/sentimentQueryTools.ts', export: 'handleQuerySentimentSnapshot' })
    }),
    Object.freeze({
      id: 'query_sentiment_series',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/sentimentQueryTools.ts', export: 'querySentimentSeriesTool' }),
      handler: Object.freeze({ module: './tools/sentimentQueryTools.ts', export: 'handleQuerySentimentSeries' })
    }),
    Object.freeze({
      id: 'queryFearGreedSnapshot',
      access: 'public' as const,
      handler: Object.freeze({
        module: './public-query/sentimentReadPorts.ts',
        export: 'queryFearGreedSnapshot'
      })
    }),
    Object.freeze({
      id: 'querySentimentOptionsCard',
      access: 'public' as const,
      handler: Object.freeze({
        module: './public-query/sentimentReadPorts.ts',
        export: 'querySentimentOptionsCard'
      })
    })
  ]),
  internalTools: Object.freeze([
    Object.freeze({
      id: 'get_fear_greed_snapshot',
      access: 'internal' as const,
      tool: Object.freeze({ module: './tools/dashboardFactTools.ts', export: 'fearGreedSnapshotTool' }),
      handler: Object.freeze({ module: './tools/dashboardFactTools.ts', export: 'handleGetFearGreedSnapshot' })
    }),
    Object.freeze({
      id: 'get_sentiment_options_card',
      access: 'internal' as const,
      tool: Object.freeze({ module: './tools/dashboardFactTools.ts', export: 'sentimentOptionsCardTool' }),
      handler: Object.freeze({ module: './tools/dashboardFactTools.ts', export: 'handleGetSentimentOptionsCard' })
    })
  ]),
  jobs: Object.freeze([Object.freeze({ id: OPTION_SKEW_COLLECT_JOB_ID })]),
  readPorts: Object.freeze({
    module: './public-query/sentimentReadPorts.ts',
    export: 'sentimentReadPorts'
  }),
  /** 恐贪快照与情绪/期权合并卡两条 IPC 声明（新形 `{ id, channel }[]`；channel = 封版基线里既有值，零变化）。 */
  ipc: Object.freeze([
    Object.freeze({
      id: 'sentiment.queryFearGreedSnapshot',
      channel: SENTIMENT_PUBLIC_QUERY_METHODS.queryFearGreedSnapshot
    }),
    Object.freeze({
      id: 'sentiment.querySentimentOptionsCard',
      channel: SENTIMENT_PUBLIC_QUERY_METHODS.querySentimentOptionsCard
    })
  ]),
  analysis: Object.freeze({
    hooks: Object.freeze({ module: './analysis/hooks.ts', export: 'sentimentAnalysisHookContributions' }),
    hooksSwitch: Object.freeze({ module: './analysis/hooksSwitch.ts', export: 'sentimentAnalysisHooksSwitch' })
  }),
  cards: Object.freeze([
    Object.freeze({
      id: 'sentiment-options',
      component: './ui/market-sentiment/SentimentOptionsCard'
    })
  ]),
  surfaces: Object.freeze([
    Object.freeze({ id: 'fear-greed-detail', kind: 'drawer' as const, primary: true })
  ]),
  texts: Object.freeze({ module: './i18n/index.ts' })
})

export { sentimentAgentRoles } from './agents/roles'

export { agentPersona as sentimentPersona } from './agents/persona'

export { sentimentActorDeclaration } from './contracts/workLogActorDeclaration'
