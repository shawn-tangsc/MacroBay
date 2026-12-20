import { describe, expect, it } from 'vitest'

import type { AnalysisRun } from '@capabilities/briefing/browser'

import {
  REPEATED_FAILURE_BACKOFF_REASON,
  repeatedFailureBackoffOf,
  repeatedFailureBackoffPolicy
} from '@platform/ai/analysis-run/run/repeatedFailureBackoff'
import { derivativesText } from '@capabilities/derivatives'
import { productText } from '../../../desktop/shared/i18n/productText'

/**
 * 同一条**故事**连续失败 → 只停它自己，而且停得有个头（用户 2026-12-08）。
 *
 * 旧判据的两个毛病：按 triggerKey 停 → 一条坏故事把所有新闻一起关掉；只有成功才能解除 →
 * 自动被停、没人手点，永远解不开。这一组把两件事都钉住。
 */
type FixtureRun = Pick<AnalysisRun, 'triggerKey' | 'eventGroupId' | 'status' | 'queuedAt'>

const run = (overrides: Readonly<{ triggerKey?: string; eventGroupId?: string; status?: AnalysisRun['status']; queuedAt: string }>): FixtureRun => ({
  triggerKey: 'signal.news-sentiment.strong-story',
  eventGroupId: 'mi-eg-story-a',
  status: 'failed',
  ...overrides
})

const storyA = 'signal.news-sentiment.strong-story'
const failures = (count: number, startIso: string, everyMs = 15 * 60_000, group = 'mi-eg-story-a'): FixtureRun[] =>
  Array.from({ length: count }, (_, index) => run({
    eventGroupId: group,
    queuedAt: new Date(Date.parse(startIso) + index * everyMs).toISOString()
  }))

describe('连续失败退避：按故事，不连坐', () => {
  it('故事 A 连续失败 3 次 → A 停；故事 B 照常放行', () => {
    const runs = [
      ...failures(3, '2026-12-08T05:00:00.000Z'),
      // 另一条故事（另一个组）的三次失败，不能拿来判 A，也不能被 A 的失败牵连。
      ...failures(3, '2026-12-08T05:00:00.000Z', 15 * 60_000, 'mi-eg-story-b')
    ]
    const decision = repeatedFailureBackoffOf(runs, {
      triggerKey: storyA, eventGroupId: 'mi-eg-story-a', now: '2026-12-08T05:35:00.000Z'
    })
    expect(decision).toMatchObject({ state: 'backoff', consecutiveFailures: 3 })
    // 同一次判据下，故事 B 各自独立判断：只失败 1 次，放行。
    expect(repeatedFailureBackoffOf([run({ eventGroupId: 'mi-eg-story-b', queuedAt: '2026-12-08T05:00:00.000Z' })], {
      triggerKey: storyA, eventGroupId: 'mi-eg-story-b', now: '2026-12-08T05:35:00.000Z'
    })).toEqual({ state: 'allow' })
  })

  it('别的故事失败不进这一条的账：A 一次成功就把连续失败清零', () => {
    const runs = [
      run({ queuedAt: '2026-12-08T05:30:00.000Z', status: 'succeeded' }),
      ...failures(3, '2026-12-08T05:00:00.000Z')
    ]
    expect(repeatedFailureBackoffOf(runs, {
      triggerKey: storyA, eventGroupId: 'mi-eg-story-a', now: '2026-12-08T05:35:00.000Z'
    })).toEqual({ state: 'allow' })
  })
})

describe('冷却有上限：到点允许一次试探，失败翻倍', () => {
  it('刚失败完 30 分钟内不再入队，并给出下次允许试探的时刻', () => {
    const runs = failures(3, '2026-12-08T05:00:00.000Z') // 最后一条 05:30 失败
    const decision = repeatedFailureBackoffOf(runs, {
      triggerKey: storyA, eventGroupId: 'mi-eg-story-a', now: '2026-12-08T05:40:00.000Z', storyKey: 'story:2026-12-08:item-1'
    })
    expect(decision).toMatchObject({
      state: 'backoff', consecutiveFailures: 3,
      // 05:30 + 30 分钟
      cooldownUntil: '2026-12-08T06:00:00.000Z',
      storyKey: 'story:2026-12-08:item-1'
    })
  })

  it('冷却结束 → 放行一次（这是唯一的成功路径，不许封死）', () => {
    const runs = failures(3, '2026-12-08T05:00:00.000Z')
    expect(repeatedFailureBackoffOf(runs, {
      triggerKey: storyA, eventGroupId: 'mi-eg-story-a', now: '2026-12-08T06:00:00.000Z'
    })).toEqual({ state: 'allow' })
    // 差一秒还不行。
    expect(repeatedFailureBackoffOf(runs, {
      triggerKey: storyA, eventGroupId: 'mi-eg-story-a', now: '2026-12-08T05:59:59.999Z'
    })).toMatchObject({ state: 'backoff' })
  })

  it('试探又失败 → 冷却翻倍（30 → 60 分钟），再失败继续翻，封顶 6 小时', () => {
    const afterProbe = failures(4, '2026-12-08T05:00:00.000Z') // 最后一条 05:45
    expect(repeatedFailureBackoffOf(afterProbe, {
      triggerKey: storyA, eventGroupId: 'mi-eg-story-a', now: '2026-12-08T05:50:00.000Z'
    })).toMatchObject({ cooldownUntil: '2026-12-08T06:45:00.000Z' })
    // 失败很多次也不许超过上限：12 次连续失败（最后一条 07:45）→ 封顶 6 小时。
    const manyFailures = failures(12, '2026-12-08T05:00:00.000Z')
    const lastAt = Date.parse(manyFailures.at(-1)!.queuedAt)
    const capped = repeatedFailureBackoffOf(manyFailures, {
      triggerKey: storyA, eventGroupId: 'mi-eg-story-a', now: new Date(lastAt + 1_000).toISOString()
    })
    expect(capped).toMatchObject({ cooldownUntil: new Date(lastAt + repeatedFailureBackoffPolicy.maximumCooldownMs).toISOString() })
  })

  it('时间读不出来时放行：拿一个读不出的时间永久锁死，正是这次的病根', () => {
    const runs = [run({ queuedAt: 'not-a-time' }), run({ queuedAt: '2026-12-08T05:00:00.000Z' }), run({ queuedAt: '2026-12-08T04:45:00.000Z' })]
    expect(repeatedFailureBackoffOf(runs, {
      triggerKey: storyA, eventGroupId: 'mi-eg-story-a', now: '2026-12-08T05:35:00.000Z'
    })).toEqual({ state: 'allow' })
  })
})

describe('账本原因码照旧', () => {
  it('有读者句子，两种语言都在（裸码不上屏）', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      const reasons = derivativesText[language].triggerStatus.reasons as Record<string, string>
      expect(reasons[REPEATED_FAILURE_BACKOFF_REASON], `${language} 缺少这句话`).toBeTruthy()
    }
  })
})
