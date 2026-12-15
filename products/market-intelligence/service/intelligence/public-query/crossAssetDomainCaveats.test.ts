import { describe, expect, it } from 'vitest'

import type { CrossAssetSnapshot } from '../../../contracts/crossAssetObservationContracts'
import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '../../../contracts/marketAnalysisCaveats'
import { crossAssetCaveatsOf } from './crossAssetDomainCaveats'

/**
 * 「哪几条腿缺」这条 caveat 只在**真的缺**时才出。
 *
 * 2026-12-07 现场：`missingLegs` 只在 `closedReturns` 里找腿，而那里只有 `index` / `btc` / `eth`
 * （`CrossAssetId` 闭集），美元与黄金在 `macroCurves` 里——于是那两条腿**永远**算缺，
 * 从这段代码上线起每份快照都带 `cross-asset-legs-missing`（实测：06:12 起 4 份全有、之前 345 份全无）。
 * 读者每条分析都看到「有的腿没读到」，一周就脱敏了。
 *
 * 判据：一条腿只有在**它自己的读数口径**里也找不到读数，才算缺——
 * 币种三腿看 `closedReturns[*].state === 'available'`，美元/黄金看 `macroCurves[*]` 里有没有非空收益点。
 */
const AS_OF = '2026-12-07T06:16:00.000Z'

function curves(step: number, points = 3) {
  const end = Date.parse(AS_OF)
  return Array.from({ length: points }, (_, index) => ({
    at: new Date(end - (points - 1 - index) * 300_000).toISOString(),
    returnPercent: step * (index + 1)
  }))
}

/** 五条腿都读得到的快照：币种三腿有 `closedReturns`，美元与黄金有 `macroCurves`。 */
function completeSnapshot(): CrossAssetSnapshot {
  const metric = { state: 'available' as const, value: 0.4 }
  const closed = (): Record<string, { state: 'available'; value: number }> => ({
    '15m': metric, '1h': metric, '4h': metric, '24h': metric
  })
  return {
    closedReturns: { index: closed(), btc: closed(), eth: closed() },
    macroCurves: { dxy: curves(0.1), gold: curves(0.2) }
  } as unknown as CrossAssetSnapshot
}

function caveatsOf(snapshots: readonly CrossAssetSnapshot[], failure: string | null = null) {
  const caveats = new Set<string>()
  const lines: string[] = []
  crossAssetCaveatsOf({ caveats, snapshots, asOf: AS_OF, failure, log: line => lines.push(line) })
  return { caveats, lines }
}

describe('crossAssetCaveatsOf', () => {
  it('says nothing when every leg has a reading in its own terms, macro legs included', () => {
    const { caveats, lines } = caveatsOf([completeSnapshot()])
    // 美元与黄金在 macroCurves 里有读数——它们不缺，这条 caveat 不许出。
    expect(caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.crossAssetLegsMissing)).toBe(false)
    expect(lines).toEqual([])
  })

  it('names the legs that really have no reading, and still keeps the code parameter-free', () => {
    // 黄金那条宏观曲线没有非空收益点：只有它缺。
    const snapshot = completeSnapshot()
    const missingGold = {
      ...snapshot,
      macroCurves: { dxy: curves(0.1), gold: curves(0.2).map(point => ({ at: point.at, returnPercent: null })) }
    } as unknown as CrossAssetSnapshot
    const { caveats, lines } = caveatsOf([missingGold])
    expect(caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.crossAssetLegsMissing)).toBe(true)
    // 裸码：腿名不进 caveat，只进日志（caveats 没有参数位，腿名会原样上屏）。
    expect([...caveats].every(code => !code.includes('gold') && !code.includes('黄金'))).toBe(true)
    expect(lines.join('\n')).toContain('黄金')
    expect(lines.join('\n')).toContain('MI_ANALYSIS_CROSS_ASSET_LEGS_MISSING')
  })

  it('treats a snapshot with no macro curves at all as missing those two legs', () => {
    const noMacro = { ...completeSnapshot(), macroCurves: undefined } as unknown as CrossAssetSnapshot
    const { caveats, lines } = caveatsOf([noMacro])
    expect(caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.crossAssetLegsMissing)).toBe(true)
    expect(lines.join('\n')).toContain('美元')
    expect(lines.join('\n')).toContain('黄金')
  })

  it('names the whole read as failed when there is no snapshot at all, and stays silent when unwired', () => {
    expect(caveatsOf([]).caveats.has(MARKET_ANALYSIS_CONTEXT_CAVEATS.crossAssetReadFailed)).toBe(true)
    // 未接线（headless / 测试装配）一条都不写：否则每跑一条假故障。
    expect([...caveatsOf([], 'not-wired').caveats]).toEqual([])
  })
})

describe('读失败必须留下原因，而且要落进产品日志', () => {
  it('carries the per-range failure reason into the diagnostic line', async () => {
    const { writeCrossAssetDiagnostic, crossAssetFailureReason } = await import('./crossAssetDiagnostics')
    const { setAnalysisDiagnosticLog, resetAnalysisDiagnosticLog } = await import('../analysis/analysisDiagnosticLog')
    const calls: unknown[][] = []
    setAnalysisDiagnosticLog((level, event, fields) => { calls.push([level, event, fields]) })
    try {
      writeCrossAssetDiagnostic(JSON.stringify({ marker: 'MI_ANALYSIS_CROSS_ASSET_LEGS_MISSING', asOf: AS_OF, legs: ['美元'], reason: '1h:timeout,7d:invalid-response' }))
    } finally {
      resetAnalysisDiagnosticLog()
    }
    expect(calls).toHaveLength(1)
    const [level, event, fields] = calls[0]!
    expect(level).toBe('warn')
    expect(event).toBe('MI_ANALYSIS_CROSS_ASSET_LEGS_MISSING')
    // 这两样是「下次还出这个故障时能查」的全部依据：哪几条腿缺 + 哪几档为什么失败。
    expect(fields).toMatchObject({ legs: ['美元'], reason: '1h:timeout,7d:invalid-response' })
    // 原因分类：timeout / 解析 / 上游码分开，不写成一句「unavailable」。
    expect(crossAssetFailureReason(Object.assign(new Error('request timed out'), { name: 'TimeoutError' }))).toBe('timeout')
    expect(crossAssetFailureReason(new Error('invalid json payload'))).toBe('invalid-response')
    expect(crossAssetFailureReason(new Error('429 too many requests'))).toBe('rate-limited')
    expect(crossAssetFailureReason(new Error('403 forbidden'))).toBe('credential-or-plan')
    expect(crossAssetFailureReason(new Error('socket hang up'))).toBe('transport-unavailable')
  })
})
