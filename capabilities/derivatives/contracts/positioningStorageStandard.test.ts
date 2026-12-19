import { describe, expect, it } from 'vitest'

import {
  POSITIONING_STORAGE_STANDARD,
  percentOfStoredRate,
  usdOfStoredAmount
} from './positioningStorageStandard'

/**
 * 入库标准化守卫（2026-12-11）：同一量只有一种单位，读口只换算一次。
 * 这些断言会**反向红**：谁把费率按小数速率再乘 100，第一条就红。
 */
describe('永续持仓入库标准化', () => {
  it('费率在库里是百分数：0.004341 就是 +0.004341%，读口不再乘 100', () => {
    expect(percentOfStoredRate(0.004341)).toBeCloseTo(0.004341, 12)
    // 乘 100 会得到 0.4341——那是错误的 100 倍
    expect(percentOfStoredRate(0.004341)).not.toBeCloseTo(0.4341, 6)
    // 0.0000422 这类小值不许被压成 0
    expect(percentOfStoredRate(0.0000422)).toBeCloseTo(0.0000422, 12)
  })

  it('缺值是 null，不许当成 0', () => {
    expect(percentOfStoredRate(null)).toBeNull()
    expect(usdOfStoredAmount(null)).toBeNull()
    expect(percentOfStoredRate(Number.NaN)).toBeNull()
  })

  it('美元金额在库里就是美元，不预缩成 B/M', () => {
    expect(usdOfStoredAmount(5_400_000_000)).toBe(5_400_000_000)
  })

  it('契约覆盖本模块六张表的关键列，且每个量只有一种单位', () => {
    const tables = new Set(POSITIONING_STORAGE_STANDARD.map((field) => field.table))
    for (const table of [
      'funding_rate_history', 'perpetual_positioning_15m', 'mi_futures_ratio_bucket',
      'mi_futures_liquidation_snapshot', 'mi_liquidation_bucket', 'mi_liquidation_order_top'
    ]) {
      expect(tables.has(table), `契约缺了表 ${table}`).toBe(true)
    }
    for (const field of POSITIONING_STORAGE_STANDARD) {
      expect(field.nullMeans.length, `${field.table}.${field.column} 必须写清缺口语义`).toBeGreaterThan(0)
    }
    // 费率只能出现在一张表里，且单位必须是 percent（不许另有一张表存小数速率）
    const rateFields = POSITIONING_STORAGE_STANDARD.filter((field) => field.column.includes('rate'))
    expect(rateFields.every((field) => field.unit === 'percent' || field.unit === 'utc-ms')).toBe(true)
  })
})
