/**
 * market-open（酉鸡 · 开盘钟楼）的能力包声明（设计 §11.5 / §4 #10）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（2026-12-19，① 契约/声明）：
 * - `agents` 的唯一真源是 `agents/roles.ts`；产品与平台读同一份能力注册表，
 *   漂移由产品侧 `marketOpenPackageManifest.test.ts` 钉住。
 * - `dependsOn`：`briefing`（本档导读正文，经公开入口读生成表）、`market-watch`（行情窗口）、
 *   `derivatives`（持仓与费率）、`funds-ledger`（ETF 净流）、`sentiment`（情绪与期权偏斜）、
 *   `event-watch`（日历事件）。
 * - `skills` / `cards` / `surfaces` / `texts` 随各自层补（⑤ / ⑦），文件没到位前不声明假入口。
 * - 读者无可配设置：三场开盘时刻固定、分析总开关是产品级，不建 `settings/`。
 */
import type { CapabilityAnalysisDeclaration } from '@platform/capability-registry/types'
import {
  MARKET_OPEN_ROOSTER_AGENT_ID, marketOpenAgentDeclarations, type MarketOpenAgentDeclaration
} from './agents/roles'
import { MARKET_OPEN_SESSION_SLOTS_JOB, MARKET_OPEN_VERDICT_WATCH_JOB } from './jobs/jobIds'
import { marketOpenNotificationEvents } from './notifications/events'

export { MARKET_OPEN_ROOSTER_AGENT_ID, marketOpenAgentDeclarations, type MarketOpenAgentDeclaration }

export type MarketOpenCapabilityManifest = Readonly<{
  id: string
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  summary: Readonly<{ 'zh-CN': string; 'en-US': string }>
  dependsOn: readonly string[]
  agents: readonly MarketOpenAgentDeclaration[]
  analysis?: CapabilityAnalysisDeclaration
  notifications?: Readonly<{ events?: readonly import('@platform/notifications/contracts/notificationEventCatalog').NotificationEventDeclaration[] }>
  runtime?: Readonly<{ configure: Readonly<{ module: string; export: string }> }>
  readPorts?: Readonly<{ module: string; export: string }>
  jobs?: readonly Readonly<{ id: string }>[]
}>

export const marketOpenCapabilityManifest: MarketOpenCapabilityManifest = Object.freeze({
  runtime: Object.freeze({ configure: Object.freeze({ module: './index.ts', export: 'configureMarketOpenRuntime' }) }),
  id: 'market-open',
  version: 8,
  name: Object.freeze({ 'zh-CN': '开盘钟楼', 'en-US': 'Market bell' }),
  summary: Object.freeze({
    'zh-CN': '三个开盘到点的盘前/盘中判断：过去 8 小时怎么走、是谁在推、后面 8 小时盯什么、动作。',
    'en-US': 'The call at each of the three session opens: the last eight hours, who is driving it, what to watch next, and what to do.'
  }),
  // 酉鸡新档：宏观利率/美元黄金/政策路径（macro-research）、同源价与共享币种配置（event-trade）、
  // 新闻确认（intelligence，盘中异动 R4 后续用）。intelligence 已拆掉对 market-open 的旧依赖，无环。
  dependsOn: Object.freeze([
    'briefing', 'market-watch', 'derivatives', 'funds-ledger', 'sentiment', 'event-watch',
    'macro-research', 'event-trade', 'intelligence'
  ]),
  agents: marketOpenAgentDeclarations,
  /** 进程内读口（产品读模型/复盘经 readPorts.get('market-open') 消费）。 */
  readPorts: Object.freeze({ module: './public-query/marketOpenReadPorts.ts', export: 'marketOpenReadPorts' }),
  /** 通知事件声明（能力侧；批准行由签署人加到产品批准表）。 */
  notifications: Object.freeze({ events: marketOpenNotificationEvents }),
  /** 第 2 类能力分析钩子槽位贡献（`analysis/hooks.ts`）。 */
  analysis: Object.freeze({
    hooks: Object.freeze({ module: './analysis/hooks.ts', export: 'marketOpenAnalysisHookContributions' }),
    hooksSwitch: Object.freeze({ module: './analysis/hooksSwitch.ts', export: 'marketOpenAnalysisHooksSwitch' })
  }),
  /** 三场开盘定时作业声明：作业定义由本包 `jobs/sessionSlotJobDefinition.ts` 提供，平台生成装配注册。 */
  jobs: Object.freeze([
    Object.freeze({ id: MARKET_OPEN_SESSION_SLOTS_JOB }),
    Object.freeze({ id: MARKET_OPEN_VERDICT_WATCH_JOB })
  ])
})

export { marketOpenAgentRoles } from './agents/roles'

export { agentPersona as marketOpenPersona } from './agents/persona'

export { roosterActorDeclaration } from './records/roosterRecord'
