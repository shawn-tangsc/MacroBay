// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DragonWorkbenchMacroReadLive } from './DragonWorkbenchMacroReadLive'

const mocks = vi.hoisted(() => ({ read: vi.fn() }))

vi.mock('@capabilities/macro-research/ui', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@capabilities/macro-research/ui')
  return { ...actual, readManualMacroState: mocks.read }
})

let container: HTMLDivElement | undefined
let root: Root | undefined

async function flush(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 6; index += 1) await Promise.resolve()
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  if (root !== undefined) {
    const current = root
    root = undefined
    act(() => { current.unmount() })
  }
  container?.remove()
  container = undefined
  document.body.replaceChildren()
  mocks.read.mockReset()
})

function mount(
  metaHost?: HTMLElement,
  onOpenDetail?: (detail: Readonly<{ paragraphs: readonly string[]; generatedAt?: string }>, trigger: HTMLElement | null) => void
): HTMLDivElement {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => {
    root?.render(createElement(DragonWorkbenchMacroReadLive, {
      ...(metaHost === undefined ? {} : { metaHost }),
      ...(onOpenDetail === undefined ? {} : { onOpenDetail })
    }))
  })
  return container
}

describe('辰龙工作台最新宏观解读卡片', () => {
  it('卡片只展示结论、为什么、已定价多少三块；点正文把完整正文交给详情抽屉', async () => {
    const paragraphs = ['结论一句', '为什么', '已定价 87%\n\n若实际利率跌回 2.75% 以下则改', '接下来怎么做']
    const generatedAt = '2026-12-25T03:18:00.000Z'
    mocks.read.mockResolvedValue({
      busy: false,
      pushableRunId: 'mi-ar-manual',
      conclusion: { runId: 'mi-ar-manual', paragraphs: ['手动旧结论'] },
      latest: { runId: 'mi-ar-daily', paragraphs, generatedAt }
    })
    const onOpenDetail = vi.fn()
    const dom = mount(undefined, onOpenDetail)
    await flush()
    const labels = [...dom.querySelectorAll('.macro-read-label')].map((node) => node.textContent)
    expect(labels).toEqual(['结论', '为什么', '已定价多少'])
    const shownParagraphs = [...dom.querySelectorAll('.macro-read-section__body p')].map((node) => node.textContent)
    expect(shownParagraphs).toEqual(['结论一句', '为什么', '已定价 87%'])
    expect(dom.textContent).not.toContain('若实际利率跌回')
    expect(dom.textContent).not.toContain('接下来怎么做')
    expect(dom.querySelector('.macro-read-section--lead .macro-read-label')?.textContent).toBe('结论')
    expect(dom.querySelector('.macro-read-section--lead .macro-read-section__body p')?.textContent).toBe('结论一句')
    expect(dom.textContent).not.toContain('手动旧结论')

    const open = dom.querySelector<HTMLElement>('.macro-read-click')
    expect(open?.getAttribute('role')).toBe('button')
    await act(async () => { open!.click() })
    expect(onOpenDetail).toHaveBeenCalledTimes(1)
    expect(onOpenDetail.mock.calls[0]?.[0]).toEqual({ paragraphs, generatedAt })
    expect(onOpenDetail.mock.calls[0]?.[1]).toBe(open)
  })

  it('没有解读时是空态，读不到时是可重试的读取失败，不混为一句', async () => {
    mocks.read.mockResolvedValueOnce({ busy: false, pushableRunId: null, latest: null })
    const empty = mount()
    await flush()
    expect(empty.textContent).toContain('还没有宏观解读')

    act(() => { root?.unmount() })
    root = undefined
    container?.remove()
    mocks.read.mockResolvedValueOnce(undefined)
    const unavailable = mount()
    await flush()
    expect(unavailable.textContent).toContain('现在拿不到宏观解读')
    expect(unavailable.querySelector('button.go')?.textContent).toBe('再试一次')
  })

  it('标题右边显示解读日期；超过 24 小时加「过期」标记', async () => {
    const fresh = new Date(Date.now() - 2 * 60 * 60 * 1_000).toISOString()
    mocks.read.mockResolvedValueOnce({
      busy: false,
      pushableRunId: null,
      latest: { runId: 'mi-ar-fresh', paragraphs: ['结论'], generatedAt: fresh }
    })
    const meta = document.createElement('span')
    document.body.append(meta)
    mount(meta)
    await flush()
    expect(meta.querySelector('.macro-read-date')?.textContent).toBeTruthy()
    expect(meta.textContent).not.toContain('过期')
    meta.remove()

    act(() => { root?.unmount() })
    root = undefined
    container?.remove()
    const stale = new Date(Date.now() - 25 * 60 * 60 * 1_000).toISOString()
    mocks.read.mockResolvedValueOnce({
      busy: false,
      pushableRunId: null,
      latest: { runId: 'mi-ar-stale', paragraphs: ['结论'], generatedAt: stale }
    })
    const metaStale = document.createElement('span')
    document.body.append(metaStale)
    mount(metaStale)
    await flush()
    expect(metaStale.querySelector('.macro-read-date')?.textContent).toBeTruthy()
    expect(metaStale.textContent).toContain('过期')
    metaStale.remove()
  })
})
