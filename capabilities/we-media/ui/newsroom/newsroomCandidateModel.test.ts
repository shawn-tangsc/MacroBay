import { describe, expect, it } from 'vitest'

import { candidateChannelOf, candidateSourceTagOf, sourceTextOf } from './newsroomCandidateModel'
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

describe('四家内部分析来源标签 candidateSourceTagOf（#122/§9.59）', () => {
  const row = (providerId: string, sourceRef: string) => ({ providerId, sourceRef })
  it('四家 providerId 加内部分析前缀各归其位；系列与丑牛播报素材也命中', () => {
    expect(candidateSourceTagOf(row('zodiac-dragon', 'analysis-run:run-1'))).toBe('dragon')
    expect(candidateSourceTagOf(row('zodiac-dog', 'analysis-run:run-2'))).toBe('dog')
    expect(candidateSourceTagOf(row('zodiac-dog', 'analysis-series:zodiac-dog:all:run-a:run-b'))).toBe('dog')
    expect(candidateSourceTagOf(row('zodiac-rooster', 'analysis-run:run-3'))).toBe('rooster')
    expect(candidateSourceTagOf(row('zodiac-ox', 'calendar-interpretation:evt-1:cpi:zh-CN'))).toBe('ox')
    expect(candidateSourceTagOf(row('zodiac-ox', 'calendar-broadcast:evt-1:2026-12-27T06:00:00.000Z'))).toBe('ox')
    for (const providerId of ['zodiac-dragon', 'zodiac-dog', 'zodiac-rooster', 'zodiac-ox']) {
      for (const prefix of [
        'analysis-run:', 'analysis-series:', 'calendar-interpretation:', 'calendar-broadcast:'
      ]) {
        expect(candidateSourceTagOf(row(providerId, `${prefix}x`))).toBeDefined()
      }
    }
  })
  it('非四家 provider、四家但前缀不符、缺 sourceRef 或带 providerLabel/正文都不误挂', () => {
    expect(candidateSourceTagOf(row('zodiac-monkey', 'analysis-run:run-1'))).toBeUndefined()
    expect(candidateSourceTagOf(row('zodiac-monkey', 'square-hot-topic:slug'))).toBeUndefined()
    expect(candidateSourceTagOf(row('module:news', 'analysis-run:run-1'))).toBeUndefined()
    expect(candidateSourceTagOf(row('user', 'calendar-interpretation:evt:cpi:zh-CN'))).toBeUndefined()
    for (const providerId of ['zodiac-dragon', 'zodiac-dog', 'zodiac-rooster', 'zodiac-ox']) {
      expect(candidateSourceTagOf(row(providerId, 'square-hot-topic:slug'))).toBeUndefined()
      expect(candidateSourceTagOf(row(providerId, 'x-post:1'))).toBeUndefined()
      expect(candidateSourceTagOf(row(providerId, 'news-1'))).toBeUndefined()
      expect(candidateSourceTagOf({ providerId, sourceRef: undefined })).toBeUndefined()
    }
    const withTextAndLabel = {
      providerId: 'zodiac-dog', sourceRef: 'x-post:1', text: '戌狗 合约赌坊 分析',
      providerLabel: '戌狗 · 合约赌坊', sourceKind: 'analysis'
    }
    expect(candidateSourceTagOf(withTextAndLabel)).toBeUndefined()
  })
})
