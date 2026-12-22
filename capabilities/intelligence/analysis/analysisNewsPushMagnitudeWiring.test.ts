import { describe, expect, it, vi } from 'vitest'

import { createNewsMaterialStore } from '../store/newsMaterialStore'
import { INTELLIGENCE_NOTIFICATION_EVENT_IDS } from '../contracts/intelligenceIdentity'
import { createNewsArrivalNotifier } from './analysisNewsPushMagnitudeWiring'

const ITEM = 'item-a'
const AT = '2026-10-24T12:00:00.000Z'

function materialsWith(numbers: Readonly<Record<string, number>>) {
  const store = createNewsMaterialStore(':memory:')
  store.append(
    Object.entries(numbers).map(([field, numValue]) => ({
      itemId: ITEM,
      field,
      source: 'interpretation' as const,
      numValue,
      at: AT
    }))
  )
  return store
}

function notice(overrides: Record<string, unknown> = {}) {
  return {
    itemId: ITEM,
    headline: 'SEC Approves Spot Ethereum ETF Options',
    sourceName: 'CoinDesk',
    publishedAt: '2026-10-24T12:30:00.000Z',
    timeZone: 'Asia/Shanghai',
    now: '2026-10-24T13:00:00.000Z',
    ...overrides
  }
}

describe('createNewsArrivalNotifier（到达提醒改读素材表，2026-12-19）', () => {
  it('素材里有量级就弹一次，事件 id 与标题原样传出', async () => {
    // 清单总分 33（深评门槛）→ 进列表，够弹。
    const store = materialsWith({ magnitude_score: 33, magnitude_s1: 3, magnitude_s5: 3 })
    const submit = vi.fn(async (_request: unknown) => ({ kind: 'accepted' as const }))

    await createNewsArrivalNotifier({ newsMaterials: () => store, submit })(notice())

    expect(submit).toHaveBeenCalledTimes(1)
    const request = submit.mock.calls[0]![0] as Record<string, unknown>
    expect(request.eventTypeId).toBe(INTELLIGENCE_NOTIFICATION_EVENT_IDS.newsItemArrived)
    expect(JSON.stringify(request)).toContain('SEC Approves Spot Ethereum ETF Options')
  })

  it('素材里没有量级就不弹（不回落 record.impactGrade / strength）', async () => {
    const store = materialsWith({ magnitude_s1: 3 })
    const submit = vi.fn(async () => ({ kind: 'accepted' as const }))

    await createNewsArrivalNotifier({ newsMaterials: () => store, submit })(notice())

    expect(submit).not.toHaveBeenCalled()
  })

  it('量级不够进列表就不弹（7 分，差一分）', async () => {
    const store = materialsWith({ magnitude_score: 7, magnitude_s1: 2, magnitude_s2: 2 })
    const submit = vi.fn(async () => ({ kind: 'accepted' as const }))

    await createNewsArrivalNotifier({ newsMaterials: () => store, submit })(notice())

    expect(submit).not.toHaveBeenCalled()
  })

  it('素材库没打开或读的时候抛了：不弹，也不把异常抛给调用方', async () => {
    const submit = vi.fn(async () => ({ kind: 'accepted' as const }))
    const unopened = createNewsArrivalNotifier({ newsMaterials: () => undefined, submit })
    await unopened(notice())

    const throwing = createNewsArrivalNotifier({
      newsMaterials: () => ({ listByItem: () => { throw new Error('db gone') } }) as never,
      submit
    })
    await throwing(notice())

    expect(submit).not.toHaveBeenCalled()
  })

  it('显式注入的 notificationEvent 仍可覆盖默认事件身份', async () => {
    const store = materialsWith({ magnitude_score: 33, magnitude_s1: 3, magnitude_s5: 3 })
    const submit = vi.fn(async (_request: unknown) => ({ kind: 'accepted' as const }))
    const custom = { eventTypeId: 'custom.news.arrived', action: undefined } as never

    await createNewsArrivalNotifier({
      newsMaterials: () => store,
      submit,
      notificationEvent: () => custom
    })(notice())

    expect((submit.mock.calls[0]![0] as Record<string, unknown>).eventTypeId).toBe('custom.news.arrived')
  })
})
