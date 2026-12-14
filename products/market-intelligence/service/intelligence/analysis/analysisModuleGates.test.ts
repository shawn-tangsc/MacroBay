import { describe, expect, it } from 'vitest'

import { analysisModuleGates, moduleGateFor, type ModuleGateInput } from './analysisModuleGates'
import type { NewsSentimentTriggerInput } from './newsSentimentTriggerPolicy'

/**
 * 模块闸表（用户 2026-11-27 定）。
 *
 * 这一组钉两件事：**表是穷尽的**（四个模块各一档，缺一档编译不过，这份用例守的是运行时的
 * 那一份），以及**没有闸门的模块是显式 pass-through**，不是「查不到就放行」。
 */
const newsRecord: NewsSentimentTriggerInput = {
  engine: 'model',
  impactGrade: { score: 20, magnitude: 8, systemic: true, sensitivity: 'high' },
  storyKey: 'story:2026-11-27:item-rss:guid:614afcd7',
  publishedAt: '2026-11-27T07:30:00.000Z'
}

const base: ModuleGateInput = {
  triggerKey: 'signal.news-sentiment.strong-story',
  asOf: '2026-11-27T08:00:00.000Z',
  eventGroupId: 'mi-eg-1',
  newsSentiment: newsRecord,
  newsEnabledAt: '2026-11-27T00:00:00.000Z'
}

describe('analysisModuleGates', () => {
  it('registers one gate per module id, and every module without a gate says so explicitly', () => {
    // 键集与契约的 `ModuleSignalModuleId` 一致：加模块不登记闸门，`satisfies` 先红。
    expect(Object.keys(analysisModuleGates).sort()).toEqual(['capital', 'etf-flows', 'fear-greed', 'funding-rate', 'macro-calendar', 'market-state', 'news-sentiment', 'open-interest', 'ust-rates'])
    // 显式 pass-through：不依赖「查不到就放行」，将来补闸门的人看得见这几处。
    for (const moduleId of ['etf-flows', 'open-interest', 'macro-calendar', 'ust-rates', 'market-state', 'funding-rate', 'capital', 'fear-greed'] as const) {
      expect(analysisModuleGates[moduleId](base)).toEqual({ decision: 'queued' })
    }
  })

  it('delegates the news gate to the trigger policy instead of copying its numbers', () => {
    expect(analysisModuleGates['news-sentiment'](base)).toEqual({ decision: 'queued' })
    // 每一条拒绝都带着策略自己的码，模块闸不另造泛码。
    expect(analysisModuleGates['news-sentiment']({ ...base, newsSentiment: { ...newsRecord, engine: 'rules' } }))
      .toEqual({ decision: 'skipped', reasonCode: 'sentiment-rules-engine' })
    expect(analysisModuleGates['news-sentiment']({ ...base, newsSentiment: { ...newsRecord, impactGrade: { score: 2, magnitude: 2, sensitivity: 'high' } } }))
      .toEqual({ decision: 'skipped', reasonCode: 'sentiment-below-magnitude' })
    expect(analysisModuleGates['news-sentiment']({ ...base, newsSentiment: { ...newsRecord, impactGrade: undefined } }))
      .toEqual({ decision: 'skipped', reasonCode: 'sentiment-magnitude-absent' })
    expect(analysisModuleGates['news-sentiment']({ ...base, newsSentiment: { ...newsRecord, storyKey: undefined } }))
      .toEqual({ decision: 'skipped', reasonCode: 'sentiment-no-story-key' })
    expect(analysisModuleGates['news-sentiment']({ ...base, newsEnabledAt: undefined }))
      .toEqual({ decision: 'skipped', reasonCode: 'sentiment-before-enabled' })
  })

  it('refuses to guess when the record it must judge is missing', () => {
    // 走到新闻闸却没有判定记录＝装配错了。判成「不够强」会静默地少分析一条强新闻。
    expect(() => analysisModuleGates['news-sentiment']({ ...base, newsSentiment: undefined }))
      .toThrow('analysis-news-sentiment-unavailable')
    // 装配正常、账本行在，只是库里查不到这条判定 → 记一行可见的跳过，而不是让冻结作业失败。
    // 2026-11-29：两条 queued 都炸在冻结那一步，账本已花额度，读者却看不到任何记录。
    expect(analysisModuleGates['news-sentiment']({ ...base, newsSentiment: 'missing' }))
      .toEqual({ decision: 'skipped', reasonCode: 'sentiment-no-judgment' })
  })

  it('routes by module id and answers nothing for keys that are not module signals', () => {
    expect(moduleGateFor('signal.news-sentiment.strong-story')).toBe(analysisModuleGates['news-sentiment'])
    expect(moduleGateFor('signal.etf-flows.etf-flow-anomaly')).toBe(analysisModuleGates['etf-flows'])
    // 日历、手动、盘口开盘各有自己的判定层，不归模块闸。
    expect(moduleGateFor('calendar.refresh')).toBeUndefined()
    expect(moduleGateFor('manual.refresh')).toBeUndefined()
    expect(moduleGateFor('schedule.asia.open')).toBeUndefined()
    // 键形对、模块没登记：取不到，调用方 fail-closed。
    expect(moduleGateFor('signal.not-a-module.some-rule')).toBeUndefined()
  })
})