/**
 * derivatives（戌狗 · 合约赌坊）的能力包声明（设计 §11.5，W1）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（2026-12-19，D2）：
 * - `agents` 的**唯一真源是本包的 `agents/roles.ts`**；产品与平台读同一份能力注册表，
 *   漂移由产品侧 `derivativesPackageManifest.test.ts` 钉住。
 * - `sources` 声明本包三个源项：币安合约持仓/费率（G11-4 的 parser 随包）与 0xRouter 的
 *   多空比、清算地图（按需读，无采集 parser）。
 * - `cards` / `surfaces` 等驾驶舱卡面与抽屉搬入后再补；`texts` 已随 T1 搬进包内 `i18n/`
 *   （两语码表，manifest 只声明模块路径）。
 */
import type { CapabilitySourceEntry } from '@capabilities/data-sources/browser'
import type { CapabilityAnalysisDeclaration, CapabilityEntrypointDeclaration } from '@platform/capability-registry/types'
import { derivativesSourceEntries } from './sources/entries'
import {
  DERIVATIVES_DOG_AGENT_ID, derivativesAgentDeclarations, type DerivativesAgentDeclaration
} from './agents/roles'
import { FUTURES_CROWDING_JOB_IDS, POSITIONING_SIGNAL_JOB_ID } from './contracts/derivativesIdentity'
import { DERIVATIVES_PUBLIC_QUERY_METHODS } from './contracts/publicQueryMethods'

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
  entrypoints?: readonly CapabilityEntrypointDeclaration[]
  internalTools?: readonly CapabilityEntrypointDeclaration[]
  jobs?: readonly Readonly<{ id: string }>[]
  /** 公开查询 IPC 通道声明（§4.1.19 ④，新形 `{ id, channel }[]`）；handler 由 configure 注册。 */
  ipc?: readonly DerivativesIpcDeclaration[]
  analysis?: CapabilityAnalysisDeclaration
  runtime?: Readonly<{
    configure: Readonly<{ module: string; export: string }>
    /** 本能力 configure 时要读的能力读口 id；生成装配校验其存在且已启用。 */
    reads?: readonly string[]
  }>
  /** 进程内公开读口对象（§4.1.20.2）：本包 `index.ts` 导出 `derivativesReadPorts`。 */
  readPorts?: Readonly<{ module: string; export: string }>
}>

export type DerivativesCardDeclaration = Readonly<{ id: string; component: string }>

export type DerivativesIpcDeclaration = Readonly<{ id: string; channel: string }>

export type DerivativesSurfaceDeclaration = Readonly<{
  id: string
  kind: 'drawer'
  title: Readonly<{ 'zh-CN': string; 'en-US': string }>
  component: string
  primary?: boolean
}>

export type DerivativesSourceDeclaration = CapabilitySourceEntry

export type DerivativesSettingDeclaration = Readonly<{
  id: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  /** 相对包根、必须在 `./settings/` 下；导出名取文件名（生成装载表按名取）。 */
  component: string
  /** 这个设置面配置的源项（`manifest.sources` 的非空子集；一个源项只归一个设置面）。 */
  sources?: readonly string[]
}>

export const derivativesCapabilityManifest: DerivativesCapabilityManifest = Object.freeze({
  runtime: Object.freeze({
    configure: Object.freeze({ module: './index.ts', export: 'configureDerivativesRuntime' }),
    /** 统一端口下的读口依赖；data-sources 的 querySourceHealth 可选，不列。 */
    reads: Object.freeze(['event-watch', 'funds-ledger', 'market-watch'])
  }),
  /** 公开读口：嵌套 `funding: FundingDomainQueryService`，不拍平。 */
  readPorts: Object.freeze({ module: './index.ts', export: 'derivativesReadPorts' }),
  /**
   * 公开查询 IPC（channel 全部取自产品 `contracts/productServiceRoutes.ts` 里既有值，零变化）：
   * 7 条 derivatives 通道，handler 在 `configureDerivativesRuntime(ports)` 里经 `ports.ipc.register` 注册。
   */
  ipc: Object.freeze(
    Object.entries(DERIVATIVES_PUBLIC_QUERY_METHODS).map(([key, channel]) =>
      Object.freeze({ id: `derivatives.${key}`, channel }))
  ),
  id: 'derivatives',
  version: 9,
  name: Object.freeze({ 'zh-CN': '合约赌坊', 'en-US': 'Contract desk' }),
  /**
   * 公开读口依赖：market-watch（驾驶舱现价 + 分析快照的跨资产/背离）、funds-ledger（资本域）、
   * event-watch（宏观日历）。sentiment / macro-research 反向依赖本包，不在 dependsOn 里。
   */
  dependsOn: Object.freeze(['market-watch', 'funds-ledger', 'event-watch']),
  agents: derivativesAgentDeclarations,
  /** 分析钩子槽位贡献（`analysis/hooks.ts`）：持仓 / 费率两条。 */
  analysis: Object.freeze({
    hooks: Object.freeze({ module: './analysis/hooks.ts', export: 'derivativesAnalysisHookContributions' }),
    hooksSwitch: Object.freeze({ module: './analysis/hooksSwitch.ts', export: 'derivativesAnalysisHooksSwitch' })
  }),
  entrypoints: Object.freeze([
    Object.freeze({
      id: 'get_open_interest_history',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/dashboardFactTools.ts', export: 'openInterestHistoryTool' }),
      handler: Object.freeze({ module: './tools/dashboardFactTools.ts', export: 'handleGetOpenInterestHistory' })
    }),
    Object.freeze({
      id: 'get_funding_rate_history',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/dashboardFactTools.ts', export: 'fundingRateHistoryTool' }),
      handler: Object.freeze({ module: './tools/dashboardFactTools.ts', export: 'handleGetFundingRateHistory' })
    }),
    /* 公开读口（§4.1.19 ① public-query 拆分）：与 `contracts/publicQueryMethods.ts` 的按需读方法一一对应，
       本包公开入口导出实现；产品与平台按这份 id 登记/分发，不写产品 id。 */
    Object.freeze({ id: 'query_funding_rate_history', access: 'public' as const }),
    Object.freeze({ id: 'query_open_interest_history', access: 'public' as const }),
    Object.freeze({ id: 'query_long_short_ratio', access: 'public' as const }),
    Object.freeze({ id: 'query_liquidation_map_reference', access: 'public' as const }),
    Object.freeze({ id: 'query_footprint_density', access: 'public' as const }),
    Object.freeze({ id: 'query_cockpit_readings', access: 'public' as const }),
    Object.freeze({ id: 'query_cockpit_extras', access: 'public' as const }),
    Object.freeze({ id: 'query_futures_crowding_snapshot', access: 'public' as const })
  ]),
  sources: derivativesSourceEntries,
  /**
   * 合约拥挤度三项采集作业 id（多空比 / 足迹图 / 清算地图）：定义本体在本包
   * `futures-crowding/futuresCrowdingCollector.ts`，迁移期 id 沿用产品前缀，平台生成装配读这份清单。
   */
  jobs: Object.freeze([
    Object.freeze({ id: FUTURES_CROWDING_JOB_IDS.ratio }),
    Object.freeze({ id: FUTURES_CROWDING_JOB_IDS.footprint }),
    Object.freeze({ id: FUTURES_CROWDING_JOB_IDS.liquidation }),
    Object.freeze({ id: POSITIONING_SIGNAL_JOB_ID })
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
      component: './ui/cockpit/detail/DogDetailDrawer',
      primary: true
    })
  ])
})

export { derivativesAgentRoles } from './agents/roles'

export { agentPersona as derivativesPersona } from './agents/persona'

export { derivativesActorDeclaration } from './contracts/workLogActorDeclaration'
