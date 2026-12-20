import type { ModuleSignalQuery } from '@capabilities/shared-contracts'
import { withRuleWindow } from '@capabilities/shared-contracts'
import type { CapitalConditionsSnapshotResult } from '../contracts/capitalConditionsQueryTypes'
import { etfFlowAnomalyPolicy } from '../contracts/etfFlows'
import { buildEtfFlowAnomalySignal, etfFlowAnomalyUnavailableSignals } from './etfFlowAnomalySignal'

/**
 * ETF 资金流异常这条腿的读口：输入与资金面卡读同一份快照（卡的 5/20 日行与三日的规则同源），
 * 所以牌子和表不会描述不同的日子。规则本身不在这里重写——这里只把快照映射到规则的输入并返回规则结论。
 *
 * 读失败是 `unavailable`，绝不是空列表：「读不到」与「什么都没发生」是两件不同的事实。
 */
export function createEtfFlowAnomalySignalQuery(deps: Readonly<{
  readSnapshot: (input: Readonly<{ asOf: string }>) => Promise<CapitalConditionsSnapshotResult>
}>): ModuleSignalQuery<'etf-flows'> {
  return {
    async query(input) {
      try {
        const snapshot = await deps.readSnapshot({ asOf: input.asOf })
        if (snapshot.state !== 'available' || snapshot.etf.state !== 'available') {
          return withRuleWindow(etfFlowAnomalyUnavailableSignals(input.asOf), etfFlowAnomalyPolicy.windowDays)
        }
        const etf = snapshot.etf
        return withRuleWindow((['btc', 'eth'] as const).flatMap(asset => {
          const signal = buildEtfFlowAnomalySignal({ asset, rows: etf[asset].rows, asOf: input.asOf })
          return signal ? [signal] : []
        }), etfFlowAnomalyPolicy.windowDays)
      } catch {
        return withRuleWindow(etfFlowAnomalyUnavailableSignals(input.asOf), etfFlowAnomalyPolicy.windowDays)
      }
    }
  }
}
