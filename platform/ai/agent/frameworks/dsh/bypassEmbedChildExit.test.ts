import { describe, expect, it } from 'vitest'

import { childExitLogFields, decideChildExit, resolveChildExit } from './bypassEmbedChildExit.ts'

const crash = { code: 1, signal: null, uptimeMs: 1_000, intentional: false }

describe('嵌入宿主子进程退出', () => {
  it('非主动退出、还没自动拉过 → 5 秒后拉一次', () => {
    expect(decideChildExit(crash, 0)).toEqual({ action: 'restart', delayMs: 5_000 })
  })

  it('已经自动拉过一次又掉了 → 放弃，不搞崩溃循环', () => {
    expect(decideChildExit(crash, 1)).toEqual({ action: 'give-up' })
  })

  it('我们主动 stop / restart 的退出 → 什么都不做', () => {
    expect(decideChildExit({ ...crash, intentional: true }, 0)).toEqual({ action: 'none' })
  })

  it('退出日志带 code / signal / uptimeMs / intentional 四项', () => {
    expect(childExitLogFields({ code: null, signal: 'SIGKILL', uptimeMs: 3_600_000, intentional: false }))
      .toEqual({ code: null, signal: 'SIGKILL', uptimeMs: 3_600_000, intentional: false })
  })
})

describe('嵌入宿主子进程退出：代际', () => {
  const base = { code: 0, signal: null, startedAt: 1_000, now: 1_200, intentional: true, attempts: 0 }

  it('当前代退出 → 按 facts 决定（这里是我们自己杀的，所以什么都不做）', () => {
    const exit = resolveChildExit({ ...base, isCurrent: true })
    expect(exit.superseded).toBe(false)
    expect(exit.decision).toEqual({ action: 'none' })
    expect(exit.logFields).toEqual({ code: 0, signal: null, uptimeMs: 200, intentional: true })
  })

  it('上一代迟到的退出 → 标 superseded，且不给决定（不许拉起、不许改这一代）', () => {
    const exit = resolveChildExit({ ...base, isCurrent: false })
    expect(exit.superseded).toBe(true)
    expect(exit.decision).toBeNull()
    expect(exit.logFields).toMatchObject({ superseded: true, uptimeMs: 200 })
  })

  it('uptime 按这个子进程自己的启动时刻算，不用共享变量', () => {
    expect(resolveChildExit({ ...base, startedAt: 5_000, now: 5_010, isCurrent: true }).logFields.uptimeMs).toBe(10)
  })
})
