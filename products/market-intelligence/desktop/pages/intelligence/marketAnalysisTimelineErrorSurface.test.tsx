// @vitest-environment happy-dom
/**
 * 同一屏只许一处错误面（用户 2026-12-01 真机截图）。
 *
 * 截图上是三样同时出现：整块「读取失败 / 这项数据暂时读不到」＋「重试」，红色横幅
 * 「重新分析请求未成功，请稍后重试」，而下面明明列着已发布的帖子。两条错：
 * ① 一个失败被画了两次，两个可行动入口，读者不知道该点哪个；
 * ② 列表里已经有帖子，还画「整块读不到」——`failed` 是「上一次读失败」，不是「一条都没有」。
 *
 * 这一组钉的是**取舍**，不是样式：有内容 → 只留横幅；没内容 → 只留读不到的整块带重试；
 * 两件事同时成立时仍然是「一处错误面 + 一个入口」。主抽屉与宽档共用这一个组件
 * （`AnalysisDrawerTimeline` 两处都渲染它），所以判据只写一份。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { productText } from '../../shared/i18n/productText'
import { MarketAnalysisTimeline } from './MarketAnalysisTimeline'
import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineClient'
import type { UseMarketAnalysisTimelineResult } from './useMarketAnalysisTimeline'
import { derivativesText } from '@capabilities/derivatives/ui'

vi.mock('./useMarketAnalysisSettings', () => ({
  useMarketAnalysisSettings: () => ({ settings: { enabled: true }, state: 'ready' })
}))

const text = {
  ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline,
  failureReasons: derivativesText['zh-CN'].failureReasons,
  triggerStatus: { ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline.triggerStatus, reasons: derivativesText['zh-CN'].triggerStatus.reasons }
}
/** 整块读不到时自己那一句（与结论卡、抽屉同一口径）。 */
const UNREADABLE = productText['zh-CN'].pages.intelligence.portal.data.drawerUnavailable

const published: MarketAnalysisTimelineEntry = {
  id: 'mi-tl-err', eventGroupId: 'mi-eg-err', analysisRunId: 'mi-ar-err', kind: 'analysis',
  status: 'published', occurredAt: '2026-11-30T13:33:50.000+08:00', summaryRef: 'mi-as-err',
  safeTitle: '市场分析已生成', safeExcerpt: '偏空。资金面在往外走。', version: 1,
  triggerStatus: null, groupType: null, groupSubject: null
} as MarketAnalysisTimelineEntry

function timeline(overrides: {
  entries: readonly MarketAnalysisTimelineEntry[]
  failed: boolean
  requestState?: 'idle' | 'failed'
}): UseMarketAnalysisTimelineResult {
  return {
    state: { entries: overrides.entries, selected: undefined, loading: false, failed: overrides.failed, nextCursor: null },
    failedRuns: { entries: [], loading: false, failed: false, nextCursor: undefined },
    load: vi.fn(), select: vi.fn(), ensureFailedRuns: vi.fn(), loadMore: vi.fn(), loadMoreFailedRuns: vi.fn(),
    requestRefreshAnalysis: vi.fn(), requestInitialAnalysis: vi.fn(), ensureDetail: vi.fn(),
    requestState: overrides.requestState ?? 'idle', requestFailure: overrides.requestState === 'failed' ? 'request' : undefined,
    details: {}, detailState: {}
  } as unknown as UseMarketAnalysisTimelineResult
}

let root: Root | undefined
async function mount(timelineResult: UseMarketAnalysisTimelineResult): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(createElement(ShellTimeZoneProvider, null,
      createElement(MarketAnalysisTimeline, { text, timeline: timelineResult, onOpenSettings: () => {} })))
  })
  return host
}

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.clearAllMocks()
})

/** 一屏上的错误面与可行动入口：整块读不到（含重试）＋ 红色横幅（含关闭）。 */
function surfaces(host: HTMLElement): { blocks: number; banners: number; retries: number } {
  return {
    // 只数**错误面**：Tabs 两个面板都真挂载（非活动的带 hidden），失败页那个空态不是错误面。
    blocks: host.querySelectorAll('.state-view[data-state="error"]').length,
    banners: host.querySelectorAll('[data-analysis-error]').length,
    retries: host.querySelectorAll('.state-view__action').length
  }
}

describe('时间轴的错误呈现', () => {
  it('有内容就不再画整块「读取失败」，改说「下面是上一次的读数」', async () => {
    // 反向红证：把条件改回 `state.failed`，这块就会在帖子上面再出现一次。
    const host = await mount(timeline({ entries: [published], failed: true }))
    expect(host.textContent).toContain('偏空。资金面在往外走。')
    expect(host.textContent).not.toContain(UNREADABLE)
    expect(surfaces(host)).toEqual({ blocks: 0, banners: 0, retries: 0 })
    // 旧数据必须说出来：不许什么都不显示（用户 2026-12-01 定的取舍）。
    expect(host.textContent).toContain(text.analysisRefreshStale)
  })

  it('有内容 + 请求失败：只留横幅，不出现整块读不到，也没有第二个重试', async () => {
    // 截图就是这一格：横幅本来就该在（这次点击没成功），整块那块是重复。
    const host = await mount(timeline({ entries: [published], failed: true, requestState: 'failed' }))
    expect(host.textContent).toContain(text.analysisRefreshFailed)
    expect(host.textContent).not.toContain(UNREADABLE)
    expect(surfaces(host)).toEqual({ blocks: 0, banners: 1, retries: 0 })
    // 横幅已经说了这次没成，不再叠一句「下面是上一次的读数」。
    expect(host.textContent).not.toContain(text.analysisRefreshStale)
  })

  it('没有内容 + 读不到：只留整块带重试，横幅不出现', async () => {
    const host = await mount(timeline({ entries: [], failed: true }))
    expect(host.textContent).toContain(UNREADABLE)
    expect(host.textContent).not.toContain(text.analysisRefreshFailed)
    expect(surfaces(host)).toEqual({ blocks: 1, banners: 0, retries: 1 })
  })

  it('两件事同时成立且没有内容：仍然只有一个错误面、一个可行动入口', async () => {
    const host = await mount(timeline({ entries: [], failed: true, requestState: 'failed' }))
    const counts = surfaces(host)
    expect(counts.blocks + counts.banners, '同一屏出现了两个错误面').toBe(1)
    expect(counts.retries, '同一屏出现了两个可行动入口').toBeLessThanOrEqual(1)
    expect(counts.blocks).toBe(1)
    expect(counts.retries).toBe(1)
  })
})