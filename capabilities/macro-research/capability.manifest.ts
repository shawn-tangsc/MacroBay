/**
 * macro-research（辰龙 · 宏观研究所）的能力包声明（设计 §11.5，W3 第①层）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（2026-12-19，W3 第一批 · ① 契约/声明）：
 * - `agents` 的唯一真源是 `agents/roles.ts`（双轨：产品 `contracts/agentRoles.ts` 仍是运行时名册，
 *   C3 才切注册表；漂移由产品侧 `macroResearchPackageManifest.test.ts` 钉住）。
 * - `sources` 声明本包负责的五个源项（站点 id 按 `providerDefinitions` 的 providerId）：
 *   FRED / BEA / [secret] / 财政部 / FOMC 决议市场；前四条的 parser 已在包内
 *   `adapters/metricParsers/`（第④层 G11-3 搬入），`policy-path-market` 由产品自有作业采集，无 parser。
 * - `dependsOn` 暂空：本层尚未引用 event-watch（契约在 ① 的后半批搬入时才经
 *   `@capabilities/event-watch/browser` 取纯值）；event-watch manifest 目前仍写
 *   `dependsOn: ['macro-research']`，待第⑧层删 `PolicyPathLinkPort` 与那条反向边后补 `['event-watch']`。
 * - `settings`（S7 核心指标屏 + policy-path 利率格 + 美债格）与 `cards` / `texts` / 技能随对应批次补。
 *   本层不改行为。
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
  texts?: Readonly<{ module: string }>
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
  /** 待第⑧层删 event-watch 的反向边后补 `['event-watch']`（见文件头）。 */
  dependsOn: Object.freeze([]),
  agents: macroResearchAgentDeclarations,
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
  /** 文案：两语码表随包（`useMacroResearchText()` 读壳层语言，按码查表保留）。 */
  texts: Object.freeze({ module: './i18n/index.ts' })
})
