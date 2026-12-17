// @vitest-environment happy-dom
/**
 * 首页页头动作槽（§9.12）：无声明/删产品包 → 首页照常、页头空槽；
 * 加载失败只记日志不整页失败；产品组件拿到空 props（壳不给业务 props）。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  entries: [] as ReadonlyArray<{
    id: string
    productId: string
    order: number
    load: () => Promise<unknown>
    exportName?: string
  }>
}))

vi.mock('@products/generated/shellRegistry', () => ({
  get productHomeHeaderActions() {
    return state.entries
  }
}))

import { HomeHeaderActionsMount } from './HomeHeaderActionsMount'
import { HomePage } from './HomePage'
import type { ResolvedHomeScreen } from './homeScreenText'

const SNAPSHOT: ResolvedHomeScreen = {
  title: '总览',
  terminalTitle: 'shell',
  terminalIntro: [],
  duty: { label: '值守', facts: [] },
  usage: { title: '用量', meta: '今日' },
  roles: [],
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
  state.entries = []
  if (root !== undefined) {
    const current = root
    root = undefined
    await act(async () => {
      current.unmount()
    })
  }
  container = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

async function renderHome(): Promise<void> {
  await act(async () => {
    root?.render(createElement(HomePage, {
      language: 'zh-CN',
      screen: SNAPSHOT,
      headerActions: createElement(HomeHeaderActionsMount)
    }))
  })
  await flush()
}

describe('HomeHeaderActionsMount', () => {
  it('无声明（删掉产品包）：首页照常渲染，页头空槽（没有灰按钮）', async () => {
    state.entries = []
    await renderHome()
    expect(container?.querySelector('.mbh-root')).not.toBeNull()
    expect(container?.querySelectorAll('button.mbh-btn')).toHaveLength(0)
    expect(container?.querySelector('.mbh-actions')?.textContent).not.toContain('产品动作')
  })

  it('模块加载失败：只记日志、首页照常、页头空槽', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    state.entries = [{
      id: 'sample.header',
      productId: 'sample',
      order: 1,
      load: async () => {
        throw new Error('module missing')
      }
    }]
    await renderHome()
    expect(container?.querySelector('.mbh-root')).not.toBeNull()
    expect(container?.querySelectorAll('button.mbh-btn')).toHaveLength(0)
    expect(warn).toHaveBeenCalledWith('[home] header action failed to load', expect.objectContaining({ id: 'sample.header' }))
  })

  it('加载成功：按 order 渲染产品组件，且组件只收到空 props', async () => {
    const seen: unknown[] = []
    const Action = (props: unknown) => {
      seen.push(props)
      return createElement('button', { type: 'button', className: 'mbh-stub-action' }, '产品动作')
    }
    state.entries = [{
      id: 'sample.header',
      productId: 'sample',
      order: 1,
      exportName: 'HomeHeaderActions',
      load: async () => ({ HomeHeaderActions: Action })
    }]
    await renderHome()
    expect(container?.querySelector('.mbh-stub-action')?.textContent).toBe('产品动作')
    expect(seen[0]).toEqual({})
  })

  it('导出缺失：按加载失败处理（日志 + 空槽）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    state.entries = [{
      id: 'sample.header',
      productId: 'sample',
      order: 1,
      exportName: 'Missing',
      load: async () => ({})
    }]
    await renderHome()
    expect(container?.querySelectorAll('button.mbh-btn')).toHaveLength(0)
    expect(warn).toHaveBeenCalledWith('[home] header action export missing', expect.objectContaining({ id: 'sample.header' }))
  })
})
