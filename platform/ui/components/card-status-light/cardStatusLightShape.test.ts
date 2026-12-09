import { describe, expect, it } from 'vitest'

import { CARD_STATUS_LIGHT_TONES, type CardStatusLightProps, type CardStatusLightTone } from './CardStatusLight'

/**
 * 闭集与必填项的**类型判据**。
 *
 * 放在 `.ts` 里是因为主 `typecheck` 不收 platform 下的 tsx——写在组件旁边就进不了 `tsc`；
 * 这两条 `@ts-expect-error` 一旦被放宽会报 TS2578（「这里其实没有错」），反过来就是没守住。
 */

const VALID: readonly CardStatusLightTone[] = ['ok', 'warn', 'bad', 'muted']

/** 第五档不存在：卡只有四态（正常 / 旧数据 / 读失败 / 未启用）。 */
// @ts-expect-error `info` 不是状态灯的档位
const FIFTH_TONE: CardStatusLightTone = 'info'

/**
 * 只给 `tone` 就必须能编译：读屏名由组件自己解析平台表，调用方一行就够。
 * 覆盖是可选的——两个都传才是「我要改措辞」。
 */
const ONLY_TONE: CardStatusLightProps = { tone: 'ok' }
const OVERRIDE: CardStatusLightProps = { tone: 'warn', ariaLabelKey: 'x.status', resolveText: (key: string) => key }

describe('CardStatusLight 的闭集与必填项', () => {
  it('has exactly the four tones the card states need', () => {
    expect([...CARD_STATUS_LIGHT_TONES]).toEqual([...VALID])
    expect(CARD_STATUS_LIGHT_TONES).toHaveLength(4)
    // 两条类型判据在这里被引用一次，免得被当成「声明了没人用」而删掉。
    expect(FIFTH_TONE).toBe('info')
    expect(ONLY_TONE.ariaLabelKey).toBeUndefined()
    expect(OVERRIDE.ariaLabelKey).toBe('x.status')
  })
})
