/**
 * 市场分析请求入口的产品身份（数据）：作业 id 派生用 productId 与前缀，组/拒绝 id 前缀，
 * 族组类型与冻结作业标题。机制在平台装配 `analysisRunCapabilityWiring`，这里只留产品口径。
 */
export const marketAnalysisInitialRequestIdentity = Object.freeze({
  productId: 'market-intelligence',
  definitionIdPrefix: 'market-analysis:manual-freeze:',
  familyGroupType: 'macro' as const,
  eventGroupIdPrefix: 'mi-eg-',
  refusalIdPrefix: 'mi-rr-',
  freezeJobTitleOf: (input: Readonly<{ analysisPhase: string }>) => input.analysisPhase === 'correction'
    ? 'Refresh market analysis snapshot'
    : 'Freeze first market analysis snapshot'
})
