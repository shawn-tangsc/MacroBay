import type { SignalAnalysisRequest, SignalAnalysisOutcome } from '../jobs/requestSignalAnalysis'
import type { NewsSentimentRecord } from '../schema/newsSentiment'
import type { NewsSentimentEscalationRow } from '../analysis/newsSentimentTriggerPolicy'
import { newsSentimentEscalationSignalOf, newsSentimentSignalOf, newsSentimentSignalWindow } from '../signals/newsSentimentSignals'

/**
 * 新闻线的两条**事件驱动**入口：判定落库即排、待升级行写下即排。
 *
 * 抽成一处的理由：装配文件贴着 500 行门禁；更要紧的是这两条是同一个入口的两种输入，
 * 判据（`newsSentimentSignalOf` / `newsSentimentEscalationSignalOf`）都只调一次，
 * 装配处不该各写一遍「拼信号 → 开窗 → 请求」。
 *
 * 口径：
 * - 判定那条按 `scoredAt` 判，待升级那条按行自己的 `createdAt` 判（拿不到发布时间时由策略放行）；
 * - 两条都**不判限额**：额度在预算层，这里只负责把信号交出去；
 * - 待升级那条入队后标 `handled`——同一条升级只排一次；`disabled` 不标（一条都没进账本）。
 */
export function newsSentimentEventTriggers(input: Readonly<{
  requestAnalysis: (request: SignalAnalysisRequest) => Promise<SignalAnalysisOutcome>
  enabledAt: () => string | undefined
  markEscalationHandled?: (itemId: string, at: string) => void
  now?: () => string
}>): Readonly<{
  analysis: (record: NewsSentimentRecord) => Promise<void>
  escalation: (row: NewsSentimentEscalationRow) => Promise<void>
}> {
  const send = async (signals: Parameters<typeof newsSentimentSignalWindow>[0]): Promise<SignalAnalysisOutcome | undefined> => {
    const [entry] = newsSentimentSignalWindow(signals)
    if (entry === undefined) return undefined
    return input.requestAnalysis({ signals: [entry], groupType: 'sentiment' })
  }
  return {
    analysis: async (record) => {
      const signal = newsSentimentSignalOf(record, { asOf: record.scoredAt, enabledAt: input.enabledAt() })
      if (signal === undefined) return
      await send(signal)
    },
    escalation: async (row) => {
      const signal = newsSentimentEscalationSignalOf(row, { asOf: row.createdAt, enabledAt: input.enabledAt() })
      if (signal === undefined) return
      const outcome = await send(signal)
      if (outcome !== undefined && outcome.state !== 'disabled') {
        input.markEscalationHandled?.(row.itemId, (input.now ?? (() => new Date().toISOString()))())
      }
    }
  }
}
