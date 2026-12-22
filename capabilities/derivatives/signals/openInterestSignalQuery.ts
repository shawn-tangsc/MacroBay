import type { ModuleSignalQuery } from '@capabilities/shared-contracts'
import { withRuleWindow } from '@capabilities/shared-contracts'
import type { OpenInterestHistoryResult, OpenInterestWindow } from '../contracts/openInterestHistory'
import { openInterestSignalsFromHistory } from '../analysis/openInterestSignals'

/**
 * 持仓强平代理这条腿的读口：读持仓卡同一份历史，按规则自己的窗口配对。
 *
 * 不属于任何规则本身——规则在 `analysis/openInterestSignals`，这里只把读口接到信号形状上，
 * 并把一次抛出的读记成 `unavailable` 而不是安静（空列表会让卡片说「什么都没有」）。
 */
export function createOpenInterestSignalQuery(deps: Readonly<{
  readHistory: (input: Readonly<{ asOf: string; window: OpenInterestWindow }>) => Promise<OpenInterestHistoryResult>
}>): ModuleSignalQuery<'open-interest'> {
  return {
    async query(input) {
      try {
        // 判定窗口固定 24 小时，不跟卡片页签：历史在图上，现状在标题旁。
        const reading = await deps.readHistory({ asOf: input.asOf, window: '24h' })
        return withRuleWindow(openInterestSignalsFromHistory(reading, input.asOf), 1)
      } catch {
        // A thrown read is a failed read, not a quiet market: it must reach the card as `unavailable`
        // instead of an empty list, which is what a reader would read as "nothing happened".
        return withRuleWindow(openInterestSignalsFromHistory({ state: 'unavailable', failureCode: 'open-interest-history-query-unavailable' }, input.asOf), 1)
      }
    }
  }
}
