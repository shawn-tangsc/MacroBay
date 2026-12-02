/**
 * 渲染层首帧的**可等待信号**。
 *
 * 与 `bootMarks.ts` 的分工：那边只是观测（写了一行日志），这里把它变成「可以等」。
 * 为什么需要：启动早期的主进程长任务（源采集、回填）如果压着首帧跑，窗口先白屏、再「点不动」——
 * 读者看到的是「应用没起来」。首帧之前只该做「让窗口画出来」必须做的事。
 *
 * 信号来自渲染层自己的打点：`markRendererBoot('first-frame')` 走 `console.warn`
 * （`[boot.mark.renderer] {"mark":"first-frame",...}`），主进程的 `wireRendererProcessDiagnostics`
 * 会把 warning 级 console 转给监听者。这里只解析那一行的**结构化字段**，不匹配自然语言。
 *
 * **一定有上界**：渲染器加载失败、日志被关、或首帧打点被删掉，等待也会在超时后返回
 * `timeout`，调用方照常继续——等待首帧绝不许把启动链卡死。
 */
export type RendererFirstFrameState = 'reached' | 'timeout'

const RENDERER_BOOT_MARKER = '[boot.mark.renderer]'

let reached = false
const waiters = new Set<(state: RendererFirstFrameState) => void>()

/**
 * 这条 console 消息是不是首帧打点。
 *
 * 判据是打点里那个 `mark` 字段（结构），不是整行文本——日志前缀或 JSON 字段顺序变化都不该
 * 让它失效，也不能被一条「提到 first-frame 的普通日志」冒充。
 */
export function isRendererFirstFrameMessage(message: string): boolean {
  const markerIndex = message.indexOf(RENDERER_BOOT_MARKER)
  if (markerIndex < 0) return false
  const payloadStart = message.indexOf('{', markerIndex + RENDERER_BOOT_MARKER.length)
  if (payloadStart < 0) return false
  try {
    const payload: unknown = JSON.parse(message.slice(payloadStart))
    return typeof payload === 'object' && payload !== null && (payload as { mark?: unknown }).mark === 'first-frame'
  } catch {
    return false
  }
}

/** 首帧已画出：唤醒所有等待者。重复调用无副作用。 */
export function markRendererFirstFrame(): void {
  if (reached) return
  reached = true
  for (const resolve of [...waiters]) resolve('reached')
  waiters.clear()
}

/**
 * 等首帧，最多 `timeoutMs`。
 *
 * `timeout` 不是错误：它说明这次启动没收到首帧打点（渲染失败、日志级别被改），调用方按
 * 「别再等了」继续即可。**不许**把超时当成「首帧没到、继续阻塞」。
 */
export function waitForRendererFirstFrame(input: Readonly<{ timeoutMs: number }>): Promise<RendererFirstFrameState> {
  if (reached) return Promise.resolve('reached')
  const timeoutMs = Number.isFinite(input.timeoutMs) && input.timeoutMs >= 0 ? input.timeoutMs : 0
  return new Promise<RendererFirstFrameState>((resolve) => {
    let settled = false
    const finish = (state: RendererFirstFrameState): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      waiters.delete(finish)
      resolve(state)
    }
    const timer = setTimeout(() => finish('timeout'), timeoutMs)
    waiters.add(finish)
  })
}

/** 用例隔离：进程内只该有一个首帧。 */
export function resetRendererFirstFrameForTests(): void {
  reached = false
  waiters.clear()
}
