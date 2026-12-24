// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DragonWorkbenchTopActions } from './DragonWorkbenchTopActions'

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  start: vi.fn(),
  push: vi.fn()
}))

vi.mock('@capabilities/macro-research/ui', () => ({
  macroDrawerActionsText: () => ({ failures: {}, failureFallback: '没成' }),
  readManualMacroState: mocks.read,
  startManualMacroRead: mocks.start,
  pushManualMacroConclusion: mocks.push
}))

let container: HTMLDivElement | undefined
let root: Root | undefined

async function flush(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 6; index += 1) await Promise.resolve()
  })
}

afterEach(() => {
  vi.useRealTimers()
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
  mocks.start.mockReset()
  mocks.push.mockReset()
})

describe('辰龙页头宏观解读按钮', () => {
  it('生成完成后自动推送一次，并通知工作台刷新最新宏观解读卡片', async () => {
    vi.useFakeTimers()
    mocks.read
      .mockResolvedValueOnce({ busy: false, pushableRunId: 'mi-ar-old' })
      .mockResolvedValueOnce({ busy: false, pushableRunId: 'mi-ar-old' })
      .mockResolvedValueOnce({
        busy: false,
        pushableRunId: 'mi-ar-new',
        conclusion: { runId: 'mi-ar-new', paragraphs: ['结论', '为什么', '定价与推翻', '接下来'] }
      })
    mocks.start.mockResolvedValue({ state: 'queued', eventGroupId: 'mi-eg-manual' })
    mocks.push.mockResolvedValue({ state: 'accepted', runId: 'mi-ar-new', channelCount: 1 })
    const onMacroReadUpdated = vi.fn()

    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    act(() => { root?.render(createElement(DragonWorkbenchTopActions, { onMacroReadUpdated })) })
    await flush()

    const button = container.querySelector<HTMLButtonElement>('.dw-top-read')
    expect(button?.textContent).toContain('宏观解读')
    await act(async () => { button!.click() })
    await flush()
    expect(mocks.start).toHaveBeenCalledTimes(1)

    await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
    await flush()

    expect(mocks.push).toHaveBeenCalledTimes(1)
    expect(onMacroReadUpdated).toHaveBeenCalledTimes(1)
    expect(container.querySelector('.dw-top-read')?.textContent).toContain('已推送')
  })
})
