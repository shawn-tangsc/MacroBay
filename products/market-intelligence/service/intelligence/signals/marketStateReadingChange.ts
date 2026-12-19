/**
 * 搬迁转发壳（A4 `market-watch`）：正文在 `capabilities/market-watch/signals/marketStateReadingChange.ts`。
 *
 * 产品旧消费方（含渲染层 `readingScenarioIds`）这一轮一行不改；A9 删旧时删本文件。
 */
export {
  READING_CHANGE,
  createReadingChangeSignalsQuery,
  readingChangeRuleIds,
  readingChangeSignals,
  readingChangeUnavailableSignals,
  readingScenarioIds,
  type ReadingChangeConfirmation,
  type ReadingChangeKind,
  type ReadingChangeTick,
  type ReadingLanded,
  type ReadingScenarioId,
  type ReadingState
} from '@capabilities/market-watch/browser'
