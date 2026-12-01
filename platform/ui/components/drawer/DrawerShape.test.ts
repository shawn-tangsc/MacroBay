import { describe, expect, it } from 'vitest'

import type { DrawerProps } from './Drawer'

/**
 * 抽屉的类型面：**朝向是几何轴，两种模式都能用；语义归 `mode`**（2026-11-26 架构师裁定）。
 *
 * 这里写成 `.ts` 是有原因的：`platform/` 下的 `.tsx` 不在主 `tsc` 的 include 里，测试文件里的
 * `@ts-expect-error` 在 `.tsx` 中不参与检查（§15）。闭集与「某个名字不许是 prop」这类判据
 * 必须落在 `.ts`，放宽了会报 TS2578，不报就是没守住。
 *
 * 三条：
 * 1. `side` 对 `modal` 与 `inline` 都成立（放开的是几何，不是语义）；
 * 2. `mode` **必填**——它曾经有默认值，于是 `mode` 缺省时 `side` 会被静默丢掉；
 * 3. `placement` 不是 prop：调用方只能经由 `side` 表达朝向，内部由它一处推导给 antd。
 */
const common = {
  open: true,
  onClose: () => undefined,
  size: 'narrow',
  titleKey: 'ui.test.title',
  resolveText: (value: string) => value,
  children: null
} as const

describe('Drawer geometry is a separate axis from the mode', () => {
  it('accepts a left side on both modes', () => {
    const modalLeft: DrawerProps = { ...common, mode: 'modal', side: 'left' }
    const inlineLeft: DrawerProps = { ...common, mode: 'inline', side: 'left' }
    const modalRight: DrawerProps = { ...common, mode: 'modal', side: 'right' }

    expect([modalLeft, inlineLeft, modalRight]).toHaveLength(3)
  })

  it('requires the mode, so a side can never be silently dropped', () => {
    // @ts-expect-error `mode` 必填：缺了它，早先的实现会把 `side` 静默丢掉。
    const withoutMode: DrawerProps = { ...common }

    expect(withoutMode).toBeDefined()
  })

  it('has no placement prop: callers say side, the component derives placement', () => {
    // @ts-expect-error `placement` 是内部推导（`props.side ?? 'right'`），不给调用方第二个朝向来源。
    const withPlacement: DrawerProps = { ...common, mode: 'modal', placement: 'left' }

    expect(withPlacement).toBeDefined()
    // 类型层面的第二道：`keyof DrawerProps` 里不存在 `placement`。
    type HasNoPlacement = 'placement' extends keyof DrawerProps ? false : true
    const noPlacement: HasNoPlacement = true
    expect(noPlacement).toBe(true)
  })
})