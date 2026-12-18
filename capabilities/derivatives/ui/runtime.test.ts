import { describe, expect, it } from 'vitest'

import type { DerivativesUiRuntime } from './runtime'

/**
 * T1：`text` 端口已拆，组件直接读包内码表（`useDerivativesText()`）。
 * 这条类型白名单把「以后谁又偷偷加一条文案/组件注入端口」挡在编译期。
 */
type RuntimeKey = keyof DerivativesUiRuntime
const runtimeKeys: readonly RuntimeKey[] = ['openSourcesSettings', 'sideDrawer', 'signalDetail', 'zodiac'] as const

// @ts-expect-error `text` 端口已在 T1 删除（再出现时这行会变成 TS2578）
const removedText: RuntimeKey = 'text'

describe('DerivativesUiRuntime 端口白名单', () => {
  it('只剩四条：zodiac / sideDrawer / signalDetail / openSourcesSettings', () => {
    expect([...runtimeKeys].sort()).toEqual(['openSourcesSettings', 'sideDrawer', 'signalDetail', 'zodiac'])
    expect(removedText).toBe('text')
  })
})
