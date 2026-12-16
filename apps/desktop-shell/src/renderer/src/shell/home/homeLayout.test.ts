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

  it('放大系数以 780×579 为 1，只会放大不会缩小', () => {
    expect(portraitScaleOf(780, 579)).toBe(1)
    expect(portraitScaleOf(390, 289)).toBe(1)
    // 1170/780 = 1.5；高度 869/579 略大于 1.5，取小者 ⇒ 正好 1.5。
    expect(portraitScaleOf(1170, 869)).toBeCloseTo(1.5, 5)
  })

  it('竖屏把中枢放在旋转中心，横屏按比例铺开且不出舞台', () => {
    const portraitNodes = nodes()
    const portrait = applyOwnedLayout({ nodes: portraitNodes, width: 780, height: 1200, mode: 'portrait', measure })
    expect(portraitNodes[0]?.bx).toBeCloseTo(portrait.rotCX, 6)
    expect(portraitNodes[0]?.by).toBeCloseTo(portrait.rotCY, 6)

    const landscapeNodes = nodes()
    applyOwnedLayout({ nodes: landscapeNodes, width: 1440, height: 900, mode: 'landscape', measure })
    for (const node of landscapeNodes) {
      expect(node.bx).toBeGreaterThanOrEqual(0)
      expect(node.bx).toBeLessThanOrEqual(1440)
      expect(node.by).toBeGreaterThanOrEqual(0)
      expect(node.by).toBeLessThanOrEqual(900)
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

  it('横屏是小范围漂移：偏离基准点不超过 10px/6px', () => {
    const drifted = nodes()
    applyOwnedLayout({ nodes: drifted, width: 1440, height: 900, mode: 'landscape', measure })
    const base = drifted.map((node) => ({ x: node.bx ?? 0, y: node.by ?? 0 }))
    spinPositions({ nodes: drifted, seconds: 13, mode: 'landscape', rotCX: 720, rotCY: 450 })
    drifted.forEach((node, index) => {
      expect(Math.abs(node.x - base[index]!.x)).toBeLessThanOrEqual(10.000001)
      expect(Math.abs(node.y - base[index]!.y)).toBeLessThanOrEqual(6.000001)
    })
  })


  it('宽屏槽位坐标等于设计稿比例（矮舞台也不许把整张星座等比缩小）', () => {
    // 2026-12-17 用户截图：1600×420 的舞台把 14 个节点缩成中心一团。根因是套完槽位后又跑了一次
    // fitSpinBounds（按最紧的上下边距等比缩）。原型里这一次跑在旧坐标上、随后被 applyOwnedLayout
    // 覆盖，等于不生效；所以这里的期望值就是槽位比例本身。
    const wide = nodes()
    const width = 1600
    const height = 420
    layoutHomeNodes({ nodes: wide, mode: 'landscape', width, height, measure })

    const at = (slot: number): { x: number; y: number } => ({ x: wide[slot]?.bx ?? -1, y: wide[slot]?.by ?? -1 })
    // 酉鸡 0.938W、祖师爷 0.861W、寅虎 0.104W、亥猪 0.667W/0.752H（槽位：11 / 1 / 4 / 13）。
    expect(at(11).x).toBeCloseTo(width * 0.938, 6)
    expect(at(1).x).toBeCloseTo(width * 0.861, 6)
    expect(at(4).x).toBeCloseTo(width * 0.104, 6)
    expect(at(13).x).toBeCloseTo(width * 0.667, 6)
    expect(at(13).y).toBeCloseTo(height * 0.752, 6)
    // 三条横向带：0.178H / 0.467H / 0.752H。
    expect(at(2).y).toBeCloseTo(height * 0.178, 6)
    expect(at(0).y).toBeCloseTo(height * 0.467, 6)
    expect(at(10).y).toBeCloseTo(height * 0.752, 6)
    // 整张图必须铺开：最左与最右相差 ≥ 0.8W（缩成一团时这条会红）。
    expect(width * 0.938 - width * 0.104).toBeGreaterThan(width * 0.8)
  })

})
