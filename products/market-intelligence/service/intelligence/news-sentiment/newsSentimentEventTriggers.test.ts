import { describe, expect, it, vi } from 'vitest'

import type { NewsSentimentRecord } from '@capabilities/intelligence'
import { newsSentimentEventTriggers } from './newsSentimentEventTriggers'

/**
 * 新闻线的两条事件驱动入口（2026-12-11 真库：待升级行 4 条一条没被处理）。
 *
 * 这里钉的都是「这条链会不会真的排出去」：
 * - 判定那条按 scoredAt 判，2026-12-16 起不再看本地 deep_read（旧的 no 也照样排）；
 * - 待升级那条按行自己的 createdAt 判，入队成功才标 handled；
 * - 能力关着（`disabled`）时一条都不算排过，也不许标 handled。
 */
const record = (overrides: Partial<NewsSentimentRecord> = {}): NewsSentimentRecord => ({
  itemId: 'item-1',
  sourceId: 'binance-square-news',
  publishedAt: '2026-12-11T04:40:00.000Z',
  scoredAt: '2026-12-11T04:41:00.000Z',
  polarity: 'bearish',
  strength: 3,
  confidence: 70,
  symbols: ['BTC'],
  reasonCode: 'r',
  engine: 'model',
  caveats: [],
  storyKey: 'story:2026-12-11:item-1',
  deepRead: 'yes',
  ...overrides
} as NewsSentimentRecord)

const triggerRow = {
  itemId: 'item-9',
  publishedAt: '2026-12-11T04:40:00.000Z',
  createdAt: '2026-12-11T04:41:00.000Z'
}

function harness(outcome: { state: string } = { state: 'queued' }) {
  const requestAnalysis = vi.fn(async (_request: unknown) => outcome as never)
  const markEscalationHandled = vi.fn()
  const triggers = newsSentimentEventTriggers({
    requestAnalysis,
    enabledAt: () => '2026-12-01T00:00:00.000Z',
    markEscalationHandled,
    now: () => '2026-12-11T04:42:00.000Z'
  })
  return { triggers, requestAnalysis, markEscalationHandled }
}

describe('newsSentimentEventTriggers', () => {
  it('queues a story the local model said is worth a deep read, at strength 3', async () => {
    const { triggers, requestAnalysis } = harness()
    await triggers.analysis(record())
    expect(requestAnalysis).toHaveBeenCalledTimes(1)
    expect(requestAnalysis.mock.calls[0]![0]).toMatchObject({ groupType: 'sentiment' })
  })

  it('queues even when the old local deep_read verdict was no', async () => {
    const { triggers, requestAnalysis } = harness()
    await triggers.analysis(record({ deepRead: 'no' }))
    expect(requestAnalysis).toHaveBeenCalledTimes(1)
  })

  it('queues a fresh item with no story key, using the item-level dedupe key', async () => {
    const { triggers, requestAnalysis } = harness()
    await triggers.analysis(record({ storyKey: undefined }))
    expect(requestAnalysis).toHaveBeenCalledTimes(1)
    expect(requestAnalysis.mock.calls[0]![0]).toMatchObject({
      signals: [{ signal: { dedupeKey: 'item:item-1' } }]
    })
  })

  it('queues a pending escalation row and marks it handled once queued', async () => {
    const { triggers, requestAnalysis, markEscalationHandled } = harness()
    await triggers.escalation(triggerRow)
    expect(requestAnalysis).toHaveBeenCalledTimes(1)
    expect(markEscalationHandled).toHaveBeenCalledWith('item-9', '2026-12-11T04:42:00.000Z')
  })

  it('still hands a stale row over — the gate refuses it and writes the ledger line', async () => {
    // 2026-12-11：时新不再在生产者里判。提前丢掉的话，真库上连一条 skipped 账本行都不会有，
    // 「被挡」与「没走到」就分不开。判据在模块闸，拒绝也落账本。
    const stale = harness()
    await stale.triggers.escalation({ ...triggerRow, publishedAt: '2026-12-11T00:00:00.000Z' })
    expect(stale.requestAnalysis).toHaveBeenCalledTimes(1)
    expect(stale.markEscalationHandled).toHaveBeenCalledWith('item-9', '2026-12-11T04:42:00.000Z')
  })

  it('does not mark a row handled when the capability is off', async () => {
    const disabled = harness({ state: 'disabled' })
    await disabled.triggers.escalation(triggerRow)
    expect(disabled.markEscalationHandled).not.toHaveBeenCalled()
  })

  it('keeps a named trace at the trigger and the verdict, and never swallows a failure', async () => {
    const lines: Record<string, unknown>[] = []
    const ok = newsSentimentEventTriggers({
      requestAnalysis: vi.fn(async () => ({ state: 'queued' } as never)),
      enabledAt: () => '2026-12-01T00:00:00.000Z',
      log: line => lines.push(line as Record<string, unknown>)
    })
    await ok.escalation(triggerRow)
    expect(lines.map(line => line.marker)).toEqual(['MI_NEWS_ESCALATION_TRIGGERED', 'MI_NEWS_ESCALATION_VERDICT'])
    expect(lines[0]).toMatchObject({ itemId: 'item-9' })
    expect(lines[1]).toMatchObject({ itemId: 'item-9', outcome: 'queued' })

    const failing = newsSentimentEventTriggers({
      requestAnalysis: vi.fn(async () => { throw new Error('job runtime down') }),
      enabledAt: () => '2026-12-01T00:00:00.000Z',
      log: line => lines.push(line as Record<string, unknown>)
    })
    await expect(failing.escalation(triggerRow)).resolves.toBeUndefined()
    expect(lines.at(-1)).toMatchObject({ marker: 'MI_NEWS_ESCALATION_ENQUEUE_FAILED', itemId: 'item-9' })
  })
})
