import { renderToStaticMarkup } from 'react-dom/server'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { describe, expect, it } from 'vitest'

import { productText } from '../../../shared/i18n/productText'
import type { CrossAssetSnapshot } from '../../../../contracts/crossAssetObservationContracts'
import { AssetStatusRow } from './crossAssetStatusRows'

/**
 * 「最新」这一格（Chief 2026-12-12）：实时报价缺席时**回落到最近收盘**，并标出那根收盘的时刻。
 *
 * 现有实现只认 `snapshot.quotes[asset]`，缺了就印 `—`；同一张表里纳指那行早就写成
 * `live ?? lastClosed?.close`。BTC/ETH 两行漏了这条回落，于是实时流一断，最新格空着，
 * 而库里那根 06:25Z 的收盘一直在。
 */
const text = productText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset

function snapshotOf(input: Readonly<{ quoteState: 'missing' | 'live'; quotePrice?: string }>): CrossAssetSnapshot {
  const returns = { '5m': { state: 'available' as const, value: 0.05 }, '15m': { state: 'available' as const, value: 0.21 },
    '1h': { state: 'available' as const, value: 0.16 }, '4h': { state: 'available' as const, value: 0.2 },
    '24h': { state: 'available' as const, value: 2.09 }, '7d': { state: 'available' as const, value: 6.44 } }
  return {
    schemaVersion: 1, mode: 'current', servedAt: '2026-12-12T06:31:00.000Z', asOf: '2026-12-12T06:31:00.000Z',
    range: '24h', analysisEnd: '2026-12-12T06:30:00.000Z', windowStart: '2026-12-11T06:30:00.000Z',
    historyCoverage: { index: { count: 1, expectedCount: 1, complete: true }, btc: { count: 1, expectedCount: 1, complete: true }, eth: { count: 1, expectedCount: 1, complete: true } },
    curves: { index: [], btc: [], eth: [] },
    closedReturns: { index: returns, btc: returns, eth: returns },
    correlations: { indexBtc: { state: 'unavailable', reason: 'insufficient', sampleCount: 0, expectedCount: 288 }, indexEth: { state: 'unavailable', reason: 'insufficient', sampleCount: 0, expectedCount: 288 } },
    relativeReturns: { btcMinusIndex: { state: 'unavailable', reason: 'insufficient' }, ethMinusBtc: { state: 'unavailable', reason: 'insufficient' } },
    indexSource: 'proxy',
    quotes: {
      index: { state: 'live', price: '643.53', tradedAtMs: Date.parse('2026-12-12T06:30:00.000Z'), receivedAtMs: Date.parse('2026-12-12T06:30:01.000Z') },
      btc: input.quoteState === 'live' && input.quotePrice !== undefined
        ? { state: 'live', price: input.quotePrice, tradedAtMs: Date.parse('2026-12-12T06:30:00.000Z'), receivedAtMs: Date.parse('2026-12-12T06:30:01.000Z') }
        : { state: 'missing' },
      eth: { state: 'missing' }
    },
    lastClosed: { index: { at: '2026-12-12T06:25:00.000Z', close: '643.51' }, btc: { at: '2026-12-12T06:25:00.000Z', close: '98654.3' }, eth: { at: '2026-12-12T06:25:00.000Z', close: '3412.55' } }
  } as CrossAssetSnapshot
}

const inUtc = (element: React.ReactElement) => renderToStaticMarkup(<ShellTimeZoneProvider timeZone="UTC">{element}</ShellTimeZoneProvider>)

describe('最新格：实时报价缺席时回落到最近收盘，并标出那根收盘的时刻', () => {
  it('报价缺席：印最近收盘，并标注截止时刻', () => {
    const html = inUtc(
      <table><tbody><AssetStatusRow id="btc" snapshot={snapshotOf({ quoteState: 'missing' })} text={text} /></tbody></table>
    )
    expect(html).toContain('data-asset-price="btc"')
    expect(html).not.toContain('>—<')
    expect(html).toContain('98654.30')
    expect(html).toContain('data-price-source="last-closed"')
    // 与 analysisEnd（06:30Z）同一显示日：只写 HH:mm。
    expect(html).toContain('最近收盘 06:25')
  })

  it('报价在：印报价，不出现收盘标注', () => {
    const html = inUtc(
      <table><tbody><AssetStatusRow id="btc" snapshot={snapshotOf({ quoteState: 'live', quotePrice: '98660.10' })} text={text} /></tbody></table>
    )
    expect(html).toContain('98660.10')
    expect(html).toContain('data-price-source="quote"')
    expect(html).not.toContain('data-price-source="last-closed"')
  })

  it('跨天：补上 MM-dd，否则昨天的收盘会被读成今天的', () => {
    const snapshot = snapshotOf({ quoteState: 'missing' })
    // 上一交易日收盘（11-30 23:05Z）：与 analysisEnd 不同显示日，必须带日期。
    ;(snapshot.lastClosed as Record<string, unknown>).btc = { at: '2026-11-30T23:05:00.000Z', close: '98654.3' }
    const html = inUtc(
      <table><tbody><AssetStatusRow id="btc" snapshot={snapshot} text={text} /></tbody></table>
    )
    expect(html).toContain('最近收盘 11-30 23:05')
  })
})
