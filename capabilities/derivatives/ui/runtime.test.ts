import { describe, expect, it } from 'vitest'

import type { DerivativesUiRuntime } from './runtime'

/**
 * T1–T5：`text` 端口已拆，组件直接读包内码表（`useDerivativesText()`）；身份徽记、抽屉壳、
 * 展开读数块已改直接 import 平台件。
 * 这条类型白名单把「以后谁又偷偷加一条文案/组件注入端口」挡在编译期。
 */
type RuntimeKey = keyof DerivativesUiRuntime
const runtimeKeys: readonly RuntimeKey[] = ['openSourcesSettings'] as const

// @ts-expect-error `text` 端口已在 T1 删除（再出现时这行会变成 TS2578）
const removedText: RuntimeKey = 'text'
// @ts-expect-error `zodiac` 端口已在 T3 删除（徽记改直接 import 平台件）
const removedZodiac: RuntimeKey = 'zodiac'
// @ts-expect-error `sideDrawer` 端口已在 T4 删除（抽屉壳改直接 import 平台件）
const removedSideDrawer: RuntimeKey = 'sideDrawer'
// @ts-expect-error `signalDetail` 端口已在 T5 删除（展开读数块改直接 import 平台件）
const removedSignalDetail: RuntimeKey = 'signalDetail'

describe('DerivativesUiRuntime 端口白名单', () => {
  it('只剩一条：openSourcesSettings', () => {
    expect([...runtimeKeys].sort()).toEqual(['openSourcesSettings'])
    expect(removedText).toBe('text')
    expect(removedZodiac).toBe('zodiac')
    expect(removedSideDrawer).toBe('sideDrawer')
    expect(removedSignalDetail).toBe('signalDetail')
  })
})
