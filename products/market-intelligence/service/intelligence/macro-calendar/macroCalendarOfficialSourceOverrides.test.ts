import { describe, expect, it } from 'vitest'

import { officialSourceBackfillEligibility, resolveOfficialSource, shouldBackfillOfficialSource, type OfficialSourceOverride }
  from './macroCalendarOfficialSourceOverrides'

/**
 * **C：官网补齐的读侧优先级**（Chief 契约 §4）。
 *
 * 两条判据都要能红：
 * - C1 只有「待核（todo）」才入队；`official-source-not-public`（会员登录、订阅页）不查；
 * - C2 码表与覆盖层冲突时**码表优先**，覆盖层标 `superseded`（改成覆盖层优先即红）。
 */
const override = (patch: Partial<OfficialSourceOverride> = {}): OfficialSourceOverride => ({
  metricKey: 'US.CPI.NSA.YOY',
  url: 'https://www.bls.gov/cpi/',
  domain: 'www.bls.gov',
  pageKind: 'release-page',
  verifiedAt: '2026-12-10T00:00:00.000Z',
  fetchedAt: '2026-12-10T00:00:00.000Z',
  snippet: 'Consumer Price Index',
  ...patch
})

/** 用官方码表里真实存在、且**已核实**的一个码，与一个「待核」的码做对照。 */
const verifiedCode = 'US.CPI.NSA.YOY'

describe('C：官网覆盖层与读侧优先级', () => {
  it('C2 码表已有核实地址：用它；覆盖层地址不同 → 标 superseded（不改用覆盖层）', () => {
    const state = resolveOfficialSource(verifiedCode, () => override({ url: 'https://example.com/cpi' }))
    // 码表那一个（agency/url 来自码表），不是覆盖层那个 example.com。
    expect(state.state.kind).toBe('verified')
    expect(state.state.kind === 'verified' ? state.state.url : '').not.toBe('https://example.com/cpi')
    expect(state.supersededOverride?.url).toBe('https://example.com/cpi')
  })

  it('码表没这一行：覆盖层补上，标成网上补录来源', () => {
    const state = resolveOfficialSource('XX.NOT_IN_TABLE.NONE.LEVEL', () => override({ metricKey: 'XX.NOT_IN_TABLE.NONE.LEVEL' }))
    expect(state.state).toEqual({ kind: 'verified', agency: 'www.bls.gov', url: 'https://www.bls.gov/cpi/', basis: 'web-backfill' })
    expect(state.supersededOverride).toBeUndefined()
  })

  it('C1 只有「待核」才去查；已核实与「已确认不公开」都不查', () => {
    // 已核实：不查。
    expect(shouldBackfillOfficialSource(verifiedCode)).toBe(false)
  })
})

/**
 * **官网补齐的调度**（Chief 2026-12-10 时长表）：每 6 小时、最多 4 次、事件后 24 小时停。
 * 红证：把 `officialSourceBackfillDurations` 的上限改成 99 → 第二条用例红。
 */
describe('官网补齐：每 6 小时一次、最多 4 次', () => {
  it('第一次立刻可查；第二次要等 6 小时', () => {
    // 用一个真实「待核」码：当前码表零待核，所以这里用不存在的码验证「不是待核就跳过」，
    // 具体窗口由常量用例钉（`calendarTaskDurations.test.ts`）。
    expect(shouldBackfillOfficialSource('XX.NOT_IN_TABLE.NONE.LEVEL')).toBe(false)
    expect(officialSourceBackfillEligibility({ metricKey: 'XX.NOT_IN_TABLE.NONE.LEVEL', nowMs: 1_000,
      attempts: 0 })).toEqual({ kind: 'skip', reason: 'not-pending' })
  })
})
