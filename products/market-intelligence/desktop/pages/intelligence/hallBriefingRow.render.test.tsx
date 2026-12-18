// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { productText } from '../../shared/i18n/productText'
import { AnalysisDrawerTimeline } from './AnalysisDrawerTimeline'
import { MarketAnalysisTimeline } from './MarketAnalysisTimeline'
import { useMarketAnalysisTimeline } from './useMarketAnalysisTimeline'
import { derivativesText } from '@capabilities/derivatives/ui'

/**
 * 时间轴上的日报行，在真组件里长什么样（用户 2026-12-04 真机截图：只有「🐷 亥猪 · 日报 20:02:38」
 * 和一颗「已发布」，没有内容）。这条用例钉的是**读者能看见的三件事**：
 *
 * 1. 身份行下面有那一期的导读（`document.lede.text` 原样，不写占位句）；
 * 2. 整行是可点的按钮，可访问名说清「打开哪一期」；
 * 3. 点它进**那一期日报**，不落到分析详情。
 */
const text = {
  ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline,
  failureReasons: derivativesText['zh-CN'].failureReasons,
  triggerStatus: { ...productText['zh-CN'].pages.intelligence.portal.analysisTimeline.triggerStatus, reasons: derivativesText['zh-CN'].triggerStatus.reasons }
}
const asOf = '2026-12-04T12:02:38.000Z'
let root: Root | undefined

async function flushReads(): Promise<void> {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
}

function BriefingHall({ onOpenDailyBriefing, onSelect }: {
  onOpenDailyBriefing: (edition: Readonly<{ editionDate: string; periodId: string }>) => void
  onSelect: (entry: unknown) => void
}): React.ReactElement {
  const timeline = useMarketAnalysisTimeline({ text, onSelect: onSelect as never })
  return createElement(MarketAnalysisTimeline, { text, timeline, onOpenDailyBriefing })
}

function stubTimeline(payload: Record<string, unknown>): void {
  vi.stubGlobal('platform', {
    products: {
      invoke: vi.fn(async (_product: string, method: string) => {
        if (method === 'marketAnalysis.listTimeline') return { schemaVersion: 1, nextCursor: null, items: [], ...payload }
        if (method === 'marketAnalysis.getLatestAttempt') return null
        return { itemId: 'item-1', queued: true }
      })
    }
  })
}

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('日报行在组件里', () => {
  it('shows the lede and opens that very edition from the whole row', async () => {
    const lede = 'OpenAI 营收未达预期，引发全球科技股抛售；在没有被动买盘的情况下，反弹能延续多久，是今天最需要回答的问题。'
    stubTimeline({
      briefings: [{
        id: 'briefing:2026-12-01:default', kind: 'briefing', status: 'published', occurredAt: '2026-11-30T16:05:00.000Z',
        eventGroupId: null, analysisRunId: null, summaryRef: null, safeTitle: 'default', safeExcerpt: lede,
        version: 1, runKey: 'briefing:2026-12-01:default', category: 'dailyBriefing',
        briefingRef: { editionDate: '2026-12-01', periodId: 'default' }, failureCode: null
      }]
    })
    const opened: unknown[] = []
    const selected: unknown[] = []
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root?.render(createElement(ShellTimeZoneProvider, {
      timeZone: 'Asia/Shanghai',
      children: createElement(BriefingHall, { onOpenDailyBriefing: (edition) => opened.push(edition), onSelect: (entry) => selected.push(entry) })
    })))
    await flushReads()

    // 1. 导读在同一行里（不是只有身份与时刻）。
    expect(container.textContent).toContain(lede)
    // 2. 整行就是那一个按钮，可访问名说清打开哪一期（读屏不能只念「日报」）。
    const row = [...container.querySelectorAll('button')].find(button => (button.textContent ?? '').includes(lede))
    expect(row).toBeDefined()
    expect(row?.getAttribute('aria-label')).toContain('日报')
    expect(row?.getAttribute('aria-label')).toMatch(/\d{4}-\d{2}-\d{2}/)
    // 3. 点下去进的是那一期日报。
    await act(async () => row?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(opened).toEqual([{ editionDate: '2026-12-01', periodId: 'default' }])
    // 点这一行**不会**落到分析详情（`onSelect` 只有挂载时清选中的一次 undefined）。
    expect(selected.filter(Boolean)).toEqual([])
  })

  it('forwards the row click through the embedded timeline block, so the dashboard row is not a dead click', async () => {
    stubTimeline({
      briefings: [{
        id: 'briefing:2026-12-01:default', kind: 'briefing', status: 'published', occurredAt: '2026-11-30T16:05:00.000Z',
        eventGroupId: null, analysisRunId: null, summaryRef: null, safeTitle: 'default', safeExcerpt: '那一期的导读。',
        version: 1, runKey: 'briefing:2026-12-01:default', category: 'dailyBriefing',
        briefingRef: { editionDate: '2026-12-01', periodId: 'default' }, failureCode: null
      }]
    })
    const opened: unknown[] = []
    function Embedded(): React.ReactElement {
      const timeline = useMarketAnalysisTimeline({ text, onSelect: () => undefined })
      return createElement(AnalysisDrawerTimeline, {
        timeline, timelineText: text, onOpenDetail: () => undefined,
        onOpenDailyBriefing: (edition) => opened.push(edition),
        onOpenSettings: () => undefined, onOpenFailures: () => undefined,
        text: { refreshAnalysis: text.refreshAnalysis, failureList: 'failureList', settings: text.settings, runTarget: text.runTarget }
      })
    }
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root?.render(createElement(ShellTimeZoneProvider, { timeZone: 'Asia/Shanghai', children: createElement(Embedded) })))
    await flushReads()
    const row = [...container.querySelectorAll('button')].find(button => (button.textContent ?? '').includes('那一期的导读'))
    await act(async () => row?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    // 这一跳以前漏了：布局把回调交给了这块，这块却没往下传，殿上点日报行是**死点**。
    expect(opened).toEqual([{ editionDate: '2026-12-01', periodId: 'default' }])
  })

  it('draws the failure sentence and no lede on a failed edition, and never says "no briefing"', async () => {
    stubTimeline({
      briefings: [{
        id: 'briefing:2026-12-04:default', kind: 'briefing', status: 'failed', occurredAt: asOf,
        eventGroupId: null, analysisRunId: null, summaryRef: null, safeTitle: 'default', safeExcerpt: null,
        version: 1, runKey: 'briefing:2026-12-04:default', category: 'dailyBriefing',
        briefingRef: { editionDate: '2026-12-04', periodId: 'default' }, failureCode: 'model-not-ready'
      }]
    })
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root?.render(createElement(ShellTimeZoneProvider, {
      timeZone: 'Asia/Shanghai',
      children: createElement(BriefingHall, { onOpenDailyBriefing: () => undefined, onSelect: () => undefined })
    })))
    await flushReads()

    // 失败行的句子来自日报文案表：不是裸码，也不是「今天没有日报」。
    const reason = productText['zh-CN'].pages.intelligence.portal.dashboard.dailyBriefing.aiSettings.failure['model-not-ready' as never]
    expect(reason).toBeTruthy()
    expect(container.textContent).toContain(reason as string)
    expect(container.textContent).not.toContain('model-not-ready')
    expect(container.textContent).not.toContain(text.empty)
  })
})