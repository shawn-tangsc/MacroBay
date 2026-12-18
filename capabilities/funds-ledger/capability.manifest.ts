/**
 * funds-ledger（未羊 · 资金账房）的能力包声明（设计 §11.5，W1 第一只）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（2026-12-19，F1）：
 * - `agents` 的**唯一真源是本包的 `agents/roles.ts`**（双轨：产品 `contracts/agentRoles.ts` 仍是运行时
 *   名册，C3 才切注册表；漂移由产品侧 `fundsLedgerPackageManifest.test.ts` 钉住）。
 * - `cards` / `sources` / `entrypoints` / `texts` 在本包后续批次（域代码、G11-4 两支 parser、资金卡与
 *   资金详情搬入）落地时逐项补声明并升 `version`：此刻写它们就指向还不存在的包内文件，校验会红。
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
}>

export const fundsLedgerCapabilityManifest: FundsLedgerCapabilityManifest = Object.freeze({
  id: 'funds-ledger',
  version: 1,
  name: Object.freeze({ 'zh-CN': '资金账房', 'en-US': 'Funds ledger' }),
  /** 与日历 / 发帖无交集（§11.5.1）：站点底座不是能力 id，故这里为空。 */
  dependsOn: Object.freeze([]),
  agents: fundsLedgerAgentDeclarations
})
