/**
 * 旧路径转发壳（signals 分发机制批）：
 * - 信号读口与「按规则窗口配对」的公共形状在 `@capabilities/shared-contracts`；
 * - 各条腿的 producer（读口 → 规则）归各自能力：持仓 / 费率 → derivatives，ETF → funds-ledger，
 *   日历惊喜 → event-watch。
 * 这里只按旧签名把类型与成员再导出，旧消费方一行不改；到期随旧路径清理批删除。
 */
import type {
  ModuleSignalProducer as SharedModuleSignalProducer,
  ModuleSignalQuery as SharedModuleSignalQuery
} from '@capabilities/shared-contracts'
import type { ModuleSignalModuleId } from '@capabilities/briefing/browser'

export { withRuleWindow } from '@capabilities/shared-contracts'
export type ModuleSignalQuery = SharedModuleSignalQuery<ModuleSignalModuleId>
export type ModuleSignalProducer = SharedModuleSignalProducer<ModuleSignalModuleId>

export {
  createOpenInterestSignalQuery,
  createFundingSignFlipSignalQuery
} from '@capabilities/derivatives/browser'
export { createEtfFlowAnomalySignalQuery } from '@capabilities/funds-ledger/browser'
export { createCalendarSignalQuery } from '@capabilities/event-watch/browser'
