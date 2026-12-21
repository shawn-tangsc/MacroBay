// @vitest-environment happy-dom
import { act, createElement, useEffect, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { productText } from '../../shared/i18n/productText'
import { withPackagedReasonText } from './analysisTimelinePackagedText'
import { analysisTimelineRefreshPolicy } from './analysisTimelineRefreshPolicy'
import { useMarketAnalysisTimeline, type UseMarketAnalysisTimelineResult } from './useMarketAnalysisTimeline'
import { MarketAnalysisTimeline } from './MarketAnalysisTimeline'
import { LatestAnalysisConclusionCard } from './LatestAnalysisConclusionCard'
import { AnalysisDetailDrawer } from './AnalysisDetailDrawer'
import { detailTriggerNow } from './analysisDetailTrigger'
import { AnalysisConclusionDetail } from './AnalysisConclusionDetail'
import { selectLatestPublishedEntry } from '@capabilities/briefing/browser'
import { parseConclusionDirection } from '@capabilities/briefing/ui'

/** 旧 TimelinePanel 只是 MarketAnalysisTimeline 的薄包装；测试继续走同一个列表组件。 */
function TimelinePanel(props: {
  text: React.ComponentProps<typeof MarketAnalysisTimeline>['text']
  timeline: UseMarketAnalysisTimelineResult
  onOpenChange: (entry: Parameters<NonNullable<React.ComponentProps<typeof MarketAnalysisTimeline>['onSelect']>>[0] | undefined) => void
}): React.ReactElement {
  return createElement(MarketAnalysisTimeline, {
    text: props.text,
    timeline: props.timeline,
    onSelect: entry => { props.onOpenChange(entry); void props.timeline.select(entry) }
  })
}

const asOf = '2026-09-28T00:00:00.000Z'
const portal = productText['zh-CN'].pages.intelligence.portal
const timelineText = withPackagedReasonText(portal.analysisTimeline, 'zh-CN')
const workspaceText = portal.analysisWorkspace
/** 详情/卡片要的是两块文案的并集：时间轴那块说「详情」，工作区那块说「结论」。 */
const detailText = { ...timelineText, ...workspaceText }
const completeConclusion = `${'宏观数据已发布，资本流向与价格反应需要结合后续证据判断。'.repeat(12)}结论仍需观察。`
let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const entry = (overrides: Record<string, unknown> = {}) => ({
  id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis', status: 'published',
  occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: completeConclusion, version: 1, ...overrides
})

const summary = () => ({
  id: 'mi-as-1', schemaVersion: 1, analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1, eventAssessment: completeConclusion,
  knownFacts: [{ factId: 'fact-1', statement: '恐惧贪婪指数处于高位。', evidenceRefIds: ['ev-1'] }],
  transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [], scenarios: [],
  nextCatalysts: [], dataCaveats: ['资金费率不可比'], evidenceRefs: ['ev-1'], createdAt: asOf
})

function stubPlatform(entries: readonly unknown[], summaryValue: unknown = summary(), settings?: { enabled: boolean }) {
  const invoke = vi.fn(async (_product: string, method: string) => {
    if (method === 'marketAnalysis.getSettings') {
      return settings
        ? { enabled: settings.enabled, updatedAt: asOf }
        : []
    }
    if (method === 'marketAnalysis.listTimeline') return { schemaVersion: 1, items: entries, nextCursor: null }
    if (method === 'marketAnalysis.getLatestAttempt') return { id: 'mi-ar-1', status: 'succeeded', failureCode: null, queuedAt: asOf, evidenceCount: 2 }
    if (method === 'marketAnalysis.getAnalysisRun') return {
      id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded', failureCode: null,
      queuedAt: asOf, startedAt: asOf, completedAt: asOf, asOf, dataCutoff: asOf, evidenceCount: 2, change: null
    }
    if (method === 'marketAnalysis.getSummary') return summaryValue
    return []
  })
  vi.stubGlobal('platform', { products: { invoke } })
  return invoke
}

/**
 * One React root per test. The workspace hook and the rendered surface share it
 * so effects, async detail reads and synthetic events behave as in the app.
 */
async function mountSurface(
  entries: readonly unknown[],
  surface: (timeline: UseMarketAnalysisTimelineResult) => React.ReactElement,
  options: Readonly<{ onSelect?: (binding: unknown) => void; summaryValue?: unknown; timeZone?: string; analysisSettings?: { enabled: boolean } }> = {}
): Promise<{ container: HTMLElement; invoke: ReturnType<typeof stubPlatform> }> {
  const invoke = stubPlatform(entries, options.summaryValue ?? summary(), options.analysisSettings)
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  function Host(): React.ReactElement {
    const timeline = useMarketAnalysisTimeline({ text: timelineText, onSelect: options.onSelect as never })
    return <ShellTimeZoneProvider timeZone={options.timeZone ?? 'UTC'}>{surface(timeline)}</ShellTimeZoneProvider>
  }
  await act(async () => root?.render(createElement(Host)))
  await act(async () => {})
  return { container, invoke }
}

const clickEntry = async (container: HTMLElement) => {
  await act(async () => { container.querySelector<HTMLButtonElement>('.mi-analysis-timeline__entry')?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

/**
 * Mounts the workspace hook with the same "read the newest node" effect the conclusion card runs,
 * and a summary read that fails `failures` times before it answers.
 */
async function mountDetailProbe(options: Readonly<{ failures: number }>): Promise<{ reads: () => number; holder: { current: UseMarketAnalysisTimelineResult } }> {
  vi.useFakeTimers()
  let summaryReads = 0
  const invoke = vi.fn(async (_product: string, method: string) => {
    if (method === 'marketAnalysis.listTimeline') return { schemaVersion: 1, items: [entry()], nextCursor: null }
    if (method === 'marketAnalysis.getLatestAttempt') return null
    if (method === 'marketAnalysis.getAnalysisRun') return {
      id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded', failureCode: null,
      queuedAt: asOf, startedAt: asOf, completedAt: asOf, asOf, dataCutoff: asOf, evidenceCount: 1, change: null
    }
    if (method === 'marketAnalysis.getSummary') {
      summaryReads += 1
      if (summaryReads <= options.failures) throw new Error('analysis-summary-not-found')
      return summary()
    }
    return []
  })
  vi.stubGlobal('platform', { products: { invoke } })
  const holder = { current: undefined as unknown as UseMarketAnalysisTimelineResult }
  function Probe(): null {
    const timeline = useMarketAnalysisTimeline({ text: timelineText })
    holder.current = timeline
    const latest = selectLatestPublishedEntry(timeline.state.entries)
    useEffect(() => { if (latest) timeline.ensureDetail(latest) }, [latest?.id])
    return null
  }
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root?.render(createElement(Probe)))
  await act(async () => {})
  await act(async () => {})
  return { reads: () => summaryReads, holder }
}

describe('analysis conclusion direction markers', () => {
  it('reads the controlled direction vocabulary and strips the marker from the body', () => {
    expect(parseConclusionDirection('方向：偏多：ETF 连续流入，资金面转强。')).toEqual({ direction: 'bullish', body: 'ETF 连续流入，资金面转强。' })
    expect(parseConclusionDirection('方向：偏空：资金费率转负。')).toEqual({ direction: 'bearish', body: '资金费率转负。' })
    expect(parseConclusionDirection('方向：震荡：区间未破。')).toEqual({ direction: 'range', body: '区间未破。' })
    expect(parseConclusionDirection('方向：暂不判断：缺少 consensus。')).toEqual({ direction: 'undecided', body: '缺少 consensus。' })
    expect(parseConclusionDirection('方向：信号冲突：ETF 流入但 funding 转负。')).toEqual({ direction: 'mixed', body: 'ETF 流入但 funding 转负。' })
  })

  it('never guesses a direction for an unmarked conclusion', () => {
    const legacy = '截至2026-10-06T05:23Z，宏观日历显示：美国9月非农实际+29K，但可能偏多。'
    expect(parseConclusionDirection(legacy)).toEqual({ body: legacy })
    expect(parseConclusionDirection('方向：看心情：数据不足。')).toEqual({ body: '方向：看心情：数据不足。' })
  })

  it('colors a marked conclusion and leaves an unmarked one neutral', async () => {
    const detailFor = (assessment: string) => ({
      run: { id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded', failureCode: null, queuedAt: asOf, startedAt: asOf, completedAt: asOf, asOf, dataCutoff: asOf, evidenceCount: 2, change: null },
      summary: { ...summary(), eventAssessment: assessment },
      predictions: []
    })
    const marked = await mountSurface([entry()], () => createElement(AnalysisConclusionDetail, { detail: detailFor('方向：偏多：ETF 连续流入，资金面转强。') as never, text: detailText }))
    // 2026-11-27：徽标从标题行的大药丸改成结论句子旁的小注记，位置在正文段里。
    const chip = marked.container.querySelector('.mi-analysis-conclusion__direction-inline')
    expect(chip?.textContent).toBe('偏多')
    expect(marked.container.querySelector('.mi-analysis-conclusion__body')?.textContent).toContain('ETF 连续流入，资金面转强。')
    const section = marked.container.querySelector('.mi-analysis-timeline__conclusion') as HTMLElement
    expect(section.getAttribute('data-direction')).toBe('bullish')
    expect(section.style.getPropertyValue('--mi-conclusion-direction')).toBe('var(--mi-conclusion-positive)')

    const unmarked = await mountSurface([entry()], () => createElement(AnalysisConclusionDetail, { detail: detailFor(summary().eventAssessment) as never, text: detailText }))
    expect(unmarked.container.querySelector('.mi-analysis-conclusion__direction-inline')).toBeNull()
    expect(unmarked.container.querySelector('.mi-analysis-timeline__conclusion')?.getAttribute('data-direction')).toBe('none')
  })
})

describe('market analysis conclusion surfaces', () => {
  it('selects the newest published analysis node and skips newer non-analysis nodes', () => {
    const latest = selectLatestPublishedEntry([
      entry({ id: 'mi-tl-new', kind: 'event', status: 'published' }),
      entry({ id: 'mi-tl-stale', status: 'stale' }),
      entry({ id: 'mi-tl-published' }),
      entry({ id: 'mi-tl-old' })
    ])
    expect(latest?.id).toBe('mi-tl-published')
    expect(selectLatestPublishedEntry([entry({ kind: 'system' })])).toBeUndefined()
  })

  it('reads the latest conclusion into the main-area card without a model run', async () => {
    const { container, invoke } = await mountSurface([entry()], timeline =>
      createElement(LatestAnalysisConclusionCard, { text: detailText, workspaceText, timeline, onOpenDetail: vi.fn() }))

    const conclusion = container.querySelector('.mi-analysis-conclusion-card__conclusion')
    // The body is split into labelled blocks, so the text is compared with collapsed
    // whitespace; the published conclusion itself must still be present in full.
    expect(conclusion?.textContent?.replace(/\s+/gu, '')).toBe(completeConclusion.replace(/\s+/gu, ''))
    expect(container.textContent).toContain(workspaceText.latestConclusion)
    expect(invoke).toHaveBeenCalledWith('market-intelligence', 'marketAnalysis.getSummary', { id: 'mi-as-1' })
  })

  it('shows the verdict from the structured conclusion, not only the operation directions', async () => {
    // Reported symptom: the card showed 操作方向建议 and no conclusion text. The card read
    // `eventAssessment`, which current runs no longer write; the verdict now lives in the
    // structured `conclusion`, the same contract the detail drawer already reads.
    const structured = {
      direction: 'bearish',
      summary: '通胀读数高于前值压低实际利率下行空间，稳定币收缩叠加 ETF 净流出，现货买盘转弱。',
      change: '无变化。',
      causalChain: '通胀高于前值 → 实际利率下行受限 → 现货需求下降。',
      conditions: ['稳定币继续收缩。'],
      macro: null,
      evidenceStrength: null,
      dataGaps: []
    }
    // Same merged text the dashboard layout hands the card, so the direction label is real here.
    const { container } = await mountSurface([entry()], timeline =>
      createElement(LatestAnalysisConclusionCard, { text: { ...timelineText, ...workspaceText }, workspaceText, timeline, onOpenDetail: vi.fn() }),
      { summaryValue: { ...summary(), eventAssessment: undefined, conclusion: structured } })

    const card = container.querySelector('.mi-analysis-conclusion-card') as HTMLElement
    expect(card.querySelector('.mi-analysis-conclusion-card__conclusion')?.textContent).toContain(structured.summary)
    expect(card.querySelector('.mi-analysis-conclusion__direction')?.textContent).toBe('偏空')
    expect(card.querySelector('.mi-analysis-conclusion-card__body')?.getAttribute('data-direction')).toBe('bearish')
  })

  it('keeps the newest conclusion on screen when the run cites more evidence than a page holds', async () => {
    // Reported symptom: 最新 AI 结论 alternated between the verdict and "最新结论详情暂不可用". The
    // newest summary cited 62 evidence rows, and the renderer refused any string list longer than
    // the 50-item timeline page, so the richest node was the one that blanked — until a smaller run
    // became the newest. The card must read the published conclusion here, not the failure copy.
    const { container } = await mountSurface([entry()], timeline =>
      createElement(LatestAnalysisConclusionCard, { text: { ...timelineText, ...workspaceText }, workspaceText, timeline, onOpenDetail: vi.fn() }),
      {
        summaryValue: {
          ...summary(),
          evidenceRefs: Array.from({ length: 62 }, (_, index) => `query:source:metric:${index}`),
          dataCaveats: Array.from({ length: 54 }, (_, index) => `限制 ${index}`)
        }
      })

    const text = container.textContent ?? ''
    expect(text).not.toContain(workspaceText.latestConclusionUnavailable)
    expect(container.querySelector('.mi-analysis-conclusion-card__conclusion')?.textContent).toContain(completeConclusion)
  })

  it('keeps the card but shows the off state while the capability is off', async () => {
    const disabled = await mountSurface([entry()], timeline =>
      createElement(LatestAnalysisConclusionCard, { text: detailText, workspaceText, timeline, onOpenDetail: vi.fn() }),
      { analysisSettings: { enabled: false } })
    const offCard = disabled.container.querySelector('.mi-analysis-conclusion-card')
    expect(offCard).not.toBeNull()
    expect(offCard?.querySelector('.mi-analysis-conclusion-card__state')).not.toBeNull()

    const enabled = await mountSurface([entry()], timeline =>
      createElement(LatestAnalysisConclusionCard, { text: detailText, workspaceText, timeline, onOpenDetail: vi.fn() }),
      { analysisSettings: { enabled: true } })
    // Off is the only state that hides it: an unread setting must not blank the card.
    expect(enabled.container.querySelector('.mi-analysis-conclusion-card')).not.toBeNull()
  })

  it('shows an explicit empty state in the card when nothing is published', async () => {
    const { container } = await mountSurface([], timeline =>
      createElement(LatestAnalysisConclusionCard, { text: detailText, workspaceText, timeline, onOpenDetail: vi.fn() }))

    expect(container.textContent).toContain(workspaceText.latestConclusionEmpty)
  })

  it('re-reads a node whose detail read failed, so the card heals without a reload', async () => {
    // Nothing re-read a node after a failed detail read, so one transient fault — the service
    // reloading its store, a summary written a moment after the run — pinned the newest conclusion
    // to "暂不可用" until a different node became the newest, which read as the card coming and going.
    const { reads, holder } = await mountDetailProbe({ failures: 1 })

    // The first failed read is still inside its retry budget, so the card stays in its loading
    // state: showing "unavailable" here is the flash this card was reported for.
    expect(holder.current.detailState['mi-tl-1']).toBe('loading')
    await act(async () => { await vi.advanceTimersByTimeAsync(analysisTimelineRefreshPolicy.detailRetryDelaysMs[0]) })
    expect(holder.current.details['mi-tl-1']).toBeDefined()
    expect(holder.current.detailState['mi-tl-1']).toBeUndefined()
    expect(reads()).toBe(2)
  })

  it('stops retrying a detail that keeps failing, and only then says it could not read', async () => {
    const { reads, holder } = await mountDetailProbe({ failures: Number.POSITIVE_INFINITY })

    const totalRetryMs = analysisTimelineRefreshPolicy.detailRetryDelaysMs.reduce((sum, delay) => sum + delay, 0)
    await act(async () => { await vi.advanceTimersByTimeAsync(totalRetryMs + 60_000) })
    expect(reads()).toBe(1 + analysisTimelineRefreshPolicy.detailRetryDelaysMs.length)
    // The failure is reported once, after the budget, never during it.
    expect(holder.current.detailState['mi-tl-1']).toBe('unavailable')
  })

  it('renders the published state through the shared status pill, not a hand-drawn span', async () => {
    const { container } = await mountSurface([entry()], timeline =>
      createElement(LatestAnalysisConclusionCard, { text: detailText, workspaceText, timeline, onOpenDetail: vi.fn() }))

    const pill = container.querySelector<HTMLElement>('.mi-analysis-conclusion-card header .status-pill')
    expect(pill).not.toBeNull()
    expect(pill?.textContent).toBe(timelineText.status.published)
    // `published` 是「在正常工作」，档位是 ok；词与档位都来自那一张表。
    expect(pill?.className).toContain('status-pill--ok')
    expect(container.querySelector('.mi-analysis-conclusion-card header em')).toBeNull()
  })

  it('renders a failed detail read as the shared error state, and its retry re-reads that one node', async () => {
    // Before this, a failed detail read was one bare sentence with no icon, no live region and no
    // way out: the automatic retries stop, and the reader was left with a dead end. The surface is
    // now the platform's error state; only the reason slot keeps this product's sentence.
    const ensureDetail = vi.fn()
    const notFound = entry()
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    const timeline = {
      details: {},
      detailState: { [notFound.id]: 'unavailable' as const },
      ensureDetail
    } as unknown as UseMarketAnalysisTimelineResult
    await act(async () => root?.render(
      <ShellTimeZoneProvider timeZone="UTC">
        <AnalysisDetailDrawer text={detailText} workspaceText={workspaceText} timeline={timeline} openEntry={notFound as never} onOpenChange={vi.fn()} />
      </ShellTimeZoneProvider>))

    // The entry's publish state is the shared pill here too: one word, one shape, four surfaces.
    expect(container.querySelector('.mi-analysis-drawer__meta .status-pill')?.className).toContain('status-pill--ok')
    const surface = container.querySelector<HTMLElement>('[data-state="error"]')
    expect(surface).not.toBeNull()
    expect(surface?.querySelector('[data-reason-source]')?.getAttribute('data-reason-source')).toBe('product')
    expect(surface?.textContent).toContain(workspaceText.detailUnavailable)
    expect(surface?.textContent).not.toContain('{')

    // The mount's own priming read is not what this asserts: clear it, then make the retry the only call.
    ensureDetail.mockClear()
    await act(async () => {
      surface?.querySelector<HTMLButtonElement>('.state-view__action')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(ensureDetail).toHaveBeenCalledTimes(1)
    expect(ensureDetail).toHaveBeenCalledWith(notFound)
  })

  it('never stays in the loading state when the service never answers', async () => {
    // The reported symptom: the timeline stuck on "loading" forever. A read that
    // never settles must become a visible failure, not a permanent spinner.
    vi.useFakeTimers()
    const invoke = vi.fn((_product: string, method: string) => method === 'marketAnalysis.listTimeline'
      ? new Promise(() => {})
      : Promise.resolve(null))
    vi.stubGlobal('platform', { products: { invoke } })
    const holder = { current: undefined as unknown as UseMarketAnalysisTimelineResult }
    function Probe(): null {
      holder.current = useMarketAnalysisTimeline({ text: timelineText })
      return null
    }
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root?.render(createElement(Probe)))
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(holder.current.state.loading).toBe(false)
    expect(holder.current.state.failed).toBe(true)
    vi.useRealTimers()
  })

  it('populates the timeline from the mount read, without waiting for a manual refresh', async () => {
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.listTimeline') return { schemaVersion: 1, nextCursor: null, items: [entry()] }
      if (method === 'marketAnalysis.getLatestAttempt') return null
      return []
    })
    vi.stubGlobal('platform', { products: { invoke } })
    const holder = { current: undefined as unknown as UseMarketAnalysisTimelineResult }
    function Probe(): null {
      holder.current = useMarketAnalysisTimeline({ text: timelineText })
      return null
    }
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root?.render(createElement(Probe)))
    await act(async () => {})
    expect(holder.current.state.entries).toHaveLength(1)
    expect(holder.current.state.loading).toBe(false)
    expect(holder.current.state.failed).toBeUndefined()
  })

  it('still populates after the development double mount discards the first read', async () => {
    // StrictMode mounts, unmounts and mounts again: the cleanup invalidates the
    // first read, so the second mount must run its own read instead of joining the
    // invalidated one - otherwise the list stays empty until the user refreshes.
    let releaseFirst: (() => void) | undefined
    let reads = 0
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.listTimeline') {
        reads += 1
        // The first mount's read is still in flight when the cleanup runs.
        if (reads === 1) await new Promise<void>(resolve => { releaseFirst = resolve })
        return { schemaVersion: 1, nextCursor: null, items: [entry()] }
      }
      if (method === 'marketAnalysis.getLatestAttempt') return null
      return []
    })
    vi.stubGlobal('platform', { products: { invoke } })
    const holder = { current: undefined as unknown as UseMarketAnalysisTimelineResult }
    function Probe(): null {
      holder.current = useMarketAnalysisTimeline({ text: timelineText })
      return null
    }
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root?.render(createElement(Probe, { key: 'first' })))
    // Unmount while the first read is still pending, exactly like StrictMode does.
    await act(async () => root?.render(createElement('div', { key: 'between' })))
    await act(async () => root?.render(createElement(Probe, { key: 'second' })))
    await act(async () => { releaseFirst?.() })
    await act(async () => {})
    expect(reads).toBeGreaterThanOrEqual(2)
    expect(holder.current.state.entries).toHaveLength(1)
    expect(holder.current.state.loading).toBe(false)
  })

  it('retries an empty first page instead of requiring a manual refresh', async () => {
    // The read can succeed while returning nothing (the producing side is still
    // settling), so an empty first page must retry too - not only a failed one.
    vi.useFakeTimers()
    let reads = 0
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.listTimeline') {
        reads += 1
        return { schemaVersion: 1, nextCursor: null, items: reads === 1 ? [] : [entry()] }
      }
      if (method === 'marketAnalysis.getLatestAttempt') return null
      return []
    })
    vi.stubGlobal('platform', { products: { invoke } })
    const holder = { current: undefined as unknown as UseMarketAnalysisTimelineResult }
    function Probe(): null {
      holder.current = useMarketAnalysisTimeline({ text: timelineText })
      return null
    }
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root?.render(createElement(Probe)))
    await act(async () => { await vi.advanceTimersByTimeAsync(analysisTimelineRefreshPolicy.initialRetryDelayMs + 50) })
    await act(async () => {})
    expect(reads).toBeGreaterThan(1)
    expect(holder.current.state.entries).toHaveLength(1)
    vi.useRealTimers()
  })

  it('keeps retrying while the product still reports queued work', async () => {
    // A longer startup than the retry window must not end in a permanent empty
    // list: work in flight is the signal that rows are about to appear.
    vi.useFakeTimers()
    let reads = 0
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.listTimeline') {
        reads += 1
        return { schemaVersion: 1, nextCursor: null, items: reads >= 3 ? [entry()] : [] }
      }
      if (method === 'marketAnalysis.getLatestAttempt') {
        return { id: 'run-1', status: 'running', failureCode: null, queuedAt: asOf, evidenceCount: 1 }
      }
      return []
    })
    vi.stubGlobal('platform', { products: { invoke } })
    const holder = { current: undefined as unknown as UseMarketAnalysisTimelineResult }
    function Probe(): null {
      holder.current = useMarketAnalysisTimeline({ text: timelineText })
      return null
    }
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root?.render(createElement(Probe)))
    await act(async () => { await vi.advanceTimersByTimeAsync(analysisTimelineRefreshPolicy.initialRetryDelayMs * 4) })
    await act(async () => {})
    expect(holder.current.state.entries).toHaveLength(1)
    vi.useRealTimers()
  })

  it('retries a failed first read instead of requiring a manual refresh', async () => {
    // Reported symptom: the list stayed empty on entry and only appeared after
    // clicking refresh, i.e. the mount read failed once and nothing retried it.
    vi.useFakeTimers()
    let reads = 0
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.listTimeline') {
        reads += 1
        if (reads === 1) throw new Error('product not ready yet')
        return { schemaVersion: 1, nextCursor: null, items: [entry()] }
      }
      if (method === 'marketAnalysis.getLatestAttempt') return null
      return []
    })
    vi.stubGlobal('platform', { products: { invoke } })
    const holder = { current: undefined as unknown as UseMarketAnalysisTimelineResult }
    function Probe(): null {
      holder.current = useMarketAnalysisTimeline({ text: timelineText })
      return null
    }
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root?.render(createElement(Probe)))
    await act(async () => { await vi.advanceTimersByTimeAsync(analysisTimelineRefreshPolicy.initialRetryDelayMs + 50) })
    await act(async () => {})
    expect(reads).toBeGreaterThan(1)
    expect(holder.current.state.entries).toHaveLength(1)
    vi.useRealTimers()
  })

  it('does not churn the loading state when the first page is already in flight', async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>(resolve => { release = resolve })
    let reads = 0
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.listTimeline') {
        reads += 1
        await gate
        return { schemaVersion: 1, nextCursor: null, items: [entry()] }
      }
      if (method === 'marketAnalysis.getLatestAttempt') return null
      return []
    })
    vi.stubGlobal('platform', { products: { invoke } })
    const holder = { current: undefined as unknown as UseMarketAnalysisTimelineResult }
    function Probe(): null {
      holder.current = useMarketAnalysisTimeline({ text: timelineText })
      return null
    }
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root?.render(createElement(Probe)))
    // A second trigger while the first page is still in flight must not start a
    // second read: that is what made the loading copy flash.
    await act(async () => { void holder.current.load(); void holder.current.load() })
    expect(reads).toBe(1)
    release?.()
    await act(async () => {})
    expect(holder.current.state.loading).toBe(false)
  })

  it('opens the inline detail layer with its own scrim and the selected node conclusion in full', async () => {
    const { container } = await mountSurface([entry()], timeline =>
      createElement(AnalysisDetailDrawer, { text: detailText, workspaceText, timeline, openEntry: entry() as never, onOpenChange: vi.fn() }))

    const drawer = container.querySelector('.mi-analysis-drawer')
    expect(drawer?.getAttribute('role')).toBe('complementary')
    // 容器内模态：不写 `aria-modal`（外壳导航那一圈仍可点），也不是平台那只 `dialog` 抽屉。
    expect(drawer?.hasAttribute('aria-modal')).toBe(false)
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    // 它**自己**的遮罩。别改回查 `.ant-drawer-mask` / `.ant-modal-mask` / `[data-backdrop]`：这层不是
    // 平台抽屉画的，那几个选择器在这里恒为空——查它们只会得到一条永远绿的假守卫（这条用例以前就是）。
    expect(container.querySelector('[data-mi-side-drawer-scrim]')).not.toBeNull()
    const conclusion = container.querySelector('.mi-analysis-conclusion__body')
    // The body is split into labelled blocks, so the text is compared with collapsed
    // whitespace; the published conclusion itself must still be present in full.
    expect(conclusion?.textContent?.replace(/\s+/gu, '')).toBe(completeConclusion.replace(/\s+/gu, ''))
    expect(container.textContent).toContain('恐惧贪婪指数处于高位。')
    expect(container.querySelector('.mi-analysis-timeline__audit')?.hasAttribute('open')).toBe(false)
  })

  it('shows a conclusion published before the fix with names and approximate magnitudes', async () => {
    // Quoted from a real published conclusion: the model copied the machine identifiers and raw
    // integers it was handed, so both surfaces have to name and scale them at display time.
    const legacy = '方向：偏空：本次变化：稳定币current-usd由257,970,817,433.68085降至257,938,932,953.4702；'
      + 'change-1d-usd由-406,814,368.04333496变为-439,273,208.6280823；其余输入字段无新变化。'
      + '数据缺口：缺少 cross-asset 价格反应，且缺乏 consensus 无法判断预期差方向。'
    const legacySummary = { ...summary(), eventAssessment: legacy }
    // The workspace layout merges both registries before handing text to the detail surfaces.
    // The card shows the verdict sentence and nothing else: the labelled parts belong to the drawer,
    // so this is a current-shaped conclusion with its verdict first.
    const current = '方向：偏空：稳定币current-usd由257,970,817,433.68085降至257,938,932,953.4702，'
      + 'change-1d-usd由-406,814,368.04333496变为-439,273,208.6280823，资金面转弱。'
      + '本次变化：同上。数据缺口：缺少 cross-asset 价格反应，且缺乏 consensus 无法判断预期差方向。'
    const card = await mountSurface([entry()], timeline =>
      createElement(LatestAnalysisConclusionCard, { text: detailText, workspaceText, timeline, onOpenDetail: vi.fn() }),
    { summaryValue: { ...summary(), eventAssessment: current } })
    const cardConclusion = card.container.querySelector('.mi-analysis-conclusion-card__conclusion')

    expect(cardConclusion?.textContent).toContain('稳定币当前值由2579.71 亿降至2579.39 亿')
    expect(cardConclusion?.textContent).toContain('1 日变化由-4.07 亿变为-4.39 亿')
    expect(cardConclusion?.textContent).not.toMatch(/current-usd|change-1d-usd|cross-asset|consensus|257,970,817,433|04333496/)
    // Verdict only on the card: no labelled block reaches it.
    expect(card.container.querySelector('.mi-analysis-conclusion__block')).toBeNull()
    expect(cardConclusion?.textContent).not.toContain('缺少 跨资产 价格反应')

    const drawer = await mountSurface([entry()], timeline =>
      createElement(AnalysisDetailDrawer, { text: detailText, workspaceText, timeline, openEntry: entry() as never, onOpenChange: vi.fn() }),
    { summaryValue: legacySummary })
    const detail = drawer.container.querySelector('.mi-analysis-conclusion__body')
    expect(detail?.textContent).not.toMatch(/current-usd|change-1d-usd|cross-asset|consensus|257,970,817,433/)
    // 带标签的部分没有缩短成预览，只是从正文搬进了折叠块：本次变化在「本次变化」块里、
    // 数据缺口在「数据缺口」块里，两处都仍然按可读名与量纲显示（2026-11-27 折叠改造）。
    const changeGroup = drawer.container.querySelector('[data-analysis-group="change"]')
    expect(changeGroup).not.toBeNull()
    expect(changeGroup?.textContent).toContain('稳定币当前值由2579.71 亿降至2579.39 亿')
    expect(changeGroup?.textContent).not.toMatch(/current-usd|257,970,817,433/)
    const gapsGroup = drawer.container.querySelector('[data-analysis-group="data-gaps"]')
    expect(gapsGroup).not.toBeNull()
    expect(gapsGroup?.textContent).not.toMatch(/cross-asset|consensus/)
    // 结论正文里只剩那句判断：带标签的块不再出现在正文里。
    expect(detail?.textContent).not.toContain('缺少 跨资产 价格反应')
  })

  it('shows a published analysis in the reader time zone instead of raw UTC', async () => {
    // 真机症状：`2026-09-28 00:00 UTC`（其实是本地 08:00）被当成当地时间读。
    const { container } = await mountSurface([entry()], timeline =>
      createElement(LatestAnalysisConclusionCard, { text: { ...timelineText, ...workspaceText }, workspaceText, timeline, onOpenDetail: vi.fn() }),
    { timeZone: 'Asia/Shanghai' })
    const time = container.querySelector('.mi-analysis-conclusion-card time')

    expect(time?.textContent).toBe('2026-09-28 08:00:00 GMT+8')
    expect(container.textContent).not.toContain('UTC')
  })

  it('names the timeline entry the same way as the card beside it', async () => {
    const legacy = '本次变化：change-1d-usd由-406,814,368.04333496变为-439,273,208.6280823。'
    const { container } = await mountSurface([entry({ safeExcerpt: legacy })], timeline =>
      createElement(TimelinePanel, { text: timelineText, timeline, onOpenChange: vi.fn() }))
    // New row contract: a row carries the conclusion only, and this legacy excerpt has none — its
    // labelled parts (with their readable names) are rendered by the drawer, which the cases above
    // cover. So the row is silent here rather than echoing machine encodings.
    expect(container.querySelector('.mi-analysis-timeline__conclusion-line')?.textContent ?? '').toBe('')
    expect(container.textContent).not.toMatch(/change-1d-usd|406,814,368/)
  })

  it('names a Chinese conclusion in Chinese even when the surrounding UI is English', async () => {
    const legacy = '方向：偏空：稳定币current-usd由257,970,817,433.68085降至257,938,932,953.4702，资金面转弱。'
    const legacySummary = { ...summary(), eventAssessment: legacy }
    const english = productText['en-US'].pages.intelligence.portal
    const englishDetailText = { ...english.analysisTimeline, ...english.analysisWorkspace }

    const card = await mountSurface([entry()], timeline =>
      createElement(LatestAnalysisConclusionCard, { text: englishDetailText, workspaceText: english.analysisWorkspace, timeline, onOpenDetail: vi.fn() }),
    { summaryValue: legacySummary })
    const conclusion = card.container.querySelector('.mi-analysis-conclusion-card__conclusion')

    // The prose is Chinese, so its identifiers are named in Chinese; only the chrome is English.
    expect(conclusion?.textContent).toContain('稳定币当前值由2579.71 亿降至2579.39 亿')
    expect(conclusion?.textContent).not.toContain('Current')
  })

  it('dismisses the drawer with Escape and with the close control', async () => {
    const onOpenChange = vi.fn()
    const { container } = await mountSurface([entry()], timeline =>
      createElement(AnalysisDetailDrawer, { text: detailText, workspaceText, timeline, openEntry: entry() as never, onOpenChange }))

    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(onOpenChange).toHaveBeenCalledWith(undefined)
    await act(async () => container.querySelector<HTMLButtonElement>('.mi-analysis-drawer__header button')?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(onOpenChange).toHaveBeenCalledTimes(2)
  })

  it('reports a selected timeline node to the dashboard without dropping the chat binding', async () => {
    const onSelect = vi.fn()
    const reported: string[] = []
    const { container } = await mountSurface([entry()], timeline =>
      createElement(TimelinePanel, { text: timelineText, timeline, onOpenChange: selected => reported.push(selected?.id ?? 'none') }), { onSelect })

    await clickEntry(container)
    expect(reported).toEqual(['mi-tl-1'])
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', summaryId: 'mi-as-1' }))
  })

  it('renders the selected node conclusion in full inside the drawer', async () => {
    function Surface({ timeline }: { timeline: UseMarketAnalysisTimelineResult }): React.ReactElement {
      const [openEntry, setOpenEntry] = useState<ReturnType<typeof entry>>()
      return createElement('div', {},
        createElement(TimelinePanel, { text: timelineText, timeline, onOpenChange: selected => setOpenEntry(selected as never) }),
        createElement(AnalysisDetailDrawer, { text: detailText, workspaceText, timeline, openEntry: openEntry as never, onOpenChange: selected => setOpenEntry(selected as never) })
      )
    }
    const { container } = await mountSurface([entry()], timeline => createElement(Surface, { timeline }))

    await clickEntry(container)
    const conclusion = container.querySelector('.mi-analysis-conclusion__body')
    // The body is split into labelled blocks, so the text is compared with collapsed
    // whitespace; the published conclusion itself must still be present in full.
    expect(conclusion?.textContent?.replace(/\s+/gu, '')).toBe(completeConclusion.replace(/\s+/gu, ''))
    // Dismissing is presentation-only: the list keeps the node selected.
    await act(async () => container.querySelector<HTMLButtonElement>('.mi-analysis-drawer__header button')?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(container.querySelector('.mi-analysis-drawer')).toBeNull()
    expect(container.querySelector('.mi-analysis-timeline__entry')?.className).toContain('is-selected')
  })
})

/**
 * 关掉详情后焦点回到**打开它的那颗元素**（键盘读者不该被丢回 body 从头走一遍）。
 *
 * 这一层有两个入口，两条都钉：时间线那一行、结论卡那颗按钮。下面这个 Surface 与布局里一样把两张
 * 入口和详情放在同一屏，共用一个 `openEntry`。
 *
 * happy-dom 的 `.click()` 不移动焦点，真实浏览器 `mousedown` 会——所以先 `.focus()` 再点，
 * 复现的就是真机那一刻的 `document.activeElement`。
 */
describe('关掉详情后焦点回触发处', () => {
  function Surface({ timeline }: { timeline: UseMarketAnalysisTimelineResult }): React.ReactElement {
    const [openEntry, setOpenEntry] = useState<ReturnType<typeof entry>>()
    // 与布局里同一处抓：点开的那一刻的元素，渲染时经 `returnFocusTo` 交给抽屉。
    const trigger = useRef<HTMLElement | null>(null)
    const openFrom = (selected: ReturnType<typeof entry> | undefined) => {
      if (selected) trigger.current = detailTriggerNow()
      setOpenEntry(selected)
    }
    return createElement('div', {},
      createElement(LatestAnalysisConclusionCard, { text: detailText, workspaceText, timeline, onOpenDetail: selected => openFrom(selected as never) }),
      createElement(TimelinePanel, { text: timelineText, timeline, onOpenChange: selected => openFrom(selected as never) }),
      createElement(AnalysisDetailDrawer, { text: detailText, workspaceText, timeline, openEntry: openEntry as never, returnFocusTo: trigger.current, onOpenChange: selected => openFrom(selected as never) })
    )
  }
  const closeDrawer = async (container: HTMLElement) => {
    await act(async () => container.querySelector<HTMLButtonElement>('.mi-analysis-drawer__header button')?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  }

  it('从时间线那一行打开：关掉后焦点回那一行', async () => {
    const { container } = await mountSurface([entry()], timeline => createElement(Surface, { timeline }))
    const row = container.querySelector<HTMLButtonElement>('.mi-analysis-timeline__entry')!
    row.focus()
    expect(document.activeElement).toBe(row)
    await clickEntry(container)
    const panel = container.querySelector('.mi-analysis-drawer')
    expect(panel).not.toBeNull()
    // 顺带钉住「有遮罩」这个事实：组件注释里那句「不画遮罩」不再成立，下一个人不该照它回退。
    expect(container.querySelector('[data-mi-side-drawer-scrim]')).not.toBeNull()
    // 触发处落在 `inert` 的容器里，浏览器会把焦点收走；happy-dom 不做这一步，这里显式模拟。
    // 没有焦点回收时，关掉后 `activeElement` 就停在 body——那正是这条要拦的。
    ;(document.activeElement as HTMLElement | null)?.blur()
    expect(document.activeElement).toBe(document.body)
    await closeDrawer(container)
    expect(container.querySelector('.mi-analysis-drawer')).toBeNull()
    expect(document.activeElement).toBe(row)
  })

  it('从结论卡那一颗打开：关掉后焦点回那一颗', async () => {
    const { container } = await mountSurface([entry()], timeline => createElement(Surface, { timeline }))
    const trigger = container.querySelector<HTMLElement>('.mi-analysis-conclusion-card [role="button"]')!
    expect(trigger).not.toBeNull()
    trigger.focus()
    await act(async () => { trigger.click() })
    // 卡片正文点了先读这一条的详情，读到才开抽屉：两三个 tick 内它会自己开。
    for (let tick = 0; tick < 5 && container.querySelector('.mi-analysis-drawer') === null; tick += 1) {
      await act(async () => { await Promise.resolve() })
    }
    expect(container.querySelector('.mi-analysis-drawer')).not.toBeNull()
    // 同上：结论卡在容器里，抽屉一开它就是 `inert`，浏览器会先把焦点收走。
    ;(document.activeElement as HTMLElement | null)?.blur()
    expect(document.activeElement).toBe(document.body)
    await closeDrawer(container)
    expect(container.querySelector('.mi-analysis-drawer')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })
})

/**
 * 「这个组还给不给市场分析的重跑入口」（用户 2026-11-18 定）：三处入口都按**组类别**决定
 * 出现不出现。消息面组的分析结果落在新闻抽屉，主区这一屏不会因为重跑而改变；市场分析组照旧。
 *
 * 这里钉的是其中两处（页头在时间轴的用例里、卡片在卡片用例里）：
 * - 结论详情的「重新生成」：sentiment 不渲染、macro 渲染且文案不变（4c / 4d）。
 */
describe('re-run entry points no longer depend on the group category', () => {
  const regenerate = (container: HTMLElement): Element | undefined =>
    Array.from(container.querySelectorAll('button')).find((button) => button.textContent === detailText.regenerateConclusion)

  it('sentiment 组：详情里也有「重新生成」，结论本身照旧显示', async () => {
    // 2026-11-20：手动入口已永远走市场线，不再按组类别藏这个动作。
    const sentiment = entry({ groupType: 'sentiment' })
    const { container } = await mountSurface([sentiment], timeline =>
      createElement(AnalysisDetailDrawer, { text: detailText, workspaceText, timeline, openEntry: sentiment as never, onOpenChange: vi.fn() }))
    expect(container.querySelector('.mi-analysis-conclusion__body')).not.toBeNull()
    expect(regenerate(container)?.textContent).toBe(detailText.regenerateConclusion)
  })

  it('市场分析组：同一颗按钮在，文案与 sentiment 组判据里的那条完全一致', async () => {
    const macro = entry({ groupType: 'macro' })
    const { container } = await mountSurface([macro], timeline =>
      createElement(AnalysisDetailDrawer, { text: detailText, workspaceText, timeline, openEntry: macro as never, onOpenChange: vi.fn() }))
    const button = regenerate(container)
    expect(button).toBeDefined()
    // 4d：两组的文案来自同一个键
    expect(button?.textContent).toBe(detailText.regenerateConclusion)
  })
})

/**
 * 「重新生成」点下去必须有反馈（用户 2026-11-29：按钮点了没用）。
 *
 * 这里走真链路：真 hook、真请求状态机、真 IPC 客户端校验，只有主进程那一头是桩。所以它同时钉住
 * 三件事——**按组重跑的返回值能被客户端认下**、请求过程有加载态、结束时有一句具体的话。
 */
describe('「重新生成」：点了要看得见（用户 2026-11-29）', () => {
  const regenerateButton = (container: HTMLElement): HTMLButtonElement | undefined =>
    Array.from(container.querySelectorAll('button'))
      .find(button => button.textContent === detailText.regenerateConclusion) as HTMLButtonElement | undefined

  /** 抽屉 + 真 hook：只有 `marketAnalysis.requestInitialAnalysis` 那一步换成给定行为。 */
  async function mountRegenerate(request: () => Promise<unknown>): Promise<HTMLElement> {
    let queuedOnce = false
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.listTimeline') {
        // 重跑成功之后列表最上面换成新的一条：轮询靠「第一条变了」判已发布。
        const newest = queuedOnce ? entry({ id: 'mi-tl-2', analysisRunId: 'mi-ar-2', summaryRef: 'mi-as-2' }) : entry()
        return { schemaVersion: 1, items: [newest], nextCursor: null }
      }
      if (method === 'marketAnalysis.getLatestAttempt') {
        return { id: 'mi-ar-1', status: 'succeeded', failureCode: null, queuedAt: asOf, evidenceCount: 2 }
      }
      if (method === 'marketAnalysis.getAnalysisRun') {
        return { id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded', failureCode: null,
          queuedAt: asOf, startedAt: asOf, completedAt: asOf, asOf, dataCutoff: asOf, evidenceCount: 2, change: null }
      }
      if (method === 'marketAnalysis.getSummary') return summary()
      if (method === 'marketAnalysis.requestInitialAnalysis') {
        const result = await request()
        queuedOnce = true
        return result
      }
      return []
    })
    vi.stubGlobal('platform', { products: { invoke } })
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    function Host(): React.ReactElement {
      const timeline = useMarketAnalysisTimeline({ text: timelineText })
      const latest = selectLatestPublishedEntry(timeline.state.entries)
      useEffect(() => { if (latest) timeline.ensureDetail(latest) }, [latest?.id])
      return <ShellTimeZoneProvider timeZone="UTC">
        <AnalysisDetailDrawer text={detailText} workspaceText={workspaceText} timeline={timeline}
          openEntry={entry() as never} onOpenChange={vi.fn()} />
      </ShellTimeZoneProvider>
    }
    await act(async () => root?.render(createElement(Host)))
    await act(async () => {})
    return container
  }

  /** 等到屏幕上出现某句为止（真链路的几跳异步，不用固定 sleep 猜）。 */
  async function waitFor(check: () => boolean): Promise<void> {
    for (let tick = 0; tick < 20 && !check(); tick += 1) await act(async () => { await Promise.resolve() })
  }

  it('点下去立刻是加载态，跑完说「已生成新的一条」', async () => {
    let release!: (value: unknown) => void
    const blocked = new Promise(resolve => { release = resolve })
    const container = await mountRegenerate(() => blocked)
    const button = regenerateButton(container)
    expect(button).toBeDefined()
    await act(async () => { button!.click() })
    // 加载态：按钮停用 + 屏幕上有一句「正在重新生成…」——不是只有控制台知道。
    expect(regenerateButton(container)?.hasAttribute('disabled')).toBe(true)
    expect(container.textContent).toContain(detailText.regenerateConclusionRunning)
    await act(async () => { release({ eventGroupId: 'mi-eg-signal', queued: true }) })
    await waitFor(() => container.textContent?.includes(detailText.regenerateConclusionPublished) === true)
    expect(container.textContent).toContain(detailText.regenerateConclusionPublished)
    // 结束之后按钮恢复可用：还能再点一次。
    expect(regenerateButton(container)?.hasAttribute('disabled')).toBe(false)
  })

  it('被拒时给出具名原因，这一档要读者去改设置，所以是报警面', async () => {
    const container = await mountRegenerate(async () => { throw new Error('analysis-provider-not-ready') })
    await act(async () => { regenerateButton(container)!.click() })
    await waitFor(() => container.textContent?.includes(detailText.analysisProviderNotReady) === true)
    expect(container.textContent).toContain(detailText.analysisProviderNotReady)
    expect(container.querySelector('[data-role="regenerate-notice"]')?.getAttribute('role')).toBe('alert')
  })

  it('请求本身抛了也要落在屏幕上，不能让按钮一直转', async () => {
    const container = await mountRegenerate(async () => { throw new Error('ipc-channel-closed') })
    await act(async () => { regenerateButton(container)!.click() })
    await waitFor(() => regenerateButton(container)?.hasAttribute('disabled') === false)
    expect(container.textContent).toContain(detailText.analysisRefreshFailed)
  })
})
