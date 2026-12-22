/**
 * surfaces 注入端口（§9.3 / §11.1）：缺省空实现（没声明就只显示详情、无副作用）、
 * 一次注册重复抛、按 capabilityId 查、primary/单入口/多入口的选择规则。
 */
import { afterEach, describe, expect, it } from 'vitest'

import {
  currentHallSurfacesPort,
  hallSurfaceEntryOf,
  hallSurfacesOf,
  primaryHallSurfaceOf,
  registerHallSurfacesPort,
  resetHallSurfacesPortForTests,
  type HallSurfaceDeclaration
} from './surfaces'

const title = { 'zh-CN': '入口', 'en-US': 'Entry' }

const surface = (id: string, extra: Partial<HallSurfaceDeclaration> = {}): HallSurfaceDeclaration => ({
  id,
  capabilityId: 'cap-x',
  kind: 'drawer',
  title,
  component: { module: './ui/Entry.tsx', export: 'Entry' },
  ...extra
})

afterEach(() => {
  resetHallSurfacesPortForTests()
})

describe('surfaces 注入端口（H 空实现）', () => {
  it('没注册端口：能力查不到入口 → detail-only（只显示详情、不假可点、不印占位、不抛）', () => {
    expect(currentHallSurfacesPort()).toBeUndefined()
    expect(hallSurfacesOf('cap-x')).toEqual([])
    expect(Object.isFrozen(hallSurfacesOf('cap-x'))).toBe(true)
    expect(hallSurfaceEntryOf('cap-x')).toEqual({ state: 'detail-only' })
    expect(hallSurfaceEntryOf(undefined)).toEqual({ state: 'detail-only' })
    expect(hallSurfaceEntryOf('  ')).toEqual({ state: 'detail-only' })
    expect(primaryHallSurfaceOf([])).toBeUndefined()
  })

  it('注册一次：按 capabilityId 查；重复注册抛错；重置后回到缺省', () => {
    const declared = [surface('cap-x-entry')]
    registerHallSurfacesPort({ surfacesOf: (capabilityId) => (capabilityId === 'cap-x' ? declared : []) })
    expect(() => registerHallSurfacesPort({ surfacesOf: () => [] })).toThrow(/already registered/u)
    expect(hallSurfacesOf('cap-x')).toEqual(declared)
    expect(hallSurfacesOf('cap-other')).toEqual([])
    expect(hallSurfaceEntryOf('cap-other')).toEqual({ state: 'detail-only' })
    resetHallSurfacesPortForTests()
    expect(hallSurfacesOf('cap-x')).toEqual([])
  })

  it('选择规则：单入口/有 primary 直接开；多入口无 primary 弹菜单', () => {
    const single = surface('one')
    const primary = surface('main', { primary: true })
    const secondary = surface('side')
    registerHallSurfacesPort({
      surfacesOf: (capabilityId) => {
        if (capabilityId === 'cap-single') return [single]
        if (capabilityId === 'cap-primary') return [secondary, primary]
        if (capabilityId === 'cap-multi') return [single, secondary]
        return []
      }
    })
    expect(hallSurfaceEntryOf('cap-single')).toEqual({ state: 'open', surface: single })
    expect(hallSurfaceEntryOf('cap-primary')).toEqual({ state: 'open', surface: primary })
    expect(hallSurfaceEntryOf('cap-multi')).toEqual({ state: 'choose', surfaces: [single, secondary] })
  })
})
