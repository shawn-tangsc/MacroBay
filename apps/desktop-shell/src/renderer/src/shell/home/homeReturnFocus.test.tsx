// @vitest-environment happy-dom
/**
 * 首页节点稳定标记与「从能力隐藏页返回首页」焦点交接：
 *  - 节点带 `data-home-role="<agentId>"`（午马是 zodiac-horse），可访问名与其他角色节点类型不变；
 *  - 仅当上一页是隐藏产品页、当前页是首页时产生一次性 focus handoff，焦点落对应节点按钮；
 *  - 普通导航进首页不抢焦点，隐藏页返回后再次普通重渲染也不重复抢焦点。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentHallProjection } from '@platform/agent-hall/contracts/projection'
import type { WorkLogActorStatus } from '@platform/agent-hall/contracts/workLog'
import type { GeneratedProductMenuEntry } from '@platform/product-registry/types'
import type { WorkLogListItem, WorkLogPage } from '@platform/agent-hall/read/workLogShapes'
import type { HallLine } from '@platform/agent-hall/runtime/hallStreamLog'
import { PageActivationProvider } from '@platform/ui/shell/PageActivationContext'

import type { AgentHallLivePorts } from '../agent-hall/agentHallClient'
import { HomeLiveMount } from './HomeLiveMount'
import { homeReturnCapabilityOf, useHomeReturnFocus } from './useHomeReturnFocus'

vi.mock('../bootModules', () => ({ loadRendererBootModules: async () => undefined }))

const T = '2026-12-23T01:00:00.000Z'
const title = (zh: string, en: string) => ({ 'zh-CN': zh, 'en-US': en })

const projection: AgentHallProjection = {
  roster: [
    { agentId: 'zodiac-horse', capabilityId: 'retrospect', role: 'lead', title: title('午马', 'Horse'), roleTitle: title('持仓复盘', 'Position review'), order: 1 },
    { agentId: 'zodiac-monkey', capabilityId: 'intelligence', role: 'lead', title: title('申猴', 'Monkey'), roleTitle: title('情报黑市', 'Intelligence'), order: 2 },
    { agentId: 'lead-three', capabilityId: 'no-hidden-page', role: 'lead', title: title('丙', 'C'), order: 3 }
  ],
  fixedRoles: [{ agentId: 'chief', seat: 'coordinator', title: title('中枢', 'Chief') }],
  declarations: [],
  duty: null
}

const hiddenEntries: readonly GeneratedProductMenuEntry[] = [
  {
    id: 'crypto.retrospect-cockpit', productId: 'crypto', productName: title('数字货币', 'Crypto'),
    title: title('午马 · 持仓复盘', 'Horse · Position review'), icon: 'chart-candlestick', order: 40,
    routePath: '/crypto/retrospect-cockpit', hidden: true, capabilityId: 'retrospect', load: async () => ({})
  },
  {
    id: 'crypto.intelligence-bazaar', productId: 'crypto', productName: title('数字货币', 'Crypto'),
    title: title('申猴 · 情报黑市', 'Monkey · Intelligence Bazaar'), icon: 'radar', order: 30,
    routePath: '/crypto/intelligence-bazaar', hidden: true, capabilityId: 'intelligence', load: async () => ({})
  },
  {
    id: 'crypto.intelligence', productId: 'crypto', productName: title('数字货币', 'Crypto'),
    title: title('数字货币', 'Crypto'), icon: 'radar', order: 10,
    routePath: '/crypto/intelligence', load: async () => ({})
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
  vi.restoreAllMocks()
})

async function waitForRoot(): Promise<HTMLDivElement> {
  const deadline = Date.now() + 15000
  while (container !== undefined && container.querySelector('.mbh-root') === null && Date.now() < deadline) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
  }
  return container!
}

function nodeByName(dom: HTMLElement, name: string): HTMLElement | undefined {
  return [...dom.querySelectorAll<HTMLElement>('.mbh-node')]
    .find((node) => node.querySelector('.mbh-name')?.textContent === name)
}

function live(page: ReturnType<typeof ports>, props: Record<string, unknown> = {}) {
  return createElement(HomeLiveMount, {
    language: 'zh-CN', timeZone: 'UTC', ports: page, ...props
  })
}

function ReturnHarness(props: Readonly<{
  navKey: string
  tick?: number
  ports: AgentHallLivePorts
  onOpenCapability?: (capabilityId: string) => void
}>): ReturnType<typeof createElement> {
  const { request, onHandled } = useHomeReturnFocus({
    activeNavKey: props.navKey,
    workspaceTabState: null,
    productMenuEntries: hiddenEntries
  })
  return createElement(PageActivationProvider, {
    active: props.navKey === 'home',
    children: live(props.ports, {
      canOpenCapability: (capabilityId: string) => hiddenEntries.some((entry) => entry.hidden === true && entry.capabilityId === capabilityId),
      onOpenCapability: props.onOpenCapability ?? (() => undefined),
      ...(request === undefined ? {} : { returnFocus: request }),
      onReturnFocusHandled: onHandled
    })
  })
}

describe('首页节点标记与隐藏页返回焦点', () => {
  it('节点带稳定 data-home-role（午马=zodiac-horse）；可访问名与其他角色节点类型不变', async () => {
    await act(async () => {
      root?.render(live(ports(), {
        canOpenCapability: (capabilityId: string) => capabilityId === 'retrospect',
        onOpenCapability: () => undefined
      }))
    })
    const dom = await waitForRoot()
    const horse = nodeByName(dom, '午马')
    const monkey = nodeByName(dom, '申猴')
    const third = nodeByName(dom, '丙')
    const fixed = nodeByName(dom, '中枢')
    expect(horse?.tagName).toBe('BUTTON')
    expect(horse?.dataset.homeRole).toBe('zodiac-horse')
    expect(horse?.getAttribute('aria-label')).toBe('打开：午马')
    expect(monkey?.tagName).toBe('DIV')
    expect(monkey?.dataset.homeRole).toBe('zodiac-monkey')
    expect(monkey?.getAttribute('aria-label')).toBeNull()
    expect(third?.tagName).toBe('DIV')
    expect(third?.dataset.homeRole).toBe('lead-three')
    expect(third?.getAttribute('aria-label')).toBeNull()
    expect(fixed?.dataset.homeRole).toBe('chief')
    // 普通进首页不抢焦点：没有任何场景节点成为 activeElement。
    const nodes = [...dom.querySelectorAll<HTMLElement>('.mbh-node')]
    expect(nodes.includes(document.activeElement as HTMLElement)).toBe(false)
  })

  it('从隐藏页返回首页：钩子产生一次性请求，焦点落午马节点；再次普通重渲染不抢焦点', async () => {
    const fake = ports()
    await act(async () => {
      root?.render(createElement(ReturnHarness, { navKey: '/crypto/retrospect-cockpit', ports: fake }))
    })
    const dom = await waitForRoot()
    expect(dom.querySelector<HTMLElement>('[data-home-role="zodiac-horse"]')).not.toBeNull()
    expect(dom.querySelector<HTMLElement>('[data-home-role="zodiac-horse"]')).not.toBe(document.activeElement)
    await act(async () => {
      root?.render(createElement(ReturnHarness, { navKey: 'home', ports: fake }))
    })
    const horse = dom.querySelector<HTMLElement>('[data-home-role="zodiac-horse"]')
    expect(document.activeElement).toBe(horse)
    // 请求已被消费；用户把焦点移走后普通重渲染不再把焦点抢回节点。
    const other = document.createElement('button')
    document.body.appendChild(other)
    other.focus()
    expect(document.activeElement).toBe(other)
    await act(async () => {
      root?.render(createElement(ReturnHarness, { navKey: 'home', tick: 1, ports: fake }))
    })
    expect(document.activeElement).toBe(other)
    other.remove()
  })

  it('普通导航（从可见产品页进首页）不产生请求、不抢焦点', async () => {
    const fake = ports()
    await act(async () => {
      root?.render(createElement(ReturnHarness, { navKey: '/crypto/intelligence', ports: fake }))
    })
    const dom = await waitForRoot()
    await act(async () => {
      root?.render(createElement(ReturnHarness, { navKey: 'home', ports: fake }))
    })
    const nodes = [...dom.querySelectorAll<HTMLElement>('.mbh-node')]
    expect(nodes.includes(document.activeElement as HTMLElement)).toBe(false)
  })

  it('隐藏页判定：只认上一页命中 hidden 且带 capabilityId 的注册项', () => {
    expect(homeReturnCapabilityOf('/crypto/retrospect-cockpit', 'home', hiddenEntries)).toBe('retrospect')
    expect(homeReturnCapabilityOf('crypto.retrospect-cockpit', 'home', hiddenEntries)).toBe('retrospect')
    expect(homeReturnCapabilityOf('/crypto/intelligence-bazaar', 'home', hiddenEntries)).toBe('intelligence')
    expect(homeReturnCapabilityOf('/crypto/intelligence', 'home', hiddenEntries)).toBeUndefined()
    expect(homeReturnCapabilityOf('/crypto/retrospect-cockpit', '/crypto/intelligence', hiddenEntries)).toBeUndefined()
    expect(homeReturnCapabilityOf(null, 'home', hiddenEntries)).toBeUndefined()
  })
})
