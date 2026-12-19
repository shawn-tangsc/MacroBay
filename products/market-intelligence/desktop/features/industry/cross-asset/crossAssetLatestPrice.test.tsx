import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { CrossAssetSnapshot } from '../../../../contracts/crossAssetObservationContracts'
import { AssetStatusRow } from './crossAssetStatusRows'
import { marketWatchText } from '@capabilities/market-watch/ui'

/**
 * 「最新」格只印实时报价（用户 2026-12-12 要求撤回回落标注）。
 *
 * 曾经做过「报价缺席 → 回落到最近收盘 + 标截止时刻」，但那一格宽 16%、又继承 `white-space: nowrap`，
 * 标注撑出列外压住了 15 分钟那一列（用户截图），已整段撤回。这条用例钉住撤回后的行为：
 * 报价缺席就是 `—`，而且格子不许再带回落那套属性——谁把它加回来（无论带不带标注），这条就红。
 */
const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset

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
    // 库里一直有最近收盘：撤回之后它**不许**再出现在最新格里（没有标注的收盘价会被读成实时价）。
    lastClosed: { index: { at: '2026-12-12T06:25:00.000Z', close: '643.51' }, btc: { at: '2026-12-12T06:25:00.000Z', close: '98654.3' }, eth: { at: '2026-12-12T06:25:00.000Z', close: '3412.55' } }
  } as CrossAssetSnapshot
}

const row = (snapshot: CrossAssetSnapshot) => renderToStaticMarkup(
  <table><tbody><AssetStatusRow id="btc" snapshot={snapshot} text={text} /></tbody></table>
)

describe('最新格：只印实时报价', () => {
  it('报价缺席：印「—」，不拿最近收盘顶替，也不出标注', () => {
    const html = row(snapshotOf({ quoteState: 'missing' }))
    expect(html).toContain('data-asset-price="btc">—<')
    expect(html).not.toContain('98654.3')
    expect(html).not.toContain('data-last-close-mark')
    expect(html).not.toContain('最近收盘')
  })

  it('报价在：印报价', () => {
    const html = row(snapshotOf({ quoteState: 'live', quotePrice: '98660.10' }))
    expect(html).toContain('98660.10')
  })

  it('格子不许再带回落那套属性（加回来就红）', () => {
    const html = row(snapshotOf({ quoteState: 'missing' }))
    expect(html).not.toContain('data-price-source')
    expect(html).not.toContain('data-last-closed-at')
  })
})
