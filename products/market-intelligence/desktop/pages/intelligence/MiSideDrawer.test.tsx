// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { MiSideDrawer } from './MiSideDrawer'

let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
})

const render = async (onClose: () => void) => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(createElement(MiSideDrawer, {
    title: '利率路径', closeLabel: '关闭', onClose, meta: createElement('span', null, '12-09'),
    children: createElement('p', null, '内容')
  })))
  return host
}

describe('stacked side drawers', () => {
  function mountDrawer(onClose: () => void, options: { returnFocusTo?: HTMLElement | null } = {}): { host: HTMLDivElement; root: Root } {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => root.render(createElement(MiSideDrawer, {
      title: '叠层', closeLabel: '关闭', onClose, ...(options.returnFocusTo !== undefined ? { returnFocusTo: options.returnFocusTo } : {}),
      children: createElement('p', null, '内容')
    })))
    return { host, root }
  }

  it('closes only the top drawer on Escape; the bottom one stays until the next Escape', () => {
    const bottom = vi.fn()
    const top = vi.fn()
    const first = mountDrawer(bottom)
    const second = mountDrawer(top)
    try {
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
      expect(top).toHaveBeenCalledTimes(1)
      expect(bottom).not.toHaveBeenCalled()
    } finally {
      act(() => { second.root.unmount() })
      act(() => { first.root.unmount() })
      second.host.remove()
      first.host.remove()
    }
  })

  it('returns focus to the trigger element when it unmounts', async () => {
    const trigger = document.createElement('button')
    document.body.append(trigger)
    const drawer = mountDrawer(vi.fn(), { returnFocusTo: trigger })
    try {
      expect(document.activeElement).not.toBe(trigger)
    } finally {
      // inline 档先撤 `inert` 再回焦，回焦放在微任务里（让那次 DOM 变更先落地）——等一拍。
      await act(async () => { drawer.root.unmount() })
      expect(document.activeElement).toBe(trigger)
      drawer.host.remove()
      trigger.remove()
    }
  })
})

describe('shared side drawer', () => {
  it('closes from its button and from Escape', async () => {
    const onClose = vi.fn()
    const dom = await render(onClose)
    expect(dom.querySelector('.mi-analysis-drawer')).not.toBeNull()
    const close = dom.querySelector<HTMLButtonElement>('button')!
    // 关闭键是共享的那一枚：平台键给读屏名、sm 档 22px，而不是各壳自己写 aria-label。
    expect(close.getAttribute('aria-label')).toBe('关闭抽屉')
    expect(close.className).toContain('icon-button--sm')
    await act(async () => close.click())
    expect(onClose).toHaveBeenCalledTimes(1)
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})

/**
 * inline 档（分析详情，盖半个容器）是**模态**：遮罩在、点遮罩关、容器里其余内容 `inert`。
 * 判据分三层：遮罩真的渲染 + 点它只关一次；兄弟节点在开着时 `inert`、卸载后还原；
 * `aria-modal` **两档都没有**：遮罩只盖容器，容器外的外壳导航照旧可点，写它等于过度承诺；
 * 它挂的 `role="complementary"` 也不是 `aria-modal` 的合法宿主。
 */
describe('inline tier: the mask makes this layer modal', () => {
  function mountInContainer(input: { layer?: 'inline' | 'overlay'; onClose: () => void }) {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => root.render(createElement('div', { className: 'container' },
      createElement('p', { id: 'behind', className: 'behind' }, '看板 / 时间轴'),
      createElement(MiSideDrawer, {
        title: '分析详情', closeLabel: '关闭', onClose: input.onClose,
        ...(input.layer === undefined ? {} : { layer: input.layer }),
        children: createElement('p', null, '内容')
      }))))
    return { host, root }
  }

  it('renders a mask that closes the drawer exactly once', () => {
    const onClose = vi.fn()
    const mounted = mountInContainer({ onClose })
    try {
      const scrim = mounted.host.querySelector('[data-mi-side-drawer-scrim]')
      expect(scrim).not.toBeNull()
      expect(scrim!.getAttribute('aria-hidden')).toBe('true')
      act(() => { (scrim as HTMLElement).click() })
      expect(onClose).toHaveBeenCalledTimes(1)
    } finally {
      act(() => { mounted.root.unmount() })
      mounted.host.remove()
    }
  })

  it('makes the rest of the container unreachable while the mask is on, and gives it back on close', () => {
    const mounted = mountInContainer({ onClose: vi.fn() })
    // 先拿住节点本身：卸载会把 React 树一起摘掉，断言要落在同一个元素上（还原与否看属性）。
    const behind = mounted.host.querySelector('#behind')!
    try {
      // `inert`：指针点不到、Tab 走不进去、读屏也读不到——只做视觉等于「看得见、Tab 还能进」。
      expect(behind.hasAttribute('inert')).toBe(true)
      // 划界只靠 `inert`：面板本身**不许**带 `aria-modal`（容器外的外壳导航仍可点，写了就是假话）。
      expect(mounted.host.querySelector('.mi-analysis-drawer')!.hasAttribute('aria-modal')).toBe(false)
    } finally {
      act(() => { mounted.root.unmount() })
      // 卸载后必须还原：留着 `inert` 就是关掉抽屉后整页变哑。
      expect(behind.hasAttribute('inert')).toBe(false)
      mounted.host.remove()
    }
  })

  it('leaves the overlay tier without a mask — the agreed exception, not an omission', () => {
    // 利率路径那一档叠在另一只抽屉上，用户 2026-11-27 裁定「保留例外，不加」。这条负断言是
    // 防止以后有人「顺手统一」两档：真加了遮罩，这里先红。
    const mounted = mountInContainer({ layer: 'overlay', onClose: vi.fn() })
    try {
      // overlay 档 portal 到 body，面板不在 host 里——查 body，别查 host（否则这条空转成假绿）。
      expect(document.body.querySelector('[data-mi-side-drawer-scrim]')).toBeNull()
      expect(document.body.querySelector('.mi-analysis-drawer')!.getAttribute('aria-modal')).toBeNull()
    } finally {
      act(() => { mounted.root.unmount() })
      mounted.host.remove()
    }
  })
})

/**
 * **关闭顺序**（Chief 2026-11-27）：先撤 `inert`，再把焦点还给触发元素。
 *
 * 触发元素就在被 `inert` 的那棵子树里，focus 落在还 `inert` 的子树上是**空操作**——真机上表现
 * 就是「关掉抽屉，焦点掉回 body，键盘读者从头走」。简报线 2026-11-27 的真机实验正是这一条：
 * 光把 `returnFocusTo` 传进来仍旧回不去，把它延后一个微任务才生效——延后改变的是**顺序**。
 *
 * happy-dom 不实现 `inert` 的可聚焦性，所以这里按浏览器语义代理 `focus`：落在 `[inert]` 子树里的
 * 一次 focus 直接吞掉。于是「先回焦再撤 inert」会留下 `activeElement === body`，这条就红。
 */
describe('inline tier: focus comes back only after the inert subtree is released', () => {
  it('focuses the trigger inside the subtree that was inert, once it is released', async () => {
    const original = HTMLElement.prototype.focus
    const swallowed: string[] = []
    HTMLElement.prototype.focus = function (this: HTMLElement) {
      if (this.closest('[inert]')) { swallowed.push(this.id || this.tagName); return }
      return original.call(this)
    }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const Tree = () => {
      const [target, setTarget] = useState<HTMLButtonElement | null>(null)
      const [open, setOpen] = useState(true)
      return createElement('div', { className: 'container' },
        createElement('button', { id: 'analysis-trigger', ref: setTarget }, '打开详情'),
        open && target
          ? createElement(MiSideDrawer, {
            title: '分析详情', closeLabel: '关闭', onClose: () => setOpen(false), returnFocusTo: target,
            children: createElement('p', null, '内容')
          })
          : null)
    }
    try {
      await act(async () => root.render(createElement(Tree)))
      const trigger = host.querySelector<HTMLButtonElement>('#analysis-trigger')!
      // 触发器真的在被 inert 的那棵子树里——不是「恰好没被盖住」的假场景。
      expect(trigger.hasAttribute('inert')).toBe(true)

      await act(async () => { host.querySelector<HTMLElement>('[data-mi-side-drawer-scrim]')!.click() })

      expect(trigger.hasAttribute('inert')).toBe(false)
      expect(document.activeElement).toBe(trigger)
      // 一次都不许在还 inert 的时候试：真机上那一下会被吞掉。
      expect(swallowed).toEqual([])
    } finally {
      HTMLElement.prototype.focus = original
      await act(async () => root.unmount())
      host.remove()
    }
  })
})
