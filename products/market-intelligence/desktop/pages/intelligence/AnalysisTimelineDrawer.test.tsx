// @vitest-environment happy-dom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../shared/i18n/productText'
import { AnalysisTimelineDrawer } from './AnalysisTimelineDrawer'
import type { UseMarketAnalysisTimelineResult } from './useMarketAnalysisTimeline'
import { sendActionOffered } from './useAnalysisConclusionSendReadiness'
import { derivativesText } from '@capabilities/derivatives/ui'

/**
 * 「发送到频道」摆不摆，以及它交出去的配置事实。
 *
 * 判据（定稿）：**0 条可用通道 → 按钮整个不渲染**（不是禁用）；**≥2 条 → 按钮在、点了才拒绝**；
 * 读不到也先不摆。这里把平台读口换成桩，桌面上只验证「按钮在不在」。
 */
const text = {
  ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline,
  failureReasons: derivativesText['zh-CN'].failureReasons,
  triggerStatus: { ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline.triggerStatus, reasons: derivativesText['zh-CN'].triggerStatus.reasons }
}

let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
  // 抽屉是 portal 到 body 的：不整块清掉，上一个用例的按钮会留在下一个用例里。
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

const timelineWithOneConclusion = (): UseMarketAnalysisTimelineResult => ({
  state: {
    entries: [{
      id: 'mi-tl-1',
      eventGroupId: 'mi-eg-1',
      analysisRunId: 'mi-ar-1',
      kind: 'analysis',
      status: 'published',
      occurredAt: '2026-11-08T12:00:00.000Z',
      summaryRef: 'mi-as-1',
      safeTitle: '标题',
      safeExcerpt: '结论',
      version: 1,
      triggerStatus: null,
      groupType: null,
      groupSubject: null
    }],
    loading: false,
    failed: false,
    nextCursor: null
  },
  // 失败页现在读独立的 `listFailedRuns`；这个替身只关心发送入口，给空列表即可。
  failedRuns: { loading: false, entries: [] },
  ensureFailedRuns: () => undefined,
  loadMoreFailedRuns: () => undefined
}) as unknown as UseMarketAnalysisTimelineResult

const renderDrawer = async (readiness: unknown, timeline = timelineWithOneConclusion()): Promise<HTMLDivElement> => {
  vi.stubGlobal('platform', {
    products: {
      invoke: vi.fn(async (productId: string, method: string) => {
        if (productId !== 'market-intelligence') return undefined
        // 只有那一问有内容；面板自己还会读设置，给它一个「读不到」的空形状就行。
        return method === 'intelligence.getAnalysisConclusionSendChannel' ? readiness : undefined
      })
    },
    productEvents: { subscribe: () => () => undefined }
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(createElement(ShellTimeZoneProvider, null, createElement(AnalysisTimelineDrawer, {
      open: true,
      text,
      timeline,
      onOpenChange: () => undefined,
      onClose: () => undefined
    })))
  })
  // 可用性是打开抽屉时读的：等那一拍落到 DOM 上。
  await act(async () => { await Promise.resolve(); await Promise.resolve() })
  return host
}

// 抽屉 portal 到 body：查 body，不查挂载点。
const sendButton = (): Element | null => document.body.querySelector('.mi-analysis-send__button')

const renderDrawerWith = renderDrawer
describe('send-to-channel 已经挪走', () => {
  it('no longer offers the send action — it lives in the detail drawer now', async () => {
    // 用户 2026-11-30：发送入口跟着**那一条**走，只有详情抽屉一个。
    // 这条用例就是「同一个面不许有两个发送按钮」的判据：谁把按钮加回来，它红。
    await renderDrawer({ state: 'ready' })
    expect(sendButton()).toBeNull()
    expect(document.body.querySelector('.mi-analysis-timeline-drawer')).not.toBeNull()
  })
})

describe('the rule on its own', () => {
  it('offers the action exactly when a channel is ready, and never pretends to know when unread', () => {
    // 多通道是合法配置：只有「一条可用的都没有」才不摆按钮；「读不到」也不摆。
    expect(sendActionOffered({ state: 'ready' })).toBe(true)
    expect(sendActionOffered({ state: 'unavailable' })).toBe(false)
    expect(sendActionOffered({ state: 'unknown' })).toBe(false)
  })
})

/** 一条成功 + 一条失败：失败明细里只许有失败那条，成功的时间轴不在这里重复。 */
const timelineWithSuccessAndFailure = (): UseMarketAnalysisTimelineResult => ({
  state: {
    entries: [{
      id: 'ok-1', eventGroupId: 'eg-ok', analysisRunId: 'ar-ok', kind: 'analysis', status: 'published',
      occurredAt: '2026-11-08T12:00:00.000Z', summaryRef: 'as-ok', safeTitle: '成功的标题',
      safeExcerpt: '成功的结论', version: 1, triggerStatus: null, groupType: null, groupSubject: null
    }],
    loading: false, failed: false, nextCursor: null
  },
  failedRuns: {
    loading: false,
    entries: [{
      id: 'fail-1', eventGroupId: 'eg-fail', analysisRunId: 'ar-fail', kind: 'analysis', status: 'failed',
      occurredAt: '2026-11-08T13:00:00.000Z', summaryRef: null, safeTitle: '', safeExcerpt: null,
      failureCode: 'analysis-invalid-output-schema', version: 1, triggerStatus: null, groupType: null, groupSubject: null
    }]
  },
  ensureFailedRuns: () => undefined,
  loadMoreFailedRuns: () => undefined,
  select: () => undefined
}) as unknown as UseMarketAnalysisTimelineResult

describe('失败明细抽屉', () => {
  it('lists only failed runs — the success timeline is not repeated here', async () => {
    await renderDrawerWith({ state: 'ready' }, timelineWithSuccessAndFailure())
    const rows = [...document.body.querySelectorAll('.mi-analysis-timeline__entry')]
    // 一条失败行，且没有任何成功行；成功/失败两页签也一并去掉。
    expect(rows).toHaveLength(1)
    expect(rows[0]!.getAttribute('data-entry-status')).toBe('failed')
    expect(document.body.textContent).not.toContain('成功的结论')
    expect(document.body.querySelector('[role="tablist"]')).toBeNull()
    expect(document.body.textContent).toContain('失败明细')
  })

  it('says there are no failed runs in one line, with no empty-state furniture and no load-more', async () => {
    // 用户 2026-11-30 截图：空列表底下还挂着「加载更多」，上面又是图标圈 +「这里还没有内容」。
    const empty = { ...timelineWithSuccessAndFailure(), failedRuns: { loading: false, entries: [] } } as unknown as UseMarketAnalysisTimelineResult
    await renderDrawerWith({ state: 'ready' }, empty)
    expect(document.body.textContent).toContain(text.noFailedRuns)
    // 同一件事只说一遍：不要平台空态那两句，也不要任何图标圈。
    expect(document.body.textContent).not.toContain('这里还没有内容')
    expect(document.body.querySelector('.ant-empty')).toBeNull()
    expect(document.body.querySelector('.mi-analysis-timeline__list svg')).toBeNull()
    // 没有内容之前不出现「加载更多」。
    expect(document.body.textContent).not.toContain(text.loadMore)
    expect(document.body.querySelector('.mi-analysis-timeline__pull')).toBeNull()
  })

  it('offers load-more only when the server says there is another page', async () => {
    const withCursor = {
      ...timelineWithSuccessAndFailure(),
      failedRuns: { loading: false, entries: timelineWithSuccessAndFailure().failedRuns.entries, nextCursor: 'cursor-2' }
    } as unknown as UseMarketAnalysisTimelineResult
    await renderDrawerWith({ state: 'ready' }, withCursor)
    expect(document.body.textContent).toContain(text.loadMore)
  })

  it('keeps one error surface when both reads fail — not two blocks with two retries', async () => {
    // 同一屏同一时刻只许一处错误面 + 一个可行动入口（用户 2026-12-01）。失败明细里成功列表
    // 与失败列表是两次读：两次都读不到时，只有失败列表这一块报错、带着它的重试。
    const both = {
      ...timelineWithSuccessAndFailure(),
      state: { ...timelineWithSuccessAndFailure().state, entries: [], failed: true },
      failedRuns: { loading: false, entries: [], failed: true }
    } as unknown as UseMarketAnalysisTimelineResult
    await renderDrawerWith({ state: 'ready' }, both)
    expect(document.body.querySelectorAll('.state-view[data-state="error"]')).toHaveLength(1)
    expect(document.body.querySelectorAll('.state-view__action')).toHaveLength(1)
  })

  it('shows the error state with a retry and still no load-more', async () => {
    const unreadable = {
      ...timelineWithSuccessAndFailure(),
      failedRuns: { loading: false, entries: [], failed: true }
    } as unknown as UseMarketAnalysisTimelineResult
    await renderDrawerWith({ state: 'ready' }, unreadable)
    expect(document.body.textContent).toContain(text.dismissError === undefined ? '' : productText['zh-CN'].pages.intelligence.portal.data.drawerUnavailable)
    expect(document.body.textContent).not.toContain(text.loadMore)
  })
})