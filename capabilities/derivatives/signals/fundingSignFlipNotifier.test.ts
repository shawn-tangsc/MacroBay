import { describe, expect, it, vi } from 'vitest'

import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { moduleSignalContract, type ModuleSignal } from '@capabilities/shared-contracts'
import type { FundingRateHistoryResult } from '../contracts/fundingRateHistoryContracts'
import {
  buildFundingSignFlipNotificationRequest,
  createFundingSignFlipNotifier,
  createSignalledFundingSignFlipRefresh,
  fundingSignalNotificationPolicy,
  selectFundingSignFlipNotificationCandidates
} from './fundingSignFlipNotifier'

const accepted: NotificationSubmitOutcome = { kind: 'accepted', recordId: 'record-1', levels: ['channel'], suppressedLevels: [] }
const settlementAt = '2026-11-28T00:00:00.000Z'
const asOf = '2026-11-28T00:10:00.000Z'
/** 与产品 manifest 的通知合并窗同值（2 小时）；能力测试不 import 产品，用本地常量钉住这条不变式。 */
const moduleSignalNotificationMergeWindowMs = 2 * 60 * 60 * 1_000

const signal = (overrides: Partial<ModuleSignal> = {}): ModuleSignal => ({
  version: moduleSignalContract.version,
  moduleId: 'funding-rate',
  ruleId: 'funding-sign-flip',
  asset: 'eth',
  severity: 'medium',
  observedAt: settlementAt,
  cadence: { kind: 'intraday', bucketMs: 8 * 60 * 60 * 1_000 },
  values: { ratePct: 0.007514, previousRatePct: -0.000422, turnedSign: 1 },
  dedupeKey: 'funding-rate:funding-sign-flip:eth:2026-11-28T00:00:00.000Z',
  readiness: 'available',
  triggerOwner: 'module-signal',
  ...overrides
})

const reading = (btc: { observedAt: string; ratePercent: number }[], eth: { observedAt: string; ratePercent: number }[]): FundingRateHistoryResult =>
  ({ state: 'available', asOf, btc, eth })

describe('funding sign flip notification', () => {
  it('renders the positive turn with four significant digits and the snapped settlement instant', () => {
    const request = buildFundingSignFlipNotificationRequest(signal(), 'Asia/Shanghai')
    expect(request).toBeDefined()
    const rendered = request!.rendered!
    // 0.007514 走一位小数会印成 `0.0%`，正文等于没写；四位有效数字才印得出来。
    expect(rendered['zh-CN']!.body).toBe('前值 −0.000422% → 现值 +0.007514%（11-28 08:00 GMT+8 结算）；费率由负转正，多头开始向空头付费')
    expect(rendered['en-US']!.body).toBe('−0.000422% → +0.007514% at the 11-28 08:00 GMT+8 settlement; funding turned positive, so longs now pay shorts')
    expect(rendered['zh-CN']!.title).toBe('🐶 戌狗 · 确认 / 记录｜ETH 资金费率转正')
    expect(rendered['en-US']!.title).toBe('🐶 Dog · Confirmed / recorded · ETH funding turned positive')
    for (const language of ['zh-CN', 'en-US'] as const) {
      expect(rendered[language]!.body).not.toContain('0.0%')
      expect(rendered[language]!.body).not.toContain('−-')
    }
  })

  it('mirrors the sentence when the rate turns negative', () => {
    const request = buildFundingSignFlipNotificationRequest(signal({
      values: { ratePct: -0.000422, previousRatePct: 0.007514, turnedSign: -1 }
    }), 'Asia/Shanghai')
    const rendered = request!.rendered!
    expect(rendered['zh-CN']!.title).toBe('🐶 戌狗 · 确认 / 记录｜ETH 资金费率转负')
    expect(rendered['zh-CN']!.body).toBe('前值 +0.007514% → 现值 −0.000422%（11-28 08:00 GMT+8 结算）；费率由正转负，空头开始向多头付费')
    expect(rendered['en-US']!.body).toBe('+0.007514% → −0.000422% at the 11-28 08:00 GMT+8 settlement; funding turned negative, so shorts now pay longs')
  })

  it('carries only the four dedupe components: no time, no direction', () => {
    const request = buildFundingSignFlipNotificationRequest(signal(), 'Asia/Shanghai')!
    expect(request.eventTypeId).toBe('market-intelligence.signal.triggered')
    expect(request.producerId).toBe('market-intelligence.collectSource')
    expect(request.dedupeVars).toEqual({
      builder: 'moduleSignal',
      moduleId: 'funding-rate',
      ruleId: 'funding-sign-flip',
      asset: 'eth',
      cadence: 'intraday'
    })
    expect(Object.keys(request.dedupeVars!).sort()).toEqual(['asset', 'builder', 'cadence', 'moduleId', 'ruleId'])
    expect(request.signalSeverity).toBe('medium')
    expect(request.occurredAt).toBe(settlementAt)
    // 成品句子由源头拼好，旧路径的键/参数一个都不带。
    expect(request.bodyVariant).toBeUndefined()
    expect(request.titleParams).toBeUndefined()
  })

  it('pins the freshness at 30 minutes and under the 2-hour merge window', () => {
    // 8 小时桶照抄 `2×桶` 会变 16 小时，比合并窗还长——同一结算点每 2 小时会再落一条新记录。
    expect(fundingSignalNotificationPolicy.freshnessMs).toBe(30 * 60 * 1_000)
    expect(fundingSignalNotificationPolicy.freshnessMs).toBeLessThan(moduleSignalNotificationMergeWindowMs)
  })

  it('refuses to render when the direction disagrees with the reading', () => {
    // 规则给转正、读数却是负的：规则自己矛盾，宁可不说也不印一句反话。
    expect(buildFundingSignFlipNotificationRequest(signal({
      values: { ratePct: -0.007514, previousRatePct: -0.000422, turnedSign: 1 }
    }), 'Asia/Shanghai')).toBeUndefined()
    // 前值同号说明这根本不是一次翻转。
    expect(buildFundingSignFlipNotificationRequest(signal({
      values: { ratePct: 0.007514, previousRatePct: 0.000422, turnedSign: 1 }
    }), 'Asia/Shanghai')).toBeUndefined()
    // 没有方向就不猜一个。
    expect(buildFundingSignFlipNotificationRequest(signal({
      values: { ratePct: 0.007514, previousRatePct: -0.000422 }
    }), 'Asia/Shanghai')).toBeUndefined()
  })

  it('only pushes fresh, readable, asset-carrying signals', async () => {
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => accepted)
    const notify = createFundingSignFlipNotifier({
      submit,
      timeZone: () => 'Asia/Shanghai',
      now: () => asOf,
      // 一个刚结算的翻转 + 一个 8 小时前的旧翻转：只有前一个该说话。
      readHistory: async () => ({
        state: 'available',
        asOf,
        btc: [
          { observedAt: '2026-11-27T16:00:00.000Z', ratePercent: -0.000422 },
          { observedAt: '2026-11-28T00:00:00.000Z', ratePercent: 0.007514 }
        ],
        eth: [
          { observedAt: '2026-11-27T08:00:00.000Z', ratePercent: -0.000422 },
          { observedAt: '2026-11-27T16:00:00.000Z', ratePercent: 0.007514 }
        ]
      })
    })
    const outcomes = await notify()
    expect(outcomes).toHaveLength(1)
    expect(submit).toHaveBeenCalledTimes(1)
    expect(submit.mock.calls[0]![0].dedupeVars).toMatchObject({ asset: 'btc' })
  })

  it('says nothing when the read failed, and never throws into the refresh path', async () => {
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => accepted)
    const notify = createFundingSignFlipNotifier({
      submit,
      timeZone: () => 'Asia/Shanghai',
      now: () => asOf,
      readHistory: async () => { throw new Error('store down') }
    })
    await expect(notify()).resolves.toEqual([])
    expect(submit).not.toHaveBeenCalled()
  })

  it('hangs the notifier on the existing refresh path, and keeps the collection result unchanged', async () => {
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => accepted)
    const refresh = vi.fn(async () => ({ state: 'unchanged' as const }))
    const wrapped = createSignalledFundingSignFlipRefresh({
      refresh,
      timeZone: () => 'Asia/Shanghai',
      submit,
      now: () => asOf,
      readHistory: async () => reading(
        [{ observedAt: '2026-11-27T16:00:00.000Z', ratePercent: -0.000422 }, { observedAt: settlementAt, ratePercent: 0.007514 }],
        [{ observedAt: '2026-11-27T16:00:00.000Z', ratePercent: 0.001 }, { observedAt: settlementAt, ratePercent: 0.002 }]
      )
    })
    await expect(wrapped.refresh()).resolves.toEqual({ state: 'unchanged' })
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(submit).toHaveBeenCalledTimes(1)

    // 来源关着（unavailable）：不推，采集结果原样返回。
    const offSubmit = vi.fn(async (_request: NotificationSubmitRequest) => accepted)
    const off = createSignalledFundingSignFlipRefresh({
      refresh: async () => ({ state: 'unavailable' as const }),
      timeZone: () => 'Asia/Shanghai',
      submit: offSubmit,
      now: () => asOf,
      readHistory: async () => reading([], [])
    })
    await expect(off.refresh()).resolves.toEqual({ state: 'unavailable' })
    expect(offSubmit).not.toHaveBeenCalled()
  })

  it('filters a stale settlement out of the candidate list', () => {
    const stale = signal({ observedAt: '2026-11-27T16:00:00.000Z' })
    expect(selectFundingSignFlipNotificationCandidates([stale], asOf)).toEqual([])
    expect(selectFundingSignFlipNotificationCandidates([signal()], asOf)).toHaveLength(1)
    // 读不到（unavailable）与没有资产都不该进候选，哪怕时间新鲜。
    expect(selectFundingSignFlipNotificationCandidates([signal({ readiness: 'unavailable' })], asOf)).toEqual([])
    expect(selectFundingSignFlipNotificationCandidates([signal({ asset: null as never })], asOf)).toEqual([])
  })
})
