import { describe, expect, it } from 'vitest'

import {
  bazaarBloggerCollectionMeta,
  collectionHealthOfSourceHealth
} from './bazaarSourceHealth'
import { makeBazaarTime } from './bazaarTime'

const zhUtc = makeBazaarTime('UTC', 'zh-CN')
const zhShanghai = makeBazaarTime('Asia/Shanghai', 'zh-CN')

describe('博主帖标题栏来源状态（最近一次采集）', () => {
  it('较晚者决定胜负；同一时刻按失败；只有一边也显示', () => {
    expect(bazaarBloggerCollectionMeta({
      state: 'ready',
      latestSuccessAt: '2026-12-25T06:00:00.000Z',
      latestFailureAt: '2026-12-25T07:00:00.000Z'
    }, zhUtc)).toEqual({ state: 'failed', time: '12-25 07:00' })
    expect(bazaarBloggerCollectionMeta({
      state: 'ready',
      latestSuccessAt: '2026-12-25T08:00:00.000Z',
      latestFailureAt: '2026-12-25T07:00:00.000Z'
    }, zhUtc)).toEqual({ state: 'success', time: '12-25 08:00' })
    expect(bazaarBloggerCollectionMeta({
      state: 'ready',
      latestSuccessAt: '2026-12-25T07:00:00.000Z',
      latestFailureAt: '2026-12-25T07:00:00.000Z'
    }, zhUtc)).toEqual({ state: 'failed', time: '12-25 07:00' })
    expect(bazaarBloggerCollectionMeta({
      state: 'ready', latestSuccessAt: '2026-12-25T06:00:00.000Z'
    }, zhUtc)).toEqual({ state: 'success', time: '12-25 06:00' })
    expect(bazaarBloggerCollectionMeta({
      state: 'ready', latestFailureAt: '2026-12-25T06:00:00.000Z'
    }, zhUtc)).toEqual({ state: 'failed', time: '12-25 06:00' })
  })

  it('两个时刻都没有是非法的 → 尚未采集；非法时刻当不存在；时间按读者时区', () => {
    expect(bazaarBloggerCollectionMeta({ state: 'ready' }, zhUtc)).toEqual({ state: 'none' })
    expect(bazaarBloggerCollectionMeta({
      state: 'ready', latestSuccessAt: 'not-a-time', latestFailureAt: ''
    }, zhUtc)).toEqual({ state: 'none' })
    expect(bazaarBloggerCollectionMeta({
      state: 'ready', latestSuccessAt: 'not-a-time', latestFailureAt: '2026-12-25T06:00:00.000Z'
    }, zhUtc)).toEqual({ state: 'failed', time: '12-25 06:00' })
    expect(bazaarBloggerCollectionMeta({
      state: 'ready', latestSuccessAt: '2026-12-25T06:00:00.000Z', latestFailureAt: 'bad'
    }, zhShanghai)).toEqual({ state: 'success', time: '12-25 14:00' })
  })

  it('加载中无 meta；读不到不是尚未采集；来源里没有 x-bloggers 也算读不到', () => {
    expect(bazaarBloggerCollectionMeta({ state: 'loading' }, zhUtc)).toEqual({ state: 'hidden' })
    expect(bazaarBloggerCollectionMeta({ state: 'unavailable' }, zhUtc)).toEqual({ state: 'unreadable' })
    expect(collectionHealthOfSourceHealth({
      data: { sources: [{ sourceId: 'x-bloggers', latestSuccessAt: '2026-12-25T06:17:00.000Z' }] }
    })).toEqual({ state: 'ready', latestSuccessAt: '2026-12-25T06:17:00.000Z' })
    expect(collectionHealthOfSourceHealth({ data: { sources: [] } })).toEqual({ state: 'unavailable' })
    expect(collectionHealthOfSourceHealth({
      data: { sources: [{ sourceId: 'x-bloggers' }] }
    })).toEqual({ state: 'ready' })
  })
})
