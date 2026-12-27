// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ToastHost } from '@platform/ui/components/toast'

import type { NewsroomReadClient } from '../read/newsroomReadClient'
import { NewsroomScreen } from './NewsroomScreen'
import type { NewsroomRunningOrder } from './newsroomModel'
import { resolveNewsroomKeyText } from './newsroomTextRuntime'

const originalMatchMedia = window.matchMedia
const originalGetContext = HTMLCanvasElement.prototype.getContext

let host: HTMLDivElement | null = null
let root: Root | null = null

function unmount(): void {
  if (root !== null) act(() => { root?.unmount() })
  root = null
  if (host !== null) {
    const node = host
    host = null
    node.remove()
  }
}

afterEach(() => {
  unmount()
})

beforeEach(() => {
  vi.useFakeTimers()
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false
  })) as unknown as typeof window.matchMedia
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
})

afterAll(() => {
  vi.useRealTimers()
  window.matchMedia = originalMatchMedia
  HTMLCanvasElement.prototype.getContext = originalGetContext
})

const t = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveNewsroomKeyText('zh-CN', key, params)

function clientOf(order: NewsroomRunningOrder): NewsroomReadClient {
  return {
    listBoard: async () => ({ state: 'available', rows: [], counts: { drafting: 0, ready: 0, published: 0 } }),
    postDetail: async () => null,
    listRuntime: async () => ({ state: 'available', orders: [order] }),
    candidateBoard: async () => ({
      state: 'available',
      board: {
        pools: {
          material: { items: [], counts: { writable: 0, total: 0 } },
          view: { items: [], counts: { writable: 0, total: 0 } }
        },
        gateStrip: [],
        recentDecision: null
      }
    })
  }
}

function renderOrder(order: NewsroomRunningOrder): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const element: ReactElement = createElement(NewsroomScreen, {
    resolveText: t,
    client: clientOf(order),
    formatTime: (iso: string) => `FMT(${iso})`
  })
  act(() => { root?.render(createElement(ToastHost, null, element)) })
  return host
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 10; index += 1) await Promise.resolve()
  })
}

function order(stepIndex: number, stepName: string): NewsroomRunningOrder {
  return {
    workKey: `postgen:三棒@${String(stepIndex)}`,
    occurredAt: '2026-12-27T08:48:16.000Z',
    title: '三棒试跑单',
    currentStep: { index: stepIndex, name: stepName },
    schema: 5
  }
}

describe('§9.60 三棒运行单在新闻编辑部舞台显示（按 flow 取步名/负责人/总棒数）', () => {
  it('index 1 正文：交接卡 2/3、墨鳞负责人、下一棒巳蛇终审，班组墨鳞在忙且标 3 棒', async () => {
    const el = renderOrder(order(1, '正文'))
    await settle()
    expect(el.querySelector('.handoff .hc-step')?.textContent).toBe('【正文】2/3')
    expect(el.querySelector('.handoff .hc-who')?.textContent).toBe('墨鳞')
    expect(el.querySelector('.handoff .hc-arrow')?.textContent).toBe('下一棒 → 巳蛇【终审】')
    const snake = el.querySelector('#snakeStatus')?.textContent ?? ''
    expect(snake).toContain('盯单 墨鳞【正文】2/3')
    expect(snake).not.toContain('素材单')
    const dispatch = el.querySelector('#dispatch')?.textContent ?? ''
    expect(dispatch).toContain('墨鳞 交【正文】')
    expect(dispatch).toContain('等巳蛇点名【终审】')
    expect(dispatch).not.toContain('素材单')
    const mo = el.querySelector('.ws[data-id="mo"]')
    expect(mo?.getAttribute('data-busy')).toBe('true')
    expect(mo?.textContent ?? '').toContain('本单 3 棒')
    expect(el.querySelector('.ws[data-id="cang"]')?.textContent ?? '').not.toContain('本单 3 棒')
    expect(el.querySelector('.ws[data-id="cang"]')?.getAttribute('data-busy')).toBe('false')
  })

  it('index 0 初判：交接卡 1/3、巳蛇负责人、下一棒墨鳞正文，班组无人在忙', async () => {
    const el = renderOrder(order(0, '初判'))
    await settle()
    expect(el.querySelector('.handoff .hc-step')?.textContent).toBe('【初判】1/3')
    expect(el.querySelector('.handoff .hc-who')?.textContent).toBe('巳蛇')
    expect(el.querySelector('.handoff .hc-arrow')?.textContent).toBe('下一棒 → 墨鳞【正文】')
    const snake = el.querySelector('#snakeStatus')?.textContent ?? ''
    expect(snake).toContain('正在审拍 【初判】1/3')
    expect(snake).toContain('定角度，交 brief 与素材包')
    expect(snake).not.toContain('挑版面')
    const dispatch = el.querySelector('#dispatch')?.textContent ?? ''
    expect(dispatch).toContain('巳蛇点名')
    expect(dispatch).toContain('墨鳞')
    expect(dispatch).toContain('【正文】')
    expect(dispatch).not.toContain('苍鳞')
    expect(dispatch).not.toContain('素材单')
    expect(el.querySelector('.ws[data-id="mo"]')?.getAttribute('data-busy')).toBe('false')
    expect(el.querySelector('.ws[data-id="cang"]')?.getAttribute('data-busy')).toBe('false')
    expect(el.querySelector('.ws[data-id="mo"]')?.textContent ?? '').toContain('本单 3 棒')
    expect(el.querySelector('.ws[data-id="cang"]')?.textContent ?? '').not.toContain('本单 3 棒')
  })

  it('index 2 终审：交接卡 3/3、巳蛇负责人、下一棒收口，调度行走收口句', async () => {
    const el = renderOrder(order(2, '终审'))
    await settle()
    expect(el.querySelector('.handoff .hc-step')?.textContent).toBe('【终审】3/3')
    expect(el.querySelector('.handoff .hc-who')?.textContent).toBe('巳蛇')
    expect(el.querySelector('.handoff .hc-arrow')?.textContent).toBe('收口推送 · 本单完成')
    const snake = el.querySelector('#snakeStatus')?.textContent ?? ''
    expect(snake).toContain('正在审拍 【终审】3/3')
    expect(snake).not.toContain('只审对错')
    const dispatch = el.querySelector('#dispatch')?.textContent ?? ''
    expect(dispatch).toContain('巳蛇【终审】')
    expect(dispatch).toContain('收口推送')
    expect(el.querySelector('.ws[data-id="mo"]')?.getAttribute('data-busy')).toBe('false')
    expect(el.querySelector('.ws[data-id="cang"]')?.getAttribute('data-busy')).toBe('false')
  })
})
