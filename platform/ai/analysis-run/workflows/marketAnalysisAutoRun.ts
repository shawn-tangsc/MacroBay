/**
 * 市场分析自动运行 workflow 的平台声明（从产品 workflows/ 迁入）。
 * 触发/执行归平台 analysis-run + jobs；这里只保留 id/版本/触发/写入集合的纯数据。
 */
export const marketAnalysisAutoRunWorkflowV1 = Object.freeze({
  id: 'market-analysis-auto-run-v1',
  version: 1,
  trigger: 'analysis.change',
  writes: ['market-analysis.snapshot', 'market-analysis.run', 'market-analysis.timeline'],
  ordinaryChatMessages: false
})
