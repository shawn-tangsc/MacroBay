import { describe, expect, it } from 'vitest'

import { NOT_CHECKED_ESCAPE, notCheckedVerdict } from './pre-commit-not-checked.mts'

/**
 * 「没检查成」不许算通过，而且**必须给出逃生口**。
 *
 * 2026-12-08：`platform/product-registry/validate.ts` 536 行进了 HEAD，而体积规则本身是对的——
 * 它走的是「没有结论就放行」那条路。这里钉两件事：
 * 1. 判定是 block（不是 pass、不是「警告后继续」）；
 * 2. 提示里带显式逃生口——被拦下却不知道怎么办的人，下一步就是去找 `--no-verify` 或关掉钩子。
 */
describe('not-checked verdict', () => {
  it('blocks, and says it was not checked rather than passed', () => {
    const verdict = notCheckedVerdict('提交树没能落出来')

    expect(verdict.decision).toBe('block')
    expect(verdict.lines[0]).toContain('提交树没能落出来')
    expect(verdict.lines[0]).toContain('没有检查')
  })

  it('always names the explicit escape hatch', () => {
    for (const verdict of [notCheckedVerdict('a'), notCheckedVerdict('b', 'detail')]) {
      expect(verdict.lines.at(-1)).toBe(NOT_CHECKED_ESCAPE)
      expect(NOT_CHECKED_ESCAPE).toContain('SKIP_PRE_COMMIT=1')
    }
  })

  it('keeps the technical detail when there is one, and drops an empty one', () => {
    expect(notCheckedVerdict('生成物没生成出来', '  boom  ').lines).toContain('boom')
    expect(notCheckedVerdict('生成物没生成出来', '   ').lines).toHaveLength(2)
  })
})
