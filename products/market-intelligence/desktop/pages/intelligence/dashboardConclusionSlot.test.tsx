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

  it('leaves the dashboard slot empty and mounts the hall in the right rail (2026-12-11)', async () => {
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

    // 2026-12-11（`2be8ecd96`）起：看板顶部槽位**不再挂时间轴**，殿挪进右栏、抽屉与右栏只渲染殿。
    // 用户 2026-12-11 截图：殿的列表行与旧时间轴条目在同一位置字压字——同一份节点只许挂一处。
    expect(container.querySelector('[data-news-sentiment-card]')).not.toBeNull()
    expect(document.querySelectorAll('.mi-analysis-timeline__entry').length, '旧时间轴还在渲染').toBe(0)
    // The workspace must not run a second, unused timeline reader when the
    // dashboard layout already owns one.
    expect(invoke.mock.calls.filter(call => call[1] === 'marketAnalysis.listTimeline')).toHaveLength(1)
    const slot = container.querySelector('[data-dashboard-conclusion-slot]')
    expect(slot).not.toBeNull()
    // 槽位在、但是空的：殿不在这里（放回来就是「两套同画」）。
    expect(slot?.children.length).toBe(0)
    expect(slot?.querySelector('.mi-analysis-drawer__timeline')).toBeNull()
    // 单条结论卡整个不在（这条能反向跑红：把卡挂回去就红）。
    expect(container.querySelector('.mi-analysis-conclusion-card')).toBeNull()
    // 殿块恰好一个，且在右栏里（`[data-agent-hall]` 有两层含义：外层是栏里的挂点容器、
    // 内层是殿块自己——CSS 按 `.mi-analysis-drawer__timeline[data-agent-hall]` 取底色，
    // pad 用例按外层判「一条高度链」，所以这里数的是殿块那一层）。
    const halls = document.querySelectorAll('.mi-analysis-drawer__timeline[data-agent-hall]')
    expect(halls).toHaveLength(1)
    expect(container.querySelector('.mi-analysis-agent-workspace [data-agent-hall]')).not.toBeNull()
    // The macro release strip used to sit above this slot; with it removed the slot follows the
    // dashboard header, which is what keeps the card in the same place on screen.
    const header = container.querySelector('.mi-crypto-dashboard__header')
    expect(header && slot && (header.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true)

    // 宽档不再有「分析时间轴」那颗旧按钮：入口在殿块头上（立即分析 / 生成帖子 / 失败明细 / 设置）。
    expect([...container.querySelectorAll('button')].find((button) => button.textContent === portal.analysisDrawer.open)).toBeUndefined()
    expect(halls[0]?.querySelector('.mi-analysis-drawer__section-head button')).not.toBeNull()
    // 槽位里没有段头（它跟着殿走，不跟着槽位）。
    expect(slot?.querySelector('.mi-analysis-drawer__section-head')).toBeNull()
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
