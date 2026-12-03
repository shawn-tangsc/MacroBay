/**
 * 过程流（账本 → 界面）的文案形状。
 *
 * 单独一支而不是塞进 `agentTextTypes.ts`：那个文件是 Agent 渲染层的体积门禁对象（>360 行即红），
 * 而这一屏的句子只会越加越多。`AgentText` 用交集合并它（`& AgentTextProcess`），
 * 与 `AgentTextWorkbench` 同一套做法。
 */
export type AgentTextProcess = {
  processFlow: {
    title: string
    open: string
    loading: string
    neverRecorded: string
    turnNotStarted: string
    emptyIndex: string
    detailPrompt: string
    detail: Record<'what' | 'got' | 'state', string>
    kind: Record<
      | 'turnStart'
      | 'turnEnd'
      | 'assistantText'
      | 'toolCall'
      | 'toolResult'
      | 'approvalRequest'
      | 'approvalDecision'
      | 'runtimeDiagnostic'
      | 'unknown'
      | 'other',
      string
    >
    cause: Record<'reader' | 'channel' | 'scheduled', string>
    status: Record<
      'ok' | 'error' | 'denied' | 'timeout' | 'cancelled' | 'success' | 'paused' | 'failed',
      string
    >
    fields: {
      tool: string
      product: string
      callId: string
      duration: string
      errorCode: string
      model: string
      outcome: string
      subtype: string
      approval: string
      noOutput: string
      truncatedTail: (count: number) => string
    }
    source: Record<'runtime' | 'product', string>
  }
}
