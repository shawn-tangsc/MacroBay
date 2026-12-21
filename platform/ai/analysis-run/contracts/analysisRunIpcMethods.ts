/**
 * 平台 AR 的 IPC 方法名（§4.1.20.6）。
 *
 * 注册实现 `platform/desktop/main/analysisRunIpc.ts` 与产品路由基线都从这里取，
 * 方法名只在这里写一次；产品只做聚合。
 */
export const ANALYSIS_RUN_IPC_METHODS = Object.freeze({
  getSummary: 'marketAnalysis.getSummary',
  requestInitialAnalysis: 'marketAnalysis.requestInitialAnalysis',
  requestNewsInterpretation: 'marketAnalysis.requestNewsInterpretation',
  readNewsInterpretation: 'marketAnalysis.readNewsInterpretation',
  getLatestAttempt: 'marketAnalysis.getLatestAttempt',
  calendarEventContext: 'marketAnalysis.calendarEventContext',
  getSettings: 'marketAnalysis.getSettings',
  saveSettings: 'marketAnalysis.saveSettings',
  /** 读者「发送到频道」：结论由主进程按 run id 现取。 */
  sendAnalysisConclusion: 'intelligence.sendAnalysisConclusion',
  /** 信号 + 各自分析状态一次读出（平台 AR signals 读口）。 */
  queryModuleSignalRead: 'intelligence.queryModuleSignalRead'
} as const)

export type AnalysisRunIpcMethod = (typeof ANALYSIS_RUN_IPC_METHODS)[keyof typeof ANALYSIS_RUN_IPC_METHODS]
