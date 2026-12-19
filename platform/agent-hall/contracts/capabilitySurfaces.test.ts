import { afterEach, describe, expect, it } from 'vitest'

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
      id: 'contract-cockpit-drawer', kind: 'drawer', title: title('驾驶舱'),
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

  it('real registry exposes only the derivatives surface now (others lack component/title → detail-only)', () => {
    const port = capabilitySurfacesPortFromRegistry()
    expect(port.surfacesOf('derivatives').map((surface) => surface.id)).toEqual(['contract-cockpit-drawer'])
    for (const capabilityId of ['event-watch', 'macro-research', 'sentiment', 'we-media', 'intelligence']) {
      expect(port.surfacesOf(capabilityId), capabilityId).toEqual([])
    }
  })
})
