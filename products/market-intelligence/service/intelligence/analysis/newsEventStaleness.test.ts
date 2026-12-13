import { describe, expect, it } from 'vitest'

import {
  decideNewsEventStaleness,
  newsEventDateInTextOf,
  newsEventStaleSentenceOf,
  newsEventStalenessMaxAgeMs
} from './newsEventStaleness'

/**
 * 硬时效线（用户 2026-12-14 定）：默认 72 小时；只有政策/监管文件与财报放宽到 7 天。
 *
 * 守四件：窗口数字只有一处；日期认得出来才算（认不出就走「未知」，不猜）；标题发布时间只在
 * 事件时间取不到时当上限；过时效那句人话带日期与天数。
 */
const PUBLISHED = Date.parse('2026-12-13T20:46:00.000Z') // 真机那条的发布时刻
const NOW = Date.parse('2026-12-13T21:00:00.000Z')
const hour = 3_600_000
const day = 86_400_000

describe('时效窗口', () => {
  it('默认 72 小时；policy / enforcement / corporate 是 7 天；其余一律 72 小时', () => {
    for (const kind of [undefined, '', 'exploit', 'market-move', 'etf-flow', 'other', 'hearsay']) {
      expect(newsEventStalenessMaxAgeMs(kind)).toBe(72 * hour)
    }
    for (const kind of ['policy', 'enforcement', 'corporate', 'Policy', ' ENFORCEMENT ']) {
      expect(newsEventStalenessMaxAgeMs(kind)).toBe(7 * day)
    }
  })
})

describe('从第 1 问的原文里认事件日期', () => {
  it('中文「1 月 10 日」在 12 月发布时指今年（不是未来）', () => {
    const parsed = newsEventDateInTextOf('资金于 1 月 10 日约 23:00 UTC 被取走。', PUBLISHED)
    expect(parsed?.instant).toBe(Date.parse('2026-01-10T23:00:00.000Z'))
    expect(parsed?.text).toBe('2026-01-10')
  })

  it('ISO 与带年份的中文写法都认', () => {
    expect(newsEventDateInTextOf('事件发生在 2026-01-10 23:00 UTC。', PUBLISHED)?.text).toBe('2026-01-10')
    expect(newsEventDateInTextOf('2026 年 1 月 10 日，被盗。', PUBLISHED)?.text).toBe('2026-01-10')
  })

  it('英文月名（含省略写法与年份）也认', () => {
    expect(newsEventDateInTextOf('Theft occurred on January 10, 2026 at 23:00 UTC.', PUBLISHED)?.text).toBe('2026-01-10')
    expect(newsEventDateInTextOf('Theft occurred on 10 Jan 2026.', PUBLISHED)?.text).toBe('2026-01-10')
  })

  it('认不出日期就返回 undefined（不猜一个「大概」）', () => {
    expect(newsEventDateInTextOf('一名用户把种子短语交给了冒充客服的人。', PUBLISHED)).toBeUndefined()
    // 2 月 31 日这种假日期不算认出来。
    expect(newsEventDateInTextOf('事件发生在 2 月 31 日。', PUBLISHED)).toBeUndefined()
  })
})

describe('判定', () => {
  it('事件 3 天多前、类别普通 → 过期（依据是事件时间）', () => {
    const eventAt = new Date(NOW - 3 * day).toISOString().slice(0, 10)
    const decision = decideNewsEventStaleness({ answerText: `资金于 ${eventAt} 00:00 UTC 被取走。`, nowMs: NOW, publishedAtMs: NOW - 3 * day, eventKind: 'exploit' })
    expect(decision.state).toBe('stale')
    if (decision.state !== 'stale') return
    expect(decision.basis).toBe('event')
    expect(decision.days).toBeGreaterThanOrEqual(3)
  })

  it('事件 6 天前、类别 policy → 不算过期（7 天窗口）', () => {
    const eventAt = new Date(NOW - 6 * day).toISOString().slice(0, 10)
    const decision = decideNewsEventStaleness({ answerText: `政策于 ${eventAt} 发布。`, nowMs: NOW, publishedAtMs: NOW - 6 * day, eventKind: 'policy' })
    expect(decision.state).toBe('fresh')
  })

  it('事件 8 天前、类别 policy → 过期（超过 7 天）', () => {
    const eventAt = new Date(NOW - 8 * day).toISOString().slice(0, 10)
    const decision = decideNewsEventStaleness({ answerText: `政策于 ${eventAt} 发布。`, nowMs: NOW, publishedAtMs: NOW - 8 * day, eventKind: 'policy' })
    expect(decision.state).toBe('stale')
  })

  it('事件 1 小时前 → 照常（新鲜）', () => {
    const eventAt = new Date(NOW - hour).toISOString().slice(0, 10)
    // 写明年份的日期不因时刻比发布晚而改年份（显式年份就是那一年）。
    expect(decideNewsEventStaleness({ answerText: `事件发生在 ${eventAt} 20:00 UTC。`, nowMs: NOW, publishedAtMs: NOW - hour, eventKind: 'exploit' }).state).toBe('fresh')
  })

  it('事件时间认不出、但发布时间已经超过窗口 → 按过期处理（发布时刻当上限）', () => {
    const decision = decideNewsEventStaleness({ answerText: '一名用户把种子短语交给了冒充客服的人。', nowMs: NOW, publishedAtMs: NOW - 4 * day, eventKind: 'exploit' })
    expect(decision.state).toBe('stale')
    if (decision.state !== 'stale') return
    expect(decision.basis).toBe('published')
    expect(decision.days).toBe(4)
  })

  it('事件时间认不出、发布也在窗口内 → 未知（不阻断），不冒充新事件也不冒充旧事件', () => {
    expect(decideNewsEventStaleness({ answerText: '没有日期的描述。', nowMs: NOW, publishedAtMs: NOW - 2 * hour, eventKind: 'exploit' }).state).toBe('unknown')
    expect(decideNewsEventStaleness({ answerText: '没有日期的描述。', nowMs: NOW, eventKind: 'exploit' }).state).toBe('unknown')
  })

  it('过时效那句人话带事件日期与天数', () => {
    const decision = decideNewsEventStaleness({ answerText: '资金于 2026-01-10 23:00 UTC 被取走。', nowMs: NOW, publishedAtMs: PUBLISHED, eventKind: 'exploit' })
    expect(decision.state).toBe('stale')
    if (decision.state !== 'stale') return
    expect(newsEventStaleSentenceOf(decision)).toBe(`不能：事件已过时效（2026-01-10 距今 ${decision.days} 天）`)
  })
})
