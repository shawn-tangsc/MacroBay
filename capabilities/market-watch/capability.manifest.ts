/**
 * market-watch（子鼠 · 行情观察台）的能力包声明（设计 §11.5，W2）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（2026-12-19，W2 第一批 · ① 契约/声明）：
 * - `agents` 的唯一真源是 `agents/roles.ts`（双轨：产品 `contracts/agentRoles.ts` 仍是运行时名册，
 *   C3 才切注册表；漂移由产品侧 `marketWatchPackageManifest.test.ts` 钉住）。
 * - `sources` 声明本包负责的四个行情源项；两支行情解析器的 parser 仍暂在 data-sources /
 *   intelligence（G11-4 随另一批搬入时补 parser 指针），这里先声明 id / source / endpoint。
 * - `settings`（S6 quotes 美元/黄金主备格）与 `cards` 随对应批次补；本批不改行为。
 */
import {
  MARKET_WATCH_RAT_AGENT_ID, marketWatchAgentDeclarations, type MarketWatchAgentDeclaration
} from './agents/roles'

export { MARKET_WATCH_RAT_AGENT_ID, marketWatchAgentDeclarations, type MarketWatchAgentDeclaration }

export type MarketWatchCapabilityManifest = Readonly<{
  id: string
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  dependsOn: readonly string[]
  agents: readonly MarketWatchAgentDeclaration[]
  sources: readonly MarketWatchSourceDeclaration[]
  settings?: readonly MarketWatchSettingDeclaration[]
  cards?: readonly MarketWatchCardDeclaration[]
  texts?: Readonly<{ module: string }>
  entrypoints?: readonly Readonly<{ id: string; access: 'public' | 'internal' }>[]
  internalTools?: readonly Readonly<{ id: string; access: 'public' | 'internal' }>[]
}>

export type MarketWatchSettingDeclaration = Readonly<{
  id: string
  /** 设置面标题（两语）；设置中心在模块内有多个设置面时用它做子导航。 */
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  /** 相对包根、必须在 `./settings/` 下；文件名（去扩展名）即 `ui/index.ts` 的导出名。 */
  component: string
  /** 本设置面配置的本包源项（manifest `sources` 的非空子集）。 */
  sources?: readonly string[]
}>

export type MarketWatchCardDeclaration = Readonly<{ id: string; component?: string }>

export type MarketWatchSourceDeclaration = Readonly<{
  id: string
  /** 站点 id（`twelvedata` 这类站点归 `capabilities/data-sources`）；不是源项目录。 */
  source: string
  endpoint: string
  cadence?: string
  parser?: Readonly<{ module: string; export: string }>
}>

export const marketWatchCapabilityManifest: MarketWatchCapabilityManifest = Object.freeze({
  id: 'market-watch',
  version: 5,
  name: Object.freeze({ 'zh-CN': '行情观察台', 'en-US': 'Market watch' }),
  /** `macroLegSessionCalendar` 取 `@capabilities/event-watch/browser`（同层走公开入口）。 */
  dependsOn: Object.freeze(['event-watch']),
  agents: marketWatchAgentDeclarations,
  entrypoints: Object.freeze([
    Object.freeze({ id: 'get_cross_asset_snapshot', access: 'public' as const }),
    Object.freeze({ id: 'get_market_analysis_context', access: 'public' as const })
  ]),
  internalTools: Object.freeze([
    Object.freeze({ id: 'get_market_divergence', access: 'internal' as const })
  ]),
  /** 本包两语文案表（`i18n/`，第⑥层从 productText 搬入）：manifest 只声明模块路径。 */
  texts: Object.freeze({ module: './i18n/index.ts' }),
  /** 源项配置（S6）：quotes 的美元/黄金主备四格。 */
  settings: Object.freeze([
    Object.freeze({
      id: 'quotes',
      title: Object.freeze({ 'zh-CN': '行情源项', 'en-US': 'Market quote sources' }),
      component: './settings/QuotesSourceSettings.tsx',
      sources: Object.freeze(['realmarketapi-market', 'twelve-data-market'])
    })
  ]),
  /** 卡面：子鼠行情卡（跨资产观察面板）；挂载位置归产品看板。 */
  cards: Object.freeze([
    Object.freeze({ id: 'cross-asset-observation', component: './ui/CrossAssetObservationPanel' })
  ]),
  sources: Object.freeze([
    Object.freeze({
      id: 'realmarketapi-market',
      source: 'realmarketapi',
      endpoint: 'https://api.realmarketapi.com/api/v1/price'
    }),
    Object.freeze({
      id: 'twelve-data-market',
      source: 'twelve-data',
      endpoint: 'https://api.twelvedata.com/time_series'
    }),
    Object.freeze({
      id: 'binance-spot-market',
      source: 'binance',
      endpoint: 'https://api.binance.com/api/v3/ticker/24hr',
      parser: Object.freeze({
        module: './sources/binanceSpotMarketParser.ts',
        export: 'parseBinanceSpotMarketPayload'
      })
    }),
    Object.freeze({
      id: 'coingecko-market',
      source: 'coingecko',
      endpoint: 'https://api.coingecko.com/api/v3/global',
      parser: Object.freeze({
        module: './sources/coingeckoMarketParser.ts',
        export: 'parseCoingeckoGlobalPayload'
      })
    })
  ])
})

export { marketWatchAgentRoles } from './agents/roles'

export { agentPersona as marketWatchPersona } from './agents/persona'

export { marketWatchActorDeclaration } from './contracts/workLogActorDeclaration'
