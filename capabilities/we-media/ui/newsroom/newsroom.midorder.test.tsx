// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, describe, expect, it } from 'vitest'

import { ToastHost } from '@platform/ui/components/toast'

import type { NewsroomReadClient } from '../read/newsroomReadClient'
import { NewsroomScreen } from './NewsroomScreen'
import { NewsroomSurface } from './NewsroomSurface'
import { resolveNewsroomKeyText } from './newsroomTextRuntime'

const resolveZh = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveNewsroomKeyText('zh-CN', key, params)

let host: HTMLDivElement | null = null
let root: Root | null = null

function client(): NewsroomReadClient {
  return {
    listBoard: async () => ({ state: 'available', rows: [], counts: { drafting: 0, ready: 0, published: 0 } }),
    postDetail: async () => null,
    listRuntime: async () => ({ state: 'available', orders: [] }),
    candidateBoard: async () => ({
      state: 'available',
      board: {
        pools: {
          material: { items: [], counts: { writable: 0, total: 0 } },
          view: { items: [], counts: { writable: 0, total: 0 } }
        },
        gateStrip: [], recentDecision: null
      }
    })
  }
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 10; index += 1) await Promise.resolve()
  })
}

function mount(element: ReturnType<typeof createElement>): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root?.render(createElement(ToastHost, null, element)) })
  return host
}

function midOrder(el: HTMLElement): string[] {
  const mid = el.querySelector('.mid')!
  return [...mid.children].map((child) => child.className)
}

afterEach(() => {
  if (root !== null) act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  document.body.replaceChildren()
})

describe('§9.14 中列重排：在编 → 两池 → 已发（两宿主）', () => {
  it('整页与殿 surface 的 .mid 直接子项顺序一致，DOM 顺序即视觉/Tab 顺序', async () => {
    const page = mount(createElement(NewsroomScreen, { resolveText: resolveZh, client: client(), formatTime: (iso: string) => iso }))
    await settle()
    expect(midOrder(page)).toEqual(['panel hot-panel', 'cand-row', 'panel news-panel'])
    expect(midOrder(page).join('|')).not.toContain('order')
    act(() => { root?.unmount() })
    root = null
    host?.remove()
    host = null
    document.body.replaceChildren()

    const surface = mount(createElement(NewsroomSurface, { onClose: () => undefined, client: client() }))
    await settle()
    expect(midOrder(surface)).toEqual(['panel hot-panel', 'cand-row', 'panel news-panel'])
  })
})
