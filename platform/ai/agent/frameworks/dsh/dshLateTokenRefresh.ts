import type { GroupTaskRecordRevision, GroupTaskRun } from './dshGroupTaskRuntime.ts'

/**
 * 收口后一次短延迟 token 补写（§9.36.7 裁定，2026-12-26）：
 * 每单只排一次 120s（unref，不是 job、不轮询、不重试）；到点用 `tokensRefreshOnly: true` 再交给业务
 * 受保护写者——由它重读 usage、有变化才追加一版只改 tokens（无变化由业务侧不写）。
 * 应用提前退出就靠下一次任意写入顺带刷新，不做回填。
 */
export function createLateTokenRefreshScheduler(input: Readonly<{
  refresh?: (run: GroupTaskRun) => void
  delayMs?: number
}>): (run: GroupTaskRun) => void {
  let scheduled = false
  return (run) => {
    if (input.refresh === undefined || scheduled) return
    scheduled = true
    const timer = setTimeout(() => {
      input.refresh?.(run)
    }, input.delayMs ?? 120_000)
    timer.unref?.()
  }
}

/** 运行时用的 record 包装：正常写原样转发，终态写后顺带排一次 120s 的 token 补写。 */
export function createRecordWithTokenRefresh(input: Readonly<{
  record?: (run: GroupTaskRun, revision: GroupTaskRecordRevision) => void
  refresh?: (run: GroupTaskRun) => void
  delayMs?: number
}>): (run: GroupTaskRun, revision: GroupTaskRecordRevision) => void {
  const schedule = createLateTokenRefreshScheduler(input)
  return (run, revision) => {
    input.record?.(run, revision)
    if (revision.status !== 'running') schedule(run)
  }
}
