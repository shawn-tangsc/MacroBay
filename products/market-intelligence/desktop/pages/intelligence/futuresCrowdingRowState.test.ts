import { describe, expect, it } from 'vitest'

import {
  futuresCrowdingRowState,
  mayQueryFuturesCrowding,
  rendersFuturesCrowdingRow
} from './futuresCrowdingRowState'

/**
 * 用户 2026-12-07：足迹图与多空比「只有 0xRouter 有数据的地方」才出现，没有配置就**整行不渲染**。
 *
 * 这一组钉的是四态的顺序，尤其第一条：未配置时不是「隐藏占位」、不是「未接入 + 去启用」，
 * 而是根本不出现在渲染树里——所以断言的是 `rendersFuturesCrowdingRow` 为 false，而非某个样式。
 */
const live = { readiness: 'live' as const, credentialConfigured: true }

describe('足迹图与多空比这两行显不显示', () => {
  it('0xRouter 没配置就整行不渲染，连行头都不出', () => {
    const state = futuresCrowdingRowState({ ...live, credentialConfigured: false })
    expect(state).toBe('hidden')
    expect(rendersFuturesCrowdingRow(state)).toBe(false)
    // 前置不满足时一次请求都不许发。
    expect(mayQueryFuturesCrowding({ ...live, credentialConfigured: false })).toBe(false)
  })

  it('配了但源还没接上，同样不渲染——不留「未接入 + 去启用」的将来时占位', () => {
    for (const readiness of ['planned', 'disabled'] as const) {
      const state = futuresCrowdingRowState({ readiness, credentialConfigured: true, read: { state: 'empty' } })
      expect(state, readiness).toBe('hidden')
      expect(rendersFuturesCrowdingRow(state)).toBe(false)
      expect(mayQueryFuturesCrowding({ readiness, credentialConfigured: true })).toBe(false)
    }
  })

  it('接上了：确实没有数据是空态，读失败是「读不到」，可读才是就绪', () => {
    expect(futuresCrowdingRowState({ ...live, read: { state: 'empty' } })).toBe('empty')
    expect(futuresCrowdingRowState({ ...live, read: { state: 'unavailable', failureCode: 'x' } })).toBe('unreadable')
    expect(futuresCrowdingRowState({ ...live, read: { state: 'available' } })).toBe('ready')
    // 还没回来：加载态；三态之外不许落成隐藏（那会让已经接上的源忽然消失）。
    expect(futuresCrowdingRowState({ ...live })).toBe('loading')
    expect(mayQueryFuturesCrowding(live)).toBe(true)
  })

  it('设置页关掉这一格：整行不渲染，且零请求', () => {
    // 用户 2026-12-07：开关关掉 = 与 hidden 同一语义，不许留「开着但没数据」的空壳。
    const state = futuresCrowdingRowState({ ...live, cellEnabled: false, read: { state: 'available' } })
    expect(state).toBe('hidden')
    expect(rendersFuturesCrowdingRow(state)).toBe(false)
    expect(mayQueryFuturesCrowding({ ...live, cellEnabled: false })).toBe(false)
    // 开着才是原来的判定。
    expect(mayQueryFuturesCrowding({ ...live, cellEnabled: true })).toBe(true)
    expect(futuresCrowdingRowState({ ...live, cellEnabled: true, read: { state: 'available' } })).toBe('ready')
  })

  it('「确实没有」与「读不到」不许合并成同一种状态', () => {
    const empty = futuresCrowdingRowState({ ...live, read: { state: 'empty' } })
    const unreadable = futuresCrowdingRowState({ ...live, read: { state: 'unavailable', failureCode: 'x' } })
    expect(empty).not.toBe(unreadable)
    // 两种都要渲染，但一个给空态、一个给重试。
    expect(rendersFuturesCrowdingRow(empty)).toBe(true)
    expect(rendersFuturesCrowdingRow(unreadable)).toBe(true)
  })
})
