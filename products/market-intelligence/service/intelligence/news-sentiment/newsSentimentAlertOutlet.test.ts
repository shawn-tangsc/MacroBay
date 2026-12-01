import { describe, expect, it, vi } from 'vitest'

import { createNewsSentimentAlertOutlet } from './newsSentimentAlertOutlet'
import { createNewsPushLedgerStore } from './newsPushLedgerStore'

const NOW = '2026-11-06T22:00:00.000Z'

function judgment(overrides: Record<string, unknown> = {}) {
  return {
    itemId: 'item-a',
    engine: 'model' as const,
    strength: 4,
    storyKey: 'story:2026-11-06:item-a',
    publishedAt: '2026-11-06T21:30:00.000Z',
    headline: 'Bitcoin drops as midterm vote nears',
    sourceName: 'CoinDesk',
    url: 'https://www.coindesk.com/markets/x',
    ...overrides
  }
}

function harness(options: { enabledAt?: string; now?: string } = {}) {
  const ledger = createNewsPushLedgerStore(':memory:')
  if (options.enabledAt) ledger.enableOutlet({ at: options.enabledAt, baselineItemIds: [] })
  const deliver = vi.fn(async () => undefined)
  const outlet = createNewsSentimentAlertOutlet({
    ledger,
    deliver,
    now: () => options.now ?? NOW
  })
  return { ledger, deliver, outlet }
}

describe('newsSentimentAlertOutlet', () => {
  it('sends nothing while the reader has not switched the outlet on', async () => {
    const { deliver, outlet } = harness()
    // 默认关：没有水位就一条都不推，这是开关的默认值，不是失败态。
    expect(await outlet.onJudged(judgment())).toEqual({ outcome: 'skipped', reason: 'outlet-disabled' })
    expect(deliver).not.toHaveBeenCalled()
  })

  it('sends nothing published before the reader switched it on', async () => {
    const { deliver, outlet } = harness({ enabledAt: NOW })
    expect(await outlet.onJudged(judgment())).toEqual({ outcome: 'skipped', reason: 'before-enable' })
    expect(deliver).not.toHaveBeenCalled()
  })

  it('sends one qualifying judgement and records it in the ledger', async () => {
    const { ledger, deliver, outlet } = harness({ enabledAt: '2026-11-06T20:00:00.000Z' })
    expect(await outlet.onJudged(judgment())).toEqual({ outcome: 'pushed', tier: 'high' })
    expect(deliver).toHaveBeenCalledTimes(1)
    expect(ledger.has('item-a', NOW)).toBe(true)
  })

  it('never sends the same item twice, however often it is rescored or the outlet re-enabled', async () => {
    const { ledger, deliver, outlet } = harness({ enabledAt: '2026-11-06T20:00:00.000Z' })
    await outlet.onJudged(judgment())
    // 重开开关：水位重置到新的一刻，账本不重置。
    ledger.enableOutlet({ at: '2026-11-06T21:45:00.000Z', baselineItemIds: [] })
    expect(await outlet.onJudged(judgment({ strength: 5 }))).toEqual({
      outcome: 'skipped',
      reason: 'already-pushed'
    })
    expect(deliver).toHaveBeenCalledTimes(1)
  })

  it('does not send a rule hit even when it is loud', async () => {
    const { deliver, outlet } = harness({ enabledAt: '2026-11-06T20:00:00.000Z' })
    expect(await outlet.onJudged(judgment({ engine: 'rules', strength: 5 }))).toEqual({
      outcome: 'skipped',
      reason: 'rules-engine'
    })
    expect(deliver).not.toHaveBeenCalled()
  })

  it('resets the watermark on re-enable, so items between the two presses stay out', async () => {
    const { ledger, deliver, outlet } = harness({ enabledAt: '2026-11-06T20:00:00.000Z' })
    ledger.enableOutlet({ at: '2026-11-06T21:45:00.000Z', baselineItemIds: [] })
    expect(ledger.readWatermark()).toBe('2026-11-06T21:45:00.000Z')
    expect(await outlet.onJudged(judgment({ itemId: 'item-b' }))).toEqual({
      outcome: 'skipped',
      reason: 'before-enable'
    })
    expect(deliver).not.toHaveBeenCalled()
  })

  it('records "pushed" only after the receipt comes back', async () => {
    const ledger = createNewsPushLedgerStore(':memory:')
    ledger.enableOutlet({ at: '2026-11-06T20:00:00.000Z', baselineItemIds: [] })
    let resolveDeliver: (value: { kind: 'accepted' }) => void = () => undefined
    const pendingDeliver = new Promise<{ kind: 'accepted' }>((resolve) => { resolveDeliver = resolve })
    const outlet = createNewsSentimentAlertOutlet({
      ledger,
      deliver: () => pendingDeliver,
      now: () => NOW
    })

    const running = outlet.onJudged(judgment())
    // 交出去了、回执还没到：账本只能是在途，不能是「推过了」。
    await Promise.resolve()
    expect(ledger.statusOf('item-a')?.status).toBe('pending')
    // 而且在途期间按住同一条（读者不会收到两份）。
    expect(ledger.has('item-a', NOW)).toBe(true)

    resolveDeliver({ kind: 'accepted' })
    expect(await running).toEqual({ outcome: 'pushed', tier: 'high' })
    expect(ledger.statusOf('item-a')?.status).toBe('pushed')
  })

  it('records a rejected submission as failed with its reason code, and lets it retry', async () => {
    const ledger = createNewsPushLedgerStore(':memory:')
    ledger.enableOutlet({ at: '2026-11-06T20:00:00.000Z', baselineItemIds: [] })
    const deliver = vi.fn()
      .mockResolvedValueOnce({ kind: 'failed', reasonCode: 'submit-daily-limit-reached' })
      .mockResolvedValueOnce({ kind: 'accepted' })
    const outlet = createNewsSentimentAlertOutlet({ ledger, deliver, now: () => NOW })

    expect(await outlet.onJudged(judgment())).toEqual({ outcome: 'failed', reason: 'submit-daily-limit-reached' })
    // 原因码落在那一行上：这是「为什么没到」的唯一证据（账本说推了不算送达）。
    expect(ledger.statusOf('item-a')).toMatchObject({ status: 'failed', reasonCode: 'submit-daily-limit-reached' })
    // 失败放行重试：下一轮评分真的又试了一次，这次成功才算推过。
    expect(ledger.has('item-a', NOW)).toBe(false)
    expect(await outlet.onJudged(judgment())).toEqual({ outcome: 'pushed', tier: 'high' })
    expect(deliver).toHaveBeenCalledTimes(2)
    expect(ledger.statusOf('item-a')?.status).toBe('pushed')
  })

  it('records a thrown delivery as failed (with a code) and still rethrows', async () => {
    const ledger = createNewsPushLedgerStore(':memory:')
    ledger.enableOutlet({ at: '2026-11-06T20:00:00.000Z', baselineItemIds: [] })
    const failure = Object.assign(new Error('boom'), { code: 'channel-rejected' })
    const outlet = createNewsSentimentAlertOutlet({
      ledger,
      deliver: async () => { throw failure },
      now: () => NOW
    })

    await expect(outlet.onJudged(judgment())).rejects.toBe(failure)
    expect(ledger.statusOf('item-a')).toMatchObject({ status: 'failed', reasonCode: 'channel-rejected' })
    // 抛出去的异常行为不变，但账本不再说「已推」。
    expect(ledger.has('item-a', NOW)).toBe(false)
  })

  it('turns an unrecognised throw into a fixed code, never the message text', async () => {
    const ledger = createNewsPushLedgerStore(':memory:')
    ledger.enableOutlet({ at: '2026-11-06T20:00:00.000Z', baselineItemIds: [] })
    const outlet = createNewsSentimentAlertOutlet({
      ledger,
      deliver: async () => { throw new Error('ECONNRESET 10.0.0.7:443') },
      now: () => NOW
    })

    await expect(outlet.onJudged(judgment())).rejects.toThrow('ECONNRESET')
    // 账本一行一个码，不带正文、不带地址。
    expect(ledger.statusOf('item-a')?.reasonCode).toBe('deliver-threw')
  })
  it('records a merged / collapsed / delegated submission as "handed-off": not retried, not read as received', async () => {
    for (const reasonCode of ['submit-merged', 'submit-collapsed', 'submit-delegated']) {
      const ledger = createNewsPushLedgerStore(':memory:')
      ledger.enableOutlet({ at: '2026-11-06T20:00:00.000Z', baselineItemIds: [] })
      const deliver = vi.fn(async () => ({ kind: 'handed-off' as const, reasonCode }))
      const outlet = createNewsSentimentAlertOutlet({ ledger, deliver, now: () => NOW })

      // 去向要说清是「让出去了」，不是「推到了」——两者在读者那里完全不同。
      expect(await outlet.onJudged(judgment())).toEqual({ outcome: 'handed-off', reason: reasonCode, tier: 'high' })
      expect(ledger.statusOf('item-a')).toMatchObject({ status: 'handed-off', reasonCode })
      // 不重试：闸门按住它（记 failed 会让一个平台已经合并掉的条目被无限重试）。
      expect(ledger.has('item-a', NOW)).toBe(true)
      // 再来一轮也不再提交一次。
      expect(await outlet.onJudged(judgment())).toEqual({ outcome: 'skipped', reason: 'already-pushed' })
      expect(deliver).toHaveBeenCalledTimes(1)
    }
  })
})
