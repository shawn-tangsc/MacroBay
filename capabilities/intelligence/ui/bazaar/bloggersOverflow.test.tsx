// @vitest-environment happy-dom
import { act, createElement, useEffect, useState, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BloggersPanel, isBloggerTextClipped } from './BloggersPanel'
import type { BazaarBloggerFeed, BazaarBloggerPost } from './bloggersModel'
import { resolveBazaarKeyText } from './bazaarTextRuntime'
import { makeBazaarTime } from './bazaarTime'

type Box = { scrollHeight: number; clientHeight: number }
let boxes = new Map<string, Box>()
let resizeCallbacks: Array<() => void> = []

class ControllableResizeObserver {
  private readonly callback: () => void
  constructor(callback: () => void) {
    this.callback = callback
  }
  observe(): void { resizeCallbacks.push(this.callback) }
  unobserve(): void {}
  disconnect(): void {
    resizeCallbacks = resizeCallbacks.filter((entry) => entry !== this.callback)
  }
}

function textCardId(el: HTMLElement): string | undefined {
  if (!el.classList.contains('blogger-text')) return undefined
  return (el.closest('.blogger-card') as HTMLElement | null)?.dataset.bloggerId
}

/** happy-dom 没有布局：按卡片 id 注入正文区在 3 行 clamp 下的实测尺寸。 */
function installLayout(): void {
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      const id = textCardId(this)
      return id === undefined ? 0 : (boxes.get(id)?.scrollHeight ?? 0)
    }
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      const id = textCardId(this)
      return id === undefined ? 0 : (boxes.get(id)?.clientHeight ?? 0)
    }
  })
}

let host: HTMLDivElement | null = null
let root: Root | null = null
const resolveZh = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveBazaarKeyText('zh-CN', key, params)

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

function post(id: string, text: string): BazaarBloggerPost {
  return {
    id,
    handle: 'analyst',
    postedAt: '2026-12-22T12:00:00.000Z',
    url: `https://x.com/analyst/status/${id}`,
    text,
    textState: 'available'
  }
}

function cardOf(el: HTMLElement, id: string): HTMLElement {
  const card = el.querySelector<HTMLElement>(`[data-blogger-id="${id}"]`)
  expect(card).not.toBeNull()
  return card!
}

/** 模拟父级定时重渲染（如 BazaarScreen 的 3.4s 轮播、live 数据刷新），每次都传新的 feed/time 对象。 */
function TickingParent(props: Readonly<{ makeFeed: () => BazaarBloggerFeed }>): ReactElement {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => { setTick((value) => value + 1) }, 30)
    return () => { clearInterval(timer) }
  }, [])
  return (
    <div data-tick={tick}>
      <BloggersPanel
        feed={props.makeFeed()}
        failureReason={null}
        failureNeedsRestart={false}
        onRetry={() => undefined}
        resolveText={resolveZh}
        time={makeBazaarTime('UTC', 'zh-CN')}
      />
    </div>
  )
}

async function renderPanel(items: readonly BazaarBloggerPost[]): Promise<HTMLDivElement> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const feed: BazaarBloggerFeed = { state: 'available', items, reason: null }
  act(() => {
    root?.render(createElement(BloggersPanel, {
      feed,
      failureReason: null,
      failureNeedsRestart: false,
      onRetry: () => undefined,
      resolveText: resolveZh,
      time: makeBazaarTime('UTC', 'zh-CN')
    }))
  })
  await flush()
  return host
}

beforeEach(() => {
  boxes = new Map()
  resizeCallbacks = []
  vi.stubGlobal('ResizeObserver', ControllableResizeObserver)
  installLayout()
})

afterEach(() => {
  if (root !== null) {
    act(() => { root?.unmount() })
    root = null
  }
  host?.remove()
  host = null
  vi.unstubAllGlobals()
  vi.useRealTimers()
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollHeight
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight
  boxes = new Map()
  resizeCallbacks = []
})

describe('博主帖「展开全文」按实际溢出判断', () => {
  it('isBloggerTextClipped 只认实际溢出，忽略亚像素舍入', () => {
    expect(isBloggerTextClipped({ scrollHeight: 80, clientHeight: 40 })).toBe(true)
    expect(isBloggerTextClipped({ scrollHeight: 40, clientHeight: 40 })).toBe(false)
    expect(isBloggerTextClipped({ scrollHeight: 41, clientHeight: 40 })).toBe(false)
  })

  it('字数多但 3 行内放得下不出按钮；字数少但真的被截断才出「展开全文」', async () => {
    boxes = new Map<string, Box>([
      ['long-fits', { scrollHeight: 40, clientHeight: 40 }],
      ['short-clipped', { scrollHeight: 80, clientHeight: 40 }],
      ['plain', { scrollHeight: 40, clientHeight: 40 }]
    ])
    const el = await renderPanel([
      post('long-fits', '长'.repeat(120)),
      post('short-clipped', '一条很短但按当前栏宽会被截断的观点帖。'),
      post('plain', '短句。')
    ])
    expect(cardOf(el, 'long-fits').querySelector('.blogger-toggle')).toBeNull()
    expect(cardOf(el, 'short-clipped').querySelector('.blogger-toggle')?.textContent).toBe('展开全文')
    expect(cardOf(el, 'plain').querySelector('.blogger-toggle')).toBeNull()
  })

  it('展开/收起原地进行：aria-expanded 与文案切换，按钮保留', async () => {
    boxes = new Map<string, Box>([['clipped', { scrollHeight: 80, clientHeight: 40 }]])
    const el = await renderPanel([post('clipped', '一条被三行截断的观点帖。')])
    const target = cardOf(el, 'clipped')
    const toggle = target.querySelector<HTMLButtonElement>('.blogger-toggle')
    expect(toggle).not.toBeNull()
    expect(toggle?.getAttribute('aria-expanded')).toBe('false')

    await act(async () => { toggle?.click() })
    await flush()
    expect(target.classList.contains('expanded')).toBe(true)
    const expandedToggle = target.querySelector<HTMLButtonElement>('.blogger-toggle')
    expect(expandedToggle?.getAttribute('aria-expanded')).toBe('true')
    expect(expandedToggle?.textContent).toBe('收起')

    await act(async () => { expandedToggle?.click() })
    await flush()
    expect(target.classList.contains('expanded')).toBe(false)
    expect(target.querySelector('.blogger-toggle')?.getAttribute('aria-expanded')).toBe('false')
    expect(target.querySelector('.blogger-toggle')?.textContent).toBe('展开全文')
  })

  it('栏宽变化后重新量：放得下时按钮消失', async () => {
    boxes = new Map<string, Box>([['clipped', { scrollHeight: 80, clientHeight: 40 }]])
    const el = await renderPanel([post('clipped', '一条被三行截断的观点帖。')])
    expect(cardOf(el, 'clipped').querySelector('.blogger-toggle')).not.toBeNull()

    boxes.set('clipped', { scrollHeight: 40, clientHeight: 40 })
    await act(async () => { for (const notify of resizeCallbacks) notify() })
    await flush()
    expect(cardOf(el, 'clipped').querySelector('.blogger-toggle')).toBeNull()
  })

  it('父级定时重渲染、每次传新的 feed/time 对象后，展开状态不回落', async () => {
    vi.useFakeTimers()
    boxes = new Map<string, Box>([['clipped', { scrollHeight: 80, clientHeight: 40 }]])
    const makeFeed = (): BazaarBloggerFeed => ({
      state: 'available',
      reason: null,
      items: [post('clipped', '一条被三行截断的观点帖。')]
    })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => { root?.render(createElement(TickingParent, { makeFeed })) })
    await flush()

    const target = cardOf(host, 'clipped')
    const toggle = target.querySelector<HTMLButtonElement>('.blogger-toggle')
    expect(toggle).not.toBeNull()
    await act(async () => { toggle?.click() })
    await flush()
    expect(target.classList.contains('expanded')).toBe(true)
    expect(target.querySelector('.blogger-toggle')?.textContent).toBe('收起')

    // 父级每 30ms 重渲染一次，推过 10 次；每次 feed 与 time 都是新对象。
    await act(async () => { vi.advanceTimersByTime(330) })
    await flush()
    expect(host.querySelector<HTMLElement>('[data-tick]')?.dataset.tick).toBe('11')
    expect(target.classList.contains('expanded')).toBe(true)
    const stillExpanded = target.querySelector<HTMLButtonElement>('.blogger-toggle')
    expect(stillExpanded?.textContent).toBe('收起')
    expect(stillExpanded?.getAttribute('aria-expanded')).toBe('true')
  })
})
