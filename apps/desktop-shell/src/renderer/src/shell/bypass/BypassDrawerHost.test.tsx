// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { BypassDrawerHost } from './BypassDrawerHost'
import { BYPASS_DRAWER_EVENT } from './bypassEmbedEvents'

/**
 * 这条信号有两个读者：宿主自己（开关抽屉）与全局浮钮（决定让不让开）。
 *
 * 2026-12-06 真机：「打开抽屉一次、关掉之后，钮再也不出现」。原因是关闭只做了本地 `setOpen(false)`、
 * 没有发事件，浮钮永远停在「还开着」。所以这里断的是**闭环**：关一次，必须有一条 `{open:false}`
 * 回到窗口事件上；下面 `agentDock.test.tsx` 断的是浮钮收到它之后真的回来。
 */

const pushed = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }))

vi.mock('./BypassEmbedDrawer', () => ({
  BypassEmbedDrawer: (props: Record<string, unknown>) => {
    pushed.props.push(props)
    return props.open === true
      ? createElement('div', { 'data-mock-drawer': '' }, createElement('button', {
          'data-mock-close': '',
          onClick: props.onClose as never
        }))
      : null
  }
}))

let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  pushed.props.length = 0
})

async function mount(): Promise<void> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(createElement(BypassDrawerHost, { language: 'zh-CN' }))
  })
}

describe('BypassDrawerHost：关闭也要回到同一条信号上', () => {
  it('opens on the event, and closing emits open:false so every reader sees the same fact', async () => {
    const received: unknown[] = []
    const listener = (event: Event): void => {
      received.push((event as CustomEvent).detail)
    }
    window.addEventListener(BYPASS_DRAWER_EVENT, listener)
    await mount()

    await act(async () => {
      window.dispatchEvent(new CustomEvent(BYPASS_DRAWER_EVENT, { detail: { open: true } }))
    })
    expect(document.querySelector('[data-mock-drawer]')).not.toBeNull()

    // 关闭键、点遮罩、Esc 三条路都汇到同一个 onClose，所以走一次就够代表三条。
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-mock-close]')?.click()
    })

    expect(document.querySelector('[data-mock-drawer]')).toBeNull()
    // 关键：不是只改本地状态——读者拿到的是一条 {open:false}。
    expect(received).toEqual([{ open: true }, { open: false }])
    window.removeEventListener(BYPASS_DRAWER_EVENT, listener)
  })
})
