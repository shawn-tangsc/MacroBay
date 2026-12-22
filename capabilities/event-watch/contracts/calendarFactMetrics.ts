/**
 * The metric names one macro-calendar fact may carry. This is the identity set a stored fact and its
 * reader must agree on, so it stays in the contract; how many calendar events a read may page
 * through is a budget and lives in `analysis/analysisRunPolicy.ts`.
 */
export const MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS = Object.freeze({
  eventName: 'event-name', lifecycleState: 'lifecycle-state', scheduledDate: 'scheduled-date',
  scheduledAt: 'scheduled-at', officialReleaseDate: 'official-release-date', actual: 'actual', previous: 'previous',
  // Market expectation. The official route has no consensus source; the 0xRouter route does,
  // and a change in expectation moves a conclusion without any released value changing.
  consensus: 'consensus',
  // Derived: actual − market expectation. The unit of this fact is the presentation unit
  // (`pp` or `relative-percent`), so a conclusion can cite the surprise instead of subtracting
  // two display strings it cannot compare.
  surprise: 'surprise',
  /** 重要性档（`high`/`medium`/`low`）：读者问「后面几小时盯哪个」就靠它；缺席＝源没给，不占位。 */
  importance: 'importance',
  /** 来源即指标名（v2 §5）：读者的数**替代** `actual` / `consensus` / `surprise`，值只出现一次。 */
  readerEnteredActual: 'reader-entered-actual',
  readerEnteredConsensus: 'reader-entered-consensus',
  readerEnteredSurprise: 'reader-entered-surprise'
} as const)
