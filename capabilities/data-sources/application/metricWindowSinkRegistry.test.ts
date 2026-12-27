import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  dispatchMetricWindowSink,
  metricWindowSinkKeys,
  registerMetricWindowSink,
  resetMetricWindowSinksForTests,
  unregisterMetricWindowSink
} from './metricWindowSinkRegistry'

afterEach(() => { resetMetricWindowSinksForTests() })

describe('onMetricWindow 唯一分发口', () => {
  it('按 key 覆盖注册；一次输入分发到全部 sink，不因单个 sink 抛错中断其他 sink', () => {
    const a = vi.fn()
    const b = vi.fn()
    registerMetricWindowSink('a', a)
    registerMetricWindowSink('a', a)
    registerMetricWindowSink('b', () => { throw new Error('sink-boom') })
    registerMetricWindowSink('c', b)
    expect(metricWindowSinkKeys()).toEqual(['a', 'b', 'c'])
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    dispatchMetricWindowSink({ sourceId: 'coingecko-market', payloadBody: '{}' })
    const logged = error.mock.calls.map((call) => call.map(String).join(' ')).join('\n')
    error.mockRestore()
    expect(a).toHaveBeenCalledWith({ sourceId: 'coingecko-market', payloadBody: '{}' })
    expect(b).toHaveBeenCalledTimes(1)
    // 失败不静默吞：日志里留下具名 marker + key。
    expect(logged).toContain('MI_METRIC_WINDOW_SINK_FAILED')
    expect(logged).toContain('"key":"b"')
    unregisterMetricWindowSink('b')
    expect(metricWindowSinkKeys()).toEqual(['a', 'c'])
  })

  it('空 key 拒绝注册', () => {
    expect(() => registerMetricWindowSink(' ', () => undefined)).toThrow('metric-window-sink-empty-key')
  })
})
