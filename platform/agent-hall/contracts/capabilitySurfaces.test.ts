import { afterEach, describe, expect, it } from 'vitest'

import { capabilitySurfaceLoaders } from '@capabilities/generated/capabilitySurfaceLoaders'

import {
  capabilitySurfacesPortFromRegistry,
  registerCapabilitySurfacesPort,
  type CapabilitySurfacesRegistryEntry
} from './capabilitySurfaces'
import {
  currentHallSurfacesPort,
  hallSurfaceEntryOf,
  resetHallSurfacesPortForTests
} from './surfaces'

afterEach(() => {
  resetHallSurfacesPortForTests()
})

const title = (zh: string) => ({ 'zh-CN': zh, 'en-US': zh })

const entry = (id: string, surfaces: readonly unknown[]): CapabilitySurfacesRegistryEntry => ({
  id,
  declaration: { surfaces: surfaces as never }
})

describe('C7-1 capabilitySurfacesPortFromRegistry', () => {
  it('maps a title+component surface into a HallSurfaceDeclaration (string component → module + export)', () => {
    const port = capabilitySurfacesPortFromRegistry([
      entry('cap-a', [{
        id: 'contract-cockpit-drawer', kind: 'drawer', title: title('驾驶舱'),
        component: './ui/cockpit/CockpitDrawer', primary: true
      }])
    ])
    expect(port.surfacesOf('cap-a')).toEqual([{
      id: 'contract-cockpit-drawer', capabilityId: 'cap-a', kind: 'drawer', title: title('驾驶舱'),
      component: { module: './ui/cockpit/CockpitDrawer', export: 'CockpitDrawer' }, primary: true
    }])
    expect(port.surfacesOf('cap-unknown')).toEqual([])
  })

  it('accepts component as { module, export } and skips surfaces missing component or title', () => {
    const port = capabilitySurfacesPortFromRegistry([
      entry('cap-a', [
        { id: 'ok', kind: 'panel', title: title('面板'), component: { module: './ui/Panel.tsx', export: 'Panel' } },
        { id: 'no-component', kind: 'drawer', title: title('缺组件') },
        { id: 'no-title', kind: 'drawer', component: './ui/Nope' },
        { id: 'bad-kind', kind: 'modal', title: title('坏 kind'), component: './ui/X' }
      ])
    ])
    expect(port.surfacesOf('cap-a').map((surface) => surface.id)).toEqual(['ok'])
    expect(port.surfacesOf('cap-a')[0]?.component).toEqual({ module: './ui/Panel.tsx', export: 'Panel' })
  })

  it('registers once; missing/undeclared capabilities stay detail-only', () => {
    registerCapabilitySurfacesPort([
      entry('cap-open', [{ id: 'one', kind: 'drawer', title: title('入口'), component: './ui/One' }]),
      entry('cap-missing-component', [{ id: 'no-component', kind: 'drawer', title: title('无组件') }]),
      entry('cap-missing-title', [{ id: 'no-title', kind: 'drawer', component: './ui/NoTitle' }])
    ])
    expect(currentHallSurfacesPort()).toBeDefined()
    expect(hallSurfaceEntryOf('cap-open')).toMatchObject({ state: 'open' })
    expect(hallSurfaceEntryOf('cap-missing-component')).toEqual({ state: 'detail-only' })
    expect(hallSurfaceEntryOf('cap-missing-title')).toEqual({ state: 'detail-only' })
    expect(hallSurfaceEntryOf('cap-undeclared')).toEqual({ state: 'detail-only' })
    expect(() => registerCapabilitySurfacesPort([])).toThrow(/already registered/u)
  })

  it('real registry exposes declared surfaces; undeclared capabilities stay detail-only', () => {
    const port = capabilitySurfacesPortFromRegistry()
    expect(port.surfacesOf('derivatives').map((surface) => surface.id)).toEqual(['contract-cockpit-drawer'])
    expect(port.surfacesOf('derivatives')[0]?.component).toEqual({
      module: './ui/cockpit/detail/DogDetailDrawer', export: 'DogDetailDrawer'
    })
    expect(port.surfacesOf('macro-research').map((surface) => surface.id)).toEqual(['policy-path-drawer'])
    expect(port.surfacesOf('macro-research')[0]?.component).toEqual({
      module: './ui/policy-path/PolicyPathSurface', export: 'PolicyPathSurface'
    })
    expect(port.surfacesOf('we-media').map((surface) => surface.id)).toEqual(['newsroom'])
    expect(port.surfacesOf('we-media')[0]).toMatchObject({
      capabilityId: 'we-media',
      kind: 'drawer',
      primary: true,
      title: { 'zh-CN': '巳蛇 · 新闻编辑部', 'en-US': 'Snake · Newsroom' },
      component: { module: './ui/newsroom/NewsroomSurface', export: 'NewsroomSurface' }
    })
    expect(port.surfacesOf('intelligence').map((surface) => surface.id)).toEqual(['bazaar'])
    expect(port.surfacesOf('intelligence')[0]).toMatchObject({
      capabilityId: 'intelligence',
      kind: 'drawer',
      primary: true,
      title: { 'zh-CN': '申猴 · 情报黑市', 'en-US': 'Monkey · Intelligence Bazaar' },
      component: { module: './ui/bazaar/BazaarSurface', export: 'BazaarSurface' }
    })
    expect(port.surfacesOf('event-watch').map((surface) => surface.id)).toEqual(['ox-workbench'])
    expect(port.surfacesOf('event-watch')[0]).toMatchObject({
      capabilityId: 'event-watch',
      kind: 'drawer',
      primary: true,
      title: { 'zh-CN': '丑牛 · 事件工作台', 'en-US': 'Ox · Event Workbench' },
      component: { module: './ui/workbench/OxWorkbenchSurface', export: 'OxWorkbenchSurface' }
    })
    expect(Object.keys(capabilitySurfaceLoaders)).toEqual(expect.arrayContaining([
      'derivatives/contract-cockpit-drawer', 'macro-research/policy-path-drawer', 'we-media/newsroom', 'intelligence/bazaar',
      'event-watch/ox-workbench'
    ]))
    expect(port.surfacesOf('sentiment')).toEqual([])
  })
})
