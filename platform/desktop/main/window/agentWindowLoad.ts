/**
 * Agent 独立窗口的加载监控：把 `loadURL` 挂住、主帧 `did-fail-load` 与渲染进程崩溃
 * 都收敛成一个有边界的失败，供 `agentWindowController` 释放 opening 状态并记日志。
 */

export type AgentWindowLoadContents = Readonly<{
  loadURL: (url: string) => Promise<void>
  on: (event: string, listener: (...args: never[]) => void) => unknown
  removeListener?: (event: string, listener: (...args: never[]) => void) => unknown
}>

export class AgentWindowOpenError extends Error {
  readonly stage: string
  readonly statusReason: string

  constructor(stage: string, statusReason: string, reason: string) {
    super(reason)
    this.name = 'AgentWindowOpenError'
    this.stage = stage
    this.statusReason = statusReason
  }
}

export function openFailureOf(error: unknown, fallbackStage = 'open'): AgentWindowOpenError {
  if (error instanceof AgentWindowOpenError) return error
  return new AgentWindowOpenError(fallbackStage, 'open-failed', reasonOf(error))
}

export function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function withTimeout<T>(
  promise: Promise<T>,
  milliseconds: number,
  onTimeout: () => AgentWindowOpenError
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(onTimeout()), milliseconds)
      })
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** 日志里的 url 一律脱敏：去掉查询串里的令牌（那个地址带一次性 token）。 */
export function sanitizeAgentWindowUrl(url: string): string {
  try {
    const parsed = new URL(url)
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return '(unparsable-url)'
  }
}

/** 失败原因进日志前同样脱敏：错误消息里可能带一次性 token 的完整 URL。 */
export function sanitizeAgentWindowFailureReason(reason: string): string {
  return reason
    .replace(/https?:\/\/[^\s'"]+/gu, (url) => sanitizeAgentWindowUrl(url))
    .replace(/([?&](?:token|access_token|key|ticket|code)=)[^&\s'"]+/giu, '$1[redacted]')
}

/**
 * 跑一次 `loadURL`，以以下任一信号结束：
 * - loadURL resolve 或主帧 `did-finish-load`（成功）；
 * - 主帧 `did-fail-load`、`render-process-gone`、loadURL reject（失败）；
 * - 超时（失败，stage=timeout）。
 *
 * 事件监听在调用 loadURL 之前挂上，结束后清理；超时后迟到的 loadURL 拒绝会被吞掉。
 */
export async function runAgentWindowLoad(
  contents: AgentWindowLoadContents,
  url: string,
  timeoutMs: number
): Promise<void> {
  return await new Promise<void>((resolve, reject) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const onDidFailLoad = (...args: unknown[]): void => {
      const [, errorCode, errorDescription, , isMainFrame] = args
      if (isMainFrame === false) return
      finish(new AgentWindowOpenError(
        'did-fail-load',
        'load-failed',
        `${String(errorCode ?? 'unknown')} ${String(errorDescription ?? '')}`.trim()
      ))
    }
    const onRenderProcessGone = (...args: unknown[]): void => {
      const [, details] = args
      const reason = (details as { reason?: string } | undefined)?.reason ?? 'unknown'
      finish(new AgentWindowOpenError(
        'render-process-gone',
        'render-process-gone',
        `render process gone: ${reason}`
      ))
    }
    const onDidFinishLoad = (): void => {
      finish()
    }
    const cleanup = (): void => {
      if (timer !== undefined) clearTimeout(timer)
      contents.removeListener?.('did-fail-load', onDidFailLoad as never)
      contents.removeListener?.('render-process-gone', onRenderProcessGone as never)
      contents.removeListener?.('did-finish-load', onDidFinishLoad as never)
    }
    const finish = (error?: AgentWindowOpenError): void => {
      if (settled) return
      settled = true
      cleanup()
      if (error === undefined) resolve()
      else reject(error)
    }
    timer = setTimeout(() => finish(new AgentWindowOpenError(
      'timeout',
      'load-timeout',
      `loadURL did not finish within ${timeoutMs}ms`
    )), timeoutMs)
    contents.on('did-fail-load', onDidFailLoad as never)
    contents.on('render-process-gone', onRenderProcessGone as never)
    contents.on('did-finish-load', onDidFinishLoad as never)
    // loadURL 在超时/事件失败后可能仍 pending 或稍后拒绝；挂上处理器，避免迟到拒绝变成未处理。
    Promise.resolve()
      .then(() => contents.loadURL(url))
      .then(
        () => finish(),
        (error: unknown) => finish(new AgentWindowOpenError('load-url', 'load-failed', reasonOf(error)))
      )
  })
}
