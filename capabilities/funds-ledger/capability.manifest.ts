/**
 * funds-ledger（未羊 · 资金账房）的能力包声明（设计 §11.5，W1 第一只）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（2026-12-19，F3）：
 * - `agents` 的**唯一真源是本包的 `agents/roles.ts`**（双轨：产品 `contracts/agentRoles.ts` 仍是运行时
 *   名册，C3 才切注册表；漂移由产品侧 `fundsLedgerPackageManifest.test.ts` 钉住）。
 * - `dependsOn: ['event-watch']` 是真实依赖：`contracts/etfFlows.ts` 的「连续美股交易日」判据取自
 *   丑牛包的浏览器入口，不是重复实现的一份。
 * - `sources` 只声明**已经住在包里**的 parser：DeFiLlama TVL 那支随 G11-4 搬入；`cryptoetf` 的
 *   资金流 parser 要等域代码随包搬完再指，此刻指过去校验会红（`validate.ts` 查文件存在）。
 * - `cards` / `entrypoints` / `texts` 随域代码与资金卡、资金详情搬入时逐项补，并升 `version`。
 */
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
}>

export type FundsLedgerSourceDeclaration = Readonly<{
  id: string
  /** 站点 id（`defillama` 这类站点归 `capabilities/data-sources`）；不是源项目录。 */
  source: string
  endpoint: string
  /** 固定间隔才写；走 profile 预设的源项没有固定 cadence。 */
  cadence?: string
  parser?: Readonly<{ module: string; export: string }>
}>

export const fundsLedgerCapabilityManifest: FundsLedgerCapabilityManifest = Object.freeze({
  id: 'funds-ledger',
  version: 3,
  name: Object.freeze({ 'zh-CN': '资金账房', 'en-US': 'Funds ledger' }),
  /** `etfFlows` 的连续交易日判据取 `@capabilities/event-watch/browser`，同层走入口。 */
  dependsOn: Object.freeze(['event-watch']),
  agents: fundsLedgerAgentDeclarations,
  sources: Object.freeze([
    Object.freeze({
      id: 'defillama-tvl',
      source: 'defillama',
      endpoint: 'https://api.llama.fi/v2/chains',
      parser: Object.freeze({ module: './sources/defillamaParser.ts', export: 'parseDefillamaTvlPayload' })
    })
  ])
})
