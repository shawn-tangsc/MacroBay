import type { ModuleSignalQuery } from '@capabilities/shared-contracts'
import { withRuleWindow } from '@capabilities/shared-contracts'
import type { FundingRateHistoryResult } from '../contracts/fundingRateHistoryContracts'
import { fundingSignFlipSignalsFromHistory } from '../analysis/fundingSignFlipSignals'

/**
 * 费率符号反转这条腿的读口：读的就是费率卡那张表的结算点。
 *
 * 窗口是**两个结算点**（`amount: 2`），因为规则本身比较的就是相邻两点；多给几个点不会改变判定
 * （规则只看最后两点），但会让牌子上「这个窗口」与规则实际读的东西对不上。
 */
export function createFundingSignFlipSignalQuery(deps: Readonly<{
  readHistory: (input: Readonly<{ asOf: string }>) => Promise<FundingRateHistoryResult>
}>): ModuleSignalQuery<'funding-rate'> {
  return {
    async query(input) {
      try {
        const reading = await deps.readHistory({ asOf: input.asOf })
        return withRuleWindow(fundingSignFlipSignalsFromHistory(reading, input.asOf), 2)
      } catch {
        // A failed read is reported as failed, not as a quiet market: an empty list would claim the
        // funding rate never flipped.
        return withRuleWindow(fundingSignFlipSignalsFromHistory(
          { state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' },
          input.asOf
        ), 2)
      }
    }
  }
}
