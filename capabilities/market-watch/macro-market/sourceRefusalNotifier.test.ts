import { afterEach, describe, expect, it } from 'vitest'

import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'

import { configureMarketWatchRuntimeAccess } from '../public-query/marketWatchRuntimeAccess'
import { notifySourceRefusal } from './sourceRefusalNotifier'

const notice = Object.freeze({
  sourceId: 'realmarketapi-market',
  symbols: Object.freeze(['DXY'])
})

function submitSpy(): { submit: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>; requests: NotificationSubmitRequest[] } {
  const requests: NotificationSubmitRequest[] = []
  return {
    requests,
    submit: async (request) => {
      requests.push(request)
      return { state: 'accepted' } as unknown as NotificationSubmitOutcome
    }
  }
}

afterEach(() => configureMarketWatchRuntimeAccess(undefined))

describe('source refusal notification deeplink product identity', () => {
  it('uses the product id injected through configure when the call site omits one', async () => {
    // 跨资产指数那条腿的调用点不显式传 productId，依赖统一 configure 注入的运行时身份。
    configureMarketWatchRuntimeAccess({ productId: 'crypto' } as never)
    const { submit, requests } = submitSpy()

    await notifySourceRefusal(submit, notice, '2026-12-22T04:00:00.000Z')

    expect(requests).toHaveLength(1)
    expect(requests[0]?.actions?.[0]?.deeplink).toMatchObject({
      scope: 'product',
      productId: 'crypto',
      settingsDrawer: { productId: 'crypto', menuId: 'sources' }
    })
  })

  it('does not send a wrong-name deeplink when no product id is injected', async () => {
    const { submit, requests } = submitSpy()

    await notifySourceRefusal(submit, notice, '2026-12-22T04:00:00.000Z')

    expect(requests).toEqual([])
  })
})
