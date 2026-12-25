import { describe, expect, it, vi } from 'vitest'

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
    ledger: { listLatestSignalLedgerStates },
    runs: { getRun }
  })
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

  it('reports "no record" only when the read went through and this story truly has no row', async () => {
    // 用户 2026-12-08：库里有记录却写「原因没记录」是假话；反过来，读通了没有这一行就该说出来，
    // 而不是留白让人以为我们不知道。读失败是另一条路（会抛，查询层吞成空表、卡片不说话）。
    const { reader } = readerFor([], {})
    const states = await reader({ storyKeys: ['story:never-seen'], asOf: '2026-11-27T10:00:00.000Z' })
    expect(states.get('story:never-seen')).toEqual({ state: 'no-record' })
  })

  it('finds a backoff row keyed with the #backoff suffix and takes the newest of the two', async () => {
    // 退避行的 change_hash 是「故事键 + #backoff」（requestSignalAnalysis 里拼的）。
    // 只按故事键查会漏，界面就会在一行有具名原因的记录上写「原因没记录」（2026-12-08 截图）。
    const { reader, listLatestSignalLedgerStates } = readerFor(
      [
        { changeHash: 'story:a#backoff', decision: 'skipped', reasonCode: 'signal-repeated-failure-backoff', analysisRunId: null },
        { changeHash: 'story:a', decision: 'skipped', reasonCode: 'sentiment-stale', analysisRunId: null }
      ],
      {}
    )
    const states = await reader({ storyKeys: ['story:a'], asOf: '2026-12-08T10:00:00.000Z' })
    // 返回顺序是 created_at 倒序：第一条命中的就是最新的那条（这里是退避行）。
    expect(states.get('story:a')).toEqual({ state: 'not-triggered', reasonCode: 'signal-repeated-failure-backoff' })
    expect(listLatestSignalLedgerStates.mock.calls[0]![0]).toEqual(['story:a', 'story:a#backoff', 'story:a#cooldown', 'story:a#batch-refused', 'story:a:retry1'])
  })

  it('reads the item:<itemId> fallback key and passes an unlisted skip reason through without renaming it', async () => {
    const { reader, listLatestSignalLedgerStates } = readerFor(
      [{ changeHash: 'item:item-a', decision: 'skipped', reasonCode: 'market-state-cooldown', analysisRunId: null }],
      {}
    )
    const states = await reader({ storyKeys: ['item:item-a'], asOf: '2026-12-24T10:00:00.000Z' })
    expect(states.get('item:item-a')).toEqual({ state: 'not-triggered', reasonCode: 'market-state-cooldown' })
    expect(listLatestSignalLedgerStates.mock.calls[0]![0]).toEqual(['item:item-a', 'item:item-a#backoff', 'item:item-a#cooldown', 'item:item-a#batch-refused', 'item:item-a:retry1'])
  })

  it('finds a cooldown row keyed with the #cooldown suffix and keeps the market-state-cooldown reason', async () => {
    const { reader, listLatestSignalLedgerStates } = readerFor(
      [{ changeHash: 'item:item-a#cooldown', decision: 'skipped', reasonCode: 'market-state-cooldown', analysisRunId: null }],
      {}
    )
    const states = await reader({ storyKeys: ['item:item-a'], asOf: '2026-12-24T10:00:00.000Z' })
    expect(states.get('item:item-a')).toEqual({ state: 'not-triggered', reasonCode: 'market-state-cooldown' })
    expect(listLatestSignalLedgerStates.mock.calls[0]![0]).toEqual([
      'item:item-a', 'item:item-a#backoff', 'item:item-a#cooldown', 'item:item-a#batch-refused', 'item:item-a:retry1'
    ])
  })

  it('finds a :retry1 row and shows its real gate reason instead of losing the ledger row', async () => {
    const { reader, listLatestSignalLedgerStates } = readerFor(
      [{ changeHash: 'item:item-r:retry1', decision: 'skipped', reasonCode: 'sentiment-stale', analysisRunId: null }],
      {}
    )
    const states = await reader({ storyKeys: ['item:item-r'], asOf: '2026-12-25T10:00:00.000Z' })
    expect(states.get('item:item-r')).toEqual({ state: 'not-triggered', reasonCode: 'sentiment-stale' })
    expect(listLatestSignalLedgerStates.mock.calls[0]![0]).toContain('item:item-r:retry1')
  })

  it('carries the run status for a story that is already queued', async () => {
    const { reader } = readerFor(
      [{ changeHash: 'story:q', decision: 'queued', reasonCode: null, analysisRunId: 'mi-ar-1' }],
      { 'mi-ar-1': 'running' }
    )
    const states = await reader({ storyKeys: ['story:q'], asOf: '2026-12-08T10:00:00.000Z' })
    expect(states.get('story:q')).toEqual({ state: 'pending', runStatus: 'running' })
  })

  it('carries the actual author from the run binding; reader-facing never falls back to 申猴', async () => {
    const rows: readonly LedgerRow[] = [
      { changeHash: 'story:white', decision: 'queued', reasonCode: null, analysisRunId: 'run-white' },
      { changeHash: 'story:zhu', decision: 'queued', reasonCode: null, analysisRunId: 'run-zhu' },
      { changeHash: 'story:legacy-deputy', decision: 'queued', reasonCode: null, analysisRunId: 'run-legacy-deputy' },
      { changeHash: 'story:legacy-monkey', decision: 'queued', reasonCode: null, analysisRunId: 'run-monkey' },
      { changeHash: 'story:unbound', decision: 'queued', reasonCode: null, analysisRunId: 'run-null' },
      { changeHash: 'story:unknown', decision: 'queued', reasonCode: null, analysisRunId: 'run-unknown' }
    ]
    const runs: Record<string, Readonly<{ status: string; assignedAuthorAgentId?: string | null; authorBotId?: string | null }>> = {
      'run-white': { status: 'running', assignedAuthorAgentId: 'zodiac-monkey-news-a' },
      'run-zhu': { status: 'succeeded', assignedAuthorAgentId: 'zodiac-monkey-news-b' },
      'run-legacy-deputy': { status: 'running', authorBotId: 'zodiac-monkey-fetch' },
      'run-monkey': { status: 'running', assignedAuthorAgentId: 'zodiac-monkey' },
      'run-null': { status: 'queued', assignedAuthorAgentId: null },
      'run-unknown': { status: 'queued', assignedAuthorAgentId: 'zodiac-monkey-news-z' }
    }
    const reader = createNewsSentimentAutoAnalysisReader({
      ledger: { listLatestSignalLedgerStates: () => rows },
      runs: { getRun: (id) => runs[id] }
    })
    const states = await reader({
      storyKeys: ['story:white', 'story:zhu', 'story:legacy-deputy', 'story:legacy-monkey', 'story:unbound', 'story:unknown'],
      asOf: '2026-12-25T12:00:00.000Z'
    })
    expect(states.get('story:white')).toEqual({
      state: 'pending', runStatus: 'running',
      authorAgentId: 'zodiac-monkey-news-a',
      authorName: { 'zh-CN': '白尾', 'en-US': 'Baiwei' }
    })
    expect(states.get('story:zhu')).toEqual({
      state: 'published',
      authorAgentId: 'zodiac-monkey-news-b',
      authorName: { 'zh-CN': '朱尾', 'en-US': 'Zhuwei' }
    })
    expect(states.get('story:legacy-deputy')).toMatchObject({
      state: 'pending', authorAgentId: 'zodiac-monkey-fetch',
      authorName: { 'zh-CN': '青尾', 'en-US': 'Qingwei' }
    })
    // 旧回填申猴、未绑定 null、未知作者：读者面省略作者，不写申猴
    expect(states.get('story:legacy-monkey')).toEqual({ state: 'pending', runStatus: 'running' })
    expect(states.get('story:unbound')).toEqual({ state: 'pending', runStatus: 'queued' })
    expect(states.get('story:unknown')).toEqual({ state: 'pending', runStatus: 'queued' })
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
    // 一次查询带上「故事键 + 退避/冷却后缀」三种写法，不是按条循环查。
    expect(listLatestSignalLedgerStates).toHaveBeenCalledWith([
      'story:a', 'story:a#backoff', 'story:a#cooldown', 'story:a#batch-refused', 'story:a:retry1',
      'story:b', 'story:b#backoff', 'story:b#cooldown', 'story:b#batch-refused', 'story:b:retry1',
      'story:c', 'story:c#backoff', 'story:c#cooldown', 'story:c#batch-refused', 'story:c:retry1'
    ])
    expect(states.get('story:a')).toEqual({ state: 'not-triggered', reasonCode: 'sentiment-stale' })
    expect(states.get('story:c')).toEqual({ state: 'pending', runStatus: 'running' })
    expect(states.get('story:b')).toEqual({ state: 'no-record' })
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
    const trigger = vi.fn(async () => ({ state: 'queued' }))
    await setNewsSentimentAnalysisTrigger(trigger)
    expect(trigger).toHaveBeenCalledTimes(1)
    expect(pendingNewsAnalysisCount()).toBe(0)
    resetNewsSentimentAnalysisTrigger()
  })

  it('calls straight through once wired, without queueing', async () => {
    resetNewsSentimentAnalysisTrigger()
    const trigger = vi.fn(async () => ({ state: 'queued' }))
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
    const trigger = vi.fn(async () => ({ state: 'queued' }))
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
