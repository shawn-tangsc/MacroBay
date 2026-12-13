import { describe, expect, it } from 'vitest'

import { VECTOR_AVATAR_MOTIONS, VECTOR_AVATAR_SIZES, type VectorAvatarProps, type VectorAvatarShape } from './VectorAvatar'

/**
 * 闭集与必填项的**类型判据**（`.ts` 才进主 `tsc`；`.tsx` 不进）。
 *
 * 两条 `@ts-expect-error` 一旦放宽就报 TS2578，等于告诉你「这里其实没有错」——反过来就是没守住。
 */

const SHAPE: VectorAvatarShape = { body: 'M0 0z', eyes: [] }

/** 尺寸只有三档：22 / 48 / 96。24 不是档，是「随手写的一个数」。 */
// @ts-expect-error 24 不在尺寸闭集里
const ODD_SIZE: VectorAvatarProps['size'] = 24

/** 动效只有四档；第五档（例如 bounce）编译不过。 */
// @ts-expect-error bounce 不在动效闭集里
const ODD_MOTION: VectorAvatarProps['motion'] = 'bounce'

/** 读屏名必填：头像不是装饰，少了它就只剩一张图。 */
// @ts-expect-error ariaLabelKey 必填
const NO_LABEL: VectorAvatarProps = { shape: SHAPE, ink: 'accent', size: 22, resolveText: (text: string) => text }

describe('VectorAvatar 的闭集与必填项', () => {
  it('has exactly three sizes and four motion tiers', () => {
    expect([...VECTOR_AVATAR_SIZES]).toEqual([22, 48, 96])
    expect([...VECTOR_AVATAR_MOTIONS]).toEqual(['idle', 'hover', 'fresh', 'working'])
    // 三条类型判据被引用一次，免得被当成「声明了没人用」而删掉。
    expect(ODD_SIZE).toBe(24)
    expect(ODD_MOTION).toBe('bounce')
    expect(NO_LABEL.size).toBe(22)
  })
})
