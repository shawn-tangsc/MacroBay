import { describe, expect, it, vi } from 'vitest'

import type { MarketAnalysisRepository } from '../store/marketAnalysisRepository'
import { createNewsSentimentAutoAnalysisReader, pendingNewsAnalysisCount, resetNewsSentimentAnalysisTrigger, setNewsSentimentAnalysisTrigger, triggerNewsSentimentAnalysis } from './newsSentimentAutoAnalysisReader'

/**
 * 卡片读口只做取数与搬运：判据全在 `resolveNewsSentimentAutoAnalysis` 里（那边已有一份用例）。
 * 这里钉住的是「搬对了没有」——按归并键批量取一行、按账本行的 `analysisRunId` 取**那一条**运行、
 * 取不到就当没有记录。这几条错了，卡片会把别件的结论算到这条新闻头上。
 */
type LedgerRow = Readonly<{ changeHash: string; decision: string; reasonCode: string | null; analysisRunId: string | null }>

const readerFor = (
  rows: readonly LedgerRow[],
  runs: Readonly<Record<string, string>>
) => {
  const listLatestSignalLedgerStates = vi.fn((_hashes: readonly string[]) => rows)
  const getRun = vi.fn((id: string) => (runs[id] === undefined ? undefined : { status: runs[id] }))
  const reader = createNewsSentimentAutoAnalysisReader({
    listLatestSignalLedgerStates,
    getRun
  } as unknown as MarketAnalysisRepository)
  return { reader, listLatestSignalLedgerStates, getRun }
}

describe('the news card auto-analysis read', () => {
  it('takes the run the ledger row links, not the whole group', async () => {
    const { reader, getRun } = readerFor(
      [{ changeHash: 'story:2026-11-27:btc-etf', decision: 'queued', reasonCode: null, analysisRunId: 'mi-ar-7' }],
      { 'mi-ar-7': 'succeeded' }
    )
    const states = await reader({ storyKeys: ['story:2026-11-27:btc-etf'], asOf: '2026-11-27T10:00:00.000Z' })
    expect(states.get('story:2026-11-27:btc-etf')).toEqual({ state: 'published' })
    expect(getRun).toHaveBeenCalledWith('mi-ar-7')
  })

  it('reports the module gate reason for a story that was rejected and never ran', async () => {
    const { reader, getRun } = readerFor(
      [{ changeHash: 'story:a', decision: 'skipped', reasonCode: 'sentiment-below-strength', analysisRunId: null }],
      {}
    )
    const states = await reader({ storyKeys: ['story:a'], asOf: '2026-11-27T10:00:00.000Z' })
    expect(states.get('story:a')).toEqual({ state: 'not-triggered', reasonCode: 'sentiment-below-strength' })
    // 没有链接运行就不去查运行——查了也只会拿到别件的。
    expect(getRun).not.toHaveBeenCalled()
  })

  it('says nothing for a run that did not succeed', async () => {
    const { reader } = readerFor(
      [{ changeHash: 'story:failed', decision: 'queued', reasonCode: null, analysisRunId: 'mi-ar-9' }],
      { 'mi-ar-9': 'failed' }
    )
    const states = await reader({ storyKeys: ['story:failed'], asOf: '2026-11-27T10:00:00.000Z' })
    // 失败既不是「未触发」也不是「在跑」：这里一个字都不说，失败原因在时间轴与详情里。
    expect(states.has('story:failed')).toBe(false)
  })

  it('leaves a story with no ledger row out of the map', async () => {
    const { reader } = readerFor([], {})
    const states = await reader({ storyKeys: ['story:never-seen'], asOf: '2026-11-27T10:00:00.000Z' })
    expect(states.size).toBe(0)
  })

  it('asks the store once for all story keys, not once per story', async () => {
    const keys = ['story:a', 'story:b', 'story:c']
    const { reader, listLatestSignalLedgerStates } = readerFor(
      [
        { changeHash: 'story:a', decision: 'skipped', reasonCode: 'sentiment-stale', analysisRunId: null },
        { changeHash: 'story:c', decision: 'queued', reasonCode: null, analysisRunId: 'mi-ar-3' }
      ],
      { 'mi-ar-3': 'running' }
    )
    const states = await reader({ storyKeys: keys, asOf: '2026-11-27T10:00:00.000Z' })
    expect(listLatestSignalLedgerStates).toHaveBeenCalledTimes(1)
    expect(listLatestSignalLedgerStates).toHaveBeenCalledWith(keys)
    expect(states.get('story:a')).toEqual({ state: 'not-triggered', reasonCode: 'sentiment-stale' })
    expect(states.get('story:c')).toEqual({ state: 'pending' })
    expect(states.has('story:b')).toBe(false)
  })
})

describe('event trigger: queue first, flush when wired (2026-12-02 修法)', () => {
  const scored = (itemId: string): never => ({
    itemId, sourceId: 'binance-square-news', publishedAt: '2026-12-02T09:00:00.000Z',
    scoredAt: '2026-12-02T10:00:00.000Z', polarity: 'bullish', strength: 3, confidence: 80,
    symbols: [], reasonCode: 'x', engine: 'model', caveats: []
  }) as never

  it('holds an event raised before wiring, then flushes it when the trigger is wired', async () => {
    // 空窗期（评估分先跑、触发器还没挂）不是丢事件，是入队等挂上。
    resetNewsSentimentAnalysisTrigger()
    await triggerNewsSentimentAnalysis(scored('item-a'))
    expect(pendingNewsAnalysisCount()).toBe(1)
    const trigger = vi.fn(async () => {})
    await setNewsSentimentAnalysisTrigger(trigger)
    expect(trigger).toHaveBeenCalledTimes(1)
    expect(pendingNewsAnalysisCount()).toBe(0)
    resetNewsSentimentAnalysisTrigger()
  })

  it('calls straight through once wired, without queueing', async () => {
    resetNewsSentimentAnalysisTrigger()
    const trigger = vi.fn(async () => {})
    await setNewsSentimentAnalysisTrigger(trigger)
    await triggerNewsSentimentAnalysis(scored('item-b'))
    expect(trigger).toHaveBeenCalledTimes(1)
    expect(pendingNewsAnalysisCount()).toBe(0)
    resetNewsSentimentAnalysisTrigger()
  })

  it('queues the same item once, so a repeated judgment cannot double-flush', async () => {
    resetNewsSentimentAnalysisTrigger()
    await triggerNewsSentimentAnalysis(scored('item-c'))
    await triggerNewsSentimentAnalysis(scored('item-c'))
    expect(pendingNewsAnalysisCount()).toBe(1)
    const trigger = vi.fn(async () => {})
    await setNewsSentimentAnalysisTrigger(trigger)
    expect(trigger).toHaveBeenCalledTimes(1)
    resetNewsSentimentAnalysisTrigger()
  })

  it('drops the oldest instead of growing without bound, and says so', async () => {
    resetNewsSentimentAnalysisTrigger()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      for (let index = 0; index < 205; index += 1) await triggerNewsSentimentAnalysis(scored(`item-${index}`))
      // 上限 200：多出来的丢最旧，队列不无界增长。
      expect(pendingNewsAnalysisCount()).toBe(200)
      expect(warn.mock.calls.map(call => String(call[0])).join('\n')).toContain('MI_ANALYSIS_NEWS_EVENT_QUEUE_OVERFLOW')
    } finally {
      warn.mockRestore()
      resetNewsSentimentAnalysisTrigger()
    }
  })
})
