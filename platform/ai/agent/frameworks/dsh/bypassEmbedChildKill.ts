import type { ChildProcess } from 'node:child_process'

/**
 * 收一个子进程：先 SIGTERM，宽限期后仍在就 SIGKILL。
 *
 * 为什么单独成模块：这段是「怎么收」而不是「什么时候收」——生命周期状态机在
 * `bypassEmbedProcess.ts`，这里只做一次有界的终止动作，好单测、也好复用。
 *
 * 两条必须带着的细节：
 *  - 「这次是我们自己杀的」记在**那个进程对象自己**身上（`markIntentional`），不能是共享标记：
 *    下一代 spawn 之后旧进程才退出的情况真实存在（2026-12-09），共享标记那时已经被重置；
 *  - 宽限期定时器 `unref`，且进程真退出时清掉，绝不让一次 kill 拖住应用退出。
 */
export function terminateChild(input: {
  child: ChildProcess | null
  kill: (pid: number, signal: NodeJS.Signals) => void
  graceMs: number
  markIntentional: (child: ChildProcess) => void
}): void {
  const current = input.child
  if (current === null) return
  input.markIntentional(current)
  if (current.pid === undefined) return
  const pid = current.pid
  try {
    input.kill(pid, 'SIGTERM')
  } catch {
    return
  }
  const timer = setTimeout(() => {
    try {
      input.kill(pid, 'SIGKILL')
    } catch {
      /* 已经退出 */
    }
  }, input.graceMs)
  timer.unref?.()
  current.once('exit', () => {
    clearTimeout(timer)
  })
}
