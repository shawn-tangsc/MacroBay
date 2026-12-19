/**
 * macro-research（辰龙 · 宏观研究所）的能力包声明（设计 §11.5，W3 第①层）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * W3 收口口径（2026-12-19）：
 * - `agents` 的唯一真源是 `agents/roles.ts`（双轨：产品 `contracts/agentRoles.ts` 仍是运行时名册，
 *   C3 才切注册表；漂移由产品侧 `macroResearchPackageManifest.test.ts` 钉住）。
 * - `sources` 声明本包负责的五个源项（站点 id 按 `providerDefinitions` 的 providerId）：
 *   FRED / BEA / [secret] / 财政部 / FOMC 决议市场；前四条的 parser 已在包内
 *   `adapters/metricParsers/`（第④层 G11-3 搬入），`policy-path-market` 由产品自有作业采集，无 parser。
 * - `dependsOn`：`event-watch`（指标目录/日历读服务/发布时刻派生）、`market-watch`
 *   （macro-market 共用存储的类型）、`intelligence`（判读规则转出与指标事件类型）；均经公开入口取。
 *   event-watch 的反向边已随 `PolicyPathLinkPort` 删除（第⑧层），依赖无环。
 * - `settings`（S7 核心指标屏 + policy-path 利率格 + 美债格）、`cards` / `surfaces`（⑥ 搬入的
 *   指标卡/抽屉）、`texts`（包内 i18n）与技能均已随包声明；挂载位置与产品接线留产品（C3/C7/C9/S10）。
 *   声明本身不改行为。
 */
import {
  MACRO_RESEARCH_DRAGON_AGENT_ID, macroResearchAgentDeclarations, type MacroResearchAgentDeclaration
} from './agents/roles'

export { MACRO_RESEARCH_DRAGON_AGENT_ID, macroResearchAgentDeclarations, type MacroResearchAgentDeclaration }

export type MacroResearchSettingDeclaration = Readonly<{
  id: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  /** 相对包根的 `./settings/...`，文件名（去扩展名）即 `@capabilities/macro-research/ui` 的导出名。 */
  component: string
  /** 这个设置面配置本包的哪些源项；非空、去重，且必须是本包 `sources` 的子集。 */
  sources?: readonly string[]
}>

export type MacroResearchCapabilityManifest = Readonly<{
  id: string
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  dependsOn: readonly string[]
  agents: readonly MacroResearchAgentDeclaration[]
  sources: readonly MacroResearchSourceDeclaration[]
  settings: readonly MacroResearchSettingDeclaration[]
  cards: readonly Readonly<{ id: string; component: string }>[]
  surfaces: readonly MacroResearchSurfaceDeclaration[]
  texts?: Readonly<{ module: string }>
  entrypoints?: readonly Readonly<{ id: string; access: 'public' | 'internal' }>[]
  internalTools?: readonly Readonly<{ id: string; access: 'public' | 'internal' }>[]
}>

export type MacroResearchSurfaceDeclaration = Readonly<{
  id: string
  kind: 'drawer'
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  component?: string
  primary?: boolean
}>

export type MacroResearchSourceDeclaration = Readonly<{
  id: string
  /** 站点 id（`fred` / `bea` / `bls` / `treasury` / `policy-path` 归 `capabilities/data-sources`）；不是源项目录。 */
  source: string
  endpoint: string
  cadence?: string
  parser?: Readonly<{ module: string; export: string }>
}>

export const macroResearchCapabilityManifest: MacroResearchCapabilityManifest = Object.freeze({
  id: 'macro-research',
  version: 1,
  name: Object.freeze({ 'zh-CN': '宏观研究所', 'en-US': 'Macro research' }),
  dependsOn: Object.freeze(['event-watch', 'intelligence', 'market-watch']),
  agents: macroResearchAgentDeclarations,
  entrypoints: Object.freeze([
    Object.freeze({ id: 'get_macro_market_snapshot', access: 'public' as const }),
    Object.freeze({ id: 'get_macro_rates_snapshot', access: 'public' as const }),
    Object.freeze({ id: 'get_policy_path', access: 'public' as const })
  ]),
  sources: Object.freeze([
    Object.freeze({
      id: 'policy-path-market',
      source: 'policy-path',
      endpoint: 'https://gamma-api.polymarket.com'
    }),
    Object.freeze({
      id: 'fred-rates-liquidity',
      source: 'fred',
      endpoint: 'https://api.stlouisfed.org/fred/series/observations',
      parser: Object.freeze({
        module: './adapters/metricParsers/fredRatesLiquidityParser.ts',
        export: 'parseFredRatesLiquidityPayload'
      })
    }),
    Object.freeze({
      id: 'bea-economic-series',
      source: 'bea',
      endpoint: 'https://apps.bea.gov/api/data',
      parser: Object.freeze({
        module: './adapters/metricParsers/beaEconomicSeriesParser.ts',
        export: 'parseBeaEconomicSeriesPayload'
      })
    }),
    Object.freeze({
      id: 'bls-economic-series',
      source: 'bls',
      endpoint: 'https://api.bls.gov/publicAPI/v2/timeseries/data/',
      parser: Object.freeze({
        module: './adapters/metricParsers/blsEconomicSeriesParser.ts',
        export: 'parseBlsEconomicSeriesPayload'
      })
    }),
    Object.freeze({
      id: 'treasury-fiscal-data',
      source: 'treasury',
      endpoint: 'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/',
      parser: Object.freeze({
        module: './adapters/metricParsers/treasuryFiscalDataParser.ts',
        export: 'parseTreasuryFiscalDataPayload'
      })
    })
  ]),
  /** 能力设置面（S7）：核心指标屏（指标×源/频率/去数据源入口）+ policy-path 利率格/美债格。 */
  settings: Object.freeze([
    Object.freeze({
      id: 'core-indicators',
      title: Object.freeze({ 'zh-CN': '核心指标', 'en-US': 'Core indicators' }),
      component: './settings/CoreIndicatorsSourcesSettings.tsx'
    }),
    Object.freeze({
      id: 'policy-treasury-sources',
      title: Object.freeze({ 'zh-CN': '利率与美债数据源', 'en-US': 'Policy path and Treasury data sources' }),
      component: './settings/MacroSourceCellsSettings.tsx',
      sources: Object.freeze(['policy-path-market', 'fred-rates-liquidity'])
    })
  ]),
  /** 卡面：宏观指标卡与利率路径卡（卡组件在包内 `ui/`；挂载位置归产品看板/抽屉）。 */
  cards: Object.freeze([
    Object.freeze({ id: 'macro-indicator-cards', component: './ui/macro-indicator/IndicatorCards' }),
    Object.freeze({ id: 'policy-path-card', component: './ui/policy-path/PolicyPathCard' })
  ]),
  /** 抽屉面：关键指标·预期变化抽屉（主入口）与利率路径抽屉（正文由产品挂载为 slot；本包提供组件）。 */
  surfaces: Object.freeze([
    Object.freeze({ id: 'macro-indicator-drawer', kind: 'drawer' as const, primary: true }),
    Object.freeze({
      id: 'policy-path-drawer',
      kind: 'drawer' as const,
      title: Object.freeze({ 'zh-CN': '辰龙 · 利率路径', 'en-US': 'Dragon · Policy Path' }),
      component: './ui/policy-path/PolicyPathSurface'
    })
  ]),
  /** 文案：两语码表随包（`useMacroResearchText()` 读壳层语言，按码查表保留）。 */
  texts: Object.freeze({ module: './i18n/index.ts' })
})

export { macroResearchAgentRoles } from './agents/roles'

export { agentPersona as macroResearchPersona } from './agents/persona'

export { macroResearchActorDeclaration } from './contracts/workLogActorDeclaration'
