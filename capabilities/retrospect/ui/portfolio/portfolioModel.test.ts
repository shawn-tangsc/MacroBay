import { describe, expect, it } from 'vitest'

import type { ExchangeSlotView } from '../../contracts/connectionState'
import type { PortfolioConnectionView } from '../../contracts/portfolioSnapshot'
import { connectionLightTone, liquidationBuffer } from './portfolioModel'

function slot(overrides: Partial<ExchangeSlotView> = {}): ExchangeSlotView {
  return {
    exchangeId: 'binance', displayName: { 'zh-CN': '币安', 'en-US': 'Binance' },
    connectionId: 'binance-primary', status: 'ready', enabled: true, hasCredentials: true,
    credentialFields: [], permissions: [], failureCode: null, writeFlags: [], syncPolicy: null,
    effectivePolicy: 'balanced', tradeSyncEnabled: true, lastTestAt: null, lastSuccessAt: null,
    lastError: null, lastSnapshotAt: null, lastResyncAt: null, lastTradeSyncAt: null,
    tradeSyncComplete: null, streams: [], ...overrides
  }
}

function view(overrides: Partial<PortfolioConnectionView> = {}): PortfolioConnectionView {
  return {
    connectionId: 'binance-primary', exchangeId: 'binance',
    displayName: { 'zh-CN': '币安', 'en-US': 'Binance' },
    observedAt: '2026-12-23T00:00:00.000Z', fetchedAt: '2026-12-23T00:00:00.000Z',
    freshness: 'fresh', availability: 'fresh', snapshotStatus: 'complete', missingReasons: [],
    lastErrorCode: null, historical: false, accounts: [], ...overrides
  }
}

describe('交易所连接信号灯与缓冲百分比（B2-18/B2-19）', () => {
  it('四档映射：停用/清除/无凭据 muted；失败或 unavailable bad；过期/部分/未同步/测试中 warn；健康 ok', () => {
    expect(connectionLightTone(undefined, view())).toBe('muted')
    expect(connectionLightTone(slot({ enabled: false }), view())).toBe('muted')
    expect(connectionLightTone(slot({ hasCredentials: false, connectionId: null }), view())).toBe('muted')
    expect(connectionLightTone(slot({ status: 'failed' }), view())).toBe('bad')
    expect(connectionLightTone(slot(), view({ availability: 'unavailable' }))).toBe('bad')
    for (const availability of ['never-synced', 'syncing', 'stale', 'partial'] as const) {
      expect(connectionLightTone(slot(), view({ availability }))).toBe('warn')
    }
    expect(connectionLightTone(slot(), view({ freshness: 'stale' }))).toBe('warn')
    expect(connectionLightTone(slot(), view({ snapshotStatus: 'partial' }))).toBe('warn')
    expect(connectionLightTone(slot(), view({ lastErrorCode: 'network-error' }))).toBe('warn')
    expect(connectionLightTone(slot({ lastError: { code: 'rate-limited', at: '2026-12-23T00:00:00.000Z' } }), view())).toBe('warn')
    expect(connectionLightTone(slot({ status: 'testing' }), view())).toBe('warn')
    expect(connectionLightTone(slot(), view())).toBe('ok')
    // 停用/清除优先于旧的失败/历史视图
    expect(connectionLightTone(slot({ enabled: false, status: 'failed' }), view({ availability: 'unavailable' }))).toBe('muted')
  })

  it('强平缓冲用共享百分比 formatter（4 位有效数字），不输出 2 位 toFixed 旧格式', () => {
    expect(liquidationBuffer('3100', '2500')).toBe('19.35%')
    expect(liquidationBuffer('100', '99.999')).toBe('0.001%')
    expect(liquidationBuffer(null, '2500')).toBeNull()
    expect(liquidationBuffer('0', '2500')).toBeNull()
  })
})
