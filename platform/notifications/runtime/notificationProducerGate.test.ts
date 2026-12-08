import { describe, expect, it } from 'vitest'

import type { NotificationDiagnosticsEntry } from '../contracts/notificationDiagnostics'
import type { NotificationProducerOwnership } from '../contracts/notificationProducerOwnership'
import { evaluateProducerGate } from './notificationProducerGate'

/**
 * 生产者门禁的三档归属（契约 §14，2026-12-08 补第三档）。
 *
 * 这一组用例守的是**一条真实失败通知**：`runMarketAnalysis` 的失败走 `platform.analysis.*`，
 * 而「认领」这一档会把 `platform.*` 整条吞掉。所以「产品自有」与「产品自有、平台照发」
 * 必须是两个不同的决定，不能为了消掉一条 `unclaimed-producer` 诊断就把通知关掉。
 */

function gate(input: {
  owner?: NotificationProducerOwnership[string]
  eventTypeId?: string
  producerId?: string
}) {
  const entries: NotificationDiagnosticsEntry[] = []
  const seen = new Set<string>()
  const decision = evaluateProducerGate({
    producerId: input.producerId ?? 'market-intelligence.runMarketAnalysis',
    eventTypeId: input.eventTypeId ?? 'platform.analysis.failed',
    ownership: input.owner === undefined ? {} : { [input.producerId ?? 'market-intelligence.runMarketAnalysis']: input.owner },
    productIds: ['market-intelligence'],
    diagnostics: (entry) => entries.push(entry),
    seenUnclaimedProducers: seen,
    now: '2026-12-08T00:00:00.000Z'
  })
  return { decision, entries, seen }
}

describe('生产者门禁：三档归属', () => {
  it('认领（让渡）：产品的 platform.* 事件不投递 —— 这就是不能拿它登记失败通知的原因', () => {
    const { decision } = gate({ owner: { productId: 'market-intelligence' } })
    expect(decision).toEqual({ action: 'delegated', ownerProductId: 'market-intelligence' })
  })

  it('产品自有、平台照发：platform.* 事件**照常投递**，并留一条能读出「平台代发」的诊断', () => {
    const { decision, entries } = gate({
      owner: { productId: 'market-intelligence', platformDelivers: true }
    })

    expect(decision).toEqual({ action: 'send' })
    expect(entries.map((entry) => entry.code)).toEqual(['platform-delivers-for-product'])
    expect(entries[0]?.producerId).toBe('market-intelligence.runMarketAnalysis')
  })

  it('这一档不再报「未登记」：同一个 producerId 只会留下新码，一条 unclaimed-producer 都没有', () => {
    const { entries } = gate({ owner: { productId: 'market-intelligence', platformDelivers: true } })
    expect(entries.some((entry) => entry.code === 'unclaimed-producer')).toBe(false)
  })

  it('同一 producerId 的第二次提交不再重复记诊断（一次就够，别把日志刷成噪音）', () => {
    const ownership: NotificationProducerOwnership = {
      'market-intelligence.runMarketAnalysis': { productId: 'market-intelligence', platformDelivers: true }
    }
    const entries: NotificationDiagnosticsEntry[] = []
    const seen = new Set<string>()
    const run = (eventTypeId: string) =>
      evaluateProducerGate({
        producerId: 'market-intelligence.runMarketAnalysis',
        eventTypeId,
        ownership,
        productIds: ['market-intelligence'],
        diagnostics: (entry) => entries.push(entry),
        seenUnclaimedProducers: seen,
        now: '2026-12-08T00:00:00.000Z'
      })

    expect(run('platform.analysis.failed')).toEqual({ action: 'send' })
    expect(run('platform.analysis.recovered')).toEqual({ action: 'send' })
    expect(entries).toHaveLength(1)
  })

  it('产品自己的事件本来就照发（与档位无关），这一档不能把它变成别的东西', () => {
    const { decision } = gate({
      owner: { productId: 'market-intelligence', platformDelivers: true },
      eventTypeId: 'market-intelligence.analysis.failed'
    })
    expect(decision).toEqual({ action: 'send' })
  })

  it('未登记的仍按老规矩：照发 + 记一次 unclaimed-producer', () => {
    const entries: NotificationDiagnosticsEntry[] = []
    const decision = evaluateProducerGate({
      producerId: 'market-intelligence.market-state',
      eventTypeId: 'market-intelligence.market-state.relative-strength',
      ownership: {},
      productIds: ['market-intelligence'],
      diagnostics: (entry) => entries.push(entry),
      seenUnclaimedProducers: new Set<string>(),
      now: '2026-12-08T00:00:00.000Z'
    })
    expect(decision).toEqual({ action: 'send' })
    expect(entries.map((entry) => entry.code)).toEqual(['unclaimed-producer'])
  })
})

describe('生产者门禁：诊断出口本身不出错', () => {
  it('没有诊断出口时不抛（运行期可能不接日志）', () => {
    const run = () =>
      evaluateProducerGate({
        producerId: 'market-intelligence.runMarketAnalysis',
        eventTypeId: 'platform.analysis.failed',
        ownership: {
          'market-intelligence.runMarketAnalysis': { productId: 'market-intelligence', platformDelivers: true }
        },
        productIds: ['market-intelligence'],
        seenUnclaimedProducers: new Set<string>(),
        now: '2026-12-08T00:00:00.000Z'
      })
    expect(run).not.toThrow()
  })
})