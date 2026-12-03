import { describe, expect, it } from 'vitest'

import type { NewsSentimentSkipReason } from '../../../../service/intelligence/analysis/newsSentimentTriggerPolicy'
import { productText } from '../../../shared/i18n/productText'
import { newsSentimentAutoAnalysisSentence } from './newsSentimentAutoAnalysisCopy'

const zh = productText['zh-CN'].pages.intelligence.portal.newsSentiment.autoAnalysis
const en = productText['en-US'].pages.intelligence.portal.newsSentiment.autoAnalysis

/**
 * 每个模块闸码都要有一句中文和一句英文。
 *
 * 用 `Record<NewsSentimentSkipReason, true>` 而不是手写数组：将来闸门多加一条原因码，
 * 这里先编译不过——不写「记得回来补文案」，写让编译器提醒。
 */
const policyReasons: Record<NewsSentimentSkipReason, true> = {
  'sentiment-rules-engine': true,
  'sentiment-below-strength': true,
  'sentiment-no-story-key': true,
  'sentiment-stale': true,
  'sentiment-before-enabled': true,
  'sentiment-invalid-time': true
}

describe('newsSentimentAutoAnalysisSentence', () => {
  it('renders label plus reason for a rejection', () => {
    expect(newsSentimentAutoAnalysisSentence(zh, { state: 'not-triggered', reasonCode: 'sentiment-below-strength' }))
      .toBe('未触发：重要性不到高强度')
    expect(newsSentimentAutoAnalysisSentence(en, { state: 'not-triggered', reasonCode: 'sentiment-below-strength' }))
      .toBe('Not triggered: below the high strength tier')
  })

  it('stays silent for pending and published', () => {
    // 已排上、跑过了都不解释「为什么没跑」——它们本来就在跑或跑过了。
    expect(newsSentimentAutoAnalysisSentence(zh, { state: 'pending' })).toBeUndefined()
    expect(newsSentimentAutoAnalysisSentence(zh, { state: 'published' })).toBeUndefined()
    expect(newsSentimentAutoAnalysisSentence(zh, undefined)).toBeUndefined()
  })

  it('never puts the code on screen', () => {
    const sentence = newsSentimentAutoAnalysisSentence(zh, { state: 'not-triggered', reasonCode: 'sentiment-invalid-time' })
    expect(sentence).toBe('未触发：时间读不出来，不判断')
    expect(sentence).not.toContain('sentiment-')
  })

  it('falls back to a real sentence when the code is missing or unknown', () => {
    expect(newsSentimentAutoAnalysisSentence(zh, { state: 'not-triggered' })).toBe('未触发：原因没记录')
    expect(newsSentimentAutoAnalysisSentence(zh, { state: 'not-triggered', reasonCode: 'sentiment-some-new-code' }))
      .toBe('未触发：原因没记录')
  })
})

describe('auto analysis copy coverage', () => {
  it('has a sentence for every module gate reason in both languages', () => {
    for (const code of Object.keys(policyReasons) as NewsSentimentSkipReason[]) {
      expect(zh.reasons[code], `zh-CN missing ${code}`).toBeTruthy()
      expect(en.reasons[code], `en-US missing ${code}`).toBeTruthy()
    }
  })

  it('keeps the same code set in both languages', () => {
    expect(Object.keys(zh.reasons).sort()).toEqual(Object.keys(en.reasons).sort())
  })
})