// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { platformText } from '../../i18n/platformText'
import {
  BYPASS_DRAWER_SETTLE_FRAMES, BypassEmbedDrawer, BYPASS_DRAWER_TITLE_KEY, rectKeyOf
} from './BypassEmbedDrawer'
import { resetBypassEmbedHostOwner } from './bypassEmbedOwnership'

/**
 * 看板抽屉承载「AI（直连）」视图（2026-12-05）。
 *
 * 断的是三件会静默做错的事：
 * - 形状：整页那一档（窄档会让里面那页换排版）、正文 flush（矩形与 body 内框重合）、**没有 footer**
 *   （底部按钮会正好压在视图边缘上，最容易被盖）；
 * - 关闭顺序：**先报 0×0 再关**，否则视图跟着滑出的面板停在半空；
 * - 时序：动画停稳之后才 attach（动画里挂上去会看成浮着的一块）。
 */

const pushed = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }))

vi.mock('@platform/ui/components/drawer', () => ({
  Drawer: (props: Record<string, unknown>) => {
    pushed.props.push(props)
    return props.open === true
      ? createElement('div', { 'data-mock-drawer': '' }, props.children as never)
      : null
  }
}))

const bridge = {
  attach: vi.fn(async () => ({ status: 'starting' as const })),
  setBounds: vi.fn(async () => undefined),
  detach: vi.fn(async () => undefined),
  retry: vi.fn(async () => ({ status: 'starting' as const })),
  status: vi.fn(async () => ({ status: 'ready' as const })),
  focus: vi.fn(async () => ({ status: 'ok' }))
}

let root: Root | undefined

beforeEach(() => {
  resetBypassEmbedHostOwner()
  pushed.props.length = 0
  bridge.attach.mockClear()
  bridge.setBounds.mockClear()
  bridge.focus.mockClear()
  Object.assign(window, { platform: { bypassEmbed: bridge } })
  vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} })
  // happy-dom 没有动画：把 rAF 跑成立刻回调，矩形稳定判据才会推进到「停稳」。
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0)
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => undefined)
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

async function mount(open: boolean, onClose: () => void = () => undefined): Promise<void> {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root?.render(createElement(BypassEmbedDrawer, { language: 'zh-CN', open, onClose }))
  })
}

describe('抽屉形状', () => {
  it('整页那一档、正文 flush、没有 footer', async () => {
    await mount(true)
    const props = pushed.props.at(-1)!
    expect(props.size).toBe('full')
    expect(props.mode).toBe('modal')
    expect(props.contentPadding).toBe('flush')
    expect(props.bodyClassName).toBe('bypass-embed-drawer__body')
    // footer 会正好落在视图边缘上，最容易被盖——不许给。
    expect(props.footer).toBeUndefined()
  })

  it('标题就是左侧菜单那一句（里面那页自己会写角色名，不重复）', async () => {
    await mount(true)
    const props = pushed.props.at(-1)!
    expect(props.titleKey).toBe(BYPASS_DRAWER_TITLE_KEY)
    expect((props.resolveText as (key: string) => string)(BYPASS_DRAWER_TITLE_KEY))
      .toBe(platformText['zh-CN'].nav.bypass)
  })
})

describe('抽屉时序', () => {
  it('动画停稳之后才 attach（不在滑入期间挂视图）', async () => {
    await mount(true)
    expect(BYPASS_DRAWER_SETTLE_FRAMES).toBe(2)
    expect(bridge.attach).toHaveBeenCalledTimes(1)
  })

  it('关闭顺序：**先撤聚焦 → 再报 0×0 → 最后关**（不能带着聚焦样式回去）', async () => {
    const order: string[] = []
    bridge.setBounds.mockImplementation(async () => {
      order.push('hide')
    })
    bridge.focus.mockImplementation(async () => {
      order.push('focus')
      return { status: 'ok' }
    })
    await mount(true, () => order.push('close'))
    const props = pushed.props.at(-1)!
    // 挂载期间也会有 0×0（未持有时报隐藏）与一次 focus(true)，只关心「关」那一刻的先后。
    order.length = 0
    await act(async () => {
      ;(props.onClose as () => void)()
    })
    expect(order).toContain('close')
    expect(order[0]).toBe('focus')
    expect(order.indexOf('focus')).toBeLessThan(order.indexOf('hide'))
    expect(order.indexOf('hide')).toBeLessThan(order.indexOf('close'))
  })
})

describe('矩形稳定判据', () => {
  it('取整后比较：亚像素抖动不算「还在动」', () => {
    expect(rectKeyOf({ x: 10.2, y: 0, width: 100, height: 50 }))
      .toBe(rectKeyOf({ x: 10.4, y: 0, width: 100, height: 50 }))
  })

  it('真的动了就换 key（宽度/位置任一变化）', () => {
    expect(rectKeyOf({ x: 10, y: 0, width: 100, height: 50 }))
      .not.toBe(rectKeyOf({ x: 10, y: 0, width: 120, height: 50 }))
  })

  it('量不到（元素还没挂上）给空串，不冒充「稳定」', () => {
    expect(rectKeyOf(undefined)).toBe('')
  })
})

/**
 * 聚焦模式的接线（打包线 2026-12-05 备好通道，注入/撤销在内核里）：
 * 这里只负责**在正确的时刻各调一次**——打开一次 true、关闭一次 false，不多不少。
 *
 * 这条不是「调用过某函数」：断的是参数方向对、次数对、顺序对。删掉关闭那一次，
 * 「关闭撤聚焦」就红，页签那边就会带着聚焦样式少一栏。
 */
describe('聚焦模式：只调通道，不自己注入', () => {
  it('真正打开之后调 focus(true) 一次', async () => {
    await mount(true)
    expect(bridge.focus).toHaveBeenCalledTimes(1)
    expect(bridge.focus).toHaveBeenCalledWith(true)
  })

  it('关闭调 focus(false) 一次（不会因为 effect 清理再调一次）', async () => {
    await mount(true)
    bridge.focus.mockClear()
    const props = pushed.props.at(-1)!
    await act(async () => {
      ;(props.onClose as () => void)()
    })
    expect(bridge.focus).toHaveBeenCalledTimes(1)
    expect(bridge.focus).toHaveBeenCalledWith(false)
  })

  it('没打开过就不碰通道（不注入、不撤）', async () => {
    await mount(false)
    expect(bridge.focus).not.toHaveBeenCalled()
  })
})
