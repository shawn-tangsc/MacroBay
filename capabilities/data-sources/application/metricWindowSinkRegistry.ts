/**
 * `onMetricWindow` 的唯一分发口：各能力（macro-research 的日频收盘、market-watch 的 CoinGecko
 * 10 分钟序列等）在 configure 时按 key 注册自己的窗口 sink；intelligence 采集管线的
 * `onMetricWindow` 默认走这里分发，能力之间不直接互调。
 *
 * 约定：
 * - 注册按 key 覆盖（同一次启动里 configure 多次/重启都幂等），空 key 直接抛；
 * - 单个 sink 失败不影响其他 sink，但失败必须以 `MI_METRIC_WINDOW_SINK_FAILED` 留在日志里，不静默吞；
 * - `resetMetricWindowSinksForTests` 只给用例清理进程级单例。
 */
export type MetricWindowSinkInput = Readonly<{
  sourceId: string
  payloadBody?: string
  payloadMetaJson?: string
}>

export type MetricWindowSink = (input: MetricWindowSinkInput) => void

const sinks = new Map<string, MetricWindowSink>()

export function registerMetricWindowSink(key: string, sink: MetricWindowSink): void {
  const normalized = key.trim()
  if (normalized === '') throw new Error('metric-window-sink-empty-key')
  sinks.set(normalized, sink)
}

export function unregisterMetricWindowSink(key: string): void {
  sinks.delete(key)
}

export function metricWindowSinkKeys(): readonly string[] {
  return [...sinks.keys()].sort()
}

export function dispatchMetricWindowSink(input: MetricWindowSinkInput): void {
  for (const [key, sink] of sinks) {
    try {
      sink(input)
    } catch (error) {
      console.error(JSON.stringify({
        marker: 'MI_METRIC_WINDOW_SINK_FAILED',
        key,
        sourceId: input.sourceId,
        reason: error instanceof Error ? error.message : String(error)
      }))
    }
  }
}

export function resetMetricWindowSinksForTests(): void {
  sinks.clear()
}
