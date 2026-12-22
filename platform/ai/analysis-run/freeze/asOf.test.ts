import { describe, expect, it } from 'vitest'

import { freezeAsOfForTriggeredItem } from '@platform/ai/analysis-run/freeze/asOf'

/**
 * 冻结用的 asOf 不许早于「触发这次运行的那条新闻」自己的可见时刻。
 *
 * 2026-12-07 真库那两条 `signal-freeze-job-failed-permanent`（02:10:48 / 02:21:15）就是这件事：
 * 账本里信号的 `observedAt` 是 02:09:32 / 02:11:31，而条目的 `detectedAt` 是 02:10:25 / 02:20:31。
 * 拿一个「早于新闻出现」的时刻去冻结「要引用这条新闻」的事实，结构上永远不可能成立——
 * `visibleAt <= asOf` 必然不过。修的是取 asOf 的这一处，不是那个异常分支。
 */
describe('冻结 asOf：不早于触发条目的可见时刻', () => {
  it('信号早于条目可见：抬到条目那一刻，不再用未来去引过去', () => {
    expect(freezeAsOfForTriggeredItem(
      '2026-12-07T02:09:32.000Z',
      { detectedAt: '2026-12-07T02:10:25.000Z' }
    )).toBe('2026-12-07T02:10:25.000Z')
  })

  it('本来就不早于条目可见：原样不动（不把 asOf 无谓往后推）', () => {
    expect(freezeAsOfForTriggeredItem(
      '2026-12-07T02:12:00.000Z',
      { detectedAt: '2026-12-07T02:10:25.000Z' }
    )).toBe('2026-12-07T02:12:00.000Z')
  })

  it('恰好相等：也算「不早于」，原样不动', () => {
    expect(freezeAsOfForTriggeredItem(
      '2026-12-07T02:10:25.000Z',
      { detectedAt: '2026-12-07T02:10:25.000Z' }
    )).toBe('2026-12-07T02:10:25.000Z')
  })

  it('没有触发条目（别的触发方式）：一个字不动', () => {
    expect(freezeAsOfForTriggeredItem('2026-12-07T02:09:32.000Z', undefined)).toBe('2026-12-07T02:09:32.000Z')
  })

  it('读不出条目时刻：不许凭空造一个更晚的 asOf，原样返回', () => {
    // 造时间比造不出时间更糟：这条运行该由「建不出证据」的具名原因说清，不该被一个编出来的时刻掩盖。
    expect(freezeAsOfForTriggeredItem('2026-12-07T02:09:32.000Z', { detectedAt: 'not-a-time' }))
      .toBe('2026-12-07T02:09:32.000Z')
    expect(freezeAsOfForTriggeredItem('2026-12-07T02:09:32.000Z', { detectedAt: '' }))
      .toBe('2026-12-07T02:09:32.000Z')
  })

  it('请求的 asOf 本身不是规范时刻：不抬升，原样交给下游去拒', () => {
    expect(freezeAsOfForTriggeredItem('yesterday', { detectedAt: '2026-12-07T02:10:25.000Z' })).toBe('yesterday')
  })
})
