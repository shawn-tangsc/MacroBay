import { describe, expect, it } from 'vitest'

import type { DerivativesUiRuntime } from './runtime'

/**
 * T1：`text` 端口已拆，组件直接读包内码表（`useDerivativesText()`）。
 * 这条类型白名单把「以后谁又偷偷加一条文案/组件注入端口」挡在编译期。
 */
type RuntimeKey = keyof DerivativesUiRuntime
const runtimeKeys: readonly RuntimeKey[] = ['openSourcesSettings', 'sideDrawer', 'signalDetail'] as const

// @ts-expect-error `text` 端口已在 T1 删除（再出现时这行会变成 TS2578）
const removedText: RuntimeKey = 'text'
// @ts-expect-error `zodiac` 端口已在 T3 删除（徽记改直接 import 平台件）
const removedZodiac: RuntimeKey = 'zodiac'

describe('DerivativesUiRuntime 端口白名单', () => {
  it('只剩三条：sideDrawer / signalDetail / openSourcesSettings', () => {
    expect([...runtimeKeys].sort()).toEqual(['openSourcesSettings', 'sideDrawer', 'signalDetail'])
    expect(removedText).toBe('text')
    expect(removedZodiac).toBe('zodiac')
  })
})
