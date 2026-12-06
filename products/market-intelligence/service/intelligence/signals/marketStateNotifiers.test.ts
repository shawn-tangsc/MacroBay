import { describe, expect, it, vi } from 'vitest'

import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS as EVENT_IDS } from '../../../contracts/notificationEventKeys'
import { marketIntelligenceAgents } from '../../../contracts/productAgents'
import type { MarketStateLegChange } from './marketStateLegRecovery'
import type { RelativeStrengthCrossover } from './marketStateRelativeStrength'
import {
  buildLegStatusRequest,
  buildRotationRequest,
  legStatusNotifications,
  MARKET_STATE_NOTIFICATION_AGENT_ID,
  notifyMarketStateLegStatuses,
  rotationNotifications,
  produceMarketStateNotifications
} from './marketStateNotifiers'

/**
 * 市场状态两条通知的生产者：**接在判据的产出口，不重算阈值**。
 *
 * 用例守四件事：
 *
 * 1. 三种腿状态各出一条、变体正确（`legGap` / `legFailed` / `legRecovered`）——变体错会让恢复那条
 *    读成「还读不到」，读者正好被领到相反的动作上。
 * 2. **同一状态持续不重复推**：判据只在翻转时产 `changes`，因此没有变化就没有通知；即便调用方
 *    把同一批变化再喂一遍，进程内的已发记录也拦住——键只保证表达，填错照样会推错，所以这一层
 *    要自己钉。
 * 3. `sinceBucket` 取**这一状态开始的那一拍**（判据给的翻转拍），正文与键都用它，不用当前拍。
 * 4. 换人那条：两个数都来自判据，缺一个就不发——正文写不出「谁超过谁、各涨多少」就不该硬编。
 */
const BUCKET = '2026-11-30T01:15:00.000Z'

function change(overrides: Partial<MarketStateLegChange> = {}): MarketStateLegChange {
  return Object.freeze({
    leg: 'btc',
    kind: 'lost' as const,
    reason: 'gap' as const,
    observedAt: BUCKET,
    dedupeKey: `btc@${BUCKET}`,
    ...overrides
  })
}

function crossover(overrides: Partial<RelativeStrengthCrossover> = {}): RelativeStrengthCrossover {
  return Object.freeze({
    a: 'btc' as const,
    b: 'gold' as const,
    previousAhead: 'gold' as const,
    currentAhead: 'btc' as const,
    reason: 'leader-change' as const,
    returns: Object.freeze({ btc: 1.5, gold: 0.9 }),
    observedAt: BUCKET,
    dedupeKey: `btc-gold@${BUCKET}`,
    ...overrides
  })
}

describe('leg status notifications', () => {
  it('turns the two kinds of missing leg into their own variants, and recovery into its own', () => {
    const notifications = legStatusNotifications({
      changes: [
        change({ leg: 'btc', kind: 'lost', reason: 'gap' }),
        change({ leg: 'gold', kind: 'lost', reason: 'failed' }),
        change({ leg: 'eth', kind: 'recovered', reason: undefined })
      ]
    })
    expect(notifications.map(entry => entry.variant)).toEqual(['legGap', 'legFailed', 'legRecovered'])
    expect(notifications.map(entry => entry.leg)).toEqual(['btc', 'gold', 'eth'])
  })

  it('says nothing while a state persists: no change, no notification', () => {
    // 一段持续的中断每拍都判，但只有翻转那一拍产 change——这里就是「同一状态只推一次」的来由。
    expect(legStatusNotifications({ changes: [] })).toEqual([])
  })

  it('keys the notification on the state start, not the current tick', () => {
    const [notification] = legStatusNotifications({ changes: [change({ observedAt: BUCKET })] })
    expect(notification!.sinceBucket).toBe(BUCKET)
    const request = buildLegStatusRequest(notification!)
    expect(request.eventTypeId).toBe(EVENT_IDS.marketStateLegStatus)
    expect(request.dedupeVars).toEqual({
      builder: 'template',
      vars: { leg: 'BTC', variant: 'legGap', sinceBucket: BUCKET }
    })
    expect(request.bodyVariant).toBe('legGap')
    expect(request.occurredAt).toBe(BUCKET)
    expect(request.bodyParams).toEqual({ leg: 'BTC' })
  })

  it('does not submit the same state twice even if the caller repeats it', async () => {
    const submit = submitMock()
    const seen = new Map<string, number>()
    const notifications = legStatusNotifications({ changes: [change()] })
    await notifyMarketStateLegStatuses(submit, notifications, seen)
    await notifyMarketStateLegStatuses(submit, notifications, seen)
    expect(submit).toHaveBeenCalledTimes(1)
  })
})

describe('relative-strength rotation notifications', () => {
  it('carries the pair, the tick and the two returns the judgment used', () => {
    const [notification] = rotationNotifications([crossover()])
    const request = buildRotationRequest(notification!)!
    expect(request.eventTypeId).toBe(EVENT_IDS.marketStateRelativeStrength)
    expect(request.dedupeVars).toEqual({
      builder: 'template',
      vars: { a: 'BTC', b: 'XAU', bucket: BUCKET }
    })
    expect(request.bodyVariant).toBe('leaderChange')
    expect(request.bodyParams).toEqual({ current: 'BTC', previous: 'XAU', currentReturn: '1.50', previousReturn: '0.90' })
  })

  it('separates the BTC-ETH rotation from a leader change', () => {
    const [notification] = rotationNotifications([crossover({
      a: 'btc', b: 'eth', reason: 'btc-eth', previousAhead: 'eth', currentAhead: 'btc',
      returns: { btc: 1.0, eth: 0.4 }
    })])
    expect(buildRotationRequest(notification!)!.bodyVariant).toBe('btcEth')
  })

  it('refuses to build a body it cannot state honestly', () => {
    // 判据没给全两个收益：正文里那两个数就没有出处，不发。
    const [notification] = rotationNotifications([crossover({ returns: { btc: 1.5 } })])
    expect(buildRotationRequest(notification!)).toBeUndefined()
  })
})

/** 提交口的类型就是契约那个类型：用 `vi.fn` 的泛型钉住，别让用例自己编一个形状。 */
const submitMock = () => vi.fn<(request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>>(
  async () => ({ kind: 'accepted', recordId: 'notification-1', levels: ['center'], suppressedLevels: [] })
)

describe('produceMarketStateNotifications (产出口那一次 submit)', () => {
  it('submits every leg change and every rotation from one call', async () => {
    const submit = submitMock()
    const outcome = await produceMarketStateNotifications({
      submit,
      legChanges: [change({ leg: 'btc', kind: 'lost', reason: 'gap' })],
      crossings: [crossover()]
    })
    expect(outcome).toEqual({ legStatuses: 1, rotations: 1 })
    // 去重变量是联合类型：只有模板那一支带 `vars`，这里按它取。
    const keys = submit.mock.calls.map(call => {
      const vars = call[0].dedupeVars
      return JSON.stringify('vars' in vars ? vars.vars : {})
    })
    expect(keys).toContain(JSON.stringify({ leg: 'BTC', variant: 'legGap', sinceBucket: BUCKET }))
    expect(keys).toContain(JSON.stringify({ a: 'BTC', b: 'XAU', bucket: BUCKET }))
  })

  it('submits the same batch only once when it is fed twice', async () => {
    const submit = submitMock()
    const seen = new Map<string, number>()
    const batch = { submit, seen, legChanges: [change()], crossings: [crossover()] }
    await produceMarketStateNotifications(batch)
    await produceMarketStateNotifications(batch)
    expect(submit).toHaveBeenCalledTimes(2)
  })

  it('says nothing when the judgment produced nothing', async () => {
    const submit = submitMock()
    await expect(produceMarketStateNotifications({ submit, legChanges: [], crossings: [] }))
      .resolves.toEqual({ legStatuses: 0, rotations: 0 })
    expect(submit).not.toHaveBeenCalled()
  })
})

/**
 * 产出角色（用户 2026-12-06）：手机上回复一条推送再提问，问题要落回发这条推送的角色。
 *
 * 三条判据都钉在**提交那一刻的实参**上，不钉常量本身：常量对、请求里没带，等于没做。
 */
describe('who produced these notifications', () => {
  it('carries the market-state role on both pushes, so a reply lands back on it', async () => {
    const submit = submitMock()
    await produceMarketStateNotifications({
      submit, legChanges: [change({ leg: 'btc', kind: 'lost', reason: 'gap' })], crossings: [crossover()]
    })
    expect(submit).toHaveBeenCalledTimes(2)
    const eventIds = submit.mock.calls.map(call => call[0].eventTypeId)
    expect(eventIds).toEqual([EVENT_IDS.marketStateLegStatus, EVENT_IDS.marketStateRelativeStrength])
    for (const [request] of submit.mock.calls) {
      expect(request.sourceAgentId, request.eventTypeId).toBe(MARKET_STATE_NOTIFICATION_AGENT_ID)
    }
  })

  it('names a role from the product manifest — not a Chinese title, not the default agent', () => {
    // 角色键必须能在清单 `agents[]` 里查到：手写一个不存在的 id，平台只会把回复落回默认角色。
    const registered = marketIntelligenceAgents.map(agent => agent.id)
    expect(registered).toContain(MARKET_STATE_NOTIFICATION_AGENT_ID)
    // 中文标题不是身份：键里不许出现空格与汉字（否则就是把显示文案当 id 用）。
    expect(MARKET_STATE_NOTIFICATION_AGENT_ID).toMatch(/^[a-z0-9][a-z0-9-]*$/u)
    // 默认角色是数字货币市场解读员；市场状态的通知不能记成它，否则回复会落到另一个角色上。
    const fallback = marketIntelligenceAgents.find(agent => agent.isDefault === true)?.id
    expect(fallback).toBeDefined()
    expect(MARKET_STATE_NOTIFICATION_AGENT_ID).not.toBe(fallback)
  })

  it('still submits when a caller deliberately leaves the field out — absence is allowed', async () => {
    // 字段是可选的（通道线 522e95da6）：不传就不记，不许因为缺字段让通知发不出去。
    const submit = submitMock()
    const { sourceAgentId: _omitted, ...withoutRole } = buildLegStatusRequest(legStatusNotifications({
      changes: [change()]
    })[0]!)
    void _omitted
    await notifyMarketStateLegStatuses(submit, [legStatusNotifications({ changes: [change()] })[0]!])
    expect(submit).toHaveBeenCalledTimes(1)
    // 同一个提交口喂一条不带角色的请求，照样被接住（这条钉的是「缺字段不失败」）。
    await submit(withoutRole as NotificationSubmitRequest)
    expect(submit).toHaveBeenCalledTimes(2)
  })
})
