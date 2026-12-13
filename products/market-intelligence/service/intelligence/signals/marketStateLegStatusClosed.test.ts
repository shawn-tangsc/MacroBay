import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'

import { createMarketStateNotificationDependencies } from './marketStateNotificationWiring'

/**
 * 停盘腿在 `mi_market_state_leg_status` 里记什么（Chief 2026-12-14）。
 *
 * 那张表只有 `readable / gap / failed` 三档，**不为停盘另开第四档**：停盘腿是「有值可读」，
 * 停盘这件事由判读的 `closedLegs` 表达。以前只看 `macroCurves.at(-1)`，周末末段是空槽，
 * 于是 gold 一直记 `gap`——诊断说「缺腿」，而判读其实用得上，两处互相打架。
 */
function depsOf(snapshot: unknown) {
  const database = new DatabaseSync(':memory:')
  const deps = createMarketStateNotificationDependencies({
    database,
    readSnapshot: () => snapshot as never,
    submitNotification: vi.fn(async () => ({ kind: 'accepted', recordId: 'n-1', levels: ['center'], suppressedLevels: [] })) as never
  })
  return deps!
}

const baseSnapshot = {
  indexSource: 'proxy',
  lastClosed: {
    index: { at: '2026-12-13T19:30:00.000Z', close: '600' },
    btc: { at: '2026-12-13T19:30:00.000Z', close: '90000' },
    eth: { at: '2026-12-13T19:30:00.000Z', close: '3000' }
  },
  macroCurves: { dxy: [{ at: '2026-12-13T19:15:00.000Z', returnPercent: 0.1 }], gold: [{ at: '2026-12-11T21:55:00.000Z', returnPercent: null }] },
  reading: { state: 'judged', closedLegs: [{ leg: 'gold', atMs: '2026-12-11T21:55:00.000Z' }] }
}

describe('停盘腿按「有值可读」落 leg_status', () => {
  it('closedLegs 里的腿记 readable；曲线末段是空槽也不记 gap', async () => {
    const result = await depsOf(baseSnapshot).readLegStatus({ asOf: '2026-12-13T19:30:00.000Z' })
    expect(result?.legStates.gold).toEqual({ state: 'read' })
    // 美元有读数，照旧可读。
    expect(result?.legStates.dxy).toEqual({ state: 'read' })
  })

  it('既不在 closedLegs、曲线也没读数的腿仍是 gap（真缺）', async () => {
    const withoutClosed = { ...baseSnapshot, reading: { state: 'judged' } }
    const result = await depsOf(withoutClosed).readLegStatus({ asOf: '2026-12-13T19:30:00.000Z' })
    expect(result?.legStates.gold).toEqual({ state: 'missing', reason: 'gap' })
  })
})
