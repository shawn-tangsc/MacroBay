// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { KlineUserDrawing } from './klineModel'

const mocks = vi.hoisted(() => ({ list: vi.fn(), save: vi.fn(), del: vi.fn() }))

vi.mock('./klineClient', () => ({
  marketKlineClient: { query: vi.fn(), listDrawings: mocks.list, saveDrawing: mocks.save, deleteDrawing: mocks.del }
}))

import { useKlineDrawings, type KlineDrawingsController } from './useKlineSettings'

let controller: KlineDrawingsController | undefined
let renders = 0

function Probe(): null {
  renders += 1
  controller = useKlineDrawings('BTCUSDT')
  return null
}

describe('useKlineDrawings', () => {
  const host = document.createElement('div')
  let root: ReturnType<typeof createRoot>

  beforeEach(async () => {
    renders = 0
    controller = undefined
    mocks.list.mockReset()
    mocks.save.mockReset()
    mocks.del.mockReset()
    mocks.list.mockResolvedValue({ state: 'available', drawings: [], aiLines: { state: 'not-integrated' } })
    mocks.save.mockResolvedValue(true)
    mocks.del.mockResolvedValue(true)
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root.render(createElement(Probe)) })
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
  })

  it('只有时间戳变化、几何没变时不再回写 state（挡住反复 change 导致的渲染循环）', async () => {
    const drawing: KlineUserDrawing = {
      id: 'd1', origin: 'user', symbol: 'BTCUSDT', kind: 'trend-line',
      anchors: [{ timeMs: 1000, price: '100' }, { timeMs: 2000, price: '101' }],
      createdAtMs: 1000, updatedAtMs: 1000
    }
    await act(async () => { controller!.onDrawingsChange([drawing]) })
    expect(controller?.drawings).toHaveLength(1)
    expect(mocks.save).toHaveBeenCalledTimes(1)
    const rendersAfterFirst = renders

    await act(async () => { controller!.onDrawingsChange([{ ...drawing, updatedAtMs: 9999 }]) })
    expect(renders).toBe(rendersAfterFirst)
    expect(mocks.save).toHaveBeenCalledTimes(1)
  })
})
