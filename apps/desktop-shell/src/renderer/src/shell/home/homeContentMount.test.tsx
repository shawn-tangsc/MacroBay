// @vitest-environment happy-dom
/**
 * 首页内容容器的**三态**判据（用户/Chief 2026-12-17：不许半渲染、不许拿空舞台当默认页）。
 *
 * 四种输入各一条：没有贡献 → 空态；加载失败 → 错误态；形状不对 → 错误态；合法快照 → 首页正文。
 * 每条都断在 DOM 上，而不是「调用过某个函数」。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const registry = vi.hoisted(() => ({
  value: null as null | { productId: string; load: () => Promise<unknown> }
}))

vi.mock('@products/generated/shellRegistry', () => ({
  get productHomeContent() {
    return registry.value
  },
  productRendererBootModules: [],
  productHomeHeaderActions: []
}))

import { HomeContentMount } from './homeContentMount'
import type { AgentHallLivePorts } from '../agent-hall/agentHallClient'

const text = (value: string) => ({ 'zh-CN': value, 'en-US': value })

const VALID = {
  title: text('总览'),
  terminalTitle: text('shell'),
  terminalIntro: [{ text: text('boot') }],
  duty: { actorId: 'lead', label: text('值守'), facts: [text('今日 —')] },
  usage: { title: text('用量'), meta: text('演示') },
  roles: [
    { id: 'lead', kind: 'lead', name: text('甲'), roleTitle: text('调度'), status: 'active', accent: '#3dfff0' }
  ],
  tasks: [],
  flows: []
}

let container: HTMLDivElement | undefined
let root: Root | undefined

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  registry.value = null
  if (root !== undefined) {
    const current = root
    root = undefined
    await act(async () => {
      current.unmount()
    })
  }
  container = undefined
  document.body.replaceChildren()
})

async function render(mode: 'example' | 'live' = 'example', ports?: AgentHallLivePorts): Promise<HTMLElement> {
  await act(async () => {
    root?.render(createElement(HomeContentMount, { language: 'zh-CN', mode, ...(ports === undefined ? {} : { ports }) }))
  })
  // 让加载 Promise 的后续 turn 落地。
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  return container as HTMLElement
}

describe('HomeContentMount', () => {
  it('加载中 → 加载态（首帧不是空白，也不是空态）', async () => {
    registry.value = { productId: 'sample-product', load: () => new Promise(() => undefined) }
    await act(async () => {
      root?.render(createElement(HomeContentMount, { language: 'zh-CN', mode: 'example' }))
    })
    // 不等 Promise：这一条看的就是首帧。
    // 加载态由平台唯一的加载组件渲染（StateView 的 loading 分支不挂 data-state）。
    expect(container?.querySelector('.loading-state')).not.toBeNull()
    expect(container?.querySelector('[data-state="empty"]')).toBeNull()
    expect(container?.querySelector('.mbh-root')).toBeNull()
  })

  it('没有贡献 → 空态（不是一片会动的空舞台，也不是错误）', async () => {
    registry.value = null
    const dom = await render()
    expect(dom.querySelector('[data-state="empty"]')).not.toBeNull()
    expect(dom.querySelector('.mbh-root')).toBeNull()
  })

  it('加载失败 → 错误态，原因进折叠详情', async () => {
    registry.value = {
      productId: 'sample-product',
      load: async () => {
        throw new Error('module missing')
      }
    }
    const dom = await render()
    expect(dom.querySelector('[data-state="error"]')).not.toBeNull()
    expect(dom.textContent).toContain('module missing')
  })

  it('形状不对 → 错误态（不是空态：坏文件和没文件是两件事）', async () => {
    registry.value = { productId: 'sample-product', load: async () => ({ homeContent: { title: 'oops' } }) }
    const dom = await render()
    expect(dom.querySelector('[data-state="error"]')).not.toBeNull()
    expect(dom.querySelector('[data-state="empty"]')).toBeNull()
  })

  it('合法快照 → 首页正文，名字来自数据', async () => {
    registry.value = { productId: 'sample-product', load: async () => ({ homeContent: VALID }) }
    const dom = await render()
    expect(dom.querySelector('.mbh-root')).not.toBeNull()
    expect(dom.textContent).toContain('甲')
    expect(dom.querySelector('[data-state="error"]')).toBeNull()
    // 示例模式：页头把 ACTIVE 药丸换成「示例」（同位置不并列）。
    expect(dom.querySelector('.mbh-pill.is-demo')?.textContent).toBe('示例')
    expect(dom.querySelector('.mbh-pill.is-live')).toBeNull()
  })

  it('删掉产品快照（registry=null）：真实模式用假读口仍画真实记录；示例模式按无贡献空态', async () => {
    registry.value = null
    const projection = {
      roster: [{ agentId: 'lead-a', capabilityId: 'cap-a', role: 'lead' as const, title: { 'zh-CN': '甲', 'en-US': 'A' }, order: 1 }],
      fixedRoles: [],
      declarations: [],
      duty: null
    }
    const ports: AgentHallLivePorts = {
      projection: async () => projection,
      statusSummary: async () => [],
      list: async () => ({
        items: [{
          seq: 1, workKey: 'w:1', revision: 1, actorKey: 'lead-a', moduleId: null, eventKind: 'work' as const,
          status: 'succeeded' as const, titleKey: 'title.key', titleParams: { object: '真实记录' },
          occurredAt: '2026-12-17T10:00:00.000Z', recordedAt: '2026-12-17T10:00:00.000Z', bodyState: 'ok' as const, detailRef: {}
        }],
        nextAfterSeq: 1, nextBeforeSeq: null, oldestSeq: 1, hasMore: false, cursorExpired: false
      }),
      detail: async (workKey) => ({ workKey, items: [], bodyState: 'ok' as const }),
      stream: async () => [],
      copy: async (input) => input.requests.map(() => null),
      subscribeAppended: () => () => undefined,
      subscribeStream: () => () => undefined
    }
    const live = await render('live', ports)
    expect(live.querySelector('.mbh-root')).not.toBeNull()
    expect(live.textContent).toContain('真实记录')
    expect(live.querySelector('.mbh-pill.is-live')).not.toBeNull()
    expect(live.querySelector('.mbh-pill.is-demo')).toBeNull()
    expect(live.textContent).not.toContain('READY 小道童调配中枢在线')

    await act(async () => root?.unmount())
    root = undefined
    container?.remove()
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    const example = await render('example')
    expect(example.querySelector('[data-state="empty"]')).not.toBeNull()
    expect(example.querySelector('.mbh-root')).toBeNull()
  })
})

describe('HomeContentMount 示例流程流水角色色', () => {
  it('示例模式流程行带发起方/祖师爷 roleColor：标题段用身份色；结果段不改字', async () => {
    const demo = {
      ...VALID,
      roles: [
        { id: 'lead', kind: 'lead', name: text('甲'), roleTitle: text('调度'), status: 'active', accent: '#3dfff0', roleColor: 'aqua' },
        { id: 'external', kind: 'external', name: text('祖师爷'), roleTitle: text('对外'), status: 'busy', accent: '#d4a24a', roleColor: 'bronze' },
        { id: 'ox', kind: 'member', name: text('乙'), roleTitle: text('观察'), status: 'done', accent: '#f97316', roleColor: 'orange' }
      ],
      flows: [
        { kind: 'dispatch', from: 'lead', to: 'ox', label: text('派工'), title: text('调配 · 事件监听台'), tone: 'gold' },
        { kind: 'external', label: text('频道推送'), title: text('X / 小红书'), tone: 'gold' }
      ]
    }
    registry.value = { productId: 'sample-product', load: async () => ({ homeContent: demo }) }
    const dom = await render('example')
    const rows = [...dom.querySelectorAll('.mbh-row')]
    const handoff = rows.find((row) => row.textContent?.includes('调配 · 事件监听台'))
    expect(handoff).toBeDefined()
    expect(handoff?.getAttribute('style') ?? handoff?.querySelector('.mbh-row__title')?.getAttribute('style')).toMatch(/#3dfff0|rgb\(61,\s*255,\s*240\)/iu)
    const channel = rows.find((row) => row.textContent?.includes('X / 小红书'))
    expect(channel).toBeDefined()
    expect(channel?.querySelector('.mbh-row__title')?.getAttribute('style')).toMatch(/#d4a24a|rgb\(212,\s*162,\s*74\)/iu)
  })
})
