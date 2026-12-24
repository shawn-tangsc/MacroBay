import { describe, expect, it } from 'vitest'

import {
  signApprovals,
  type SignedApprovalDocument
} from '@platform/notifications/contracts/approvalCanonical'

import {
  MARKET_INTELLIGENCE_NOTIFICATION_APPROVALS,
  SIGNATURE,
  SIGNED_AT,
  SIGNED_BY
} from './notificationApprovals'

/**
 * 批准表签名自检（签署人守卫）：批准行只能由签署人改；改了不重签，这里立刻红。
 *
 * 规范化规则在 `@platform/notifications/contracts/approvalCanonical`（唯一实现）：
 * 每条批准只带三个键，缺 `surfaceGroup` 按 `null` 进哈希。
 */
const events = Object.fromEntries(
  Object.entries(MARKET_INTELLIGENCE_NOTIFICATION_APPROVALS).map(([eventId, entry]) => [
    eventId,
    {
      approvedBypassQuietHours: entry.approvedBypassQuietHours,
      approvedDisruptionLevels: entry.approvedDisruptionLevels,
      surfaceGroup: entry.surfaceGroup ?? null
    }
  ])
)

const document: SignedApprovalDocument = {
  formatVersion: 1,
  signedBy: SIGNED_BY,
  signedAt: SIGNED_AT,
  events
}

describe('notification approvals signature', () => {
  it('matches the current approval table (re-sign after any row change)', () => {
    expect(signApprovals(document)).toBe(SIGNATURE)
  })

  it('keeps the five event-trade notifications approved for center + toast + channel', () => {
    for (const eventId of [
      'market-intelligence.event-trade.scheduled-conclusion',
      'market-intelligence.event-trade.sudden-conclusion',
      'market-intelligence.event-trade.stop-triggered',
      'market-intelligence.event-trade.wait-triggered',
      'market-intelligence.event-trade.expiry-review'
    ]) {
      expect(MARKET_INTELLIGENCE_NOTIFICATION_APPROVALS[eventId]).toEqual({
        approvedDisruptionLevels: ['center', 'toast', 'channel'],
        approvedBypassQuietHours: false
      })
    }
  })
})
