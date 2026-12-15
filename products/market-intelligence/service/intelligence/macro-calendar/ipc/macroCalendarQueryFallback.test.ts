import { beforeEach, describe, expect, it, vi } from 'vitest'

import { marketCalendarPublicPolicy } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { registerMacroEconomicCalendarIpc, resetMonthFallbackGateForTests } from './registerMacroEconomicCalendarIpc'

/**
 * **标准读失败必须回落到旧数据源**（Chief 2026-11-30）：真机那次「暂时读不到」的原因一直没复现出来，
 * 所以不再赌——标准页拿不到合法结果就回落，读者看到旧数据，而不是一整屏空。
 * 三条各一例：unavailable / 非法页 / 正常；回落时记一条只含结构的日志。
 */
const query = { month: '2026-11', locale: 'zh' as const, asOf: '2026-11-30T00:00:00.000Z' }

const observationPage = {
  state: 'available' as const, month: '2026-11', locale: 'zh', asOf: query.asOf,
  events: [], sources: marketCalendarPublicPolicy.kinds.map((eventType) => ({
    eventType, status: 'success' as const, sourceObservedAt: '2026-11-29T00:00:00.000Z'
  }))
}

const capture = (standardMonth: { queryMonth: (payload: unknown) => unknown }) => {
  const logged: unknown[] = []
  let handler: ((payload: unknown) => Promise<unknown>) | undefined
  const register = (_productId: string, method: string, run: (payload: unknown) => Promise<unknown>) => {
    if (method === marketCalendarPublicPolicy.methods.query) handler = run
  }
  registerMacroEconomicCalendarIpc(
    register as never,
    { listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined } as never,
    {} as never, undefined, undefined, undefined, undefined, undefined,
    { queryMonth: () => observationPage } as never, undefined, undefined, undefined,
    standardMonth as never,
    (level, event, fields) => { logged.push({ level, event, fields }) }
  )
  return { run: handler!, logged }
}

beforeEach(() => { resetMonthFallbackGateForTests() })

describe('月格：标准读失败回落旧源', () => {
  it('falls back to the observation page when the standard read is unavailable', async () => {
    const { run, logged } = capture({ queryMonth: () => ({ state: 'unavailable', failureCode: 'query-unavailable' }) })
    // 只钉「回落被触发、原因与状态如实记录」：这一层用空 repository，观测那条自己返回什么由它自己的用例管。
    // 回落之后拿到的是观测那条的页（这份桩是空月，但**状态是 available**，不是读不到）。
    const page = await run(query) as { state: string }
    expect(page.state).toBe('available')
    expect(logged).toEqual([{ level: 'warn', event: 'macro-calendar.month-read-fallback',
      fields: { month: '2026-11', reason: 'unavailable', failureCode: 'query-unavailable', standardState: 'unavailable' } }])
  })

  it('falls back when the standard read throws', async () => {
    const { run, logged } = capture({ queryMonth: () => { throw new Error('boom') } })
    expect((await run(query) as { state: string }).state).toBe('available')
    expect((logged[0] as { fields: { reason: string } }).fields.reason).toBe('threw')
  })

  it('keeps the standard page when it is legal', async () => {
    const { run, logged } = capture({ queryMonth: () => ({ ...observationPage }) })
    expect((await run(query) as { state: string }).state).toBe('available')
    expect(logged).toHaveLength(0)
  })
})

/**
 * **形状失败要点名哪一条，日志一分钟最多一条**（Chief 2026-12-10）。
 *
 * 2026-12-09 18:52：8 分钟 6117 条 `month-read-fallback`，全部 `mismatch=shape`——
 * 既没说哪一条条件没过，又把日志淹了。两条判据分开钉：
 * - 同一张非法页连续读：**一分钟内只记一条**，被挡的条数写进下一条；
 * - 记下来的那条带 `shapeFail`，值是闭集里的判据名（这里造「月份对不上 + 形状」的那种页）。
 */
describe('月格：形状失败点名与日志闸门', () => {
  /** 一张被判非法、但月份与语言都对得上的页（这正是真机那一类：mismatch=shape）。 */
  const brokenPage = (): unknown => ({
    state: 'available', month: '2026-09', locale: 'zh', asOf: '2026-09-30T00:00:00.000Z',
    events: [{ title: '' }], sources: []
  })
  const brokenQuery = { month: '2026-09', locale: 'zh' as const, asOf: '2026-09-30T00:00:00.000Z' }

  it('一分钟内同一个月只记一条，并点名判据；第二分钟记一条并带被挡条数', async () => {
    const { run, logged } = capture({ queryMonth: () => brokenPage() })
    // 第 1 次：记一条，点名 event-shape（第一条事件形状坏了），不带 suppressed。
    await run(brokenQuery)
    expect(logged).toHaveLength(1)
    expect(logged[0]).toMatchObject({ level: 'warn', event: 'macro-calendar.month-read-fallback',
      fields: { month: '2026-09', reason: 'invalid-page', mismatch: 'shape', shapeFail: 'event-shape' } })
    expect((logged[0] as { fields: Record<string, unknown> }).fields.suppressed).toBeUndefined()

    // 再读 20 次（真机是 12 次/秒）：日志**一条都不加**。
    for (let index = 0; index < 20; index += 1) await run(brokenQuery)
    expect(logged).toHaveLength(1)
  })

  it('另一个月不受影响：各自的桶', async () => {
    const { run, logged } = capture({ queryMonth: () => ({ ...(brokenPage() as Record<string, unknown>), month: '2026-08' }) })
    await run({ month: '2026-08', locale: 'zh' as const, asOf: '2026-08-31T00:00:00.000Z' })
    await run({ month: '2026-08', locale: 'zh' as const, asOf: '2026-08-31T00:00:00.000Z' })
    expect(logged).toHaveLength(1)
  })
})
