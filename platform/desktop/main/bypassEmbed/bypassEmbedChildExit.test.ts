import { describe, expect, it } from 'vitest'

import { childExitLogFields, decideChildExit } from './bypassEmbedChildExit'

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
