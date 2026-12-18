// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { productText } from '../../shared/i18n/productText'
import { AnalysisDrawerTimeline } from './AnalysisDrawerTimeline'
import { useMarketAnalysisTimeline } from './useMarketAnalysisTimeline'
import { derivativesText } from '@capabilities/derivatives/ui'

/**
 * 殿（分析时间轴抽屉）里的「播报尝试」复盘区（界面设计 2026-12-09 签的形态）。
 *
 * 判据③（要能红）：造一条失败 attempt + 零条 delivered → **已发布栏仍为空、不出播报行**，
 * 尝试区有那一条且默认展开、失败码是可见文本。把 attempts 塞进 broadcasts 即红。
 */
const text = {
  ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline,
  failureReasons: derivativesText['zh-CN'].failureReasons,
  triggerStatus: { ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline.triggerStatus, reasons: derivativesText['zh-CN'].triggerStatus.reasons }
}
let root: Root | undefined

async function flushReads(): Promise<void> {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
}

const failedAttempt = {
  id: 'broadcast:1:failed', occurredAt: '2026-12-04T12:32:30.000Z', triggerMode: 'manual' as const,
  tier: 'manual' as const, scheduledAt: '2026-12-04T13:30:00.000Z', itemCount: 3,
  items: ['ADP 就业人数', '非农就业人口', '失业率'],
  summary: '12/04 21:30 发布 · 还有 57 分钟', submitState: 'failed' as const, failureCode: 'channel-rejected'
}

function stubTimeline(page: Readonly<Record<string, unknown>>): void {
  vi.stubGlobal('platform', {
    products: {
      invoke: vi.fn(async (_product: string, method: string) => {
        if (method === 'marketAnalysis.listTimeline') return { schemaVersion: 1, items: [], nextCursor: null, ...page }
        if (method === 'marketAnalysis.getLatestAttempt') return null
        return undefined
      })
    }
  })
}

async function renderHall(page: Readonly<Record<string, unknown>>, onOpenCalendar?: (month: string) => void): Promise<HTMLDivElement> {
  stubTimeline(page)
  function Hall(): React.ReactElement {
    const timeline = useMarketAnalysisTimeline({ text, onSelect: () => undefined })
    return createElement(AnalysisDrawerTimeline, {
      timeline, timelineText: text, onOpenDetail: () => undefined,
      ...(onOpenCalendar === undefined ? {} : { onOpenCalendar }),
      onOpenSettings: () => undefined, onOpenFailures: () => undefined,
      text: { refreshAnalysis: text.refreshAnalysis, failureList: 'failureList', settings: text.settings, runTarget: text.runTarget }
    })
  }
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root?.render(createElement(ShellTimeZoneProvider, {
    timeZone: 'Asia/Shanghai',
    children: createElement(Hall)
  })))
  await flushReads()
  return container
}

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('殿里的播报尝试复盘区', () => {
  it('shows a failed attempt in its own area while the published list stays empty', async () => {
    const container = await renderHall({ broadcasts: [], broadcastAttempts: [failedAttempt] })
    // 已发布那一栏：没有播报行——失败尝试不许混进去。
    expect(container.querySelectorAll('.mi-analysis-timeline__entry')).toHaveLength(0)
    // 尝试区有那一条，默认展开，失败码是可见文本（不是 title/aria 挂着的）。
    expect(container.textContent).toContain('播报尝试 · 1 次')
    expect(container.querySelector('.mi-broadcast-attempts__failure-code')?.textContent).toBe('channel-rejected')
    expect(container.querySelector('.mi-broadcast-attempts .ant-collapse-header')?.getAttribute('aria-expanded')).toBe('true')
    // 档位写产品词，不露枚举值。
    expect(container.textContent).toContain('手动')
    expect(container.textContent).not.toContain('manual')
  })

  it('opens that broadcast’s month in the calendar from a delivered attempt row', async () => {
    const opened: string[] = []
    const container = await renderHall({
      broadcasts: [],
      broadcastAttempts: [{ ...failedAttempt, id: 'broadcast:1:delivered', submitState: 'delivered', failureCode: null }]
    }, (month) => opened.push(month))
    const button = container.querySelector<HTMLButtonElement>('.mi-broadcast-attempts__row--action')
    expect(button).not.toBeNull()
    await act(async () => button!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(opened).toEqual(['2026-12'])
  })

  it('renders no area at all when the read carries no attempts', async () => {
    const container = await renderHall({ broadcasts: [] })
    expect(container.querySelector('.mi-broadcast-attempts')).toBeNull()
  })
})