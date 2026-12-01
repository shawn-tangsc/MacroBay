/**
 * 「偏离预期」那条分析的存行与幂等键（契约见 `179-metric-deviation-analysis-design.md` §4）。
 *
 * 幂等键 `(metricKey, period, direction)`：
 * - 同一个键只跑一次模型、只存一行；
 * - 修订把方向翻过来 → 新键 → 重跑（这就是「翻转才再发」）；
 * - 通知与将来的分析详情读同一行，不再各存一份。
 *
 * 存的是**结论**（可能带降级理由），不是「跑过没有」：`fact-only` 是合法结局，
 * 读者看到的是事实那条，记录里留着为什么没有分析。
 */
import type { MetricDeviationAnalysis, MetricDeviationFailureReason } from './metricDeviationAnalysisContract'

export type MetricDeviationAnalysisState = 'analysed' | 'fact-only'

export type MetricDeviationAnalysisRow = Readonly<{
  /** 幂等键：三段用 `\u0001` 拼，不拼成可读串——可读串会有人拿它做前缀匹配。 */
  key: string
  metricKey: string
  period: string
  direction: 'above' | 'below'
  state: MetricDeviationAnalysisState
  analysis?: MetricDeviationAnalysis
  /** 只在 `fact-only` 时出现；闭集见契约。 */
  failureReason?: MetricDeviationFailureReason
  /** 这次是哪次模型调用产出的（排障用；`not-enabled` 这类没有调用就不带）。 */
  runId?: string
  createdAt: string
  updatedAt: string
}>

export type MetricDeviationAnalysisKeyInput = Readonly<{
  metricKey: string
  period: string
  direction: 'above' | 'below'
}>

/** 幂等键的唯一实现：调用点不许自己拼。 */
export function metricDeviationAnalysisKey(input: MetricDeviationAnalysisKeyInput): string {
  const parts = [input.metricKey, input.period, input.direction].map((part) => part.trim())
  if (parts.some((part) => part === '')) throw new Error('metric-deviation-analysis-key:empty-part')
  return parts.join('\u0001')
}

export type MetricDeviationAnalysisStorage = Readonly<{
  read: () => readonly MetricDeviationAnalysisRow[]
  write: (rows: readonly MetricDeviationAnalysisRow[]) => void
}>

export function createMetricDeviationAnalysisStore(storage: MetricDeviationAnalysisStorage) {
  const index = new Map<string, MetricDeviationAnalysisRow>()
  for (const row of storage.read()) index.set(row.key, row)

  const persist = () => {
    // 按写入时间排序落盘：文件可读，且同一份数据两次序列化一致（便于比对）。
    const rows = [...index.values()].sort(
      (left, right) => left.createdAt.localeCompare(right.createdAt) || left.key.localeCompare(right.key)
    )
    storage.write(rows)
  }

  return {
    /** 同键已有行就返回它——**调用方先看这里，再决定要不要花一次模型调用**。 */
    get(input: MetricDeviationAnalysisKeyInput): MetricDeviationAnalysisRow | undefined {
      return index.get(metricDeviationAnalysisKey(input))
    },
    put(row: MetricDeviationAnalysisRow): MetricDeviationAnalysisRow {
      index.set(row.key, row)
      persist()
      return row
    },
    list(): readonly MetricDeviationAnalysisRow[] {
      return [...index.values()].sort(
        (left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.key.localeCompare(right.key)
      )
    }
  }
}

export type MetricDeviationAnalysisStore = ReturnType<typeof createMetricDeviationAnalysisStore>

/** 内存版：用例与「模型没就绪」的降级路径用它，不落盘。 */
export function createInMemoryMetricDeviationAnalysisStorage(): MetricDeviationAnalysisStorage {
  let rows: readonly MetricDeviationAnalysisRow[] = []
  return {
    read: () => rows,
    write: (next) => { rows = [...next] }
  }
}
