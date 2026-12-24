// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DragonWorkbenchMacroReadLive } from './DragonWorkbenchMacroReadLive'

const mocks = vi.hoisted(() => ({ read: vi.fn() }))

vi.mock('@capabilities/macro-research/ui', () => ({
  readManualMacroState: mocks.read
}))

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

function mount(metaHost?: HTMLElement): HTMLDivElement {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => { root?.render(createElement(DragonWorkbenchMacroReadLive, { ...(metaHost === undefined ? {} : { metaHost }) })) })
  return container
}

describe('辰龙工作台最新宏观解读卡片', () => {
  it('最新一份宏观解读按结论/为什么/定价/推翻/接下来分块展示', async () => {
    mocks.read.mockResolvedValue({
      busy: false,
      pushableRunId: 'mi-ar-manual',
      conclusion: { runId: 'mi-ar-manual', paragraphs: ['手动旧结论'] },
      latest: {
        runId: 'mi-ar-daily',
        paragraphs: ['结论一句', '为什么', '已定价 87%\n\n若实际利率跌回 2.75% 以下则改', '接下来怎么做']
      }
    })
    const dom = mount()
    await flush()
    const labels = [...dom.querySelectorAll('.macro-read-label')].map((node) => node.textContent)
    expect(labels).toEqual(['结论', '为什么', '已定价多少', '什么情况推翻', '接下来怎么做'])
    const paragraphs = [...dom.querySelectorAll('.macro-read-section__body p')].map((node) => node.textContent)
    expect(paragraphs).toEqual(['结论一句', '为什么', '已定价 87%', '若实际利率跌回 2.75% 以下则改', '接下来怎么做'])
    expect(dom.querySelector('.macro-read-section--lead .macro-read-label')?.textContent).toBe('结论')
    expect(dom.querySelector('.macro-read-section--lead .macro-read-section__body p')?.textContent).toBe('结论一句')
    expect(dom.textContent).not.toContain('手动旧结论')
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
