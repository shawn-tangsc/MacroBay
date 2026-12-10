import { afterEach, describe, expect, it, vi } from 'vitest'

import { setNewsAnalysisFinishedSink } from '@platform/desktop/main/bypassEmbed/bypassEmbedNewsFreshPartWiring'
import type { NotificationSubmitOutcome } from '@platform/notifications/contracts/notificationContracts'

import { createAnalysisNoticeDeps } from './analysisReleaseNoticeWiring'

/**
 * 新闻分析收尾 → 换 part 的触发点。
 *
 * 判据（Chief 2026-12-11）：
 * - **一单真正结束**（notifier 结算，正文已写库、推送这一跳也完了）才触发一次；
 * - 还没结算（running）时一次都不许触发；
 * - 市场线/日历线不换申猴的 part。
 */
afterEach(() => {
  setNewsAnalysisFinishedSink(undefined)
})

const accepted: NotificationSubmitOutcome = {
  kind: 'accepted',
  recordId: 'notification-1',
  levels: [],
  suppressedLevels: []
}

function noticeWith(overrides: Partial<{ triggerKey: string; moduleId: string | null }> = {}) {
  return {
    runId: 'mi-ar-1',
    triggerKey: overrides.triggerKey ?? 'signal.news-sentiment.strong-story',
    cutoff: '2026-12-11T00:00:00.000Z',
    bucket: 'mi-eg-1',
    ...(overrides.moduleId === undefined ? { moduleId: 'news-sentiment' } : { moduleId: overrides.moduleId }),
    summary: '偏空：这条新闻影响加密市场。',
    conclusionDirection: 'bearish' as const,
    occurredAt: '2026-12-11T00:00:00.000Z'
  }
}

describe('新闻分析收尾触发换 part', () => {
  it('notifier 还没结算（running）→ 不触发；结算之后才触发一次', async () => {
    let resolveSubmit: ((outcome: NotificationSubmitOutcome) => void) | undefined
    const submit = vi.fn(() => new Promise<NotificationSubmitOutcome>((resolve) => { resolveSubmit = resolve }))
    const finished = vi.fn()
    setNewsAnalysisFinishedSink(finished)
    const deps = createAnalysisNoticeDeps({
      submitNotification: submit,
      now: () => '2026-12-11T00:00:00.000Z',
      timeZone: () => 'Asia/Shanghai'
    })

    const pending = deps.notifyAnalysisConclusion?.(noticeWith())
    await Promise.resolve()
    // 这一单还在「推」的路上：换 part 一步都不许走。
    expect(finished).not.toHaveBeenCalled()

    resolveSubmit?.(accepted)
    await pending
    expect(finished).toHaveBeenCalledTimes(1)
  })

  it('新闻线（moduleId 缺失但触发键是 news.manual）也触发一次', async () => {
    const finished = vi.fn()
    setNewsAnalysisFinishedSink(finished)
    const deps = createAnalysisNoticeDeps({
      submitNotification: async () => accepted,
      now: () => '2026-12-11T00:00:00.000Z',
      timeZone: () => 'Asia/Shanghai'
    })

    await deps.notifyAnalysisConclusion?.(noticeWith({ triggerKey: 'news.manual', moduleId: null }))

    expect(finished).toHaveBeenCalledTimes(1)
  })

  it('市场线/日历线不换申猴的 part', async () => {
    const finished = vi.fn()
    setNewsAnalysisFinishedSink(finished)
    const deps = createAnalysisNoticeDeps({
      submitNotification: async () => accepted,
      now: () => '2026-12-11T00:00:00.000Z',
      timeZone: () => 'Asia/Shanghai'
    })

    await deps.notifyAnalysisConclusion?.(noticeWith({ triggerKey: 'signal.market-state.tick', moduleId: 'market-state' }))

    expect(finished).not.toHaveBeenCalled()
  })

  it('没装通知口时没有 notifyAnalysisConclusion，也不会去换 part', () => {
    const finished = vi.fn()
    setNewsAnalysisFinishedSink(finished)
    const deps = createAnalysisNoticeDeps({})
    expect(deps.notifyAnalysisConclusion).toBeUndefined()
    expect(finished).not.toHaveBeenCalled()
  })
})
