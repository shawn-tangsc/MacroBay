// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { productText } from '../../shared/i18n/productText'
import { MarketAnalysisTimeline } from './MarketAnalysisTimeline'
import { derivativesText } from '@capabilities/derivatives/ui'

/**
 * 四态互斥（用户 2026-12-07 16:0x：同一屏上下叠着「读取失败」与「这里还没有内容」）。
 *
 * 同一份列表不可能既是「读不到」又是「确实没有」；两句话同时出现，读者只能猜哪个是真的。
 * 这条**不是**样式问题：`embedded`（抽屉里那块时间轴）的空态以前没有 `listUnreadable` 那道门，
 * 读失败 + 零条时就两张卡一起画。
 */
const text = {
  ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline,
  failureReasons: derivativesText['zh-CN'].failureReasons,
  triggerStatus: { ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline.triggerStatus, reasons: derivativesText['zh-CN'].triggerStatus.reasons }
}
const platform = productText['zh-CN'].pages.intelligence.portal
let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

/** 只给这一块用的受控桩：数据与状态一律从外面给，组件不该自己再判一次。 */
function timelineState(overrides: Partial<{ loading: boolean; failed: boolean; entries: readonly unknown[] }> = {}): never {
  return {
    state: {
      loading: overrides.loading ?? false,
      failed: overrides.failed ?? false,
      entries: overrides.entries ?? [],
      nextCursor: null
    },
    attempt: null,
    requestState: 'idle',
    requestFailure: undefined,
    failedRuns: { loading: false, entries: [], failed: false, nextCursor: null },
    details: {}, detailState: {}, selectionState: 'none',
    load: vi.fn(), select: vi.fn(), clearSelection: vi.fn(), ensureDetail: vi.fn(),
    loadMore: vi.fn(), ensureFailedRuns: vi.fn(), loadMoreFailedRuns: vi.fn(),
    requestInitialAnalysis: vi.fn(), requestRefreshAnalysis: vi.fn(),
    requestItemAnalysis: vi.fn(), regenerateConclusion: vi.fn()
  } as never
}

async function renderEmbedded(timeline: never): Promise<HTMLElement> {
  vi.stubGlobal('platform', { products: { invoke: vi.fn(async () => undefined) } })
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root?.render(createElement(ShellTimeZoneProvider, {
    timeZone: 'Asia/Shanghai',
    children: createElement(MarketAnalysisTimeline, { embedded: true, text, timeline })
  })))
  await act(async () => { await Promise.resolve() })
  return container
}

describe('时间轴的四态互斥', () => {
  it('shows the error state alone when the read failed, never the empty copy too', async () => {
    const container = await renderEmbedded(timelineState({ failed: true }))
    expect(container.textContent).toContain(platform.data.drawerUnavailable)
    expect(container.textContent).toContain('重试')
    // 反向：读不到时出现「这里还没有发生过」= 两张相反的话同屏。
    expect(container.textContent).not.toContain(text.empty)
    expect(container.textContent).not.toContain('这里还没有发生过')
  })

  it('shows the empty state alone when the read succeeded and there is nothing', async () => {
    const container = await renderEmbedded(timelineState({ failed: false }))
    expect(container.textContent).not.toContain(platform.data.drawerUnavailable)
    // 空态只有一句（用户 2026-11-30：别用平台空态把那件事说两遍）——不许再叠一块「这里还没有内容」。
    expect(container.textContent).toContain(text.empty)
    expect(container.textContent).not.toContain('这里还没有发生过')
  })

  it('shows the loading state alone while the first read is in flight', async () => {
    const container = await renderEmbedded(timelineState({ loading: true }))
    expect(container.textContent).not.toContain(platform.data.drawerUnavailable)
    expect(container.textContent).not.toContain('这里还没有发生过')
    expect(container.textContent).toContain(text.loading)
  })
})