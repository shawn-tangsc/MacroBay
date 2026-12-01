// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import { CryptoIntelligenceDashboard } from './CryptoIntelligenceDashboard'
import { MarketAnalysisDashboardLayout } from './MarketAnalysisDashboardLayout'

const portal = productText['zh-CN'].pages.intelligence.portal
const asOf = '2026-10-07T09:06:14.792Z'
const conclusion = '方向：偏多：ETF 连续流入，资金面转强。'
let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

const never = async () => ({ state: 'unavailable' })
/** The dashboard needs every panel client; only the timeline IPC matters here. */
const dashboardProps = {
  text: portal.dashboard,
    client: { queryMonth: never } as never,
  fundingRateClient: { query: never } as never,
  now: () => new Date(asOf),
  onBack: () => {},
  onConfigureSources: () => {},
  onManageSource: () => {},
  onOpenCalendar: () => {}
}

describe('dashboard conclusion slot', () => {
  it('hands a card row\'s calendar jump on with the event, not only the month', () => {
    // Both arguments are strings, so the compiler cannot tell them apart; the order is what the
    // calendar page consumes as `openTarget.eventKey`, so it is pinned here rather than assumed.
    const source = readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/AnalysisDashboardCalendarCard.tsx'), 'utf8')
    expect(source).toContain('onOpenEventInCalendar={(eventKey, month) => onOpenCalendar(month, eventKey)}')
  })

  it('mounts the AI timeline in its dashboard slot (the single card is gone)', async () => {
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.listTimeline') return {
        schemaVersion: 1, nextCursor: null,
        items: [{ id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis', status: 'published', occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: conclusion, version: 4 }]
      }
      if (method === 'marketAnalysis.getLatestAttempt') return null
      if (method === 'marketAnalysis.getAnalysisRun') return { id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded', failureCode: null, queuedAt: asOf, startedAt: asOf, completedAt: asOf, asOf, dataCutoff: asOf, evidenceCount: 2, change: null }
      if (method === 'marketAnalysis.getSummary') return {
        id: 'mi-as-1', schemaVersion: 1, analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 4, eventAssessment: conclusion,
        knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [], scenarios: [],
        nextCatalysts: [], dataCaveats: [], evidenceRefs: ['ev-1'], createdAt: asOf
      }
      return []
    })
    vi.stubGlobal('platform', { products: { invoke }, agents: { getState: async () => ({ agents: [], sessions: [], messagesBySessionId: {} }), onStateChanged: () => () => {} } })

    // Mirrors index.tsx: the layout injects its mount point into the dashboard child.
    function Surface(): React.ReactElement {
      return createElement(MarketAnalysisDashboardLayout, {
        text: portal,
        children: createElement(CryptoIntelligenceDashboard, { ...dashboardProps } as never)
      })
    }
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root?.render(createElement(Surface)))
    await act(async () => {})

    // 右栏顶部现在是 AI 时间轴（用户 2026-12-01），单条结论卡不再常驻。
    expect(container.querySelector('[data-news-sentiment-card]')).not.toBeNull()
    expect(document.querySelectorAll('.mi-analysis-timeline__entry').length).toBeGreaterThan(0)
    // The workspace must not run a second, unused timeline reader when the
    // dashboard layout already owns one.
    expect(invoke.mock.calls.filter(call => call[1] === 'marketAnalysis.listTimeline')).toHaveLength(1)
    const slot = container.querySelector('[data-dashboard-conclusion-slot]')
    expect(slot).not.toBeNull()
    // 槽位里是时间轴；单条卡整个不在（这条能反向跑红：把卡挂回去就红）。
    expect(container.querySelector('.mi-analysis-conclusion-card')).toBeNull()
    expect(slot?.querySelector('.mi-analysis-drawer__timeline')).not.toBeNull()
    expect(slot?.querySelectorAll('.mi-analysis-timeline__entry').length).toBeGreaterThan(0)
    // 行的方向牌与结论正文都在。
    expect(container.querySelector('.mi-analysis-timeline__direction')?.textContent).toBe('偏多')
    // The macro release strip used to sit above this slot; with it removed the slot follows the
    // dashboard header, which is what keeps the card in the same place on screen.
    const header = container.querySelector('.mi-crypto-dashboard__header')
    expect(header && slot && (header.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true)

    // 宽档不再有「分析时间轴」那颗旧按钮（时间轴已经常驻）；进失败明细的入口在时间轴块头上。
    expect([...container.querySelectorAll('button')].find((button) => button.textContent === portal.analysisDrawer.open)).toBeUndefined()
    expect(slot?.querySelector('.mi-analysis-drawer__section-head button')).not.toBeNull()

    // 时间轴常驻，不再有「关掉抽屉就一条行都不剩」这回事：行仍在右栏里。
    expect(document.querySelectorAll('.mi-analysis-timeline__entry').length).toBeGreaterThan(0)
  })

  it('renders no single conclusion card anywhere in the wide layout', async () => {
    // 用户 2026-12-01：宽档右栏顶部直接是 AI 时间轴，单卡不常驻。
    // 这张卡原有的「只显示结论、方向块按置信度过滤」那组判据已随卡退场——同一事实现在只出现在
    // 详情抽屉里，由 `AnalysisConclusionDetail.test.tsx` 覆盖（不在这里留一条测不到东西的绿）。
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.listTimeline') return {
        schemaVersion: 1, nextCursor: null,
        items: [{ id: 'mi-tl-3', eventGroupId: 'mi-eg-3', analysisRunId: 'mi-ar-3', kind: 'analysis', status: 'published', occurredAt: asOf, summaryRef: 'mi-as-3', safeTitle: '市场分析已生成', safeExcerpt: '偏空：现货买盘转弱。', version: 1 }]
      }
      if (method === 'marketAnalysis.getLatestAttempt') return null
      return []
    })
    vi.stubGlobal('platform', { products: { invoke }, agents: { getState: async () => ({ agents: [], sessions: [], messagesBySessionId: {} }), onStateChanged: () => () => {} } })

    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root?.render(createElement(MarketAnalysisDashboardLayout, {
      text: portal,
      children: createElement(CryptoIntelligenceDashboard, { ...dashboardProps } as never)
    })))
    await act(async () => {})

    expect(container.querySelector('.mi-analysis-conclusion-card')).toBeNull()
    expect(container.querySelector('.mi-analysis-drawer__timeline')).not.toBeNull()
  })
})
