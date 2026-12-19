/**
 * sentiment（寅虎 · 情绪交易所）的能力包声明（设计 §11.5，W1 / §3.4.4，S5）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（2026-12-19，⑦ 建包收口）：
 * - `agents` 的**唯一真源是本包的 `agents/roles.ts`**（双轨：产品 `contracts/agentRoles.ts` 仍是运行时
 *   名册，C3 才切注册表；漂移由产品侧 `sentimentPackageManifest.test.ts` 钉住）。
 * - `sources` 声明本包名下的两条源项：`alternative-fear-greed`（G11-4 搬入包内的解析器）与
 *   `deribit-options`（期权偏斜的取数/解析/存储/jobs 已随包，作业装配仍由产品注入身份与 jobId）；
 *   两者的站点底座都在 `capabilities/data-sources`。
 * - `settings` 只有本批的 fear-greed 两格源项配置（恐惧与贪婪 / 期权偏斜）；组件在包内 `settings/`，
 *   公开组件经 `ui/index.ts` 转出（`component` 文件名即导出名）。
 * - `entrypoints` 只声明本能力自己的两条工具读口；`get_daily_pulse` / `get_latest_conclusion` /
 *   `get_evidence_excerpt` 是产品跨能力聚合读口，留产品，不在这里认领。
 * - `cards` 声明看板上的恐贪合并卡；`surfaces` 声明殿里寅虎的运行详情抽屉（内容由
 *   `registerFearGreedDetail` 注册到平台抽屉，壳的部分不在包内）。
 * - `texts` 指向包内两语码表（设置、卡片、详情、workLog 文案都从包内取）。
 */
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
  cards: readonly SentimentCardDeclaration[]
  surfaces: readonly SentimentSurfaceDeclaration[]
  texts?: Readonly<{ module: string }>
}>

export type SentimentSourceDeclaration = Readonly<{
  id: string
  /** 站点 id（`alternative-me` / `deribit` 这类站点归 `capabilities/data-sources`）；不是源项目录。 */
  source: string
  endpoint: string
  /** 固定间隔才写；走 profile 预设的源项没有固定 cadence。 */
  cadence?: string
  parser?: Readonly<{ module: string; export: string }>
}>

export type SentimentSettingDeclaration = Readonly<{
  id: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  /** 相对包根的 `./settings/...`，文件名（去扩展名）即 `@capabilities/sentiment/ui` 的导出名。 */
  component: string
  /** 这个设置面配置本包的哪些源项；非空、去重，且必须是本包 `sources` 的子集。 */
  sources?: readonly string[]
}>

export type SentimentEntrypointDeclaration = Readonly<{
  id: string
  access: 'public' | 'internal'
}>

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
  id: 'sentiment',
  version: 2,
  name: Object.freeze({ 'zh-CN': '情绪交易所', 'en-US': 'Sentiment exchange' }),
  /** 站点底座不是能力 id；与其它能力包无 import（§11.5.1），故这里为空。 */
  dependsOn: Object.freeze([]),
  agents: sentimentAgentDeclarations,
  sources: Object.freeze([
    Object.freeze({
      id: 'alternative-fear-greed',
      source: 'alternative-me',
      endpoint: 'https://api.alternative.me/fng/?limit=365',
      parser: Object.freeze({
        module: './sources/alternativeFearGreedParser.ts',
        export: 'parseAlternativeFearGreedPayload'
      })
    }),
    Object.freeze({
      id: 'deribit-options',
      source: 'deribit',
      endpoint: 'https://www.deribit.com/api/v2/public'
    })
  ]),
  settings: Object.freeze([
    Object.freeze({
      id: 'fear-greed-sources',
      title: Object.freeze({ 'zh-CN': '恐惧与防跌溢价', 'en-US': 'Fear & Greed and Downside Premium' }),
      component: './settings/FearGreedSourcesSettings.tsx',
      sources: Object.freeze(['alternative-fear-greed', 'deribit-options'])
    })
  ]),
  entrypoints: Object.freeze([]),
  internalTools: Object.freeze([
    Object.freeze({ id: 'get_fear_greed_snapshot', access: 'internal' as const }),
    Object.freeze({ id: 'get_sentiment_options_card', access: 'internal' as const })
  ]),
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
