import { describe, expect, it } from 'vitest'

import { candidateChannelOf, sourceTextOf } from './newsroomCandidateModel'
import { resolveNewsroomKeyText } from './newsroomTextRuntime'

const resolveZh = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveNewsroomKeyText('zh-CN', key, params)

describe('来源文案 sourceTextOf（详情用）', () => {
  it('ok 用 label；absent 与 unavailable 分开', () => {
    expect(sourceTextOf({ sourceState: 'ok', sourceLabel: 'Binance' }, resolveZh)).toBe('Binance')
    expect(sourceTextOf({ sourceState: 'absent' }, resolveZh)).toBe('来源未记录')
    expect(sourceTextOf({ sourceState: 'unavailable' }, resolveZh)).toBe('来源读不到')
  })
})

describe('申猴渠道标签 candidateChannelOf（ee8d996）', () => {
  const row = (overrides: Partial<Parameters<typeof candidateChannelOf>[0]>) => ({
    providerId: 'zodiac-monkey', sourceKind: 'analysis' as const, sourceRef: 'square-hot-topic:slug', ...overrides
  })
  it('只认 providerId=zodiac-monkey：前缀优先于 sourceKind，三种渠道各归其位', () => {
    expect(candidateChannelOf(row({}))).toBe('hot')
    expect(candidateChannelOf(row({ sourceKind: 'news', sourceRef: 'square-hot-topic:slug' }))).toBe('hot')
    expect(candidateChannelOf(row({ sourceKind: 'external', sourceRef: 'x-post:1' }))).toBe('x')
    expect(candidateChannelOf(row({ sourceKind: 'news', sourceRef: 'x-post:1' }))).toBe('x')
    expect(candidateChannelOf(row({ sourceKind: 'news', sourceRef: 'news-1' }))).toBe('news')
    expect(candidateChannelOf(row({ sourceKind: 'news', sourceRef: undefined }))).toBe('news')
  })
  it('非申猴不挂；申猴认不出（非三类）不硬挂；不读 providerLabel 文本', () => {
    expect(candidateChannelOf(row({ providerId: 'module:news' }))).toBeUndefined()
    expect(candidateChannelOf(row({ providerId: 'user' }))).toBeUndefined()
    expect(candidateChannelOf(row({ sourceKind: 'external', sourceRef: 'news-1' }))).toBeUndefined()
    expect(candidateChannelOf(row({ sourceKind: 'unknown', sourceRef: 'other' }))).toBeUndefined()
    const monkeyWithLabel = {
      providerId: 'zodiac-monkey', sourceKind: 'external' as const, sourceRef: 'other',
      providerLabel: '申猴 · 情报黑市'
    }
    expect(candidateChannelOf(monkeyWithLabel)).toBeUndefined()
  })
})
