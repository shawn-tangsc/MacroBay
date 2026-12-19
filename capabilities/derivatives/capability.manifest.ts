/**
 * derivatives（戌狗 · 合约赌坊）的能力包声明（设计 §11.5，W1）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（2026-12-19，D2）：
 * - `agents` 的**唯一真源是本包的 `agents/roles.ts`**（双轨：产品 `contracts/agentRoles.ts` 仍是运行时
 *   名册，C3 才切注册表；漂移由产品侧 `derivativesPackageManifest.test.ts` 钉住）。
 * - `sources` 声明本包三个源项：币安合约持仓/费率（G11-4 的 parser 随包）与 0xRouter 的
 *   多空比、清算地图（按需读，无采集 parser）。
 * - `cards` / `surfaces` 等驾驶舱卡面与抽屉搬入后再补；`texts` 已随 T1 搬进包内 `i18n/`
 *   （两语码表，manifest 只声明模块路径）。
 */
import {
  DERIVATIVES_DOG_AGENT_ID, derivativesAgentDeclarations, type DerivativesAgentDeclaration
} from './agents/roles'

export { DERIVATIVES_DOG_AGENT_ID, derivativesAgentDeclarations, type DerivativesAgentDeclaration }

export type DerivativesCapabilityManifest = Readonly<{
  id: string
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  dependsOn: readonly string[]
  agents: readonly DerivativesAgentDeclaration[]
  sources: readonly DerivativesSourceDeclaration[]
  settings: readonly DerivativesSettingDeclaration[]
  cards: readonly DerivativesCardDeclaration[]
  surfaces: readonly DerivativesSurfaceDeclaration[]
  texts?: Readonly<{ module: string }>
  entrypoints?: readonly Readonly<{ id: string; access: 'public' | 'internal' }>[]
  internalTools?: readonly Readonly<{ id: string; access: 'public' | 'internal' }>[]
}>

export type DerivativesCardDeclaration = Readonly<{ id: string; component: string }>

export type DerivativesSurfaceDeclaration = Readonly<{
  id: string
  kind: 'drawer'
  title: Readonly<{ 'zh-CN': string; 'en-US': string }>
  component: string
  primary?: boolean
}>

export type DerivativesSourceDeclaration = Readonly<{
  id: string
  /** 站点 id（`binance` 这类站点归 `capabilities/data-sources`）；不是源项目录。 */
  source: string
  endpoint: string
  /** 固定间隔才写；走 profile 预设的源项没有固定 cadence。 */
  cadence?: string
  parser?: Readonly<{ module: string; export: string }>
}>

export type DerivativesSettingDeclaration = Readonly<{
  id: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  /** 相对包根、必须在 `./settings/` 下；导出名取文件名（生成装载表按名取）。 */
  component: string
  /** 这个设置面配置的源项（`manifest.sources` 的非空子集；一个源项只归一个设置面）。 */
  sources?: readonly string[]
}>

export const derivativesCapabilityManifest: DerivativesCapabilityManifest = Object.freeze({
  id: 'derivatives',
  version: 3,
  name: Object.freeze({ 'zh-CN': '合约赌坊', 'en-US': 'Contract desk' }),
  /** 站点底座不是能力 id；与其它能力无 import（§11.5.1），故这里为空。 */
  dependsOn: Object.freeze([]),
  agents: derivativesAgentDeclarations,
  entrypoints: Object.freeze([
    Object.freeze({ id: 'get_open_interest_history', access: 'public' as const }),
    Object.freeze({ id: 'get_funding_rate_history', access: 'public' as const })
  ]),
  sources: Object.freeze([
    Object.freeze({
      id: 'binance-futures-positioning',
      source: 'binance',
      endpoint: 'https://fapi.binance.com/fapi/v1/fundingRate',
      parser: Object.freeze({
        module: './sources/binanceFuturesPositioningParser.ts',
        export: 'parseBinanceFundingRatePayload'
      })
    }),
    /* 按需读源项（collection: none）：三个多空比序列一次读，无采集 parser。 */
    Object.freeze({
      id: '0xrouter-futures-long-short-ratio',
      source: '0xrouter',
      endpoint: 'https://0xrouter.app/cexdata/futures/funding-rate/top-long-short-position-ratio/history'
    }),
    Object.freeze({
      id: '0xrouter-futures-liquidation-map',
      source: '0xrouter',
      endpoint: 'https://0xrouter.app/cexdata/futures/liquidation/aggregated-map'
    })
  ]),
  /** 源项配置（S4）：positioning 四格 + quotes 的 BTC/ETH/纳指三格。 */
  settings: Object.freeze([
    Object.freeze({
      id: 'contract-sources',
      title: Object.freeze({ 'zh-CN': '合约数据源', 'en-US': 'Contract data sources' }),
      component: './settings/DerivativesSourcesSettings.tsx',
      sources: Object.freeze([
        'binance-futures-positioning',
        '0xrouter-futures-long-short-ratio',
        '0xrouter-futures-liquidation-map'
      ])
    })
  ]),
  /** 卡面：合约驾驶舱卡与永续持仓卡（卡组件在包内 `ui/`；挂载位置归产品看板）。 */
  cards: Object.freeze([
    Object.freeze({ id: 'contract-cockpit', component: './ui/cockpit/CockpitCard' }),
    Object.freeze({ id: 'perpetual-positioning', component: './ui/positioning/PositioningPanel' })
  ]),
  /** 文案：两语码表随包（`useDerivativesText()` 读壳层语言，按码查表保留）。 */
  texts: Object.freeze({ module: './i18n/index.ts' }),
  /** 抽屉：合约驾驶舱整块（一个组件两处用：看板点卡片、殿点头像）。 */
  surfaces: Object.freeze([
    Object.freeze({
      id: 'contract-cockpit-drawer',
      kind: 'drawer' as const,
      title: Object.freeze({ 'zh-CN': '戌狗 · 合约驾驶舱', 'en-US': 'Dog · Contract Cockpit' }),
      component: './ui/cockpit/CockpitSurface',
      primary: true
    })
  ])
})

export { derivativesAgentRoles } from './agents/roles'

export { agentPersona as derivativesPersona } from './agents/persona'

export { derivativesActorDeclaration } from './contracts/workLogActorDeclaration'
