import { beforeEach, describe, expect, it, vi } from 'vitest'

const { createHiddenWindowMock } = vi.hoisted(() => ({ createHiddenWindowMock: vi.fn() }))

vi.mock('./hiddenWindow', () => ({ createHiddenWindow: createHiddenWindowMock }))
vi.mock('../../window/createMainWindow', () => ({ MAIN_WINDOW_PRELOAD_PATH: 'preload.js' }))

import {
  createPosterCapture,
  POSTER_SELECTOR_REQUIRED_CODE,
  PosterSelectorRequiredError
} from './posterCapture'

type Box = Readonly<{ width: number; height: number }>

/** 假 Document：只实现 querySelector，并记录调用方传进来的选择器。 */
class FakeDocument {
  readonly queried: string[] = []

  constructor(private readonly boxes: Readonly<Record<string, Box>>) {}

  querySelector(selector: string): { getBoundingClientRect: () => Box } | null {
    this.queried.push(selector)
    const box = this.boxes[selector]
    return box === undefined ? null : { getBoundingClientRect: () => box }
  }
}

function installFakeWindow(document: FakeDocument): { destroyed: number; sizes: Array<[number, number]> } {
  const state = { destroyed: 0, sizes: [] as Array<[number, number]> }
  createHiddenWindowMock.mockReturnValue({
    loadURL: vi.fn(async () => undefined),
    webContents: {
      executeJavaScript: vi.fn(async (code: string) => {
        if (code.includes('document.documentElement.dataset')) return 'ready'
        if (!code.includes('document.querySelector')) return null
        const match = /document\.querySelector\(("(?:[^"\\]|\\.)*")\)/u.exec(code)
        if (match === null) return null
        const selector = JSON.parse(match[1]!) as string
        const element = document.querySelector(selector)
        return element === null ? null : element.getBoundingClientRect()
      }),
      capturePage: vi.fn(async () => ({ toPNG: () => new Uint8Array([1, 2, 3]) }))
    },
    setContentSize: vi.fn((width: number, height: number) => { state.sizes.push([width, height]) }),
    isDestroyed: () => false,
    destroy: vi.fn(() => { state.destroyed += 1 })
  })
  return state
}

const baseInput = {
  product: 'sample-product',
  entry: 'briefing-poster',
  params: { date: '2026-12-19' }
}
const captureInput = (selector: string) => ({ ...baseInput, selector })

describe('createPosterCapture', () => {
  beforeEach(() => {
    createHiddenWindowMock.mockReset()
  })

  it('captures exactly the selector the caller passed', async () => {
    const document = new FakeDocument({ '.poster-target': { width: 1080, height: 1200 } })
    const windowState = installFakeWindow(document)
    const capture = createPosterCapture({ entryUrl: 'file:///app/index.html', preload: 'preload.js' })

    await expect(capture(captureInput('.poster-target'))).resolves.toMatchObject({ ok: true, width: 1080, height: 1200 })
    expect(document.queried).toEqual(['.poster-target'])
    expect(windowState.sizes).toEqual([[1080, 1200]])
    expect(windowState.destroyed).toBe(1)
  })

  it('does not fall back to another element when the passed selector is absent from the page', async () => {
    const document = new FakeDocument({ '.other-element': { width: 1080, height: 1200 } })
    installFakeWindow(document)
    const capture = createPosterCapture({ entryUrl: 'file:///app/index.html', preload: 'preload.js' })

    await expect(capture(captureInput('.missing-target'))).resolves.toEqual({
      ok: false,
      reason: 'render-failed',
      detail: 'size-0x0'
    })
    expect(document.queried).toEqual(['.missing-target'])
  })

  it('throws a named error when the selector is missing or blank, without opening a window', () => {
    const capture = createPosterCapture({ entryUrl: 'file:///app/index.html', preload: 'preload.js' })

    // @ts-expect-error 缺 selector 是运行时拒绝的调用，类型上也不该被放行
    expect(() => capture(baseInput)).toThrow(PosterSelectorRequiredError)
    // @ts-expect-error 缺 selector 是运行时拒绝的调用，类型上也不该被放行
    expect(() => capture(baseInput)).toThrow(POSTER_SELECTOR_REQUIRED_CODE)
    expect(() => capture(captureInput('   '))).toThrow(POSTER_SELECTOR_REQUIRED_CODE)
    expect(createHiddenWindowMock).not.toHaveBeenCalled()
  })
})
