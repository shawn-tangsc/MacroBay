import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { configureMarketWatchRuntime } from '../analysis/marketStateSnapshot'
import { unifiedRuntimePorts } from '../analysis/__fixtures__/unifiedRuntimePorts'
import { readMacroMarketSeries } from './macroMarketSeriesReads'
import { seedMacroMarket } from '../analysis/__fixtures__/unifiedRuntimePorts'

vi.mock('electron', () => ({ net: { fetch: () => Promise.reject(new Error('offline-in-test')) } }))

const AS_OF = '2026-12-26T00:00:00.000Z'
const tempDirs: string[] = []

afterEach(() => {
  configureMarketWatchRuntime(undefined)
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function wired() {
  const dataDir = mkdtempSync(join(tmpdir(), 'mw-macro-series-'))
  tempDirs.push(dataDir)
  const base = Date.parse('2026-12-25T00:00:00.000Z')
  seedMacroMarket(dataDir, [
    { series: 'xau-usd', atMs: base, value: 2650.5, observedAtMs: base },
    { series: 'xau-usd', atMs: base + 3_600_000, value: 2652.25, observedAtMs: base + 3_600_000 },
    { series: 'dxy-synthetic', atMs: base, value: 108.2, observedAtMs: base },
    { series: 'dxy-real', atMs: base, value: 108.1, observedAtMs: base }
  ])
  configureMarketWatchRuntime(unifiedRuntimePorts({ dataDir, asOf: AS_OF }))
}

describe('宏观行情序列读口：只读宏库原值、真值 / 合成标的清楚', () => {
  it('黄金序列：点按时刻升序、ISO 时刻，不标合成；合成美元只对 dxy-synthetic 标 synthetic', () => {
    wired()
    const gold = readMacroMarketSeries({
      seriesId: 'xau-usd', fromMs: Date.parse('2026-12-25T00:00:00.000Z'), toMs: Date.parse('2026-12-26T00:00:00.000Z')
    })
    expect(gold).toEqual({
      ok: true, seriesId: 'xau-usd', synthetic: false,
      points: [
        { at: '2026-12-25T00:00:00.000Z', value: 2650.5 },
        { at: '2026-12-25T01:00:00.000Z', value: 2652.25 }
      ]
    })
    const synthetic = readMacroMarketSeries({
      seriesId: 'dxy-synthetic', fromMs: 0, toMs: Date.parse('2026-12-26T00:00:00.000Z')
    })
    expect(synthetic).toMatchObject({ ok: true, synthetic: true })
    const real = readMacroMarketSeries({
      seriesId: 'dxy-real', fromMs: 0, toMs: Date.parse('2026-12-26T00:00:00.000Z')
    })
    expect(real).toMatchObject({ ok: true, synthetic: false })
  })

  it('窗口外不返回；区间内没点的序列返回空数组（不是补 0）', () => {
    wired()
    const empty = readMacroMarketSeries({
      seriesId: 'xau-usd', fromMs: Date.parse('2026-12-01T00:00:00.000Z'), toMs: Date.parse('2026-12-02T00:00:00.000Z')
    })
    expect(empty).toEqual({ ok: true, seriesId: 'xau-usd', synthetic: false, points: [] })
  })

  it('未接线 / 未知序列 / 区间非法各有具名原因', () => {
    expect(readMacroMarketSeries({ seriesId: 'xau-usd', fromMs: 0, toMs: 1 }))
      .toEqual({ ok: false, seriesId: 'xau-usd', reason: 'not-wired' })
    wired()
    expect(readMacroMarketSeries({ seriesId: 'uit-index', fromMs: 0, toMs: 1 }))
      .toEqual({ ok: false, seriesId: 'uit-index', reason: 'instrument-unsupported' })
    expect(readMacroMarketSeries({ seriesId: 'xau-usd', fromMs: 10, toMs: 5 }))
      .toEqual({ ok: false, seriesId: 'xau-usd', reason: 'invalid-range' })
  })
})
