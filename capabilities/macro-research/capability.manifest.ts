/**
 * macro-research（辰龙 · 宏观研究所）的能力包声明（设计 §11.5，W3 第①层）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * W3 收口口径（2026-12-19）：
 * - `agents` 的唯一真源是 `agents/roles.ts`；产品与平台读同一份能力注册表，
 *   漂移由产品侧 `macroResearchPackageManifest.test.ts` 钉住。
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
import type { CapabilitySourceEntry } from '@capabilities/data-sources/browser'
import type {
  CapabilityAnalysisDeclaration,
  CapabilityEntrypointDeclaration
} from '@platform/capability-registry/types'
import { macroResearchSourceEntries } from './sources/entries'
import { CORE_INDICATOR_SOURCE_PREFS_IPC_METHODS } from './contracts/coreIndicatorSourcePrefsIpc'
import { macroRatesSnapshotPublicPolicy } from './contracts/macroRatesSnapshotContracts'
import { macroSeriesReadingsPublicPolicy } from './contracts/macroSeriesReadingsContracts'
import { POLICY_PATH_IPC_METHODS } from './contracts/policyPathIpc'
import { MANUAL_MACRO_IPC_METHODS } from './contracts/manualMacroIpc'
import { POLICY_PATH_JOB_ID } from './contracts/macroResearchIdentity'
import {
  MACRO_RESEARCH_DRAGON_AGENT_ID, macroResearchAgentDeclarations, type MacroResearchAgentDeclaration
} from './agents/roles'
import { DAILY_MACRO_ANALYSIS_JOB } from './contracts/jobIds'

export { MACRO_RESEARCH_DRAGON_AGENT_ID, macroResearchAgentDeclarations, type MacroResearchAgentDeclaration }

export type MacroResearchSettingDeclaration = Readonly<{
  id: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  /** 相对包根的 `./settings/...`，文件名（去扩展名）即 `@capabilities/macro-research/ui` 的导出名。 */
  component: string
  /** 这个设置面配置本包的哪些源项；非空、去重，且必须是本包 `sources` 的子集。 */
  sources?: readonly string[]
}>

/** 宏观 IPC 声明：注册入口（包内相对路径 + 导出名）与它挂出的方法名清单。 */
export type MacroResearchIpcDeclaration = Readonly<{
  module: string
  export: string
  methods: readonly string[]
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
  analysis?: CapabilityAnalysisDeclaration
  jobs?: readonly Readonly<{ id: string }>[]
  ipc?: readonly MacroResearchIpcDeclaration[]
  entrypoints?: readonly CapabilityEntrypointDeclaration[]
  internalTools?: readonly CapabilityEntrypointDeclaration[]
  readPorts?: Readonly<{ module: string; export: string }>
  runtime?: Readonly<{ configure: Readonly<{ module: string; export: string }> }>
}>

export type MacroResearchSurfaceDeclaration = Readonly<{
  id: string
  kind: 'drawer'
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  component?: string
  primary?: boolean
}>

export type MacroResearchSourceDeclaration = CapabilitySourceEntry

export const macroResearchCapabilityManifest: MacroResearchCapabilityManifest = Object.freeze({
  runtime: Object.freeze({ configure: Object.freeze({ module: './index.ts', export: 'configureMacroResearchRuntime' }) }),
  readPorts: Object.freeze({
    module: './public-query/macroResearchReadPorts.ts',
    export: 'macroResearchReadPorts'
  }),
  id: 'macro-research',
  version: 5,
  name: Object.freeze({ 'zh-CN': '宏观研究所', 'en-US': 'Macro research' }),
  dependsOn: Object.freeze(['briefing', 'derivatives', 'event-watch', 'funds-ledger', 'intelligence', 'market-watch', 'sentiment']),
  agents: macroResearchAgentDeclarations,
  /** 分析钩子槽位贡献（`analysis/hooks.ts`）；第 2 类各批次按能力填入槽位。 */
  analysis: Object.freeze({
    hooks: Object.freeze({ module: './analysis/hooks.ts', export: 'macroResearchAnalysisHookContributions' }),
    hooksSwitch: Object.freeze({ module: './analysis/hooksSwitch.ts', export: 'macroResearchAnalysisHooksSwitch' })
  }),
  jobs: Object.freeze([
    Object.freeze({ id: DAILY_MACRO_ANALYSIS_JOB }),
    Object.freeze({ id: POLICY_PATH_JOB_ID })
  ]),
  ipc: Object.freeze([
    Object.freeze({
      module: './ipc/registerMacroMarketIpc.ts',
      export: 'registerMacroMarketIpc',
      methods: Object.freeze([
        macroSeriesReadingsPublicPolicy.method
      ])
    }),
    Object.freeze({
      module: './ipc/registerMacroRatesIpc.ts',
      export: 'registerMacroRatesIpc',
      methods: Object.freeze([macroRatesSnapshotPublicPolicy.method])
    }),
    Object.freeze({
      module: './ipc/registerPolicyPathIpc.ts',
      export: 'registerPolicyPathIpc',
      methods: Object.freeze(Object.values(POLICY_PATH_IPC_METHODS))
    }),
    Object.freeze({
      module: './ipc/registerCoreIndicatorSourcePrefsIpc.ts',
      export: 'registerCoreIndicatorSourcePrefsIpc',
      methods: Object.freeze(Object.values(CORE_INDICATOR_SOURCE_PREFS_IPC_METHODS))
    }),
    Object.freeze({
      module: './ipc/registerManualMacroIpc.ts',
      export: 'registerManualMacroIpc',
      methods: Object.freeze(Object.values(MANUAL_MACRO_IPC_METHODS))
    })
  ]),
  entrypoints: Object.freeze([
    Object.freeze({
      id: 'get_macro_rates_snapshot',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/macroRatesSnapshotTool.ts', export: 'macroRatesSnapshotTool' }),
      handler: Object.freeze({ module: './tools/macroRatesSnapshotTool.ts', export: 'handleGetMacroRatesSnapshot' })
    }),
    Object.freeze({
      id: 'get_policy_path',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/policyPathTool.ts', export: 'policyPathTool' }),
      handler: Object.freeze({ module: './tools/policyPathTool.ts', export: 'handleGetPolicyPath' })
    })
  ]),
  sources: macroResearchSourceEntries,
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
