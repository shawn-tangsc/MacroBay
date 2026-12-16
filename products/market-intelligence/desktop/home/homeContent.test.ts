/**
 * 产品侧静态快照的自检：这份常量必须能被壳层的校验器原样接受。
 *
 * 判据的意义：快照是「壳层按数据渲染」的唯一输入，写错一个字段名在运行期只会变成错误态——那意味着
 * 首页直接坏，而构建仍绿。所以让它在产品自己的用例里先过一遍校验器。
 */
import { describe, expect, it } from 'vitest'

import { HOME_ROLE_LIMIT } from '@platform/home/contracts'
import { readHomeContentModule } from '@platform/home/readHomeContent'

import * as homeModule from './homeContent'

describe('首页静态快照', () => {
  it('通过壳层校验器（形状不对就是首页坏，不是构建坏）', () => {
    const result = readHomeContentModule(homeModule)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.reason)
    expect(result.value.roles).toHaveLength(HOME_ROLE_LIMIT)
  })

  it('座位顺序即设计稿顺序：中枢、对外频道、其后 12 个岗位', () => {
    const result = readHomeContentModule(homeModule)
    if (!result.ok) throw new Error(result.reason)
    expect(result.value.roles.slice(0, 2).map((role) => role.kind)).toEqual(['lead', 'external'])
    expect(result.value.roles.slice(2).every((role) => role.kind === 'member')).toBe(true)
    expect(result.value.roles.map((role) => role.ordinal).filter((ordinal) => ordinal !== undefined)).toEqual([
      '01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'
    ])
  })

  it('进度值是设计稿固定值（没有随机数），未启用的两个是 0', () => {
    const result = readHomeContentModule(homeModule)
    if (!result.ok) throw new Error(result.reason)
    const percents = result.value.roles.map((role) => role.usagePercent)
    expect(percents).toEqual([89, 53, 91, 91, 92, 61, 88, 86, 0, 90, 85, 53, 53, 0])
    expect(JSON.stringify(homeModule)).not.toContain('Math.random')
  })

  it('流程与浮层都指向存在的角色（对外流程只连对外频道）', () => {
    const result = readHomeContentModule(homeModule)
    if (!result.ok) throw new Error(result.reason)
    const ids = new Set(result.value.roles.map((role) => role.id))
    for (const flow of result.value.flows) {
      if (flow.from !== undefined) expect(ids.has(flow.from)).toBe(true)
      if (flow.to !== undefined) expect(ids.has(flow.to)).toBe(true)
      if (flow.kind === 'external') expect(flow.to).toBe('external')
    }
    for (const float of result.value.floats ?? []) {
      if (float.follow !== undefined) expect(ids.has(float.follow)).toBe(true)
    }
    for (const id of result.value.externalLinks ?? []) expect(ids.has(id)).toBe(true)
  })
})
