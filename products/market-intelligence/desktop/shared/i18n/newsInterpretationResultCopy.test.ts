import { describe, expect, it } from 'vitest'

import { productText } from './productText'
import { newsInterpretationResultCopy, newsInterpretationResultCopyKeys } from '@capabilities/intelligence/browser'

const resolve = (key: string, locale: 'zh-CN' | 'en-US'): unknown =>
  key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), productText[locale])

describe('「AI 解读」结果条文案（R37 §9.4）', () => {
  it('every closed code has a sentence and an action in both locales', () => {
    for (const code of ['analysis-not-enabled', 'analysis-provider-not-ready', 'analysis-initial-request-unavailable', 'analysis-initial-request-failed', 'analysis-event-group-not-found']) {
      const entry = newsInterpretationResultCopy({ failureCode: code })
      for (const locale of ['zh-CN', 'en-US'] as const) {
        expect(resolve(entry.sentenceKey, locale), `${locale} ${code}`).toBeTruthy()
        if (entry.actionKey) expect(resolve(entry.actionKey, locale), `${locale} ${code} action`).toBeTruthy()
      }
    }
    for (const reason of ['trigger-evidence-missing', 'market-facts-below-minimum']) {
      const entry = newsInterpretationResultCopy({ insufficientReason: reason })
      for (const locale of ['zh-CN', 'en-US'] as const) { expect(resolve(entry.sentenceKey, locale), `${locale} ${reason}`).toBeTruthy(); expect(resolve(entry.actionKey!, locale)).toBeTruthy() }
    }
  })

  it('gives the reader the action §9.4 prescribes, and none where the code is unknown', () => {
    // 开关/模型没就绪：去设置，不给重试——重试只会再失败一次。
    expect(newsInterpretationResultCopy({ failureCode: 'analysis-not-enabled' }).action).toBe('open-settings')
    expect(newsInterpretationResultCopy({ failureCode: 'analysis-provider-not-ready' }).action).toBe('open-settings')
    // 服务启动中与默认失败：可重试。
    expect(newsInterpretationResultCopy({ failureCode: 'analysis-initial-request-unavailable' }).action).toBe('retry')
    expect(newsInterpretationResultCopy({ failureCode: 'analysis-initial-request-failed' }).action).toBe('retry')
    // 内部状态不一致：原地重试无效，要刷新。
    expect(newsInterpretationResultCopy({ failureCode: 'analysis-event-group-not-found' }).action).toBe('refresh')
    // 事实不够是我们的问题：给「查看原因」，不给重试。
    expect(newsInterpretationResultCopy({ insufficientReason: 'trigger-evidence-missing' }).action).toBe('details')
    expect(newsInterpretationResultCopy({ insufficientReason: 'market-facts-below-minimum' }).action).toBe('details')
  })

  it('says "did not finish" for an interrupted run, with a retry — not the fallback sentence', () => {
    // 启动对账（进程停了）与周期清点（运行卡住）都落这个码。它不是「跑完了」，也不是「没能开始」。
    const entry = newsInterpretationResultCopy({ failureCode: 'analysis-run-interrupted' })
    expect(entry.action).toBe('retry')
    expect(entry.actionKey).toBeTruthy()
    const fallback = newsInterpretationResultCopy({})
    expect(entry.sentenceKey).not.toBe(fallback.sentenceKey)
    for (const locale of ['zh-CN', 'en-US'] as const) {
      expect(resolve(entry.sentenceKey, locale), locale).toBeTruthy()
      expect(resolve(entry.actionKey!, locale), `${locale} action`).toBeTruthy()
      expect(resolve(entry.sentenceKey, locale)).not.toBe(resolve(fallback.sentenceKey, locale))
    }
  })

  it('falls back for codes outside the table instead of forwarding every analysis-* code', () => {
    const entry = newsInterpretationResultCopy({ failureCode: 'analysis-provider-error' })
    expect(entry.sentenceKey).toBe('pages.intelligence.portal.dashboard.newsInterpretationResult.fallback.sentence')
    expect(entry.action).toBeNull()
    expect(newsInterpretationResultCopy({}).sentenceKey).toBe(entry.sentenceKey)
  })

  it('keeps the two locales in step with the closed code set', () => {
    for (const key of newsInterpretationResultCopyKeys) {
      expect(typeof resolve(key, 'zh-CN'), `zh-CN ${key}`).toBe('string')
      expect(typeof resolve(key, 'en-US'), `en-US ${key}`).toBe('string')
    }
    // 键表只有一份：文案里多出表外的状态句，说明有人在两处各写了一份。
    const states = Object.keys(((resolve('pages.intelligence.portal.dashboard.newsInterpretationResult.states', 'zh-CN') as Record<string, unknown>)))
    expect(states.sort()).toEqual([
      'analysis-event-group-not-found', 'analysis-initial-request-failed', 'analysis-initial-request-unavailable',
      'analysis-not-enabled', 'analysis-provider-not-ready', 'analysis-run-interrupted',
      'analysis-news-score-below-threshold', 'analysis-event-stale',
      'insufficient-facts:market-facts-below-minimum', 'insufficient-facts:trigger-evidence-missing',
      'no-judgment', 'not-eligible', 'news-title-not-recorded', 'item-not-found'
    ].sort())
  })

  it('非失败结局：只给原因句、不给动作；原因是现有两句（不另造）', () => {
    const skipped = newsInterpretationResultCopy({ failureCode: 'analysis-news-score-below-threshold', status: 'skipped' })
    const stale = newsInterpretationResultCopy({ failureCode: 'analysis-event-stale', status: 'stale' })
    expect(skipped.action).toBeNull()
    expect(stale.action).toBeNull()
    expect(resolve(skipped.sentenceKey, 'zh-CN')).toBe('申猴给这条新闻的权重评分不够，后面没有继续解读，也没有推送。')
    expect(resolve(skipped.sentenceKey, 'en-US')).toBe('The analyst scored this story too low to continue, so it was not published or pushed.')
    expect(resolve(stale.sentenceKey, 'zh-CN')).toBe('这条新闻讲的事已经过去很久（超过时效），没有解读、也没有推送。')
    expect(resolve(stale.sentenceKey, 'en-US')).toBe('The event this story reports happened too long ago to interpret, so it was not published or pushed.')
    // 只给终态（没有 failureCode）也认得出「已跳过」；stale 必须看 failureCode 才不会把重启过期说成过时效。
    expect(newsInterpretationResultCopy({ status: 'skipped' }).sentenceKey).toBe(skipped.sentenceKey)
    expect(newsInterpretationResultCopy({ status: 'stale' }).sentenceKey).toBe(newsInterpretationResultCopy({}).sentenceKey)
  })

  it('重启过期的 stale 走「已过期」那句（restart-expired），不是事件过时效', () => {
    const entry = newsInterpretationResultCopy({ failureCode: 'restart-expired', status: 'stale' })
    expect(entry.action).toBeNull()
    expect(entry.sentenceKey).toBe('pages.intelligence.portal.analysisTimeline.failure.details.restart-expired')
    expect(resolve(entry.sentenceKey, 'zh-CN')).toBe('重启后这次分析已过期，没有再补跑。')
    expect(resolve(entry.sentenceKey, 'en-US')).toBe('This analysis expired across the restart and was not caught up.')
  })

  it('同码的 failed（score-missing）不冒充已跳过：仍落兜底，留给失败态', () => {
    const failed = newsInterpretationResultCopy({ failureCode: 'analysis-news-score-below-threshold', status: 'failed' })
    const skipped = newsInterpretationResultCopy({ failureCode: 'analysis-news-score-below-threshold', status: 'skipped' })
    expect(failed.sentenceKey).toBe(newsInterpretationResultCopy({}).sentenceKey)
    expect(skipped.sentenceKey).not.toBe(failed.sentenceKey)
  })

  it('两个非失败状态词两语都有句子', () => {
    const base = 'pages.intelligence.portal.dashboard.newsInterpretationResult.status'
    expect(resolve(`${base}.skipped`, 'zh-CN')).toBe('已跳过')
    expect(resolve(`${base}.stale`, 'zh-CN')).toBe('事件已过时效')
    expect(resolve(`${base}.expired`, 'zh-CN')).toBe('已过期')
    expect(resolve(`${base}.skipped`, 'en-US')).toBe('Skipped')
    expect(resolve(`${base}.stale`, 'en-US')).toBe('Past its time window')
    expect(resolve(`${base}.expired`, 'en-US')).toBe('Expired')
  })

  it('「库里没有这条」也有自己那句：找不到不等于不够格', () => {
    // 三条理由过去共用「不在可单独解读的范围内」——对「找不到」说错了话：那条新闻已经不在了，
    // 不是它不够格。读者要能分清「我们没这条」与「这条不该解读」。
    const generic = newsInterpretationResultCopy({ state: 'not-eligible' })
    const missing = newsInterpretationResultCopy({ state: 'not-eligible', notEligibleReason: 'item-not-found' })
    expect(missing.sentenceKey).not.toBe(generic.sentenceKey)
    for (const locale of ['zh-CN', 'en-US'] as const) {
      expect(resolve(missing.sentenceKey, locale), locale).toBeTruthy()
    }
    // 行已经不在了，重试无用，能做的只有刷新列表。
    expect(missing.action).toBe('refresh')
  })

  it('标题没落库用自己那句，不并进「不在解读范围内」', () => {
    // 两件事：一条说「这条不该解读」，一条说「我们没把它叫什么记下来」。合并就是让读者
    // 以为新闻有问题，而实际是我们少一列。
    const generic = newsInterpretationResultCopy({ state: 'not-eligible' })
    const missing = newsInterpretationResultCopy({ state: 'not-eligible', notEligibleReason: 'news-title-not-recorded' })
    expect(missing.sentenceKey).not.toBe(generic.sentenceKey)
    // 结构性原因：重试无用，所以没有动作。
    expect(missing.action).toBeNull()
  })
})

describe('「没有判定」与「不够格」不和兜底共用一句话', () => {
  it('gives each its own sentence in both locales, with no action', () => {
    const fallback = newsInterpretationResultCopy({})
    for (const state of ['no-judgment', 'not-eligible'] as const) {
      const entry = newsInterpretationResultCopy({ state })
      expect(entry.action).toBeNull()
      expect(entry.sentenceKey).not.toBe(fallback.sentenceKey)
      for (const locale of ['zh-CN', 'en-US'] as const) {
        const sentence = resolve(entry.sentenceKey, locale)
        expect(typeof sentence, `${locale} ${state}`).toBe('string')
        expect(sentence, `${locale} ${state} must differ from fallback`).not.toBe(resolve(fallback.sentenceKey, locale))
      }
      // 两个状态之间也不许共用一句：它们是两件事（等得到 vs 本来就不该点）。
      expect(entry.sentenceKey).not.toBe(newsInterpretationResultCopy({ state: state === 'no-judgment' ? 'not-eligible' : 'no-judgment' }).sentenceKey)
    }
  })
})
