// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { ToastHost } from '@platform/ui/components/toast'

import { createNewsroomReadClient, type NewsroomReadClient } from '../read/newsroomReadClient'
import { NewsroomScreen } from './NewsroomScreen'
import { resolveNewsroomKeyText } from './newsroomTextRuntime'

const originalMatchMedia = window.matchMedia
const originalGetContext = HTMLCanvasElement.prototype.getContext

function stubReducedMotion(): void {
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
}

let host: HTMLDivElement | null = null
let root: Root | null = null

const resolveZh = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveNewsroomKeyText('zh-CN', key, params)

function renderElement(element: ReturnType<typeof createElement>): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root?.render(createElement(ToastHost, null, element)) })
  return host
}

function resetRendered(): void {
  if (root !== null) {
    act(() => { root?.unmount() })
    root = null
  }
  if (host !== null) {
    host.remove()
    host = null
  }
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 10; index += 1) await Promise.resolve()
  })
}

function screen(client: NewsroomReadClient): ReturnType<typeof createElement> {
  return createElement(ShellTimeZoneProvider, {
    timeZone: 'Asia/Shanghai',
    children: createElement(NewsroomScreen, {
      resolveText: resolveZh,
      client,
      formatTime: (iso: string) => `FMT(${iso})`
    })
  })
}

beforeEach(() => {
  stubReducedMotion()
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
})

afterEach(() => {
  resetRendered()
  vi.useRealTimers()
  window.matchMedia = originalMatchMedia
  HTMLCanvasElement.prototype.getContext = originalGetContext
})

describe('最近工作记录执行者与班组一致（running 取当前棒）', () => {
  it('running 记录行执行者取当前棒，与班组忙闲一致；终态按最后一棒；无 currentStep 回落', async () => {
    const workItem = (overrides: Record<string, unknown>): Record<string, unknown> => ({
      workKey: 'postgen:x', status: 'running', occurredAt: '2026-12-25T08:40:00.000Z',
      actorKey: 'zodiac-snake', titleKey: 'k', summary: '工作记录', ...overrides
    })
    const reviewCard = workItem({
      seq: 4, workKey: 'postgen:review-card', summary: '审卡中',
      payload: {
        kind: 'post-generation', schema: 4, currentStep: { index: 7, name: '终审' },
        steps: [{ index: 5, actor: '墨鳞 · 观点评论' }, { index: 6, actor: '墨鳞 · 观点评论' }]
      }
    })
    const runningBody = workItem({
      seq: 3, workKey: 'postgen:running-body', summary: '写正文',
      payload: {
        kind: 'post-generation', schema: 4, currentStep: { index: 6, name: '正文' },
        steps: [{ index: 6, actor: '巳蛇 · 新闻编辑部' }]
      }
    })
    const doneItem = workItem({
      seq: 2, workKey: 'postgen:done', status: 'succeeded', summary: '已完成',
      payload: {
        kind: 'post-generation', currentStep: { index: 7, name: '终审' },
        steps: [{ index: 7, actor: '墨鳞 · 观点评论' }]
      }
    })
    const noCurrent = workItem({
      seq: 1, workKey: 'postgen:no-current', summary: '无当前棒',
      payload: { kind: 'post-generation', schema: 4, steps: [{ index: 6, actor: '苍鳞 · 素材' }] }
    })
    const emptyCandidate = {
      state: 'available' as const,
      board: {
        pools: {
          material: { items: [], counts: { writable: 0, total: 0 } },
          view: { items: [], counts: { writable: 0, total: 0 } }
        },
        gateStrip: [], recentDecision: null
      }
    }
    const makeClient = (runningStepIndex: number): NewsroomReadClient => createNewsroomReadClient({
      board: { list: async () => ({ state: 'available', rows: [], counts: { drafting: 0, ready: 0, published: 0 } }) },
      postSource: { postRunSource: async () => null },
      candidates: { board: async () => emptyCandidate, detail: async () => ({ state: 'available', candidate: null }) },
      events: () => () => undefined,
      hall: {
        list: async (input) => {
          const query = (input ?? {}) as { reportableOnly?: boolean }
          const currentReviewCard = {
            ...reviewCard,
            payload: { ...(reviewCard.payload as object), currentStep: { index: runningStepIndex, name: '当前棒' } }
          }
          return {
            state: 'available',
            page: {
              items: query.reportableOnly === true
                ? [currentReviewCard, runningBody, doneItem, noCurrent]
                : [currentReviewCard]
            }
          }
        },
        detail: async () => ({ state: 'unavailable', reasonCode: 'unused' }),
        copy: async () => ({ state: 'unavailable', reasonCode: 'unused' })
      }
    })

    // 当前棒＝终审（巳蛇，8 棒 index 7）：行显示巳蛇；6 工位全待命、无写手工位 on-chain。
    let el = renderElement(screen(makeClient(7)))
    await settle()
    let rows = Array.from(el.querySelectorAll('#workLogPanel .worklog-row'))
    expect(rows[0]!.querySelector('.wr-who')?.textContent).toBe('巳蛇')
    expect(rows[1]!.querySelector('.wr-who')?.textContent).toBe('墨鳞')
    expect(rows[2]!.querySelector('.wr-who')?.textContent).toBe('墨鳞')
    expect(rows[3]!.querySelector('.wr-who')?.textContent).toBe('未记录角色')
    expect(el.querySelector('.ws[data-id="mo"]')?.getAttribute('data-busy')).toBe('false')
    expect(el.querySelector('.ws[data-id="mo"]')?.classList.contains('on-chain')).toBe(false)
    expect(el.querySelector('.ws[data-id="mo"]')?.textContent ?? '').toContain('待命')
    expect(el.querySelectorAll('.ws.on-chain')).toHaveLength(0)
    expect(el.querySelectorAll('.ws.is-busy')).toHaveLength(0)
    expect(el.querySelector('.crew-live')?.textContent).toBe('0 个工位在忙')

    // 当前棒＝正文（墨鳞）：行显示墨鳞；墨鳞工位 on-chain 高亮。
    resetRendered()
    el = renderElement(screen(makeClient(6)))
    await settle()
    rows = Array.from(el.querySelectorAll('#workLogPanel .worklog-row'))
    expect(rows[0]!.querySelector('.wr-who')?.textContent).toBe('墨鳞')
    expect(el.querySelector('.ws[data-id="mo"]')?.getAttribute('data-busy')).toBe('true')
    expect(el.querySelector('.ws[data-id="mo"]')?.classList.contains('on-chain')).toBe(true)
    expect(el.querySelector('.ws[data-id="mo"]')?.textContent ?? '').toContain('忙')
    expect(el.querySelectorAll('.ws.is-busy')).toHaveLength(1)
    expect(el.querySelectorAll('.ws.on-chain')).toHaveLength(1)
    expect(el.querySelector('.crew-live')?.textContent).toBe('1 个工位在忙')
  })
})
