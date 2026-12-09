import { describe, expect, it } from 'vitest'

import { createMonkeyNewsWorkStore, type MonkeyNewsWorkRow } from './monkeyNewsWorkStore'

/**
 * 申猴工作记录（2026-12-09 设计落地）：一行 = 一次工作；运行复用 `mi_analysis_runs`，本表是细节库。
 * 三态分开、失败不写半份正文、同一条新闻两次触发两行、殿只取每故事最近一次。
 */
const PUBLISHED: MonkeyNewsWorkRow = {
  workId: 'work-1', runId: 'run-1', trigger: 'auto', itemId: 'item-a', storyKey: 'story:2026-12-09:item-a',
  asOf: '2026-12-09T05:00:00.000Z', queuedAt: '2026-12-09T05:00:00.000Z', finishedAt: '2026-12-09T05:00:20.000Z',
  factText: '币安宣布下架某永续合约。', factQuotesJson: '["Binance will delist …"]', factState: 'done',
  readsJson: '[{"letter":"A","ref":"ev-1"}]', readsState: 'available',
  conclusion: '偏空：该合约下架影响一类资产。', invalidates: '若公告撤回则失效。',
  paragraphsJson: '{"identity":"…","what":"…","reads":"…","impact":"…","invalidates":"…"}',
  paragraphsState: 'published', audienceTag: '做该合约的短线交易者',
  status: 'published', modelCalls: 4, promptTokensJson: '{"direction":300}'
}

/** 三态用两个**不同的码**：读不到读数与确实没有读数，不能说成同一句话。 */
const READ_UNAVAILABLE = 'unavailable:snapshot-missing'
const READ_ABSENT = 'absent'

describe('monkeyNewsWorkStore', () => {
  it('records a published work row with its three states and the finished paragraphs', () => {
    const store = createMonkeyNewsWorkStore(':memory:')
    store.publish(PUBLISHED)
    const row = store.getByRun('run-1')
    expect(row).toMatchObject({
      workId: 'work-1', status: 'published', paragraphsState: 'published',
      factState: 'done', readsState: 'available'
    })
    expect(row?.paragraphsJson).toContain('identity')
    expect(row?.modelCalls).toBe(4)
  })

  it('writes a failure as failed + code and never leaves half a paragraph behind', () => {
    const store = createMonkeyNewsWorkStore(':memory:')
    store.fail({ workId: 'work-2', runId: 'run-2', trigger: 'manual', itemId: 'item-b', failureCode: 'news-no-output', finishedAt: '2026-12-09T06:00:00.000Z' })
    const row = store.getByRun('run-2')
    expect(row).toMatchObject({ status: 'failed', failureCode: 'news-no-output', paragraphsState: 'no-output' })
    expect(row?.paragraphsJson).toBeUndefined()
  })

  it('keeps "no readings at all" and "readings could not be read" apart', () => {
    const store = createMonkeyNewsWorkStore(':memory:')
    store.publish({ ...PUBLISHED, workId: 'w-a', runId: 'r-a', readsState: READ_UNAVAILABLE, storyKey: 'story:1' })
    store.publish({ ...PUBLISHED, workId: 'w-b', runId: 'r-b', readsState: READ_ABSENT, storyKey: 'story:2' })
    expect(store.getByRun('r-a')?.readsState).toBe(READ_UNAVAILABLE)
    expect(store.getByRun('r-b')?.readsState).toBe(READ_ABSENT)
    // 两句话的判据不同：一个带码、一个是「确实没有」；合并成一句就红。
    expect(store.getByRun('r-a')?.readsState).not.toBe(store.getByRun('r-b')?.readsState)
  })

  it('keeps two rows for two triggers of one story, and the hall index shows the latest only', () => {
    const store = createMonkeyNewsWorkStore(':memory:')
    store.publish({ ...PUBLISHED, workId: 'w-1', runId: 'r-1', finishedAt: '2026-12-09T05:00:00.000Z' })
    store.publish({ ...PUBLISHED, workId: 'w-2', runId: 'r-2', finishedAt: '2026-12-09T07:00:00.000Z' })
    expect(store.listByStory('story:2026-12-09:item-a')).toHaveLength(2)
    const index = store.listLatestPerStory(10)
    expect(index).toHaveLength(1)
    expect(index[0]!.workId).toBe('w-2')
  })

  it('is idempotent across restarts: reopening does not rebuild or duplicate', () => {
    const dir = '/tmp/mi-monkey-work-' + Date.now()
    const file = `${dir}/monkey-news-work.sqlite`
    const first = createMonkeyNewsWorkStore(file)
    first.publish(PUBLISHED)
    const second = createMonkeyNewsWorkStore(file)
    expect(second.getByRun('run-1')?.workId).toBe('work-1')
    expect(second.listLatestPerStory(10)).toHaveLength(1)
  })
})
