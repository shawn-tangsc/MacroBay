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
  }
}))

import { HomeContentMount } from './homeContentMount'

const text = (value: string) => ({ 'zh-CN': value, 'en-US': value })

const VALID = {
  title: text('总览'),
  terminalTitle: text('shell'),
  terminalIntro: [{ tone: 'run', text: text('boot') }],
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

async function render(): Promise<HTMLElement> {
  await act(async () => {
    root?.render(createElement(HomeContentMount, { language: 'zh-CN' }))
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
      root?.render(createElement(HomeContentMount, { language: 'zh-CN' }))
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
  })
})
