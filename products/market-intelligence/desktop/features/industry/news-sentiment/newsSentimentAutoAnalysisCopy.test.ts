import { describe, expect, it } from 'vitest'

import type { NewsSentimentSkipReason } from '@capabilities/intelligence'
import { newsSentimentAutoAnalysisSentence } from '@capabilities/intelligence/ui'
import { productText } from '../../../shared/i18n/productText'
import { resolveProductTextKey } from '../../../shared/i18n/productTextKey'

const zh = (key: string, params?: Readonly<Record<string, string | number>>): string => resolveProductTextKey('zh-CN', key, params)
const en = (key: string, params?: Readonly<Record<string, string | number>>): string => resolveProductTextKey('en-US', key, params)
const zhCopy = productText['zh-CN'].pages.intelligence.portal.newsSentiment.autoAnalysis
const enCopy = productText['en-US'].pages.intelligence.portal.newsSentiment.autoAnalysis

/**
 * 每个模块闸码都要有一句中文和一句英文。
 *
 * 用 `Record<NewsSentimentSkipReason, true>` 而不是手写数组：将来闸门多加一条原因码，
 * 这里先编译不过——不写「记得回来补文案」，写让编译器提醒。
 */
const policyReasons: Record<NewsSentimentSkipReason, true> = {
  'sentiment-rules-engine': true,
  'deep-read-declined': true,
  'sentiment-below-magnitude': true,
  'sentiment-magnitude-absent': true,
  'sentiment-no-story-key': true,
  'sentiment-stale': true,
  'sentiment-before-enabled': true,
  'sentiment-invalid-time': true
}

describe('newsSentimentAutoAnalysisSentence', () => {
  it('renders label plus reason for a rejection', () => {
    expect(newsSentimentAutoAnalysisSentence(zh, { state: 'not-triggered', reasonCode: 'sentiment-below-magnitude' }))
      .toBe('未触发：量级不到进列表的门槛')
    expect(newsSentimentAutoAnalysisSentence(en, { state: 'not-triggered', reasonCode: 'sentiment-below-magnitude' }))
      .toBe('Not triggered: below the list threshold')
  })

  it('names the three states apart: queued / running / already published', () => {
    // 用户口径（2026-12-08）：已排上队、正在跑、跑过了，三种说法不同；
    // 跑过了不解释「为什么没跑」——它已经跑过了。
    expect(newsSentimentAutoAnalysisSentence(zh, { state: 'pending' })).toBe('已排上队')
    expect(newsSentimentAutoAnalysisSentence(zh, { state: 'pending', runStatus: 'running' })).toBe('正在分析')
    expect(newsSentimentAutoAnalysisSentence(en, { state: 'pending' })).toBe('queued for analysis')
    expect(newsSentimentAutoAnalysisSentence(zh, { state: 'published' })).toBeUndefined()
    expect(newsSentimentAutoAnalysisSentence(zh, undefined)).toBeUndefined()
  })

  it('says "no trigger record" only for a story the ledger really has no row for', () => {
    expect(newsSentimentAutoAnalysisSentence(zh, { state: 'no-record' })).toBe('没有触发记录')
    expect(newsSentimentAutoAnalysisSentence(en, { state: 'no-record' })).toBe('no trigger record')
  })

  it('renders the trigger-layer codes the news block used to drop', () => {
    // 2026-12-08 截图：signal-freeze-job-failed-permanent 被印成「原因没记录」，
    // 因为新闻块只抄了 sentiment-* 六句。现在原因句只有一份，闸门的码都查得到。
    const sentence = newsSentimentAutoAnalysisSentence(zh, {
      state: 'not-triggered', reasonCode: 'signal-freeze-job-failed-permanent'
    })
    expect(sentence).toContain('未触发')
    expect(sentence).not.toContain('原因没记录')
    expect(sentence).toContain('证据建不出来')
    // 预算类那几条（`day-budget-exhausted` 一族）已随分析日/时额度整体退役（2026-12-13），
    // 码与文案都不在了，所以这里不再拿它们当「闸层码查得到」的样本；
    // 换一条仍在生产的闸层码：冻结失败按临时的那个。
    expect(newsSentimentAutoAnalysisSentence(zh, { state: 'not-triggered', reasonCode: 'signal-freeze-job-failed-transient' }))
      .toContain('下一轮会再试')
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
      expect(zhCopy.reasons[code], `zh-CN missing ${code}`).toBeTruthy()
      expect(enCopy.reasons[code], `en-US missing ${code}`).toBeTruthy()
    }
  })

  it('keeps the same code set in both languages', () => {
    expect(Object.keys(zhCopy.reasons).sort()).toEqual(Object.keys(enCopy.reasons).sort())
  })
})