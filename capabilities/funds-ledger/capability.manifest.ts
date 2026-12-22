/**
 * funds-ledger（未羊 · 资金账房）的能力包声明（设计 §11.5，W1 第一只）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（2026-12-19，S3）：
 * - `agents` 的**唯一真源是本包的 `agents/roles.ts`**；产品与平台读同一份能力注册表，
 *   漂移由产品侧 `fundsLedgerPackageManifest.test.ts` 钉住。
 * - `dependsOn: ['event-watch', 'market-watch']` 是真实依赖：`contracts/etfFlows.ts` 的「连续美股
 *   交易日」判据取自丑牛包浏览器入口；分析侧的价格读数/背离与 `isMarketReactionFact` 取子鼠包入口。
 * - `sources` 里住着两条 parser（DeFiLlama TVL、CryptoETF 资金流）；另两条是 capital 三格设置面
 *   绑定的源项（`defillama-stablecoins`、`0xrouter-aggregate-provider`），最小声明（id + 站点 + 端点），
 *   解析器仍由各自链路按既有方式取。
 * - `cards` 只声明随卡搬入的那个组件；弹层在卡内，所以没有 `detail`。
 * - `texts` 指向本包 `i18n/index.ts`（T1，两语）：资金卡文案随包；缺 provider 时包内组件用这张表，
 *   产品挂载处仍可注入解析器覆盖。
 * - `readPorts` / `entrypoints`（§4.1.19 ① / §4.1.20.2）：资金面快照读口对象
 *   `fundsLedgerReadPorts`（`public-query/capitalConditionsReadPorts.ts`）与公开入口方法；
 *   `ipc` 声明本包的 `intelligence.queryCapitalConditionsSnapshot` 通道（注册入口在 `./ipc/`）。
 * - `settings` 声明 capital 三格的源项配置（S3）：`component` 的**文件名即导出名**，由 `ui/index.ts`
 *   转出；`sources` 三格必须都在本包 `sources` 里，且一个源项只被一个设置面声明。
 */
import type { CapabilitySourceEntry } from '@capabilities/data-sources/browser'
import type {
  CapabilityAnalysisDeclaration,
  CapabilityEntrypointDeclaration,
  CapabilityNotificationsDeclaration
} from '@platform/capability-registry/types'
import { fundsLedgerSourceEntries } from './sources/entries'
import { fundsLedgerNotificationEvents } from './notifications/events'
import { FUNDS_LEDGER_PUBLIC_QUERY_METHODS } from './contracts/publicQueryMethods'
export { fundsLedgerNotificationEvents } from './notifications/events'
import {
  FUNDS_LEDGER_GOAT_AGENT_ID, fundsLedgerAgentDeclarations, type FundsLedgerAgentDeclaration
} from './agents/roles'

export { FUNDS_LEDGER_GOAT_AGENT_ID, fundsLedgerAgentDeclarations, type FundsLedgerAgentDeclaration }

export type FundsLedgerCapabilityManifest = Readonly<{
  id: string
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  dependsOn: readonly string[]
  agents: readonly FundsLedgerAgentDeclaration[]
  sources: readonly FundsLedgerSourceDeclaration[]
  cards: readonly FundsLedgerCardDeclaration[]
  settings: readonly FundsLedgerSettingDeclaration[]
  entrypoints?: readonly CapabilityEntrypointDeclaration[]
  internalTools?: readonly CapabilityEntrypointDeclaration[]
  texts?: Readonly<{ module: string }>
  notifications?: CapabilityNotificationsDeclaration
  analysis?: CapabilityAnalysisDeclaration
  runtime?: Readonly<{ configure: Readonly<{ module: string; export: string }> }>
  readPorts?: Readonly<{ module: string; export: string }>
  ipc?: readonly Readonly<{ id: string; channel: string }>[]
}>

export type FundsLedgerSettingDeclaration = Readonly<{
  id: string
  /** 设置面标题（两语）；设置中心在模块内有多个设置面时用它做子导航。 */
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  /** 相对包根、必须在 `./settings/` 下；文件名（去扩展名）即 `ui/index.ts` 的导出名。 */
  component: string
  /** 本设置面配置的本包源项（manifest `sources` 的非空子集；非源项类设置可不写）。 */
  sources?: readonly string[]
}>

export type FundsLedgerCardDeclaration = Readonly<{
  id: string
  /** 渲染层组件：包内相对路径 + 具名导出（校验会查文件存在）。 */
  component?: Readonly<{ module: string; export: string }>
  detail?: Readonly<{ module: string; export: string }>
  data?: Readonly<{ entrypoint?: string; entrypoints?: readonly string[] }>
}>

export type FundsLedgerSourceDeclaration = CapabilitySourceEntry

export const fundsLedgerCapabilityManifest: FundsLedgerCapabilityManifest = Object.freeze({
  runtime: Object.freeze({ configure: Object.freeze({ module: './entry/configureFundsLedgerRuntime.ts', export: 'configureFundsLedgerRuntime' }) }),
  id: 'funds-ledger',
  version: 9,
  name: Object.freeze({ 'zh-CN': '资金账房', 'en-US': 'Funds ledger' }),
  /**
   * `etfFlows` 的连续交易日判据取 `@capabilities/event-watch/browser`，同层走入口。
   * `market-watch` 是分析侧真实依赖：价格读数/背离事实与 `isMarketReactionFact` 判据都取对方入口。
   */
  dependsOn: Object.freeze(['event-watch', 'market-watch']),
  agents: fundsLedgerAgentDeclarations,
  notifications: Object.freeze({ events: fundsLedgerNotificationEvents }),
  /** 能力分析钩子贡献（第 2 类）：触发键 / 可读名 / 缺口与读数词 / 两档 profile / 对话 / 署名。 */
  analysis: Object.freeze({
    hooks: Object.freeze({ module: './analysis/hooks.ts', export: 'fundsLedgerAnalysisHookContributions' }),
    hooksSwitch: Object.freeze({ module: './analysis/hooksSwitch.ts', export: 'fundsLedgerAnalysisHooksSwitch' })
  }),
  /** 资金卡两语文案表（T1）：manifest 的 `texts.module` 指向包内 i18n 入口。 */
  texts: Object.freeze({ module: './i18n/index.ts' }),
  internalTools: Object.freeze([
    Object.freeze({
      id: 'get_capital_conditions_snapshot',
      access: 'internal' as const,
      tool: Object.freeze({ module: './tools/dashboardFactTools.ts', export: 'capitalConditionsTool' }),
      handler: Object.freeze({ module: './tools/dashboardFactTools.ts', export: 'handleGetCapitalConditionsSnapshot' })
    })
  ]),
  /** 公开读口（§4.1.19 ① / §4.1.20.2）：资金面快照读口对象与入口方法。 */
  entrypoints: Object.freeze([
    Object.freeze({
      id: 'queryCapitalConditionsSnapshot',
      access: 'public' as const,
      handler: Object.freeze({
        module: './public-query/capitalConditionsReadPorts.ts',
        export: 'queryCapitalConditionsSnapshot'
      })
    })
  ]),
  readPorts: Object.freeze({
    module: './public-query/capitalConditionsReadPorts.ts',
    export: 'fundsLedgerReadPorts'
  }),
  /** 资金面快照 IPC 通道声明（通道值 = 产品 `contracts/productServiceRoutes.ts` 既有值，零变化）。 */
  ipc: Object.freeze([
    Object.freeze({
      id: 'fundsLedger.queryCapitalConditionsSnapshot',
      channel: FUNDS_LEDGER_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot
    })
  ]),
  sources: fundsLedgerSourceEntries,
  /** 资金卡（稳定币与 ETF 净流同一张面板）；弹层在卡内，故无 `detail`。 */
  cards: Object.freeze([
    Object.freeze({
      id: 'capital-conditions',
      component: Object.freeze({
        module: './ui/CapitalConditionsPanel.tsx',
        export: 'CapitalConditionsPanel'
      })
    })
  ]),
  /** capital 三格源项配置（稳定币、ETF、ETF 备用）；界面与文案随包 `settings/`，旧抽屉这一轮不切换。 */
  settings: Object.freeze([
    Object.freeze({
      id: 'capital',
      title: Object.freeze({ 'zh-CN': '资金面', 'en-US': 'Capital' }),
      component: './settings/CapitalSourceSettings.tsx',
      sources: Object.freeze(['defillama-stablecoins', 'cryptoetf-etf-flows', '0xrouter-aggregate-provider'])
    })
  ])
})

export { fundsLedgerAgentRoles } from './agents/roles'

export { agentPersona as fundsLedgerPersona } from './agents/persona'

export { fundsLedgerActorDeclaration } from './contracts/workLogActorDeclaration'
