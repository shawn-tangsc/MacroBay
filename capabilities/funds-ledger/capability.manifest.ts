/**
 * funds-ledger（未羊 · 资金账房）的能力包声明（设计 §11.5，W1 第一只）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（2026-12-19，F4）：
 * - `agents` 的**唯一真源是本包的 `agents/roles.ts`**（双轨：产品 `contracts/agentRoles.ts` 仍是运行时
 *   名册，C3 才切注册表；漂移由产品侧 `fundsLedgerPackageManifest.test.ts` 钉住）。
 * - `dependsOn: ['event-watch']` 是真实依赖：`contracts/etfFlows.ts` 的「连续美股交易日」判据取自
 *   丑牛包的浏览器入口，不是重复实现的一份。
 * - `sources` 两条 parser 都已住在包里：DeFiLlama TVL（G11-4）与 CryptoETF 资金流（域批次后补搬）。
 * - `cards` 只声明随卡搬入的那个组件；弹层在卡内，所以没有 `detail`。`texts` 不建表：文案由产品挂载处
 *   注入解析器（同 we-media 的做法）。`entrypoints` 无新增。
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
  cards: readonly FundsLedgerCardDeclaration[]
}>

export type FundsLedgerCardDeclaration = Readonly<{
  id: string
  /** 渲染层组件：包内相对路径 + 具名导出（校验会查文件存在）。 */
  component?: Readonly<{ module: string; export: string }>
  detail?: Readonly<{ module: string; export: string }>
  data?: Readonly<{ entrypoint?: string; entrypoints?: readonly string[] }>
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
  version: 5,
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
    }),
    Object.freeze({
      id: 'cryptoetf-etf-flows',
      source: 'cryptoetf',
      endpoint: 'https://api.cryptoetf.today/api/v1/flows/{asset}/funds',
      cadence: '10m',
      parser: Object.freeze({ module: './sources/cryptoEtfFundsParser.ts', export: 'parseCryptoEtfFundsResponse' })
    })
  ]),
  /** 资金卡（稳定币与 ETF 净流同一张面板）；弹层在卡内，故无 `detail`。 */
  cards: Object.freeze([
    Object.freeze({
      id: 'capital-conditions',
      component: Object.freeze({
        module: './ui/CapitalConditionsPanel.tsx',
        export: 'CapitalConditionsPanel'
      })
    })
  ])
})
