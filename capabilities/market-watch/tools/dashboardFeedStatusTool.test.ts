import { afterEach, describe, expect, it } from 'vitest'

import {
  dashboardFeedStatusTool,
  handleGetDashboardFeedStatus,
  setDashboardFeedStatusToolReader
} from './dashboardFeedStatusTool'

afterEach(() => {
  setDashboardFeedStatusToolReader(undefined)
})

describe('get_dashboard_feed_status capability tool', () => {
  it('declares the read-only metadata the platform registers', () => {
    expect(dashboardFeedStatusTool).toMatchObject({
      readOnly: true,
      requiresTemporalBoundary: false,
      requiresApproval: 'never',
      handlerKey: 'get-dashboard-feed-status',
      timeoutMs: 5_000
    })
    expect(dashboardFeedStatusTool.outputSchema).toMatchObject({
      properties: { state: { enum: ['available', 'empty', 'unavailable'] } }
    })
  })

  it('fails closed to unavailable when the dashboard reader is not wired', async () => {
    await expect(handleGetDashboardFeedStatus()).resolves.toEqual({ state: 'unavailable', feeds: [] })
  })

  it('answers from the injected dashboard feed reader', async () => {
    setDashboardFeedStatusToolReader(async () => [
      { sourceId: 'binance-futures-positioning', enabled: true, hasCredential: true, lastSuccessAtMs: 1 }
    ])
    await expect(handleGetDashboardFeedStatus()).resolves.toEqual({
      state: 'available',
      feeds: [{ sourceId: 'binance-futures-positioning', enabled: true, hasCredential: true, lastSuccessAtMs: 1 }]
    })
  })
})
