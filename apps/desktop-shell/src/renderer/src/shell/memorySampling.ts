/**
 * 主窗渲染进程的内存采样（**纯观测**，不改任何渲染行为）。
 *
 * 为什么走渲染层：主进程那行 `window.memory` 只能按 pid 读到渲染进程的 rss，
 * 分不清是 DOM 多了、还是 JS 堆里攒了东西。这里补的三格正好分开这两种：
 * `usedMB/totalMB`（JS 堆）、`domNodes`（DOM 节点数）、`route`（当前在哪个一级页）。
 *
 * 走 `console.warn`：主进程只把 warning/error 级的 console 消息转发进 `app.log`
 * （`platform/desktop/window/rendererProcessDiagnostics.ts:135-146`），info 不落盘。
 * 与 `bootMarks.ts` 同一条路，因此这里不再新开 IPC 通道。
 *
 * 频率：dev 每 60 秒一行；生产不打——这条只为排“越用越卡”的现场，不是指标上报，
 * 生产日志里每 60 秒刷一行会盖掉真正的事件行。
 */

type ChromePerformanceMemory = {
  usedJSHeapSize: number
  totalJSHeapSize: number
}

export type RendererMemorySample = {
  event: 'window.memory.renderer'
  usedMB: number | null
  totalMB: number | null
  domNodes: number
  route: string | null
}

const MB = 1024 * 1024

function heapOf(): { usedMB: number | null; totalMB: number | null } {
  const memory = (performance as Performance & { memory?: ChromePerformanceMemory }).memory
  if (memory === undefined) return { usedMB: null, totalMB: null }
  return {
    usedMB: Math.round(memory.usedJSHeapSize / MB),
    totalMB: Math.round(memory.totalJSHeapSize / MB)
  }
}

/** 读一帧样本。导出是为了让用例直接断字段，不必去解析 console 文本。 */
export function readRendererMemorySample(route: string | null): RendererMemorySample {
  return {
    event: 'window.memory.renderer',
    ...heapOf(),
    domNodes: document.getElementsByTagName('*').length,
    route
  }
}

export type MemorySamplingOptions = {
  /** 当前一级页/页签；渲染层自己知道，主进程不知道。 */
  route?: () => string | null
  intervalMs?: number
  /** 测试注入；缺省按 `import.meta.env.DEV` 决定。 */
  enabled?: boolean
}

/**
 * 启动采样，返回停止函数（组件卸载时调用，别留一个永远在跑的 interval）。
 * 立刻先打一行：重启后第一分钟就能和主进程那行对上，不必等满一分钟。
 */
export function startMemorySampling(options: MemorySamplingOptions = {}): () => void {
  const enabled = options.enabled ?? import.meta.env.DEV === true
  if (!enabled) return () => undefined
  const intervalMs = options.intervalMs ?? 60_000
  const emit = (): void => {
    console.warn(`[window.memory.renderer] ${JSON.stringify(readRendererMemorySample(options.route?.() ?? null))}`)
  }
  emit()
  const timer = setInterval(emit, intervalMs)
  return () => clearInterval(timer)
}
