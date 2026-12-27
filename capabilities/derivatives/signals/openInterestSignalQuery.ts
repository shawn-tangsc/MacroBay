import type { ModuleSignalQuery } from '@capabilities/shared-contracts'
import { withRuleWindow } from '@capabilities/shared-contracts'
import type { OpenInterestHistoryResult, OpenInterestWindow } from '../contracts/openInterestHistory'
import { openInterestSignalsFromHistory } from '../analysis/openInterestSignals'
import {
  POSITIONING_OI_CONFIRM_RULE_IDS,
  createMemoryPositioningTriggerSignatureStore,
  currentPositioningTriggerStateGate,
  filterPositioningConfirmSignals,
  type PositioningTriggerSignatureStore
} from './positioningTriggerStateGate'

/**
 * 持仓强平代理这条腿的读口：读持仓卡同一份历史，按规则自己的窗口配对。
 *
 * 不属于任何规则本身——规则在 `analysis/openInterestSignals`，这里只把读口接到信号形状上，
 * 并把一次抛出的读记成 `unavailable` 而不是安静（空列表会让卡片说「什么都没有」）。
 */
export function createOpenInterestSignalQuery(deps: Readonly<{
  readHistory: (input: Readonly<{ asOf: string; window: OpenInterestWindow }>) => Promise<OpenInterestHistoryResult>
  signatureStore?: PositioningTriggerSignatureStore
  readPositionStateCombo?: (asOf: string) => Promise<string | undefined>
}>): ModuleSignalQuery<'open-interest'> {
  const fallbackStore = createMemoryPositioningTriggerSignatureStore()
  return {
    async query(input) {
      try {
        const configured = currentPositioningTriggerStateGate()
        const store = deps.signatureStore ?? configured?.store
        // 判定窗口固定 24 小时，不跟卡片页签：历史在图上，现状在标题旁。
        const reading = await deps.readHistory({ asOf: input.asOf, window: '24h' })
        const combo = await (deps.readPositionStateCombo ?? configured?.readPositionStateCombo)?.(input.asOf).catch(() => undefined)
        const signals = openInterestSignalsFromHistory(reading, input.asOf)
        const filtered = await filterPositioningConfirmSignals({
          signals, ruleIds: POSITIONING_OI_CONFIRM_RULE_IDS, store: store ?? fallbackStore,
          positionStates: combo ?? 'unknown'
        })
        return withRuleWindow(filtered, 1)
      } catch {
        // A thrown read is a failed read, not a quiet market: it must reach the card as `unavailable`
        // instead of an empty list, which is what a reader would read as "nothing happened".
        return withRuleWindow(openInterestSignalsFromHistory({ state: 'unavailable', failureCode: 'open-interest-history-query-unavailable' }, input.asOf), 1)
      }
    }
  }
}
