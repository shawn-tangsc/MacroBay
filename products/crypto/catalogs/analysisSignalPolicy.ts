import type { SignalAnalysisPolicy } from '@platform/ai/analysis-run/run/signalAnalysisRequest'

/**
 * 市场分析信号入口的产品策略数据（纯数据，无逻辑/副作用）。
 *
 * 机制在平台 `platform/desktop/main/analysisRunCapabilityWiring`（`createSignalAnalysisRequestForProduct`）；
 * 这里只留产品口径：原因码表、组键前缀/锚规则、状态机唤醒前缀、解读类别与冻结作业身份。
 */
export const marketAnalysisSignalEventGroupPolicy = Object.freeze({
  version: 'cryptoMarketAnalysisTriggerPolicy.v1',
  mergeWindowMs: 20 * 60 * 1_000,
  reviewWindowMs: 120 * 60 * 1_000
})

export const marketAnalysisSignalPolicy: SignalAnalysisPolicy = Object.freeze({
  version: 'marketAnalysisSignalEntry.v1',
  mergeKeyPrefix: 'signal' as const,
  freezeUnavailableReasonCode: 'signal-freeze-unavailable' as const,
  batchOversizedReasonCode: 'signal-batch-oversized' as const,
  queuedReasonCodes: Object.freeze({ medium: 'signal-medium-triggered', high: 'signal-high-triggered' }),
  queuedRuleReasonCodes: Object.freeze([
    Object.freeze({ moduleId: 'market-state', ruleIdPrefix: 'sharp-move', code: 'market-state-sharp-move' }),
    Object.freeze({ moduleId: 'market-state', ruleIdPrefix: 'range-break', code: 'market-state-range-break' }),
    Object.freeze({ moduleId: 'market-state', ruleIdPrefix: 'reading-flip', code: 'market-state-reading-flip' }),
    Object.freeze({ moduleId: 'market-state', ruleIdPrefix: 'reading-no-match', code: 'market-state-no-match' }),
    Object.freeze({ moduleId: 'news-sentiment', ruleIdPrefix: 'body-missing', code: 'escalated-body-missing' })
  ])
})

export const marketAnalysisSignalWiring = Object.freeze({
  productId: 'market-intelligence',
  freezeDefinitionIdPrefix: 'market-analysis:signal-freeze:',
  freezeTitle: 'Freeze signal analysis snapshot',
  eventGroupPolicy: marketAnalysisSignalEventGroupPolicy,
  policy: marketAnalysisSignalPolicy,
  mergeKeyRules: Object.freeze({
    mergeKeyPrefix: 'signal',
    storyAnchor: Object.freeze({
      moduleId: 'news-sentiment',
      prefixes: Object.freeze(['story:', 'item:'])
    }),
    releaseAnchorModuleId: 'macro-calendar'
  }),
  stateMachineWakeTriggerKeyPrefix: 'signal.market-state.range-break-',
  interpretation: Object.freeze({
    newsModuleId: 'news-sentiment',
    newsGroupTypes: Object.freeze(['sentiment'] as const)
  })
})
