// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

import { productText } from '../../../shared/i18n/productText'
import { CalendarInspector } from './CalendarInspector'

// 宽度由调用点给 `size`，组件那张表里出现一次：断言**抽屉收到的 props**，不用量像素。
const captured = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }))
vi.mock('@platform/ui/components/drawer', async () => {
  const actual = await vi.importActual<typeof import('@platform/ui/components/drawer')>('@platform/ui/components/drawer')
  return {
    ...actual,
    Drawer: (props: Record<string, unknown>) => {
      captured.props.push(props)
      return actual.Drawer(props as never)
    }
  }
})

const DETAIL_TITLE = productText['zh-CN'].pages.intelligence.portal.calendar.details.title

async function mount(host: HTMLDivElement, element: React.ReactElement): Promise<ReturnType<typeof createRoot>> {
  const root = createRoot(host)
  await act(async () => root.render(element))
  return root
}

function detail(content = 'Derived detail') {
  return <p>{content}</p>
}

it('opens the platform drawer as a modal: a full-window mask, and clicking it closes', async () => {
  const host = document.createElement('div'); document.body.append(host)
  const close = vi.fn()
  const root = await mount(host, <CalendarInspector contentId="US.CPI.AUGUST" onClose={close} open when="20:30 GMT+8">{detail()}</CalendarInspector>)
  try {
    // 用户 2026-11-26 改口：详情外面要遮罩（原先「对着日历读、背景可点」那条被推翻）。
    // 形态仍归平台抽屉：`modal` + `large`，宽度只在组件那张表里出现一次。
    const props = captured.props.at(-1)!
    expect(props.size).toBe('large')
    expect(props.mode).toBe('modal')
    // **位置留在左缘**（架构师 `3f7b70329` 把几何轴与语义轴拆开之后，modal 也能左置）：
    // 遮罩与左置不再互相排斥，判据是「有遮罩」+「在左」+「宽度不变」三件同时成立。
    expect(props.side).toBe('left')
    // **这一层自己不去推它的子层**（契约对齐）。它**不是**「主抽屉被推」那件事的解：
    // rc-drawer 的平移距离取的是**被推那一只（父抽屉）自己的** pushDistance——实测矩阵：外层默认 +
    // 内层默认 → 外层 -180px；外层 false → 不推；**内层 false + 外层默认 → 仍然 -180px**。
    // 主抽屉那条守卫在 `MacroIndicatorDrawer.test.tsx`（does not shift the indicator drawer）。
    // 别把这条的理由写成「详情层必须交 push=false 才能防止主抽屉被推」——那是反的，会让人删掉外层。
    expect(props.push, '详情层只负责不推自己的子层').toBe(false)
    expect(props.contentPadding).toBe('flush')
    expect(props.header).toBe('titled')
    expect(props.titleKey).toBe('pages.intelligence.portal.calendar.details.title')
    // 遮罩是这一笔的判据：面板走 portal，所以从 document 上找。
    const mask = document.querySelector('.ant-drawer-mask')
    expect(mask, 'the modal drawer must render a mask').not.toBeNull()
    const root_ = document.querySelector('.drawer--modal')
    expect(root_).not.toBeNull()
    expect(root_?.querySelector('.ant-drawer-mask')).not.toBeNull()
    // 边不许被顺带换掉：根上同时有 `drawer--left`，且没有 `drawer--right`。
    expect(root_?.classList.contains('drawer--left')).toBe(true)
    expect(root_?.classList.contains('drawer--right')).toBe(false)
    // 宽度也没换档（`large` 只在一处常量里出现）。
    expect(root_?.classList.contains('drawer--large')).toBe(true)
    expect(document.querySelector('.ant-drawer-content-wrapper')?.getAttribute('style') ?? '').not.toContain('right')
    // 面板仍是那只带 token 的 `mi-calendar-detail`，正文容器一字未改。
    const panel = document.querySelector('.mi-calendar-detail')
    expect(panel).not.toBeNull()
    expect(document.querySelector('[data-calendar-detail-container]')?.textContent).toContain('Derived detail')
    expect(document.querySelector('.ant-drawer-body')?.classList.contains('ant-drawer-body')).toBe(true)
    // 一个可见的出口，名字来自平台抽屉的文案表。
    const closeControl = document.querySelector<HTMLButtonElement>('.ant-drawer-content button[aria-label]')
    expect(closeControl).not.toBeNull()
    // 点遮罩关闭：用户以前专门要求过，浮层的基本预期。
    await act(async () => (mask as HTMLElement).click())
    expect(close).toHaveBeenCalledOnce()
  } finally { await act(async () => root.unmount()); host.remove() }
})

it('keeps nothing of the detail mounted while the drawer is closed', async () => {
  const host = document.createElement('div'); document.body.append(host)
  const root = await mount(host, <CalendarInspector contentId="US.CPI.AUGUST" onClose={() => {}} open={false} when="20:30 GMT+8">{detail()}</CalendarInspector>)
  try {
    expect(host.querySelector('[data-calendar-detail-layer]')).toBeNull()
    expect(host.querySelector('[data-calendar-detail-container]')).toBeNull()
    expect(host.textContent).not.toContain('Derived detail')
  } finally { await act(async () => root.unmount()); host.remove() }
})

it('closes on Escape from the panel, and hands the focus back to the row it was opened from', async () => {
  const host = document.createElement('div'); document.body.append(host)
  const row = document.createElement('button'); row.textContent = 'event row'; document.body.append(row)
  const close = vi.fn()
  const returnFocusTo = vi.fn((id: string) => (id === 'US.CPI.AUGUST' ? row : null))
  const root = createRoot(host)
  try {
    await act(async () => root.render(
      <CalendarInspector contentId="US.CPI.AUGUST" onClose={close} open={false} returnFocusTo={returnFocusTo} when="20:30 GMT+8">List</CalendarInspector>
    ))
    await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(close).not.toHaveBeenCalled()

    await act(async () => root.render(
      <CalendarInspector contentId="US.CPI.AUGUST" onClose={close} open returnFocusTo={returnFocusTo} when="20:30 GMT+8">{detail('Event detail')}</CalendarInspector>
    ))
    // `modal` 会把焦点挪进面板（这正是遮罩该有的行为）。
    expect(document.activeElement).not.toBe(row)
    // Esc 仍能关：`modal` 的键盘处理由平台抽屉（antd）给，挂在抽屉面板上。
    // rc-drawer 读的是 `event.keyCode`，不是 `key`——所以这里两个都带上。
    const panel = document.querySelector('.ant-drawer-content') as HTMLElement
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    Object.defineProperty(escape, 'keyCode', { value: 27 })
    Object.defineProperty(escape, 'which', { value: 27 })
    await act(async () => panel.dispatchEvent(escape))
    expect(close).toHaveBeenCalledOnce()
  } finally { await act(async () => root.unmount()); host.remove(); row.remove() }
})

// 焦点只在**关闭**时归还。换内容是「翻下一行」，把焦点拽走会让读者连读中断。
it('returns focus on close, and leaves it alone when the reader switches to another event', async () => {
  const host = document.createElement('div'); document.body.append(host)
  const rows = ['US.CPI.AUGUST', 'US.FOMC.SEPTEMBER'].map(key => {
    const button = document.createElement('button'); button.textContent = key; button.dataset.eventKey = key; document.body.append(button)
    return button
  })
  const returnFocusTo = (id: string) => rows.find(button => button.dataset.eventKey === id) ?? null
  const root = createRoot(host)
  const render = async (contentId: string, open: boolean): Promise<void> => {
    await act(async () => root.render(
      <CalendarInspector contentId={contentId} onClose={() => undefined} open={open} returnFocusTo={returnFocusTo} when="20:30 GMT+8">{detail()}</CalendarInspector>
    ))
  }
  try {
    await render('US.CPI.AUGUST', true)
    rows[0]!.focus()
    // 换内容：另一行被选中，焦点停在读者手上，不被拽到新行也不被拽进抽屉。
    await render('US.FOMC.SEPTEMBER', true)
    expect(document.activeElement).toBe(rows[0])
    // 关闭：焦点回到「被点的那一行」——这里是当前选中的那条。
    await render('US.FOMC.SEPTEMBER', false)
    expect(document.activeElement).toBe(rows[1])
  } finally { await act(async () => root.unmount()); host.remove(); for (const row of rows) row.remove() }
})

it('announces which row is showing, with its moment, once for a burst of picks', async () => {
  vi.useFakeTimers()
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  const render = async (contentId: string, when: string): Promise<void> => {
    await act(async () => {
      root.render(
        <CalendarInspector contentId={contentId} onClose={() => undefined} open when={when}>{detail('Event detail')}</CalendarInspector>
      )
    })
  }
  try {
    await render('US.CPI.AUGUST', '20:30 GMT+8')
    await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    const first = document.querySelector('[role="status"]')?.textContent ?? ''
    expect(first).toContain(DETAIL_TITLE)
    expect(first).toContain('20:30 GMT+8')
    // A template that was never filled also "contains the title", so the placeholder check is the
    // one that catches an empty `when`.
    expect(first).not.toContain('{')

    // Two picks inside the debounce window: the reader wants "where did I land", not a transcript.
    await render('US.FOMC.SEPTEMBER', '21:00 GMT+8')
    await render('US.NFP.SEPTEMBER', '21:30 GMT+8')
    await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    const status = document.querySelector('[role="status"]')?.textContent ?? ''
    expect(status).toContain('21:30 GMT+8')
    expect(status).not.toContain('21:00 GMT+8')
  } finally { vi.useRealTimers(); await act(async () => root.unmount()); host.remove() }
})
