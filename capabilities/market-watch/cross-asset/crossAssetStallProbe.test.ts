import { describe, expect, it } from 'vitest'

import { crossAssetExpectedCloseMs, crossAssetStallOf, crossAssetStallProbePolicy } from '@capabilities/market-watch'

/**
 * 停摆探针的判据（Chief 2026-12-13 改判）：按「该收的 bar 没到」，不按固定毫秒。
 *
 * 旧判据「超过 3 分钟没有新写入」比 5 分钟一拍的节拍还短，检查又固定落在每根写完后第 3 分钟，
 * 于是一轮必报一条——2026-12-13 那 44 条 `MI_CROSS_ASSET_STALLED` 全是这个相位造成的假警。
 * 这一组把新判据钉在纯函数上：判据错、期望时刻错一拍，先在这里红。
 */
const INTERVAL = 5 * 60_000
const LAST_BAR_OPEN = Date.parse('2026-12-13T12:15:00.000Z')
const EXPECTED_CLOSE = LAST_BAR_OPEN + 2 * INTERVAL // 12:25

describe('停摆探针：该收的 bar 没到才算', () => {
  it('期望时刻 = 最近一根已写入 bar 的下一次收盘', () => {
    expect(crossAssetExpectedCloseMs(LAST_BAR_OPEN, INTERVAL)).toBe(EXPECTED_CLOSE)
  })

  it('连续正常 bar：检查落在写完后的 3 分半，不报（旧判据正是在这里误报）', () => {
    // 12:15 那根已写；下一根 12:25 该收。12:18:30 检查——离「该收」还早，
    // 而旧判据「超过 3 分钟没有新写入」在这一刻已经会误报一条。
    expect(crossAssetStallOf({ nowMs: LAST_BAR_OPEN + 3.5 * 60_000, lastBarOpenMs: LAST_BAR_OPEN, intervalMs: INTERVAL })).toBeUndefined()
  })

  it('晚 90 秒以内算正常抖动；超过 90 秒才算停摆，并给出 lateByMs', () => {
    const grace = crossAssetStallProbePolicy.graceMs
    expect(crossAssetStallOf({ nowMs: EXPECTED_CLOSE + grace, lastBarOpenMs: LAST_BAR_OPEN, intervalMs: INTERVAL })).toBeUndefined()
    expect(crossAssetStallOf({ nowMs: EXPECTED_CLOSE + grace + 1, lastBarOpenMs: LAST_BAR_OPEN, intervalMs: INTERVAL }))
      .toEqual({ expectedCloseMs: EXPECTED_CLOSE, lateByMs: grace + 1 })
  })

  it('真缺一根：该收的那根没落地，晚了一整拍 → 报，且 lateByMs 说得出缺了多久', () => {
    const now = EXPECTED_CLOSE + INTERVAL
    expect(crossAssetStallOf({ nowMs: now, lastBarOpenMs: LAST_BAR_OPEN, intervalMs: INTERVAL }))
      .toEqual({ expectedCloseMs: EXPECTED_CLOSE, lateByMs: now - EXPECTED_CLOSE })
  })
})
