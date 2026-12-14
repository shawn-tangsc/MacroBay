// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  getOverlayOcclusionCount,
  resetOverlayOcclusionForTests,
  subscribeOverlayOcclusion
} from '../shell/overlayOcclusion'
import { Drawer } from './drawer'
import { Modal } from './modal'

/**
 * **共用浮层要自己登记「我压在内容区上」**（2026-12-14 用户报通知面板被内嵌 AI 视图盖住）。
 *
 * 判据不落在「谁调用了 register」上，而落在事实源上：抽屉/弹窗打开 → 计数 > 0；
 * 关掉 → 回到 0。计数为 0/非 0 就是壳层「让不让原生视图回来」的唯一依据，所以这条必须在
 * 组件这一层就成立——否则每个调用点都得记得登记，新加一个抽屉就会漏。
 *
 * 红证：去掉 `Drawer` 里那行 `useOverlayOcclusion`，第一条直接红。
 */

let root: Root | undefined
let container: HTMLDivElement

const resolveText = (key: string): string => key

beforeEach(() => {
  resetOverlayOcclusionForTests()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  resetOverlayOcclusionForTests()
})

async function renderDrawer(open: boolean, mode: 'modal' | 'inline'): Promise<void> {
  await act(async () => {
    root?.render(
      createElement(Drawer, {
        open,
        mode,
        size: 'narrow',
        titleKey: 'x',
        resolveText,
        onClose: () => undefined,
        children: null
      } as never)
    )
  })
}

describe('共用浮层登记遮挡', () => {
  it('模态抽屉打开 → 计 1，关掉 → 回 0', async () => {
    await renderDrawer(false, 'modal')
    expect(getOverlayOcclusionCount()).toBe(0)

    await renderDrawer(true, 'modal')
    expect(getOverlayOcclusionCount()).toBe(1)

    await renderDrawer(false, 'modal')
    expect(getOverlayOcclusionCount()).toBe(0)
  })

  it('流内面板（inline）不算遮挡：它不盖任何东西', async () => {
    await renderDrawer(true, 'inline')
    expect(getOverlayOcclusionCount()).toBe(0)
  })

  it('弹窗打开 → 计 1；关掉 → 回 0', async () => {
    await act(async () => {
      root?.render(createElement(Modal, { open: false, width: 'standard', titleKey: 'x', resolveText, onClose: () => undefined, children: null } as never))
    })
    expect(getOverlayOcclusionCount()).toBe(0)

    await act(async () => {
      root?.render(createElement(Modal, { open: true, width: 'standard', titleKey: 'x', resolveText, onClose: () => undefined, children: null } as never))
    })
    expect(getOverlayOcclusionCount()).toBe(1)
  })

  it('计数变化会通知订阅者（壳层靠这条马上让开/回来）', async () => {
    const listener = vi.fn()
    const unsubscribe = subscribeOverlayOcclusion(listener)
    await renderDrawer(true, 'modal')
    expect(listener).toHaveBeenCalled()
    unsubscribe()
  })
})
