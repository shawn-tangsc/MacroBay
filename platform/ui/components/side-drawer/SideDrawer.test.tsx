// @vitest-environment happy-dom
import { act, createElement, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SideDrawer } from './SideDrawer'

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
  await act(async () => root!.render(createElement(SideDrawer, {
    title: '叠层', closeLabel: '关闭', onClose, meta: createElement('span', null, '12-09'),
    children: createElement('p', null, '内容')
  })))
  return host
}

describe('stacked side drawers', () => {
  function mountDrawer(onClose: () => void, options: { returnFocusTo?: HTMLElement | null } = {}): { host: HTMLDivElement; root: Root } {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => root.render(createElement(SideDrawer, {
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
    expect(dom.querySelector('.side-drawer')).not.toBeNull()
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
      createElement(SideDrawer, {
        title: '详情', closeLabel: '关闭', onClose: input.onClose,
        ...(input.layer === undefined ? {} : { layer: input.layer }),
        children: createElement('p', null, '内容')
      }))))
    return { host, root }
  }

  it('renders a mask that closes the drawer exactly once', () => {
    const onClose = vi.fn()
    const mounted = mountInContainer({ onClose })
    try {
      const scrim = mounted.host.querySelector('[data-side-drawer-scrim]')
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
      expect(mounted.host.querySelector('.side-drawer')!.hasAttribute('aria-modal')).toBe(false)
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
      expect(document.body.querySelector('[data-side-drawer-scrim]')).toBeNull()
      expect(document.body.querySelector('.side-drawer')!.getAttribute('aria-modal')).toBeNull()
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
          ? createElement(SideDrawer, {
            title: '详情', closeLabel: '关闭', onClose: () => setOpen(false), returnFocusTo: target,
            children: createElement('p', null, '内容')
          })
          : null)
    }
    try {
      await act(async () => root.render(createElement(Tree)))
      const trigger = host.querySelector<HTMLButtonElement>('#analysis-trigger')!
      // 触发器真的在被 inert 的那棵子树里——不是「恰好没被盖住」的假场景。
      expect(trigger.hasAttribute('inert')).toBe(true)

      await act(async () => { host.querySelector<HTMLElement>('[data-side-drawer-scrim]')!.click() })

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

/**
 * **Esc 让位**（Chief 2026-11-27）：屏幕上的上下按「后开在上」，Esc 队位却按**挂载先后**排。
 * 先开详情、后开抽屉时抽屉在上面，可被压在下面的详情先挂载、还占着队位——更糟的是上面那层一开
 * 就会让下层重渲染，`onClose` 换了身份、effect 重新登记，下层因此被顶回队尾。结果一次 Esc 关掉
 * 的是**下面**那层，读者以为关错了东西。
 *
 * `escYields` 就是给这种「被压在下面」的一层用的：它不登记队位、也不挂监听，按键落到上面那层。
 * 上面那层由调用点自己算（`detailSlot === 'below' && 抽屉开着`），这里用一个自绘层代理——
 * 它在自己那层挂 Esc，形态与 `MarketAnalysisDashboardLayout` 里那只抽屉一致。
 */
describe('a lower layer that is visually underneath yields Escape', () => {
  /** 上面那层：自绘面板，自己挂 Esc（不进 `SideDrawer` 的队位）。 */
  function Above({ onClose }: { onClose: () => void }) {
    useEffect(() => {
      const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
      window.addEventListener('keydown', onKey)
      return () => window.removeEventListener('keydown', onKey)
    }, [onClose])
    return createElement('div', { 'data-layer': 'above' })
  }

  function mountStack() {
    const closed = { detail: 0, above: 0 }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    function Stack() {
      const [aboveOpen, setAboveOpen] = useState(false)
      const [detailOpen, setDetailOpen] = useState(true)
      return createElement('div', { className: 'container' },
        detailOpen
          ? createElement(SideDrawer, {
            title: '详情', closeLabel: '关闭',
            // 调用点的判据就是这一条：详情在下面、上面那层开着时让出 Esc。
            escYields: aboveOpen,
            onClose: () => { closed.detail += 1; setDetailOpen(false) },
            children: createElement('p', null, '详情')
          })
          : null,
        // 开上面那层走一次点击，与调用点一致：这一步会让下层重渲染（`onClose` 是新身份）。
        createElement('button', { id: 'open-above', onClick: () => setAboveOpen(true) }, '打开抽屉'),
        aboveOpen
          ? createElement(Above, { onClose: () => { closed.above += 1; setAboveOpen(false) } })
          : null)
    }
    return { host, root, closed, Stack }
  }

  it('closes the layer above first, and takes Escape only after it is gone', async () => {
    const mounted = mountStack()
    try {
      await act(async () => mounted.root.render(createElement(mounted.Stack)))
      // 先开详情（已开着），再开后开的那层——它才是屏幕上的最上面一层。
      await act(async () => { mounted.host.querySelector<HTMLButtonElement>('#open-above')!.click() })
      expect(mounted.host.querySelector('[data-layer="above"]')).not.toBeNull()

      // 第一次 Esc：只关上面那层。详情若还占着队位，这里关掉的就是下面那层，读者以为关错了东西。
      await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
      expect(mounted.closed.detail).toBe(0)
      expect(mounted.closed.above).toBe(1)
      expect(mounted.host.querySelector('.side-drawer')).not.toBeNull()

      // 上面那层没了，详情重新接住 Esc：第二下才轮到它。
      await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
      expect(mounted.closed.detail).toBe(1)
    } finally {
      await act(async () => mounted.root.unmount())
      mounted.host.remove()
    }
  })
})

/**
 * 迁移期兼容类（一时的窗口，不是第二套实现）：还有两处调用点与一组用例正按旧类名取节点，
 * 它们落地前平台上必须同时带旧类。**这条用例就是那个窗口的到期提醒**：谁把 `LEGACY_*` 删干净，
 * 这里跟着改成新类名；谁删了旧类但没改调用点，那些用例会先红。
 */
describe('legacy class names during the migration window', () => {
  it('keeps the old root, scrim and part classes on the same nodes', () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => root.render(createElement('div', null,
      createElement('p', { id: 'behind' }, 'behind'),
      createElement(SideDrawer, { title: '详情', onClose: () => {}, meta: createElement('span', null, 'meta'), children: createElement('p', null, 'body') }))))
    try {
      const panel = host.querySelector('.side-drawer')!
      expect(panel.classList.contains('mi-analysis-drawer')).toBe(true)
      expect(panel.querySelector('.side-drawer__body')!.classList.contains('mi-analysis-drawer__body')).toBe(true)
      expect(panel.querySelector('.side-drawer__header')!.classList.contains('mi-analysis-drawer__header')).toBe(true)
      expect(panel.querySelector('.side-drawer__controls')!.classList.contains('mi-analysis-drawer__controls')).toBe(true)
      expect(panel.querySelector('.side-drawer__meta')!.classList.contains('mi-analysis-drawer__meta')).toBe(true)
      const scrim = host.querySelector('.side-drawer__scrim')!
      expect(scrim.classList.contains('mi-analysis-drawer__scrim')).toBe(true)
      expect(scrim.hasAttribute('data-mi-side-drawer-scrim')).toBe(true)
    } finally {
      act(() => root.unmount())
      host.remove()
    }
  })
})

/**
 * B2-20：placement="right" 的 inline 档仍走同一套遮罩 / inert / 关闭路径，只换几何与方向；
 * overlay 即使传 right 仍是无遮罩 + portal；默认 placement 仍是 left。
 */
describe('placement right keeps the inline interaction contract', () => {
  function mountInContainer(input: { placement?: 'left' | 'right'; layer?: 'inline' | 'overlay'; onClose: () => void }) {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => root.render(createElement('div', { className: 'container' },
      createElement('p', { id: 'behind', className: 'behind' }, '看板 / 时间轴'),
      createElement(SideDrawer, {
        title: '持仓复盘', onClose: input.onClose,
        ...(input.placement === undefined ? {} : { placement: input.placement }),
        ...(input.layer === undefined ? {} : { layer: input.layer }),
        children: createElement('p', null, '内容')
      }))))
    return { host, root }
  }

  it('defaults to data-placement="left"', () => {
    const mounted = mountInContainer({ onClose: vi.fn() })
    try {
      expect(mounted.host.querySelector('.side-drawer')!.getAttribute('data-placement')).toBe('left')
    } finally {
      act(() => { mounted.root.unmount() })
      mounted.host.remove()
    }
  })

  it('renders data-placement="right" with the same mask, inert and close path', () => {
    const onClose = vi.fn()
    const mounted = mountInContainer({ placement: 'right', onClose })
    const behind = mounted.host.querySelector('#behind')!
    try {
      const panel = mounted.host.querySelector('.side-drawer')!
      expect(panel.getAttribute('data-placement')).toBe('right')
      expect(panel.className).not.toContain('side-drawer--overlay')
      expect(mounted.host.querySelector('[data-side-drawer-scrim]')).not.toBeNull()
      expect(behind.hasAttribute('inert')).toBe(true)
      act(() => { (mounted.host.querySelector('[data-side-drawer-scrim]') as HTMLElement).click() })
      expect(onClose).toHaveBeenCalledTimes(1)
    } finally {
      act(() => { mounted.root.unmount() })
      expect(behind.hasAttribute('inert')).toBe(false)
      mounted.host.remove()
    }
  })

  it('keeps overlay with placement right portaled and maskless', () => {
    const mounted = mountInContainer({ placement: 'right', layer: 'overlay', onClose: vi.fn() })
    try {
      const panel = document.body.querySelector('.side-drawer--overlay')
      expect(panel).not.toBeNull()
      expect(panel!.getAttribute('data-placement')).toBe('right')
      expect(document.body.querySelector('[data-side-drawer-scrim]')).toBeNull()
      // overlay 仍挂 body，不在宿主的容器里。
      expect(mounted.host.querySelector('.side-drawer')).toBeNull()
    } finally {
      act(() => { mounted.root.unmount() })
      mounted.host.remove()
    }
  })
})
