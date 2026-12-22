import { describe, expect, it } from 'vitest'

import type { DashboardCapitalConditionsState } from './capitalConditionsModel'
import { capitalCardBlocks, capitalCardStatusTone, type CapitalCardBlockState } from './capitalCardStatusTone'

/**
 * 警告灯判据的**唯一实现**在 `capitalCardStatusTone`：这组用例逐个组合钉死，
 * 组件只调用、不再自己写一份（三块状态来自三处不同来源，写两处迟早分叉）。
 */
type Available = Extract<DashboardCapitalConditionsState, { state: 'available' }>

const off = (sourceLabel: string): { sourceLabel: string; onOpenSources: () => void } => ({
  sourceLabel,
  onOpenSources: () => undefined
})

function available(overrides: Partial<Available> = {}): Available {
  return {
    state: 'available',
    conclusion: 'partial',
    observedAt: '2026-12-09T01:14:00.000Z',
    currentUsd: '$279.4B',
    stablecoinSeries: {
      totalUsd: '$279.4B',
      asOfDay: '2026-12-08',
      windows: [{ days: 1, flow: '+$790.4M', percent: '+0.28%' }]
    },
    todayTotalUsd: '$280.1B',
    flowHistory: { state: 'available', rows: [{ tradingDate: '2026-12-09', funds: 702_600_000 }] },
    etfReading: {
      state: 'available',
      comparison: { state: 'aligned' },
      coverage: []
    },
    ...overrides
  }
}

const blocks = (
  stablecoin: CapitalCardBlockState,
  etf: CapitalCardBlockState,
  flows: CapitalCardBlockState
): Parameters<typeof capitalCardStatusTone>[0] => ({ stablecoin, etf, flows })

describe('the capital card warning light', () => {
  it('is ok only when all three blocks read fresh', () => {
    expect(capitalCardStatusTone(blocks('reading', 'reading', 'reading'))).toBe('ok')
  })

  it('is muted when every block is switched off, and warn when only some are', () => {
    // 用户 2026-12-09：全关 = 整卡不可用（muted）；有一块没关就还有东西在读（warn）。
    expect(capitalCardStatusTone(blocks('disabled', 'disabled', 'disabled'))).toBe('muted')
    expect(capitalCardStatusTone(blocks('unwired', 'unwired', 'unwired'))).toBe('muted')
    expect(capitalCardStatusTone(blocks('reading', 'disabled', 'disabled'))).toBe('warn')
  })

  it('is bad only when both sources are unreachable', () => {
    // 用户 2026-12-09（ui-rules §5）：红＝这张卡依赖的源**全都**调不通；一红一绿不算红。
    // 这张卡的两个源是稳定币、BTC/ETH ETF（资金流图由两者的日流合起来画，不算第三个源）。
    expect(capitalCardStatusTone(blocks('failed', 'failed', 'failed'))).toBe('bad')
    expect(capitalCardStatusTone(blocks('failed', 'failed', 'reading'))).toBe('bad')
    // 只烂一个源 → 黄：另一个源还在读，读者别的东西还能看。
    expect(capitalCardStatusTone(blocks('failed', 'reading', 'reading'))).toBe('warn')
    expect(capitalCardStatusTone(blocks('reading', 'failed', 'failed'))).toBe('warn')
    // 一个源不通、另一个源本来就没启用：也不是全不通 → 黄，不是红。
    expect(capitalCardStatusTone(blocks('failed', 'disabled', 'disabled'))).toBe('warn')
  })

  it('treats a missing flow chart as a degraded block, not as a dead source', () => {
    // 资金流图缺数（稳定币日流缺席/两支源都读不到）时，两个源自己可能都还在读：黄，不押红。
    expect(capitalCardStatusTone(blocks('reading', 'reading', 'failed'))).toBe('warn')
  })

  it('treats a partial read and an old reading as warn, not as a failure', () => {
    expect(capitalCardStatusTone(blocks('reading', 'partial', 'reading'))).toBe('warn')
    expect(capitalCardStatusTone(blocks('stale', 'stale', 'stale'))).toBe('warn')
    expect(capitalCardStatusTone(blocks('reading', 'stale', 'reading'))).toBe('warn')
  })
})

describe('projecting the three block states from one available snapshot', () => {
  it('reads fresh when both halves and the flow history are present', () => {
    expect(capitalCardBlocks(available())).toEqual({ stablecoin: 'reading', etf: 'reading', flows: 'reading' })
    expect(capitalCardStatusTone(capitalCardBlocks(available()))).toBe('ok')
  })

  it('marks the block the reader switched off, and the flow block that shares its source', () => {
    expect(capitalCardBlocks(available(), { etf: off('ETF') })).toEqual({
      stablecoin: 'reading', etf: 'disabled', flows: 'disabled'
    })
    expect(capitalCardBlocks(available(), { stablecoin: off('稳定币') })).toEqual({
      stablecoin: 'disabled', etf: 'reading', flows: 'reading'
    })
    // 两格都关：整卡没有一块在读 → muted。
    expect(capitalCardStatusTone(capitalCardBlocks(available(), {
      stablecoin: off('稳定币'), etf: off('ETF')
    }))).toBe('muted')
  })

  it('calls a missing stablecoin series or an unreadable ETF half a failure', () => {
    expect(capitalCardBlocks(available({ stablecoinSeries: undefined })).stablecoin).toBe('failed')
    const unreadable = available({
      etfReading: { state: 'unreadable', comparison: { state: 'unaligned', reason: 'source-unreadable' }, coverage: [] },
      flowHistory: undefined
    })
    expect(capitalCardBlocks(unreadable)).toEqual({ stablecoin: 'reading', etf: 'failed', flows: 'failed' })
    // 只有一个源不通 → 黄（不是红）。
    expect(capitalCardStatusTone(capitalCardBlocks(unreadable))).toBe('warn')
  })

  it('is bad when neither the stablecoin nor the ETF source can be read', () => {
    const neither = available({
      stablecoinSeries: undefined,
      etfReading: { state: 'unreadable', comparison: { state: 'unaligned', reason: 'source-unreadable' }, coverage: [] },
      flowHistory: undefined
    })
    expect(capitalCardBlocks(neither)).toEqual({ stablecoin: 'failed', etf: 'failed', flows: 'failed' })
    expect(capitalCardStatusTone(capitalCardBlocks(neither))).toBe('bad')
  })

  it('keeps a one-sided ETF read and a short flow window at warn', () => {
    const partial = available({ etfReading: { state: 'partial', comparison: { state: 'unaligned', reason: 'asset-missing' }, coverage: [] } })
    expect(capitalCardBlocks(partial).etf).toBe('partial')
    const short = available({ flowHistory: { state: 'not-yet', availableDays: 3 } })
    expect(capitalCardBlocks(short).flows).toBe('partial')
    expect(capitalCardStatusTone(capitalCardBlocks(short))).toBe('warn')
  })

  it('marks kept-from-before readings as stale so the light never claims they are fresh', () => {
    const stale = available({ stale: true })
    expect(capitalCardBlocks(stale)).toEqual({ stablecoin: 'stale', etf: 'stale', flows: 'stale' })
    expect(capitalCardStatusTone(capitalCardBlocks(stale))).toBe('warn')
  })
})
