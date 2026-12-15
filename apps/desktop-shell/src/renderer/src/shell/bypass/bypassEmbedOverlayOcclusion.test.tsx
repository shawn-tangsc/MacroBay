// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PageActivationProvider } from '@platform/ui/shell/PageActivationContext'
import { registerOverlayOcclusion, resetOverlayOcclusionForTests } from '@platform/ui/shell/overlayOcclusion'
import { BypassEmbedSurface } from './BypassEmbedSurface'
import { claimBypassEmbedHost, resetBypassEmbedHostOwner } from './bypassEmbedOwnership'

/**
 * **浮层压在 AI 页上时，原生视图必须让开**（2026-12-14 用户真机：通知面板只露顶上一条，
 * 下面整块被 AI 视图盖着）。
 *
 * 判据不是「调用过隐藏」，而是**报上去的矩形**：
 * - 浮层开：最后一条 `setBounds` 必须是 0×0（主进程据此隐藏并从窗口摘掉视图）；
 * - 浮层关：先 `attach(当前矩形)`、再报当前矩形，视图挂回原位置；
 * - 浮层还开着时，观察器/滚动/补测**不许**把视图又挂回来（那等于刚让开又被顶回屏上）。
 */

let root: Root | undefined
let container: HTMLDivElement

type Rect = { x: number; y: number; width: number; height: number }

const bridge = {
  attach: vi.fn(async (_rect: Rect) => ({ status: 'starting' as const })),
  setBounds: vi.fn(async (_rect: Rect) => undefined),
  detach: vi.fn(async () => undefined),
  retry: vi.fn(async (_rect: Rect) => ({ status: 'starting' as const })),
  status: vi.fn(async () => ({ status: 'ready' as const })),
  focus: vi.fn(async () => ({ status: 'ok' }))
}

const isZero = (rect: Rect): boolean => rect.width === 0 && rect.height === 0

beforeEach(() => {
  resetBypassEmbedHostOwner()
  resetOverlayOcclusionForTests()
  claimBypassEmbedHost('tab')
  for (const fn of Object.values(bridge)) fn.mockClear()
  Object.assign(window, { platform: { bypassEmbed: bridge } })
  vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} })
  // happy-dom 没有布局：所有矩形都是 0×0，那样就分不出「隐藏」和「真矩形」。
  // 给一个固定的 160×120，判据才落在「报的是 0 还是这个数」上。
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 12, y: 34, width: 160, height: 120, top: 34, left: 12, right: 172, bottom: 154,
    toJSON: () => ({})
  } as DOMRect)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetOverlayOcclusionForTests()
})

/** 挂上并让宿主报一次矩形（真机里这一步来自观察器/补测，用例里显式触发）。 */
async function mountAndReport(): Promise<void> {
  await act(async () => {
    root?.render(
      createElement(PageActivationProvider, {
        active: true,
        children: createElement(BypassEmbedSurface, { language: 'zh-CN', owner: 'tab', hosting: true })
      })
    )
  })
  await act(async () => { window.dispatchEvent(new Event('resize')) })
}

/** 最后一次报上去的矩形。 */
function lastBounds(): Rect {
  const calls = bridge.setBounds.mock.calls
  return calls[calls.length - 1][0] as Rect
}

describe('浮层压住 AI 页：原生视图让开', () => {
  it('浮层打开 → 报 0×0（主进程据此隐藏并摘掉视图）', async () => {
    await mountAndReport()
    expect(isZero(lastBounds())).toBe(false)

    let close = (): void => undefined
    await act(async () => { close = registerOverlayOcclusion('notification-center') })

    expect(isZero(lastBounds())).toBe(true)
    close()
  })

  it('浮层关掉 → 先 attach 再报当前矩形（挂回原位）', async () => {
    await mountAndReport()
    let close = (): void => undefined
    await act(async () => { close = registerOverlayOcclusion('notification-center') })
    bridge.attach.mockClear()
    bridge.setBounds.mockClear()

    await act(async () => { close() })

    expect(bridge.attach).toHaveBeenCalledTimes(1)
    expect(bridge.setBounds).toHaveBeenCalledTimes(1)
    expect(isZero(lastBounds())).toBe(false)
    // 挂回去的就是当前这块矩形，不是隐藏期间留下的 0×0。
    expect(bridge.setBounds.mock.calls[0][0]).toEqual(bridge.attach.mock.calls[0][0])
  })

  it('浮层还开着时，观察器/补测不许把视图顶回来', async () => {
    await mountAndReport()
    let close = (): void => undefined
    await act(async () => { close = registerOverlayOcclusion('notification-center') })
    bridge.setBounds.mockClear()

    // 模拟观察器 / 滚动 / 补测那几路：它们都会调 reportBounds。
    await act(async () => {
      window.dispatchEvent(new Event('resize'))
      window.dispatchEvent(new Event('scroll'))
    })

    expect(bridge.setBounds).not.toHaveBeenCalled()
    close()
  })

  it('两层同时开、只关一层：仍然保持隐藏', async () => {
    await mountAndReport()
    let closeA = (): void => undefined
    let closeB = (): void => undefined
    await act(async () => {
      closeA = registerOverlayOcclusion('notification-center')
      closeB = registerOverlayOcclusion('confirm')
    })
    bridge.setBounds.mockClear()

    await act(async () => { closeA() })
    // 还压着一层，不许挂回。
    expect(bridge.setBounds).not.toHaveBeenCalled()

    await act(async () => { closeB() })
    expect(isZero(lastBounds())).toBe(false)
  })
})
