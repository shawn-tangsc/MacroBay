import { describe, expect, it, vi } from 'vitest'

import { createUnjudgedReadingLog, MARKET_STATE_UNJUDGED_MARKER } from '@capabilities/market-watch/browser'
import type { CrossAssetReading } from '@capabilities/market-watch/browser'

/**
 * 判读判不出来时的诊断行（Chief 2026-12-13）。
 *
 * 守四件：判出来不记；判不出记一行且带原因与缺的腿；同一拍桶只有一行；原因不变时按节拍节流、
 * 原因一变立刻记——「整个周末都缺美元」不许写满日志，但换了原因必须马上看得见。
 */
const STEP = 300_000 // 5 分钟一拍，便于把节流算清楚
const at = (minute: number): number => Date.parse('2026-12-13T18:00:00.000Z') + minute * 60_000

const undetermined = (reason: string, leg?: string): CrossAssetReading =>
  ({ state: 'undetermined', reason, ...(leg === undefined ? {} : { leg }) }) as CrossAssetReading
const judged = (): CrossAssetReading => ({ state: 'judged', window: '24h', scenario: 'risk-off' }) as CrossAssetReading

function loggerOf(): { log: ReturnType<typeof vi.fn>; logLine: (reading: CrossAssetReading, atMs: number) => void } {
  const log = vi.fn()
  return { log, logLine: createUnjudgedReadingLog({ log, stepMs: STEP }) }
}

describe('MI_MARKET_STATE_READING_UNJUDGED', () => {
  it('判出来了就不记：这不是诊断，是正常状态', () => {
    const { log, logLine } = loggerOf()
    logLine(judged(), at(0))
    expect(log).not.toHaveBeenCalled()
  })

  it('判不出来时记一行，带原因、缺的腿与拍桶', () => {
    const { log, logLine } = loggerOf()
    logLine(undetermined('legs-missing', 'dxy'), at(0))
    expect(log).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith(MARKET_STATE_UNJUDGED_MARKER, {
      reason: 'legs-missing',
      bucket: '2026-12-13T18:00:00.000Z',
      leg: 'dxy'
    })
  })

  it('同一拍桶最多一行：一拍里被查多少次都只有一条', () => {
    const { log, logLine } = loggerOf()
    logLine(undetermined('legs-missing', 'dxy'), at(0))
    logLine(undetermined('legs-missing', 'dxy'), at(0) + 1_000)
    logLine(undetermined('legs-missing', 'dxy'), at(0) + 60_000)
    expect(log).toHaveBeenCalledTimes(1)
  })

  it('原因不变时节流：5 个步长内不再记，过了才记', () => {
    const { log, logLine } = loggerOf()
    logLine(undetermined('legs-missing', 'dxy'), at(0))
    logLine(undetermined('legs-missing', 'dxy'), at(5))    // 一个步长后：压住
    logLine(undetermined('legs-missing', 'dxy'), at(20))   // 仍不到 5 个步长：压住
    expect(log).toHaveBeenCalledTimes(1)
    logLine(undetermined('legs-missing', 'dxy'), at(25))   // 5 个步长整：再记一行
    expect(log).toHaveBeenCalledTimes(2)
  })

  it('同一拍桶里换了原因也只有一行：一拍只留一条诊断', () => {
    const { log, logLine } = loggerOf()
    logLine(undetermined('legs-missing', 'dxy'), at(0))
    // 同一拍桶内（30 秒后）原因变成 no-match：仍然只有第一条，不许一拍写两行。
    logLine(undetermined('no-match'), at(0) + 30_000)
    expect(log).toHaveBeenCalledTimes(1)
  })

  it('原因一变立刻记一行，不等节流', () => {
    const { log, logLine } = loggerOf()
    logLine(undetermined('legs-missing', 'dxy'), at(0))
    logLine(undetermined('no-match'), at(5))
    expect(log).toHaveBeenCalledTimes(2)
    expect(log).toHaveBeenLastCalledWith(MARKET_STATE_UNJUDGED_MARKER, {
      reason: 'no-match',
      bucket: '2026-12-13T18:05:00.000Z'
    })
  })

  it('中间判出来过一次：下一次判不出重新算「换了原因」，立刻记', () => {
    const { log, logLine } = loggerOf()
    logLine(undetermined('legs-missing', 'dxy'), at(0))
    logLine(judged(), at(5))
    logLine(undetermined('legs-missing', 'dxy'), at(10))
    expect(log).toHaveBeenCalledTimes(2)
  })
})
