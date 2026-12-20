import { afterEach, describe, expect, it } from 'vitest'

import { handleGetCapitalConditionsSnapshot, setCapitalConditionsToolReader } from '@capabilities/funds-ledger'
import { handleGetFundingRateHistory, setFundingRateHistoryToolReader } from '@capabilities/derivatives'
import { canonicalAsOfOf } from '@platform/ai/product-tools/readAsOfTool'

afterEach(() => {
  setCapitalConditionsToolReader(undefined)
  setFundingRateHistoryToolReader(undefined)
})

/**
 * 工具面声明的是 `format: 'date-time'`（任意 RFC3339），读口要的是 UTC 毫秒形式。
 * 2026-12-13 真机就是这么断的：模型传 `+08:00`，六行读数一起变成 `query-failed`。
 */
describe('只读能力的 asOf 规范化', () => {
  it('把 +08:00 换成 UTC 毫秒形式', () => {
    expect(canonicalAsOfOf({ asOf: '2026-12-13T14:11:25+08:00' })).toBe('2026-12-13T06:11:25.000Z')
  })

  it('缺毫秒的 UTC 写法也能补齐', () => {
    expect(canonicalAsOfOf({ asOf: '2026-12-13T06:11:25Z' })).toBe('2026-12-13T06:11:25.000Z')
  })

  it('认不出的写法返回 undefined，不猜一个时间', () => {
    expect(canonicalAsOfOf({ asOf: 'yesterday' })).toBeUndefined()
    expect(canonicalAsOfOf({ asOf: 12 })).toBeUndefined()
    expect(canonicalAsOfOf(null)).toBeUndefined()
  })

  it('资金费率读口收到的是规范化之后的时间', async () => {
    const seen: unknown[] = []
    setFundingRateHistoryToolReader(async (input) => {
      seen.push(input)
      return { state: 'available', asOf: '' }
    })

    await handleGetFundingRateHistory({ asOf: '2026-12-13T14:11:25+08:00' })

    expect(seen).toEqual([{ asOf: '2026-12-13T06:11:25.000Z' }])
  })

  it('资金面快照读口同样收到规范化之后的时间，且不回显原始写法', async () => {
    const seen: unknown[] = []
    setCapitalConditionsToolReader(async (input) => {
      seen.push(input)
      return { state: 'unavailable', failureCode: 'capital-conditions-query-unavailable' }
    })

    await handleGetCapitalConditionsSnapshot({ asOf: '2026-12-13T14:11:25+08:00' })

    expect(seen).toEqual([{ asOf: '2026-12-13T06:11:25.000Z' }])
  })

  it('时间不合法仍然是 invalid-input，不变成「读不到」', async () => {
    await expect(handleGetFundingRateHistory({ asOf: 'not-a-time' }))
      .rejects.toMatchObject({ code: 'invalid-input' })
  })
})
