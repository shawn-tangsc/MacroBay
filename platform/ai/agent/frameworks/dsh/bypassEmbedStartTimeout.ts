/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 「启动超时到了，该不该杀掉子进程」的判据（唯一一处，2026-12-16 真机之后抽出来）。
 *
 * 背景：30 秒的定时器在主线程卡了 232 秒之后才跑；那一刻子进程已经活了 4 分钟，地址就在管道里
 * 等着被读。它被判成 `start-timeout` 并杀掉，随后那行迟到的地址又把状态改回 `ready`——端口没人听，
 * 界面一直显示「已就绪」，所有调用 `ERR_CONNECTION_REFUSED`。
 *
 * 所以「超时」要先分两种：
 *  - `late`：定时器自己迟到得很明显 ⇒ 主线程被卡过，这一次等待不是子进程的证据，**不许杀**；
 *  - `expired`：事件循环正常、等满整段还没有地址 ⇒ 这一代确实没起来。
 *
 * 只覆盖启动窗口，不是网络抖动的通用兜底。
 */
export const START_TIMER_STALL_TOLERANCE_MS = 5_000

/** 卡顿期间给慢启动子进程的额外宽限（从发起启动算起的总上界）。超过这个总时长才真判超时。 */
export const START_STALL_GRACE_MS = 240_000

export type StartTimeoutVerdict =
  /** 定时器迟到：不是子进程的证据。`waitedMs` 是它已经跑了多久。 */
  | Readonly<{ kind: 'late'; overshootMs: number; waitedMs: number }>
  /** 等满整段仍无地址：这一代没起来。 */
  | Readonly<{ kind: 'expired' }>

export function decideStartTimeoutVerdict(input: Readonly<{
  /** 这一代子进程的启动时刻。 */
  startedAt: number
  /** 这一次定时器「本该」触发的时刻。 */
  dueAt: number
  /** 定时器真正被调用的时刻。 */
  now: number
  startTimeoutMs: number
}>): StartTimeoutVerdict {
  const overshootMs = input.now - input.dueAt
  const waitedMs = input.now - input.startedAt
  if (overshootMs > START_TIMER_STALL_TOLERANCE_MS && waitedMs < input.startTimeoutMs + START_STALL_GRACE_MS) {
    return { kind: 'late', overshootMs, waitedMs }
  }
  return { kind: 'expired' }
}

/** 迟到之后的下一个判死时刻：从启动算起的「超时 + 卡顿宽限」。 */
export function lateStartDeadline(startedAt: number, startTimeoutMs: number): number {
  return startedAt + startTimeoutMs + START_STALL_GRACE_MS
}
