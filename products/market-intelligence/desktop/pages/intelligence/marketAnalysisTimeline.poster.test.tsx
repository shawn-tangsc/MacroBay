// @vitest-environment happy-dom
/**
 * 一行时间轴的结构守卫（界面设计 2026-11-30 出稿，用户点头）：
 *
 * 1. **状态牌不在任何截断容器里**——它必须永远完整。这条断的是 DOM 结构，不是字符串：
 *    把药丸塞进 `data-truncate` 的盒子里，读者就会看到「已发…」。
 * 2. **徽记按模块取**：`capital` 与 `etf-flows` 都属于「资金面」分类，动物必须不同；
 *    只按分类取会给错生肖，而屏幕上没人会报错。
 * 3. **没带 triggerKey 的记录不冒充「来源未知」**：占位但不画，也不出牛。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { productText } from '../../shared/i18n/productText'
import { MarketAnalysisTimeline } from './MarketAnalysisTimeline'
import { analysisZodiacBadgeImageOf } from './zodiacBadgeImages'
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

function entry(overrides: Partial<MarketAnalysisTimelineEntry> & Pick<MarketAnalysisTimelineEntry, 'id'>): MarketAnalysisTimelineEntry {
  return {
    eventGroupId: 'group-1',
    analysisRunId: null,
    kind: 'analysis',
    status: 'published',
    occurredAt: '2026-11-30T13:33:50.000+08:00',
    summaryRef: 'summary-1',
    safeTitle: 'BTC 与 ETH 同步走强',
    safeExcerpt: '偏空。资金面在往外走，短期按区间对待。',
    version: 1,
    triggerStatus: null,
    groupType: 'funding',
    groupSubject: 'BTC 永续',
    ...overrides
  } as MarketAnalysisTimelineEntry
}

function timelineWith(entries: readonly MarketAnalysisTimelineEntry[]): UseMarketAnalysisTimelineResult {
  return {
    state: { entries, selected: undefined, loading: false, failed: false },
    failedRuns: { entries: [], loading: false, failed: false, nextCursor: undefined },
    load: vi.fn(), select: vi.fn(), ensureFailedRuns: vi.fn(), loadMore: vi.fn(), loadMoreFailedRuns: vi.fn(),
    requestRefreshAnalysis: vi.fn(), requestInitialAnalysis: vi.fn(), ensureDetail: vi.fn(),
    requestState: 'idle', requestFailure: undefined, details: {}, detailState: {}
  } as unknown as UseMarketAnalysisTimelineResult
}

let root: Root | undefined
async function mount(entries: readonly MarketAnalysisTimelineEntry[]): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(createElement(ShellTimeZoneProvider, null, createElement(MarketAnalysisTimeline, { text, timeline: timelineWith(entries), onOpenSettings: () => {} })))
  })
  return host
}

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

describe('timeline poster row', () => {
  it('keeps the status pill out of every truncating container', async () => {
    const host = await mount([entry({ id: 'e1', triggerStatus: { triggerKey: 'signal.capital.base', reasonCode: 'signal-confirmed', decidedAt: '2026-11-30T13:30:48.000+08:00' } })])
    const pills = [...host.querySelectorAll('.status-pill')]
    expect(pills.length).toBeGreaterThan(0)
    for (const pill of pills) {
      expect(pill.closest('[data-truncate]'), '状态牌被塞进了截断容器').toBeNull()
      // 药丸必须是头行的直接子元素：与昵称、时刻并列，而不是被它们裹住。
      expect(pill.parentElement?.dataset.analysisHead).toBe('true')
    }
    // 昵称才是可截断的那一段（否则长模块名会把整行挤出去）。
    expect(host.querySelector('.mi-analysis-timeline__who')?.getAttribute('data-truncate')).toBe('true')
  })

  it('picks the animal by the run module, not by the eleven-category bucket', async () => {
    // 模块由运行行带出来（`moduleId`）；触发键只用来判盘口/重跑两种非模块触发。
    // 用户 2026-12-05：ETF 并入资金面（同未羊），两条线靠**颜色 token** 与名字区分，不再靠两只动物。
    const host = await mount([
      entry({ id: 'capital', moduleId: 'capital', triggerKey: 'signal.capital.base', triggerStatus: { triggerKey: 'signal.capital.base', reasonCode: 'signal-confirmed', decidedAt: '2026-11-30T13:30:48.000+08:00' } }),
      entry({ id: 'etf', moduleId: 'etf-flows', triggerKey: 'signal.etf-flows.three-day-outflow', triggerStatus: { triggerKey: 'signal.etf-flows.three-day-outflow', reasonCode: 'signal-confirmed', decidedAt: '2026-11-30T13:31:48.000+08:00' } })
    ])
    // 2026-12-06 起十二枚徽记都换真头像：框里是图，不再有 emoji 字形。
    const images = [...host.querySelectorAll('.mi-analysis-timeline__badge img')].map(node => node.getAttribute('src'))
    // 两行同属「资金面」分类、同一张未羊的图；颜色 token 各自一枚（下一段断言）。
    expect(images).toEqual([analysisZodiacBadgeImageOf('capital'), analysisZodiacBadgeImageOf('etf-flows')])
    expect(host.querySelectorAll('.mi-analysis-timeline__badge-glyph')).toHaveLength(0)
    const tokens = [...host.querySelectorAll('.mi-analysis-timeline__badge')].map(node => (node as HTMLElement).style.getPropertyValue('--mi-badge-color'))
    expect(tokens).toEqual(['var(--mi-badge-capital)', 'var(--mi-badge-etf-flows)'])
    // 圆形＝模块触发。
    expect(host.querySelectorAll('.mi-analysis-timeline__badge[data-shape="circle"]').length).toBe(2)
  })

  it('marks a null-module run by its own key family, and gives the unclassifiable one no animal at all', async () => {
    // 两行都只有触发键、没有模块归属：读者重跑＝方框、**不配生肖**（用户 2026-12-05：
    // 「鸡也不算职位，重跑还是跑的对应生肖的」）；认不出的历史条目也不给生肖。
    const host = await mount([
      entry({ id: 'manual', moduleId: null, triggerKey: 'manual.refresh', occurredAt: '2026-11-30T13:34:50.000+08:00' }),
      entry({ id: 'legacy', moduleId: null, triggerKey: 'macro.actual.first-confirmed', occurredAt: '2026-11-30T13:33:50.000+08:00' })
    ])
    const badges = [...host.querySelectorAll('.mi-analysis-timeline__badge')]
    expect(badges.map(node => node.getAttribute('data-shape'))).toEqual(['square', 'dashed'])
    expect(badges.map(node => node.textContent)).toEqual(['', ''])
  })

  it('does not dress a missing trigger key as "unknown source"', async () => {
    const host = await mount([entry({ id: 'no-key', triggerStatus: null })])
    expect(host.querySelector('.mi-analysis-timeline__badge[data-shape="none"]')).not.toBeNull()
    expect(host.querySelector('.mi-analysis-timeline__badge-glyph')).toBeNull()
    expect(host.textContent).not.toContain('来源未知')
  })

  it('groups by day once and leaves only the clock on the row', async () => {
    const host = await mount([
      entry({ id: 'a', occurredAt: '2026-11-30T13:33:50.000+08:00' }),
      entry({ id: 'b', occurredAt: '2026-11-30T09:31:23.000+08:00' }),
      entry({ id: 'c', occurredAt: '2026-11-29T22:04:11.000+08:00' })
    ])
    const days = [...host.querySelectorAll('.mi-analysis-timeline__day')].map((node) => node.textContent)
    // 两天三条 → 两个日期条，且同一日只出现一次。
    expect(days).toEqual(['2026-11-30', '2026-11-29'])
    const times = [...host.querySelectorAll('.mi-analysis-timeline__time')].map((node) => node.textContent)
    expect(times).toEqual(['13:33:50', '09:31:23', '22:04:11'])
    // 行内不许再带日期：日期只由日期条说一次。
    for (const time of times) expect(time).not.toMatch(/2026-11-/)
  })
})