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

  it('进度值与状态区间一致：offline 必须是 0，busy/active/done 各在自己的区间里', () => {
    // 区间按 Chief 2026-12-17 的口径；done 的下限取 85，因为快照里「申猴 · 已完成」就是 85（截图
    // shot-landscape-spread.png 的卡条也在这个长度），按 86 会把一个已确认的值判红。
    // 这条守卫的意义：进度条虽是装饰，但「未启用还有进度」「已完成比忙碌还低」会被读成真实用量。
    const bands: Record<string, readonly [number, number]> = {
      offline: [0, 0],
      busy: [42, 77],
      active: [72, 94],
      done: [85, 96]
    }
    const result = readHomeContentModule(homeModule)
    if (!result.ok) throw new Error(result.reason)
    const offenders = result.value.roles.flatMap((role) => {
      const percent = role.usagePercent
      if (percent === undefined) return [`${role.id}: 缺少进度值`]
      const band = bands[role.status]
      if (band === undefined) return [`${role.id}: 未知状态 ${role.status}`]
      return percent < band[0] || percent > band[1]
        ? [`${role.id}(${role.status})=${percent}% 不在 ${band[0]}–${band[1]}%`]
        : []
    })
    expect(offenders).toEqual([])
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
      // 对外流程两端都不填：位置由座位性质定（架构师 2026-12-17 复核）。
      if (flow.kind === 'external') {
        expect(flow.from).toBeUndefined()
        expect(flow.to).toBeUndefined()
      }
    }
    for (const float of result.value.floats ?? []) {
      if (float.follow !== undefined) expect(ids.has(float.follow)).toBe(true)
    }
    for (const id of result.value.externalLinks ?? []) expect(ids.has(id)).toBe(true)
  })

  it('14 个角色都带身份色名（示例流程流水的发起方/祖师爷色从这里取）', () => {
    const result = readHomeContentModule(homeModule)
    if (!result.ok) throw new Error(result.reason)
    expect(result.value.roles.every((role) => typeof role.roleColor === 'string' && role.roleColor !== '')).toBe(true)
    expect(result.value.roles.slice(0, 2).map((role) => role.roleColor)).toEqual(['aqua', 'bronze'])
  })
})
