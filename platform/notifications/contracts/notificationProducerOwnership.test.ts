import { describe, expect, it } from 'vitest'

import { createNotificationProducerOwnership } from './notificationProducerOwnership'

describe('notification producer ownership', () => {
  it('maps claims to their product', () => {
    const ownership = createNotificationProducerOwnership({
      manifests: [
        { id: 'market-intelligence', notificationProducerClaims: ['market-intelligence.dailyBriefing'] }
      ]
    })
    expect(ownership['market-intelligence.dailyBriefing']).toEqual({ productId: 'market-intelligence' })
    expect(ownership['unclaimed']).toBeUndefined()
  })

  it('refuses a claim with another product prefix', () => {
    expect(() =>
      createNotificationProducerOwnership({
        manifests: [{ id: 'market-intelligence', notificationProducerClaims: ['other-product.job'] }]
      })
    ).toThrow(/notification-producer-claim-prefix-mismatch/)
  })

  it('refuses the same producer claimed twice', () => {
    expect(() =>
      createNotificationProducerOwnership({
        manifests: [
          { id: 'market-intelligence', notificationProducerClaims: ['market-intelligence.dailyBriefing'] },
          { id: 'market-intelligence', notificationProducerClaims: ['market-intelligence.dailyBriefing'] }
        ]
      })
    ).toThrow(/notification-producer-claim-conflict/)
  })

  it('refuses an empty claim instead of silently registering it', () => {
    expect(() =>
      createNotificationProducerOwnership({
        manifests: [{ id: 'market-intelligence', notificationProducerClaims: ['  '] }]
      })
    ).toThrow(/notification-producer-claim-empty/)
  })

  it('「产品自有、平台照发」登记成不让渡的那一档', () => {
    const ownership = createNotificationProducerOwnership({
      manifests: [
        {
          id: 'market-intelligence',
          notificationProducerPlatformDelivers: ['market-intelligence.runMarketAnalysis']
        }
      ]
    })
    expect(ownership['market-intelligence.runMarketAnalysis']).toEqual({
      productId: 'market-intelligence',
      platformDelivers: true
    })
  })

  it('同一 producerId 不能既 claim 又走「平台照发」：那是既让渡又不让渡', () => {
    expect(() =>
      createNotificationProducerOwnership({
        manifests: [
          {
            id: 'market-intelligence',
            notificationProducerClaims: ['market-intelligence.job'],
            notificationProducerPlatformDelivers: ['market-intelligence.job']
          }
        ]
      })
    ).toThrow(/notification-producer-claim-conflict/)
  })
})
