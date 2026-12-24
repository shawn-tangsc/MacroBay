// @vitest-environment happy-dom
import { act, createElement, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { PageActivationProvider } from '@platform/ui/shell/PageActivationContext'

import { useActivatedOnce } from './useActivatedOnce'

/**
 * 从没被激活过的页签不许挂载它的内容（2026-12-25）：整页重新加载时，工作区把打开过的页签全部
 * 常驻挂载；隐藏页签也各发一轮首轮读，主进程被挤住 12–18 秒。
 * 这里钉住闸的三个语义：激活前不挂、第一次激活才挂、切走后保持挂载（草稿不丢）。
 */

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

function mount(active: boolean, onContentMount: () => void) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  let seen: boolean | undefined
  function Content(): null {
    seen = true
    useEffect(() => { onContentMount() }, [])
    return null
  }
  function Page(): React.ReactElement {
    const activated = useActivatedOnce()
    return activated ? createElement(Content) : createElement('div', { 'data-pending': 'true' })
  }
  const tree = (value: boolean): React.ReactElement =>
    createElement(PageActivationProvider, { active: value, children: createElement(Page) })
  act(() => { root!.render(tree(active)) })
  return {
    seen: () => seen,
    setActive: (next: boolean) => act(() => { root!.render(tree(next)) }),
    html: () => host.innerHTML
  }
}

describe('情报页：首次激活前不挂载内容', () => {
  it('does not mount the page content (no data reads) while the tab has never been active', () => {
    const onMount = vi.fn()
    const page = mount(false, onMount)
    expect(page.html()).toContain('data-pending')
    expect(onMount).not.toHaveBeenCalled()
    expect(page.seen()).toBeUndefined()
  })

  it('mounts once when the tab first becomes active', () => {
    const onMount = vi.fn()
    const page = mount(false, onMount)
    page.setActive(true)
    expect(onMount).toHaveBeenCalledTimes(1)
    expect(page.html()).not.toContain('data-pending')
  })

  it('keeps the mounted content when the tab is switched away again', () => {
    const onMount = vi.fn()
    const page = mount(true, onMount)
    page.setActive(false)
    // 激活过就保留：切走只是隐藏，不卸载内容、不丢草稿。
    expect(page.html()).not.toContain('data-pending')
    expect(page.seen()).toBe(true)
    // 不因切走而重新挂载一次。
    expect(onMount).toHaveBeenCalledTimes(1)
  })
})
