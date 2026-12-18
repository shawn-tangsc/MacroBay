// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import { derivativesText } from '@capabilities/derivatives/ui'
import type { MarketAnalysisRequestRefusalView } from '../../shared/ipc/marketAnalysisTimelineViews'
import { AnalysisFailuresView } from './AnalysisFailuresView'

/**
 * 失败页合并两类（用户 2026-12-07：「被拒了也要能在明细里看到哪一档、为什么」）。
 *
 * 三条反向：
 * ① 拒绝后明细里查不到这一行 → 红；
 * ② 把请求级拒绝画成运行失败（时间轴出现假运行）→ 红：它必须是**另一栏**，不带运行行结构；
 * ③ 两类角标不可区分 → 红：拒绝那栏是「没跑起来」，与运行的「失败」不是同一个词。
 */
const productTimelineText = {
  ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline,
  failureReasons: derivativesText['zh-CN'].failureReasons,
  triggerStatus: { ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline.triggerStatus, reasons: derivativesText['zh-CN'].triggerStatus.reasons }
}
const packagedDerivativesText = derivativesText['zh-CN']
const text = {
  ...productTimelineText,
  failureReasons: packagedDerivativesText.failureReasons,
  triggerStatus: { ...productTimelineText.triggerStatus, reasons: packagedDerivativesText.triggerStatus.reasons }
}
let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

const refusal = (overrides: Partial<MarketAnalysisRequestRefusalView> = {}): MarketAnalysisRequestRefusalView => ({
  id: 'mi-rr-1', occurredAt: '2026-12-07T09:40:00.000Z', triggerKey: 'manual.refresh',
  moduleId: 'market-state', reason: 'run-rejected', errorCode: 'analysis-event-group-not-found',
  sentenceKey: 'request-refusal:analysis-event-group-not-found', ...overrides
})

async function render(
  refusals: readonly MarketAnalysisRequestRefusalView[] | undefined,
  overrides: Partial<{ failed: boolean; loading: boolean }> = {}
): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root?.render(createElement(AnalysisFailuresView, {
    emptyKind: 'sentence' as const,
    entries: [], shown: [],
    failed: overrides.failed ?? false, loading: overrides.loading ?? false,
    formatTime: (iso: string) => iso.slice(11, 16),
    renderDays: () => [createElement('div', { 'data-run-days': 'true', key: 'run-days' })],
    moduleNameOf: (moduleId: string | null) => moduleId === 'market-state' ? '🐭 子鼠 · 行情观察台' : '未知来源',
    onRetry: vi.fn(),
    refusals,
    resolveText: (key: string) => (key.endsWith('requestRefusals.badge') ? text.requestRefusals.badge : ''),
    text: {
      loading: text.loading, noFailedRuns: text.noFailedRuns,
      unreadable: productText['zh-CN'].pages.intelligence.portal.data.drawerUnavailable,
      refusals: text.requestRefusals
    }
  })))
  return host
}

describe('失败页合并「请求被拒」', () => {
  it('shows the refused chain and the reason, not just an empty page', async () => {
    const host = await render([refusal()])
    const row = host.querySelector('[data-refusal="analysis-event-group-not-found"]')
    expect(row).not.toBeNull()
    expect(row!.textContent).toContain('🐭 子鼠 · 行情观察台')
    expect(row!.textContent).toContain(text.requestRefusals.rows['analysis-event-group-not-found'])
    expect(row!.textContent).toContain('09:40')
  })

  it('marks it as "did not start", never as a run that failed', async () => {
    const host = await render([refusal()])
    const badge = host.querySelector('[data-refusal-badge]')
    expect(badge?.textContent).toBe(text.requestRefusals.badge)
    // 不是运行失败：这一栏与时间轴行结构无关（没有 entry、没有「解析失败」）。
    expect(host.querySelector('[data-entry-status]')).toBeNull()
    expect(host.textContent).not.toContain(text.failureReasons['analysis-provider-error'] ?? '__none__')
  })

  it('falls back to a sentence with an action when the code has no copy', async () => {
    const host = await render([refusal({ errorCode: 'analysis-unknown-code' })])
    const row = host.querySelector('[data-refusal="analysis-unknown-code"]')
    expect(row!.textContent).toContain('可以稍后重试')
  })

  it('keeps the plain empty sentence when the read really happened and found nothing', async () => {
    const host = await render([])
    expect(host.textContent).toContain(text.noFailedRuns)
    expect(host.querySelector('[data-refusal]')).toBeNull()
  })

  /**
   * 反向（用户 2026-12-08 05:4x：失败明细静默变成空）：`refusals` 缺席＝这一读还没回来，
   * 不许画成「没有失败」。三态：缺席＝没读到 / []＝确实没有 / 有内容。
   */
  /**
   * 读**失败**必须出错误态 + 重试，不许用空态兜（12-04 就定过、2026-12-08 又从另一个入口复发）。
   */
  it('shows the error state with retry when the read failed, never the empty sentence', async () => {
    const host = await render([], { failed: true })
    expect(host.textContent).not.toContain(text.noFailedRuns)
    expect(host.textContent).toContain('重试')
    expect(host.textContent).toContain(productText['zh-CN'].pages.intelligence.portal.data.drawerUnavailable)
  })

  it('shows the loading state, never the empty sentence, while the read has not come back', async () => {
    // 「还没回来」由调用方的 `loading` 说，不靠 `refusals` 缺不缺席：老载荷本来就不含这一栏。
    const host = await render(undefined as never, { loading: true })
    expect(host.textContent).not.toContain(text.noFailedRuns)
    expect(host.textContent).toContain(text.loading)
  })
})

describe('这一读不含「请求被拒」那一栏', () => {
  it('still says "no failed runs" instead of loading forever', async () => {
    // 抽屉那条路给的是 `{ loading: false, entries: [] }`（没有 refusals 这一栏）：读已经回来，
    // 只是这份载荷不含它——不许把这当成「还没读完」（2026-11-30 的空列表口径）。
    const host = await render(undefined as never, { loading: false })
    expect(host.textContent).toContain(text.noFailedRuns)
    expect(host.textContent).not.toContain(text.loading)
  })
})
