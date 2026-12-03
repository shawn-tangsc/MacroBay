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
    /** 会话比过程记录上线还早：当时没有记，不是丢了。 */
    beforeLedger: string
    detailPrompt: string
    /** 段切换（运行时重启过，一共有几段）。 */
    epochSelectLabel: string
    epochCount: (current: number, total: number) => string
    epochBreak: string
    /** 索引右上角的计数：只数步数（不含标记行）。 */
    stepCount: (count: number) => string
    /** 「有 N 步不认识」。 */
    unknownSummary: (count: number, types: string) => string
    /** 「已折起 · N 步」。 */
    folded: (count: number) => string
    expand: string
    collapse: string
    expandFailed: string
    /** 同 toolCallId 只有 call 没有 result，且这一轮已经结束。 */
    callWithoutResult: string
    /** 读不到：按原因各一句，六种不许合并。 */
    unavailable: {
      ledgerUnavailable: string
      ledgerFuture: string
      ledgerVersionUnreadable: string
      readFailed: string
      sessionNotFound: string
      invalidInput: string
      upgradeApp: string
    }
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
    approval: {
      waiting: string
      approved: string
      denied: string
      timedOut: string
      byReader: string
      byChannel: string
      bySessionStop: string
      byRuntimeDispose: string
      waited: (duration: string) => string
      /** 时长单位也是可见文案，走 i18n，不在组件里拼 'ms' / 's' / 'min'。 */
      waitedMs: (count: number) => string
      waitedSeconds: (count: number) => string
      waitedMinutes: (count: number) => string
      who: string
    }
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
      /** 键与值之间的分隔符：中文全角冒号、英文半角冒号 + 空格。 */
      separator: string
      truncatedTail: (count: number) => string
    }
    source: Record<'runtime' | 'product', string>
  }
}
