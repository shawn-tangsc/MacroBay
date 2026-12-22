/**
 * 首页布局数学的判据：竖屏/横屏槽位、放大系数、自旋与边界收缩。
 *
 * 这些是**行为**判据（坐标与角度都能算出来），不是「画出来了」：槽位表的顺序、竖屏放大下限、
 * 半圈后节点转到的位置、溢出时必须缩回舞台内，四条都各有反向可能。
 */
import { describe, expect, it } from 'vitest'

import { HOME_ROLE_LIMIT } from '@platform/home/contracts'

import {
  applyOwnedLayout,
  layoutHomeNodes,
  HOME_SLOT_COUNT,
  homeLayoutModeOf,
  portraitScaleOf,
  ROT_PERIOD_SECONDS,
  spinPositions,
  type HomeNodeLike
} from './homeLayout'

const METRICS = { imgSize: 78, labelHeight: 34, labelWidth: 60 }
const measure = (): typeof METRICS => METRICS

function nodes(count = HOME_SLOT_COUNT): HomeNodeLike[] {
  return Array.from({ length: count }, (_, slot) => ({
    slot,
    kind: slot === 0 ? ('lead' as const) : slot === 1 ? ('external' as const) : ('member' as const),
    x: 0,
    y: 0
  }))
}

describe('homeLayout', () => {
  it('槽位表正好 14 格（中枢 + 对外频道 + 12 个岗位），不多不少', () => {
    expect(HOME_SLOT_COUNT).toBe(14)
  })

  it('契约的角色上限等于槽位表长度（改任一侧立刻红，避免第 15 个座位被静默丢掉）', () => {
    expect(HOME_SLOT_COUNT).toBe(HOME_ROLE_LIMIT)
  })

  it('竖屏判定与 CSS 媒体查询同一条（8/7 的比例边界）', () => {
    expect(homeLayoutModeOf(780, 1200)).toBe('portrait')
    expect(homeLayoutModeOf(1200, 780)).toBe('landscape')
    // 正好等于 8/7：按 >= 判成竖屏，和 `max-aspect-ratio: 7/8` 的边界一致。
    expect(homeLayoutModeOf(700, 800)).toBe('portrait')
    expect(homeLayoutModeOf(700, 799)).toBe('landscape')
  })

  it('缩放 k 随标签实测尺寸变化（英文更长 ⇒ 星座更小），不是常量', () => {
    const spreadOf = (labelWidth: number): number => {
      const laid = nodes()
      applyOwnedLayout({ nodes: laid, mode: 'landscape', width: 700, height: 900, measure: () => ({ imgSize: 78, labelHeight: 34, labelWidth }) })
      return Math.abs((laid[11]?.bx ?? 0) - (laid[8]?.bx ?? 0))
    }
    // 换语言后标签变宽，k 必须跟着变小（设计要求：每次布局/换语言/改窗口都重新量）。
    expect(spreadOf(140)).toBeLessThan(spreadOf(60))
  })

  it('放大系数以 780×579 为 1，只会放大不会缩小', () => {
    expect(portraitScaleOf(780, 579)).toBe(1)
    expect(portraitScaleOf(390, 289)).toBe(1)
    // 1170/780 = 1.5；高度 869/579 略大于 1.5，取小者 ⇒ 正好 1.5。
    expect(portraitScaleOf(1170, 869)).toBeCloseTo(1.5, 5)
  })

  it('横竖两档都是环绕星座：中枢在旋转中心，其余按同一圈槽位缩放', () => {
    for (const [mode, width, height] of [
      ['portrait', 780, 1200],
      ['landscape', 1440, 900]
    ] as const) {
      const laid = nodes()
      const applied = applyOwnedLayout({ nodes: laid, width, height, mode, measure })
      // 中枢在旋转中心（槽位 [0,0]）。
      expect(laid[0]?.bx).toBeCloseTo(applied.rotCX, 6)
      expect(laid[0]?.by).toBeCloseTo(applied.rotCY, 6)
      // 酉鸡槽位是 [55,-200]：偏移比例与槽位一致，说明两档用的是同一张环绕表。
      const dx = (laid[11]?.bx ?? 0) - applied.rotCX
      const dy = (laid[11]?.by ?? 0) - applied.rotCY
      expect(dy / dx).toBeCloseTo(-200 / 55, 6)
    }
  })

  it('整圈自旋：四分之一圈后节点转到 90°（不是原地打转、也不是不动）', () => {
    const spun = nodes()
    applyOwnedLayout({ nodes: spun, width: 780, height: 1200, mode: 'portrait', measure })
    const rotCX = 390
    const rotCY = 600
    const before = spun.map((node) => ({ x: node.bx ?? 0, y: node.by ?? 0 }))
    const quarter = ROT_PERIOD_SECONDS / 4
    spinPositions({ nodes: spun, seconds: quarter, mode: 'portrait', rotCX, rotCY })
    spun.forEach((node, index) => {
      const dx = before[index]!.x - rotCX
      const dy = before[index]!.y - rotCY
      expect(node.x).toBeCloseTo(rotCX - dy, 6)
      expect(node.y).toBeCloseTo(rotCY + dx, 6)
    })
  })

  it('横屏也整盘慢转：四分之一圈后绕中心转 90°（不再是小范围漂移）', () => {
    const spun = nodes()
    const applied = applyOwnedLayout({ nodes: spun, width: 1440, height: 900, mode: 'landscape', measure })
    const before = spun.map((node) => ({ x: node.bx ?? 0, y: node.by ?? 0 }))
    spinPositions({ nodes: spun, seconds: ROT_PERIOD_SECONDS / 4, mode: 'landscape', rotCX: applied.rotCX, rotCY: applied.rotCY })
    spun.forEach((node, index) => {
      const dx = before[index]!.x - applied.rotCX
      const dy = before[index]!.y - applied.rotCY
      expect(node.x).toBeCloseTo(applied.rotCX - dy, 6)
      expect(node.y).toBeCloseTo(applied.rotCY + dx, 6)
    })
  })


  it('宽屏矮舞台按 k 缩放铺满：中枢居中、最外圈节点仍在舞台内', () => {
    // 2026-12-17 新版设计：横屏不再按三排比例铺开，而是同一圈星座按 k=min((H-8)/(top+bot),(W-8)/(2·side)) 缩放。
    const wide = nodes()
    const width = 1600
    const height = 420
    const applied = layoutHomeNodes({ nodes: wide, mode: 'landscape', width, height, measure })
    expect(wide[0]?.bx).toBeCloseTo(width / 2, 6)
    for (const node of wide) {
      expect(node.bx).toBeGreaterThan(0)
      expect(node.bx).toBeLessThan(width)
      expect(node.by).toBeGreaterThan(0)
      expect(node.by).toBeLessThan(height)
    }
    // 矮舞台的 k 由高度决定（设计稿同一个式子）：这一档本来就是一圈紧凑星座，不再要求铺满宽度。
    const xs = wide.map((node) => node.bx ?? 0)
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0)
    // 缩放随舞台变化：更大的舞台 → 更大的 grow（用同一槽位两点间距离比较）。
    const bigger = nodes()
    layoutHomeNodes({ nodes: bigger, mode: 'landscape', width: 1600, height: 900, measure })
    const spread = (list: typeof wide): number => Math.abs((list[11]?.bx ?? 0) - (list[8]?.bx ?? 0))
    expect(spread(bigger)).toBeGreaterThan(spread(wide))
    void applied
  })

})
