// @vitest-environment happy-dom
/**
 * 首页能力落点：隐藏页优先；没有隐藏页时按 hallSurfaceEntryOf 打开 surface 抽屉。
 * 午马隐藏页退役后，点击首页午马节点直接打开抽屉，关闭后焦点回该节点；不切路由、不进整页。
 */
import { act, createElement, useMemo } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SideDrawer } from '@platform/ui/components/side-drawer'
import {
  capabilitySurfacesPortFromRegistry,
  registerCapabilitySurfacesPort
} from '@platform/agent-hall/contracts/capabilitySurfaces'
import { resetHallSurfacesPortForTests } from '@platform/agent-hall/contracts/surfaces'
import type { AgentHallProjection } from '@platform/agent-hall/contracts/projection'
import type { WorkLogActorStatus } from '@platform/agent-hall/contracts/workLog'
import type { WorkLogListItem, WorkLogPage } from '@platform/agent-hall/read/workLogShapes'
import type { HallLine } from '@platform/agent-hall/runtime/hallStreamLog'
import type { GeneratedProductMenuEntry } from '@platform/product-registry/types'

import type { AgentHallLivePorts } from '../agent-hall/agentHallClient'
import { CapabilitySurfaceHost } from '../agent-hall/CapabilitySurfaceHost'
import { useCapabilitySurfaceHost } from '../agent-hall/useCapabilitySurfaceHost'
import type { SurfaceLoaders } from '../agent-hall/SurfaceHost'
import { HomeLiveMount } from './HomeLiveMount'
import { hiddenCapabilityRoutesOf, homeCapabilityEntryOf } from './homeCapabilityEntry'

vi.mock('../bootModules', () => ({ loadRendererBootModules: async () => undefined }))

const title = (zh: string, en: string) => ({ 'zh-CN': zh, 'en-US': en })
const projection: AgentHallProjection = {
  roster: [
    { agentId: 'zodiac-horse', capabilityId: 'retrospect', role: 'lead', title: title('午马', 'Horse'), roleTitle: title('持仓复盘', 'Position review'), order: 1 },
    { agentId: 'zodiac-monkey', capabilityId: 'intelligence', role: 'lead', title: title('申猴', 'Monkey'), roleTitle: title('情报黑市', 'Intelligence'), order: 2 }
  ],
  fixedRoles: [{ agentId: 'chief', seat: 'coordinator', title: title('中枢', 'Chief') }],
  declarations: [],
  duty: null
}

const hiddenEntries: readonly GeneratedProductMenuEntry[] = [
  {
    id: 'crypto.intelligence-bazaar', productId: 'crypto', productName: title('数字货币', 'Crypto'),
    title: title('申猴 · 情报黑市', 'Monkey · Intelligence Bazaar'), icon: 'radar', order: 30,
    routePath: '/crypto/intelligence-bazaar', hidden: true, capabilityId: 'intelligence', load: async () => ({})
  }
] as const satisfies readonly GeneratedProductMenuEntry[]

function pageOf(items: readonly WorkLogListItem[]): WorkLogPage {
  return {
    items,
    nextAfterSeq: items.length === 0 ? null : Math.max(...items.map((item) => item.seq)),
    nextBeforeSeq: null,
    oldestSeq: items.length === 0 ? null : Math.min(...items.map((item) => item.seq)),
    hasMore: false,
    cursorExpired: false
  }
}

function ports(): AgentHallLivePorts {
  return {
    projection: async () => projection,
    statusSummary: async () => [] as readonly WorkLogActorStatus[],
    list: async () => pageOf([]),
    detail: async () => ({ workKey: 'none', items: [], bodyState: 'ok' as const }),
    stream: async () => [] as readonly HallLine[],
    copy: async (input) => input.requests.map(() => null),
    subscribeAppended: () => () => undefined,
    subscribeStream: () => () => undefined,
    subscribeActivity: () => () => undefined
  }
}

const rectOf = (width: number, height: number): DOMRect =>
  ({ x: 0, y: 0, top: 0, left: 0, width, height, right: width, bottom: height, toJSON: () => ({}) }) as DOMRect

let container: HTMLDivElement | undefined
let root: Root | undefined

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  registerCapabilitySurfacesPort()
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('mbh-stage') ? rectOf(1024, 768) : rectOf(0, 0)
  })
})

afterEach(async () => {
  if (root !== undefined) {
    const current = root
    root = undefined
    await act(async () => { current.unmount() })
  }
  container = undefined
  document.body.replaceChildren()
  resetHallSurfacesPortForTests()
  vi.restoreAllMocks()
})

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

async function waitForRoot(): Promise<HTMLDivElement> {
  const deadline = Date.now() + 15000
  while (container !== undefined && container.querySelector('.mbh-root') === null && Date.now() < deadline) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
  }
  return container!
}

const demoLoaders: SurfaceLoaders = {
  'retrospect/portfolio-cockpit': async () => {
    const DemoDrawer = (props: Readonly<{ onClose: () => void; returnFocusTo?: HTMLElement | null }>) =>
      createElement(SideDrawer, {
        title: '午马 · 持仓复盘',
        onClose: props.onClose,
        ...(props.returnFocusTo === undefined ? {} : { returnFocusTo: props.returnFocusTo }),
        children: createElement('button', { type: 'button', 'data-demo-drawer': 'open' }, 'demo')
      })
    return DemoDrawer
  }
}

function HomeSurfaceHarness(props: Readonly<{ hiddenRoutes?: ReadonlyMap<string, string> }>): ReturnType<typeof createElement> {
  const { surface, openSurface, closeSurface } = useCapabilitySurfaceHost()
  const fakePorts = useMemo(() => ports(), [])
  const hiddenRoutes = props.hiddenRoutes ?? new Map<string, string>()
  const onOpenCapability = (capabilityId: string, trigger?: HTMLElement | null): void => {
    const entry = homeCapabilityEntryOf(capabilityId, hiddenRoutes)
    if (entry?.kind === 'surface') openSurface(entry.declaration, trigger)
  }
  return createElement('div', null,
    createElement(HomeLiveMount, {
      language: 'zh-CN',
      timeZone: 'UTC',
      ports: fakePorts,
      canOpenCapability: (capabilityId: string) => homeCapabilityEntryOf(capabilityId, hiddenRoutes) !== undefined,
      onOpenCapability
    }),
    createElement(CapabilitySurfaceHost, {
      surface,
      language: 'zh-CN',
      onClose: closeSurface,
      loaders: demoLoaders
    })
  )
}

describe('首页能力落点与面抽屉', () => {
  it('落点解析：隐藏页优先（申猴现状）；没有隐藏页时用能力 surface（午马）；无入口则不可点', () => {
    const routes = hiddenCapabilityRoutesOf(hiddenEntries)
    expect(homeCapabilityEntryOf('intelligence', routes)).toMatchObject({
      kind: 'hidden-page', routePath: '/crypto/intelligence-bazaar'
    })
    const horse = homeCapabilityEntryOf('retrospect', routes)
    expect(horse?.kind).toBe('surface')
    if (horse?.kind === 'surface') {
      expect(horse.declaration).toMatchObject({ id: 'portfolio-cockpit', capabilityId: 'retrospect', kind: 'drawer' })
    }
    expect(homeCapabilityEntryOf('no-such-capability', routes)).toBeUndefined()
  })

  it('点击首页午马节点直接打开 surface 抽屉（不切路由）；关闭后焦点回首页午马节点', async () => {
    await act(async () => { root?.render(createElement(HomeSurfaceHarness)) })
    const dom = await waitForRoot()
    const horse = dom.querySelector<HTMLElement>('[data-home-role="zodiac-horse"]')
    expect(horse?.tagName).toBe('BUTTON')
    expect(document.activeElement).not.toBe(horse)
    await act(async () => { horse?.click() })
    await flush()
    expect(dom.querySelector('[data-demo-drawer="open"]')).not.toBeNull()
    expect(dom.querySelector('.side-drawer')).not.toBeNull()
    const close = dom.querySelector<HTMLButtonElement>('.side-drawer__controls button')
    expect(close).not.toBeNull()
    await act(async () => { close?.click() })
    await flush()
    expect(dom.querySelector('.side-drawer')).toBeNull()
    expect(document.activeElement).toBe(horse)
  })
})
