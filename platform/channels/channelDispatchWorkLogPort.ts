/**
 * 频道应答接入统一工作记录的端口形状与安全调用（2026-12-18）。
 * 放在单独文件是为了让协调器本体不超过文件体积门禁。
 */
export type ChannelDispatchWorkLogPort = Readonly<{
  begin: (dispatchId: string) => void
  finish: (dispatchId: string) => void
  fail: (dispatchId: string, reason: string, detail?: string) => void
  stop: (dispatchId: string, reason: string, detail?: string) => void
}>

/** 记录写失败只记日志——不能把已经送出去的频道回复拖成失败。 */
export function writeChannelDispatchWorkLog(
  port: ChannelDispatchWorkLogPort | undefined,
  action: (port: ChannelDispatchWorkLogPort) => void,
  fields: Record<string, unknown>,
  log?: (event: string, fields?: Record<string, unknown>) => void
): void {
  if (port === undefined) return
  try {
    action(port)
  } catch (error) {
    log?.('channel.dispatch.work-log-failed', {
      ...fields,
      message: error instanceof Error ? error.message : String(error)
    })
  }
}

/** 取消/中止（不是超时）：写 `stop` 终态，不冒充失败。 */
export function isCancellationError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return error.name === 'AbortError' || /\b(?:abort|aborted|cancel|cancelled|canceled)\b/iu.test(error.message)
}

export function writeChannelDispatchWorkLogTerminal(
  port: ChannelDispatchWorkLogPort | undefined,
  dispatchId: string,
  event: 'finish' | 'fail' | 'stop',
  reason?: string,
  detail?: string,
  log?: (event: string, fields?: Record<string, unknown>) => void
): void {
  writeChannelDispatchWorkLog(
    port,
    (target) => {
      if (event === 'finish') target.finish(dispatchId)
      else if (event === 'fail') target.fail(dispatchId, reason ?? 'dispatch-failed-unknown', detail)
      else target.stop(dispatchId, reason ?? 'stopped', detail)
    },
    { dispatchId, event },
    log
  )
}
