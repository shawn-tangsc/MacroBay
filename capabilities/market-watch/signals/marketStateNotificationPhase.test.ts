import { beforeEach, describe, expect, it, vi } from 'vitest'

const { judgeSpy } = vi.hoisted(() => ({ judgeSpy: vi.fn() }))

// 判据本体替身：**只为数调用次数**，判定逻辑仍走真的那一份（不复制阈值）。
vi.mock('./marketStateLegRecovery', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./marketStateLegRecovery')>()
  return {
    ...actual,
    judgeMarketStateLegRecovery: (tick: Parameters<typeof actual.judgeMarketStateLegRecovery>[0]) => {
      judgeSpy(tick)
      return actual.judgeMarketStateLegRecovery(tick)
    }
  }
})

import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'
import { publishMarketStateNotifications } from './marketStateNotificationPhase'
import type { MarketStateNotificationDependencies } from './marketStateNotificationWiring'

/**
 * 一拍的通知相位（读状态 → 判据 → 落状态 → 一次提交）：判据确实跟着 tick 被调用，不是死代码；
 * 没有跨资产读口时整拍什么都不判、不落、不发。
 */
const ASOF = '2026-11-30T01:15:00.000Z'
const BUCKET = '2026-11-30T01:15:00.000Z'

function buildDeps(options: Readonly<{
  legStates?: Record<string, { state: 'read' } | { state: 'missing'; reason: 'gap' | 'failed' }>
  landed?: ReadonlyMap<string, Readonly<{ state: 'readable' | 'gap' | 'failed' }>>
  submit?: (request: NotificationSubmitRequest) => Promise<never>
  noReader?: boolean
}> = {}) {
  const submitted: NotificationSubmitRequest[] = []
  const landed: Array<Record<string, unknown>> = []
  const deps: MarketStateNotificationDependencies = {
    readLegStatus: async () => options.noReader === true
      ? undefined
      : {
          legStates: (options.legStates ?? { btc: { state: 'read' }, eth: { state: 'read' }, index: { state: 'read' }, dxy: { state: 'read' }, gold: { state: 'read' } }) as never,
          indexSource: 'proxy' as const
        },
    previousLanded: () => options.landed ?? new Map(),
    landLegStatus: entry => { landed.push(entry as never) },
    submitNotification: async (request) => {
      submitted.push(request)
      return (options.submit ?? (async () => ({ state: 'submitted' } as never)))(request)
    }
  }
  return { deps, submitted, landed }
}

beforeEach(() => judgeSpy.mockClear())

describe('market-state notification phase', () => {
  it('calls the leg-status judge once per tick and lands what it judged', async () => {
    const { deps, landed } = buildDeps()
    const seen = new Map<string, number>()
    await publishMarketStateNotifications(deps, ASOF, seen)
    expect(judgeSpy).toHaveBeenCalledTimes(1)
    // 五条腿都在这一拍判了 → 五条都落 readable，桶是这一拍。
    expect(landed).toHaveLength(5)
    expect(landed.every(entry => entry.bucket === BUCKET && entry.updatedAt === ASOF)).toBe(true)
    await publishMarketStateNotifications(deps, ASOF, seen)
    // 第二拍再调一次：判据跟着 tick 走，不是只跑一次就停。
    expect(judgeSpy).toHaveBeenCalledTimes(2)
  })

  it('does nothing at all when this assembly has no cross-asset reader', async () => {
    const { deps, submitted } = buildDeps({ noReader: true })
    await publishMarketStateNotifications(deps, ASOF, new Map())
    expect(judgeSpy).not.toHaveBeenCalled()
    expect(submitted).toEqual([])
  })
})
