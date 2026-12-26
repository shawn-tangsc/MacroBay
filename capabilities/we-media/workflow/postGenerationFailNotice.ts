/**
 * §9.42.4 failed 终态在生成群说明失败原因（同一既有 postMessage 出口、同一单幂等、发群失败只日志）。
 */
type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
type PostMessage = (input: Readonly<{ sessionId: string; text: string }>) => Promise<unknown>

const failedGroupNotified = new Set<string>()
const FAILED_GROUP_NOTICE_CACHE = 1000

/** 用例用：清空同一进程内的 failed 群说明幂等表。 */
export function forgetFailedGroupNoticesForTest(): void {
  failedGroupNotified.clear()
}

export async function notifyFailedGroupOnce(input: Readonly<{
  workKey: string
  roomId: string
  summary: string
  postMessage?: PostMessage
  log?: LogFn
}>): Promise<void> {
  if (input.roomId === '' || input.workKey === '' || input.postMessage === undefined) return
  if (failedGroupNotified.has(input.workKey)) return
  failedGroupNotified.add(input.workKey)
  if (failedGroupNotified.size > FAILED_GROUP_NOTICE_CACHE) {
    const oldest = failedGroupNotified.values().next().value
    if (oldest !== undefined) failedGroupNotified.delete(oldest)
  }
  const reason = input.summary.trim()
  try {
    await input.postMessage({
      sessionId: input.roomId,
      text: reason === '' ? '本单失败（原因未记录）' : `本单失败：${reason}`
    })
  } catch (error) {
    input.log?.('warn', 'post-generation-fail-group-message-failed', {
      order: input.workKey,
      message: error instanceof Error ? error.message : String(error)
    })
  }
}
