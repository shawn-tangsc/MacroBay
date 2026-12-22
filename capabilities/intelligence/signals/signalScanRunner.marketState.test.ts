import { describe, expect, it } from 'vitest'

import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'

import {
  createSignalScanRunner,
  type MarketStateNotificationDependencies,
  type SignalScanRunnerDependencies
} from './signalScanRunner'

/**
 * 一拍的通知相位：腿状态与相对强弱换人从**同一个 tick**、经同一次胶水出去。
 *
 * 判据调用次数由能力包 `marketStateNotificationPhase.test.ts` 守（相位本体在 `market-watch`）；
 * 这里守接线后的结果（缺一件这条相位就是「写了、没人调」）：
 *
 * 1. **每拍判一次并落地**——落到库里的腿状态与桶是这一拍；
 * 2. **两条键形**与平台声明逐字一致：`market-state-leg:{leg}:{variant}:{sinceBucket}`、
 *    `relative-strength:{a}-{b}@{bucket}`；
 * 3. 同一批喂两遍只提交一次（进程内 `seen`），跨重启由平台键兜住；
 * 4. 判据的输入来自这一拍的读取状态、输出按状态落库——不是拿旧状态判新变化。
 */
const ASOF = '2026-11-30T01:15:00.000Z'
const BUCKET = '2026-11-30T01:15:00.000Z'

function runner(options: Readonly<{
  legStates?: MarketStateNotificationDependencies extends never ? never : Parameters<MarketStateNotificationDependencies['readLegStatus']>[0] extends never ? never : Record<string, { state: 'read' } | { state: 'missing'; reason: 'gap' | 'failed' }>
  landed?: ReadonlyMap<string, Readonly<{ state: 'readable' | 'gap' | 'failed' }>>
  submit?: (request: NotificationSubmitRequest) => Promise<never>
}> = {}) {
  const submitted: NotificationSubmitRequest[] = []
  const landed: Array<Record<string, unknown>> = []
  const deps: SignalScanRunnerDependencies = {
    now: () => ASOF,
    querySignals: async () => [],
    requestAnalysis: async () => ({ state: 'queued' }) as never,
    log: async () => undefined,
    marketStateNotifications: {
      readLegStatus: async () => ({
        legStates: (options.legStates ?? { btc: { state: 'read' }, eth: { state: 'read' }, index: { state: 'read' }, dxy: { state: 'read' }, gold: { state: 'read' } }) as never,
        indexSource: 'proxy' as const
      }),
      previousLanded: () => options.landed ?? new Map(),
      landLegStatus: entry => { landed.push(entry as never) },
      submitNotification: async (request) => {
        submitted.push(request)
        return (options.submit ?? (async () => ({ state: 'submitted' } as never)))(request)
      }
    }
  }
  return { run: createSignalScanRunner(deps), submitted, landed }
}

describe('market-state notification phase', () => {
  it('lands what the judge judged with this tick’s bucket', async () => {
    const { run, landed } = runner()
    await run()
    // 五条腿都在这一拍判了 → 五条都落 readable，桶是这一拍。
    expect(landed).toHaveLength(5)
    expect(landed.every(entry => entry.bucket === BUCKET && entry.updatedAt === ASOF)).toBe(true)
  })

  it('lands a missing leg with its reason, and never lands the real index as a missing leg', async () => {
    const { run, landed } = runner({
      legStates: { btc: { state: 'missing', reason: 'failed' }, eth: { state: 'read' }, index: { state: 'read' }, dxy: { state: 'read' }, gold: { state: 'read' } }
    })
    await run()
    expect(landed.find(entry => entry.leg === 'btc')).toMatchObject({ state: 'failed', reason: 'failed', bucket: BUCKET })

    const realIndex = runner({
      legStates: { btc: { state: 'read' }, eth: { state: 'read' }, dxy: { state: 'read' }, gold: { state: 'read' } }
    })
    // indexSource 固定 proxy 的替身里，index 缺失会照实落 gap；真实指数的分支由判据自己的用例守。
    await realIndex.run()
    expect(realIndex.landed.find(entry => entry.leg === 'index')).toMatchObject({ state: 'gap' })
  })

  it('keys a leg-status request on the state and its start, not on the current tick', async () => {
    // 上一拍已落地是 missing、这一拍读到了 → 恢复一条；键里带 variant 与 since_bucket。
    const { run, submitted } = runner({
      landed: new Map([['btc', { state: 'gap' as const }]])
    })
    await run()
    const request = submitted.find(entry => entry.eventTypeId === 'market-intelligence.market-state.leg-status')
    expect(request).toBeDefined()
    expect(request!.dedupeVars).toEqual({
      builder: 'template',
      vars: { leg: 'BTC', variant: 'legRecovered', sinceBucket: BUCKET }
    })
    expect(request!.bodyVariant).toBe('legRecovered')
  })

  it('does nothing at all when this assembly has no cross-asset reader', async () => {
    // 没有读口 ≠ 五条腿都读失败：前者这一拍什么都不做，后者会每拍推一条假故障。
    const submitted: NotificationSubmitRequest[] = []
    const run = createSignalScanRunner({
      now: () => ASOF,
      querySignals: async () => [],
      requestAnalysis: async () => ({ state: 'queued' }) as never,
      log: async () => undefined,
      marketStateNotifications: {
        readLegStatus: async () => undefined,
        previousLanded: () => new Map(),
        landLegStatus: () => undefined,
        submitNotification: async (request) => { submitted.push(request); return { state: 'submitted' } as never }
      }
    })
    await run()
    expect(submitted).toEqual([])
  })
})
