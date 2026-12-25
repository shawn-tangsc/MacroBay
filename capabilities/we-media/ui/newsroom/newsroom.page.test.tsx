// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PageActivationProvider } from '@platform/ui/shell/PageActivationContext'
import { ToastHost } from '@platform/ui/components/toast'
import type { NewsroomReadClient } from '../read/newsroomReadClient'
import { NewsroomPageEntry } from './NewsroomPageEntry'

const originalMatchMedia = window.matchMedia
const originalGetContext = HTMLCanvasElement.prototype.getContext

function stubReducedMotion(): void {
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => undefined, removeEventListener: () => undefined,
    addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false
  })) as unknown as typeof window.matchMedia
}

function clientOf(): NewsroomReadClient {
  return {
    listBoard: async () => ({ state: 'available', rows: [], counts: { drafting: 0, ready: 0, published: 0 } }),
    postDetail: async () => null,
    listRuntime: async () => ({ state: 'available', orders: [] })
  }
}

let host: HTMLDivElement | null = null
let root: Root | null = null
async function mount(): Promise<HTMLDivElement> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root?.render(createElement(ToastHost, null, createElement(NewsroomPageEntry, { client: clientOf() }))) })
  await act(async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve() })
  return host
}

beforeEach(() => {
  stubReducedMotion()
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
})
afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  window.matchMedia = originalMatchMedia
  HTMLCanvasElement.prototype.getContext = originalGetContext
})

describe('巳蛇 · 新闻编辑部隐藏页入口', () => {
  it('整页形态：设计 .top + .main，无抽屉关闭键；.top 用 div 避免工作区嵌套 header', async () => {
    const el = await mount()
    expect(el.querySelector('.we-newsroom[data-newsroom="page"]')).not.toBeNull()
    expect(el.querySelector('.we-newsroom .app > .top')?.tagName).toBe('DIV')
    expect(el.querySelector('.we-newsroom .app > .top .brand h1')?.textContent ?? '').toContain('巳蛇 · 新闻编辑部')
    expect(el.querySelector('.we-newsroom .app > .we-newsroom-body .main')).not.toBeNull()
    expect(el.querySelector('.side-drawer')).toBeNull()
    expect(el.querySelector('.we-newsroom button[aria-label*="关闭"]')).toBeNull()
  })

  it('页签不活动时 data-paused=true（usePageActive 暂停动画与取数）', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => {
      root?.render(createElement(ToastHost, null, createElement(PageActivationProvider, {
        active: false,
        children: createElement(NewsroomPageEntry, { client: clientOf() })
      })))
    })
    await act(async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve() })
    expect(host.querySelector('.we-newsroom')?.getAttribute('data-paused')).toBe('true')
    expect(host.querySelector('.we-newsroom .we-newsroom-body')?.getAttribute('data-paused')).toBe('true')
  })
})
