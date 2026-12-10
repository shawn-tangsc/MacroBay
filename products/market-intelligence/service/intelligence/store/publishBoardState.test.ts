import { describe, expect, it } from 'vitest'

import {
  publishBoardStates,
  publishPostStates,
  toBoardState,
  type PublishPostState
} from '../../../contracts/publishBoard'

/**
 * 状态映射的守卫（S20-15～17，用户 2026-12-10 拍）：
 * 数据层 10 个值，界面只认七态，**唯一出口是 `toBoardState()`**。
 *
 * 两条反向：
 * 1. 把 `toBoardState` 写成「原样返回」→ 闭集断言红；
 * 2. 数据层塞进 `returned` → 枚举断言红（退回是迁移，不是状态，用户 2026-12-06 定）。
 */
describe('发帖看板状态映射', () => {
  it('每个数据层状态都能投影到七态闭集里（不落在闭集外）', () => {
    for (const state of publishPostStates) {
      expect(publishBoardStates).toContain(toBoardState(state))
    }
  })

  it('review 与 ready 都投成同一态 reviewable，但它们是两个数据层值', () => {
    expect(toBoardState('review')).toBe('reviewable')
    expect(toBoardState('ready')).toBe('reviewable')
    expect(publishPostStates).toContain('review')
    expect(publishPostStates).toContain('ready')
  })

  it('三种归档都投成「不发」，各自的原因码留在数据层', () => {
    for (const state of ['expired', 'rejected', 'discarded'] as const) {
      expect(toBoardState(state)).toBe('not-published')
      expect(publishPostStates).toContain(state)
    }
  })

  it('数据层没有 returned：退回是一次迁移，不是状态', () => {
    // 用户 2026-12-06 定、2026-12-10 拍定执行：退稿后状态回 writing。
    expect(publishPostStates as readonly string[]).not.toContain('returned')
    expect(publishBoardStates as readonly string[]).not.toContain('returned')
  })

  it('映射是全覆盖的：数据层值只许 10 个，多一个就红', () => {
    expect([...publishPostStates]).toEqual([
      'proposed', 'selected', 'writing', 'review', 'ready',
      'published', 'postmortem', 'expired', 'rejected', 'discarded'
    ] satisfies PublishPostState[])
  })
})
