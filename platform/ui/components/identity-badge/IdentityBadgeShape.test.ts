import { describe, expect, it } from 'vitest'

import { IDENTITY_BADGE_SHAPES, type IdentityBadgeProps } from './IdentityBadge'

/**
 * 闭集与必填项的**类型判据**（`.ts` 才进主 `tsc`；`.tsx` 不进）。
 *
 * 两条 `@ts-expect-error` 一旦放宽就报 TS2578 —— 反过来就是没守住。
 */

/** 形状只有三档：圆 / 方 / 虚线圈。第四档编译不过。 */
// @ts-expect-error hexagon 不在形状闭集里
const ODD_SHAPE: IdentityBadgeProps['shape'] = 'hexagon'

/** 身份数据五样里四样必填：形状、字形、色 token、名字都要调用方给。 */
// @ts-expect-error shape 必填
const NO_SHAPE: IdentityBadgeProps = { emoji: 'D', color: '--accent', label: 'Ab' }

describe('IdentityBadge 的闭集与必填项', () => {
  it('has exactly three frame shapes', () => {
    expect([...IDENTITY_BADGE_SHAPES]).toEqual(['circle', 'square', 'dashed'])
    // 两条类型判据被引用一次，免得被当成「声明了没人用」而删掉。
    expect(ODD_SHAPE).toBe('hexagon')
    expect(NO_SHAPE.label).toBe('Ab')
  })
})
