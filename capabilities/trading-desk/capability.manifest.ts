/**
 * trading-desk（亥猪 · 交易厅）的能力包声明（Chief 2026-12-19：先落占位包）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（2026-12-19）：
 * - 本包是**占位**：交易功能未实现、未启用，只有声明、技能与说明；不写功能代码、不改任何行为。
 * - `agents` 的**唯一真源是本包的 `agents/roles.ts`**；显示元数据沿用产品 `contracts/agentRoles.ts`
 *   的亥猪行（标题 / 岗位名 / 颜色 / 排序）。产品表这轮不删、保留旧行双轨（C3 才切注册表），
 *   漂移由产品侧 `tradingDeskPackageManifest.test.ts` 钉住。
 * - `cards` 暂不声明：空态卡片等界面设计给形态、用户点头后再做（Chief 口径）。
 * - 无 `sources` / `entrypoints` / `jobs`：交易功能还没实现，声明跑在实现前面只会长出假入口。
 */
import {
  TRADING_DESK_PIG_AGENT_ID, tradingDeskAgentDeclarations, type TradingDeskAgentDeclaration
} from './agents/roles'

export { TRADING_DESK_PIG_AGENT_ID, tradingDeskAgentDeclarations, type TradingDeskAgentDeclaration }

export type TradingDeskCapabilityManifest = Readonly<{
  id: string
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  summary: Readonly<{ 'zh-CN': string; 'en-US': string }>
  dependsOn: readonly string[]
  agents: readonly TradingDeskAgentDeclaration[]
}>

export const tradingDeskCapabilityManifest: TradingDeskCapabilityManifest = Object.freeze({
  id: 'trading-desk',
  version: 1,
  name: Object.freeze({ 'zh-CN': '交易厅', 'en-US': 'Trading floor' }),
  summary: Object.freeze({
    'zh-CN': '做量化交易策略、回测与 Polymarket 套利：把规则写成可检验的策略、在历史上扣完成本去验、算预测市场的价差；不下单、不承诺收益。',
    'en-US': 'Builds testable trading rules, backtests them net of costs, and prices Polymarket spreads; places no orders and promises no returns.'
  }),
  /** 交易只读已有读数与自家数据，不与其它能力包有 import。 */
  dependsOn: Object.freeze([]),
  agents: tradingDeskAgentDeclarations
})

export { tradingDeskAgentRoles } from './agents/roles'

export { agentPersona as tradingDeskPersona } from './agents/persona'

export { tradingDeskActorDeclaration } from './contracts/workLogActorDeclaration'
