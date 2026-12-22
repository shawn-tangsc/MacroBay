// @vitest-environment happy-dom
/**
 * 首页页头动作槽（§9.12）：无声明/删产品包 → 首页照常、页头空槽；
 * 加载失败只记日志不整页失败；产品组件拿到空 props（壳不给业务 props）。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfigProvider, theme as antdTheme } from 'antd'
import { Fragment } from 'react'
import { HomeHeaderStatusPortal } from '@platform/home/headerStatusSlot'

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

import { HOME_HEADER_ANTD_THEME, HomeHeaderActionsMount } from './HomeHeaderActionsMount'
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
    expect(container?.querySelectorAll('.mbh-actions button')).toHaveLength(0)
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
    expect(container?.querySelectorAll('.mbh-actions button')).toHaveLength(0)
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
    expect(container?.querySelectorAll('.mbh-actions button')).toHaveLength(0)
    expect(warn).toHaveBeenCalledWith('[home] header action export missing', expect.objectContaining({ id: 'sample.header' }))
  })

  it('外层应用是浅色主题时：页头动作仍吃深色岛主题 + 岛主色（不随浅色主题变深字）', async () => {
    const Tokens = () => {
      const { token } = antdTheme.useToken()
      return createElement('span', {
        className: 'mbh-token-probe',
        'data-primary': token.colorPrimary,
        'data-bg': token.colorBgContainer
      }, token.colorPrimary)
    }
    state.entries = [{
      id: 'sample.header',
      productId: 'sample',
      order: 1,
      exportName: 'HomeHeaderActions',
      load: async () => ({ HomeHeaderActions: Tokens })
    }]
    await act(async () => {
      root?.render(createElement(ConfigProvider, { theme: { algorithm: antdTheme.defaultAlgorithm } },
        createElement(HomePage, {
          language: 'zh-CN',
          screen: SNAPSHOT,
          headerActions: createElement(HomeHeaderActionsMount)
        })
      ))
    })
    await flush()
    const probe = container?.querySelector('.mbh-token-probe')
    expect(HOME_HEADER_ANTD_THEME.algorithm).toBe(antdTheme.darkAlgorithm)
    expect(HOME_HEADER_ANTD_THEME.token.colorPrimary).toBe('#3dfff0')
    // 外层显式浅色时仍不能落到 antd 默认蓝/白底（深色岛 token 由内层 ConfigProvider 覆盖）。
    expect(probe?.getAttribute('data-primary')).not.toBe('#1677ff')
    expect(probe?.getAttribute('data-bg')).not.toBe('#ffffff')
  })

  it('产品状态句走 portal 到页头下沿之外的状态行，不在 .mbh-actions 里折成第三个按钮', async () => {
    const StatusAction = () => createElement(Fragment, null,
      createElement('button', { type: 'button', className: 'mbh-stub-action' }, '产品动作'),
      createElement(HomeHeaderStatusPortal, null, createElement('p', { role: 'status' }, '这次的状态说明'))
    )
    state.entries = [{
      id: 'sample.header',
      productId: 'sample',
      order: 1,
      exportName: 'HomeHeaderActions',
      load: async () => ({ HomeHeaderActions: StatusAction })
    }]
    await renderHome()
    expect(container?.querySelector('.mbh-actions .mbh-stub-action')).not.toBeNull()
    expect(container?.querySelector('.mbh-actions p')).toBeNull()
    expect(container?.querySelector('.mbh-header-status p')?.textContent).toBe('这次的状态说明')
    const header = container?.querySelector('.mbh-header')
    expect(header?.nextElementSibling?.classList.contains('mbh-header-status')).toBe(true)
  })
})
