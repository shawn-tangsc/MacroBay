import { describe, expect, it } from 'vitest'

import { bandFillBoundary } from './klineBandFillPrimitive'

describe('面积带边界点', () => {
  it('按时间把上轨与下轨对齐，输出同序的上下边界', () => {
    const upper = [
      { time: 1, value: 10 },
      { time: 2, value: 20 },
      { time: 3, value: 15 }
    ]
    const lower = [
      { time: 1, value: 5 },
      { time: 2, value: 12 },
      { time: 3, value: 8 }
    ]
    const boundary = bandFillBoundary(
      upper, lower,
      time => time * 10,
      value => 100 - value * 2,
      value => 100 - value * 2
    )
    expect(boundary).toEqual({
      upper: [{ x: 10, y: 80 }, { x: 20, y: 60 }, { x: 30, y: 70 }],
      lower: [{ x: 10, y: 90 }, { x: 20, y: 76 }, { x: 30, y: 84 }]
    })
  })

  it('缺值、时间对不上或坐标算不出来的点跳过；不足两点不画', () => {
    const boundary = bandFillBoundary(
      [{ time: 1, value: 10 }, { time: 2, value: null }, { time: 3, value: 15 }, { time: 4, value: 20 }],
      [{ time: 1, value: 5 }, { time: 2, value: 8 }, { time: 4, value: 9 }],
      time => time,
      value => value,
      value => value
    )
    expect(boundary?.upper.map(point => point.x)).toEqual([1, 4])
    expect(boundary?.lower.map(point => point.y)).toEqual([5, 9])
    expect(bandFillBoundary(
      [{ time: 1, value: 10 }], [{ time: 1, value: 5 }], time => time, value => value, value => value
    )).toBeNull()
    expect(bandFillBoundary(
      [{ time: 1, value: 10 }, { time: 2, value: 20 }],
      [{ time: 1, value: 5 }, { time: 2, value: 9 }],
      () => null, value => value, value => value
    )).toBeNull()
  })
})
