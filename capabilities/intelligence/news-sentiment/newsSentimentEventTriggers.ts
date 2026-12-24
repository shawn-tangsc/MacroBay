import type { SignalRequestPort } from '../contracts/newsSentimentPorts'
import type { NewsSentimentRecord } from '../schema/newsSentiment'
import type { NewsSentimentEscalationRow } from './newsSentimentTriggerPolicy'
import { newsSentimentEscalationSignalOf, newsSentimentSignalOf, newsSentimentSignalWindow } from './newsSentimentSignals'

/**
 * 新闻线的两条**事件驱动**入口：判定落库即排、待升级行写下即排。
 *
 * 抽成一处的理由：装配文件贴着 500 行门禁；更要紧的是这两条是同一个入口的两种输入，
 * 判据都只调一次，装配处不该各写一遍「拼信号 → 开窗 → 请求」。
 *
 * 2026-12-11 改过的一条口径：升级那条**不在生产者里判**，只把行变成信号交给同一个入口——
 * 时新与冷启动由模块闸判，拒绝因此也会落一行 skipped 账本。早先在这里提前返回，真库上就成了
 * 「待升级 4 行、账本 0 条」，看不出走到哪一步。
 */
export function newsSentimentEventTriggers(input: Readonly<{
  requestAnalysis: SignalRequestPort<'news-sentiment'>['request']
  enabledAt: () => string | undefined
  markEscalationHandled?: (itemId: string, at: string) => void
  now?: () => string
  /** 结构化日志口（平台日志口）：三步埋点都从这里出去，不许裸 console。 */
  log?: (line: Readonly<Record<string, unknown>>) => void
  /** 触发请求返回后回写 dispatch（queued/duplicate/in-flight → queued；disabled → retry-wait）。 */
  onOutcome?: (record: NewsSentimentRecord, outcome: Readonly<{ state: string }> | undefined) => void
}>): Readonly<{
  analysis: (record: NewsSentimentRecord) => Promise<Readonly<{ state: string }> | undefined>
  escalation: (row: NewsSentimentEscalationRow) => Promise<void>
}> {
  const now = input.now ?? (() => new Date().toISOString())
  const emit = (line: Readonly<Record<string, unknown>>): void => input.log?.(line)
  const send = async (signal: Parameters<typeof newsSentimentSignalWindow>[0]): Promise<Readonly<{ state: string }> | undefined> => {
    const [entry] = newsSentimentSignalWindow(signal)
    if (entry === undefined) return undefined
    return input.requestAnalysis({ signals: [entry], groupType: 'sentiment' })
  }
  return {
    analysis: async (record) => {
      const signal = newsSentimentSignalOf(record, { asOf: record.scoredAt, enabledAt: input.enabledAt() })
      if (signal === undefined) return undefined
      const outcome = await send(signal)
      input.onOutcome?.(record, outcome)
      return outcome
    },
    escalation: async (row) => {
      emit({ marker: 'MI_NEWS_ESCALATION_TRIGGERED', itemId: row.itemId, publishedAt: row.publishedAt ?? null, createdAt: row.createdAt })
      let outcome: Readonly<{ state: string }> | undefined
      try {
        outcome = await send(newsSentimentEscalationSignalOf(row))
      } catch (error) {
        // 排队失败不许静默：这条升级下一次评分还会重写它，但那就不是「一次工作排一次」了。
        // 只给一个码不够——真机那次 `signal-evidence-shape-mismatch` 就是从码上猜出来的；
        // 这里把**送出去的形状**一并写下（严重度、时刻、证据里那几项数字），一眼看得出差在哪。
        emit({
          marker: 'MI_NEWS_ESCALATION_ENQUEUE_FAILED', itemId: row.itemId,
          error: error instanceof Error ? `${error.name}:${error.message}` : String(error),
          signalShape: {
            ruleId: 'body-missing',
            severity: 'high',
            observedAt: row.publishedAt ?? row.createdAt,
            valueKeys: ['bodyChars', 'attempts']
          }
        })
        return
      }
      emit({ marker: 'MI_NEWS_ESCALATION_VERDICT', itemId: row.itemId, outcome: outcome?.state ?? 'no-entry' })
      if (outcome !== undefined && outcome.state !== 'disabled') {
        input.markEscalationHandled?.(row.itemId, now())
      }
    }
  }
}
