import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 源码级守卫：composition 必须**经由 builder** 调 roster。
 *
 * 为什么需要它：2026-12-05 真机事故是「接线漏传 existingBots」，用例当时全绿，因为用例直接调的是
 * roster 函数、自己把入参造齐了。上一笔补了 `buildRosterRunInput` + 断言它的返回键，但**没有人保证
 * composition 真的走 builder** —— 将来有人图省事在 onReady 里手写那七个字段，测试照样全绿，
 * 同一个 bug 会第二次发生。这条守卫就是堵这个洞（与「读源码断言选择器仍在」同类，不新造机制）。
 */

const compositionSource = readFileSync(
  join(process.cwd(), 'platform/desktop/main/composition/bypassEmbed.ts'),
  'utf8'
)

/** 取出 `ensureDsBotRoster({ ... })` 那次调用的实参文本（到第一个 `})` 为止，够断言用）。 */
function ensureCallArgs(): string {
  const match = /ensureDsBotRoster\(\{([\s\S]*?)\n\s*\}\)/.exec(compositionSource)
  return match?.[1] ?? ''
}

describe('接线源码守卫：调 roster 必须经由 builder', () => {
  it('onReady 里调用了 buildRosterRunInput', () => {
    expect(compositionSource).toContain('buildRosterRunInput(')
  })

  it('ensureDsBotRoster 的实参是 builder 结果展开，不是手写字段', () => {
    const args = ensureCallArgs()
    expect(args.length).toBeGreaterThan(0)
    // 必须展开 builder 的返回值
    expect(args).toContain('...rosterInput')
    // 这几个字段一旦在手写形状里出现，就说明绕过了 builder
    for (const field of ['existingBots', 'chiefRename', 'chiefInstructions', 'rosterMap', 'onRosterMap']) {
      expect(args).not.toContain(`${field}:`)
    }
  })
})
