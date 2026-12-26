import { describe, expect, it } from 'vitest'

import {
  analysisFailureSentenceOf,
  analysisRunDisplayStatusOf,
  analysisRunOutcomeOf
} from './runFailureDisplay'

/**
 * 2026-12-20 用户口径：「失败两个字只能是真的失败才行」。
 * 读侧归类与殿行人话都从这一份来；真值取 12-19 真库那几条的 failure_code / failure_detail_code。
 */
describe('读侧归类：只有真失败才读成 failed', () => {
  it('历史行：failed + analysis-event-stale 读成 stale（旧过时效行不再算失败）', () => {
    expect(analysisRunDisplayStatusOf({
      status: 'failed', failureCode: 'analysis-event-stale', failureDetailCode: '不能：事件已过时效（2026-12-15 距今 4 天）'
    })).toBe('stale')
  })

  it('历史行：failed + 合法低分（score=<n>）读成 skipped', () => {
    expect(analysisRunDisplayStatusOf({
      status: 'failed', failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score=5'
    })).toBe('skipped')
  })

  it('真失败不动：再问仍缺的 score-missing 仍是 failed', () => {
    expect(analysisRunDisplayStatusOf({
      status: 'failed', failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score-missing:s1'
    })).toBe('failed')
    // 旧库里的纯 score-missing 也是真失败（缺项、不是低分）。
    expect(analysisRunDisplayStatusOf({
      status: 'failed', failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score-missing'
    })).toBe('failed')
  })

  it('新写入的状态原样返回（stale/skipped/succeeded 不再重判）', () => {
    for (const status of ['succeeded', 'stale', 'skipped', 'cancelled', 'superseded', 'invalid-output'] as const) {
      expect(analysisRunDisplayStatusOf({ status, failureCode: 'analysis-event-stale' })).toBe(status)
    }
  })
})

describe('写/读/流共用的唯一归类：规则拒收 declined，refused 原义不动', () => {
  it('事件过时：内部 stopped、显示 declined；原因码原样带出', () => {
    expect(analysisRunOutcomeOf({
      status: 'failed', failureCode: 'analysis-event-stale', failureDetailCode: '不能：事件已过时效（2026-12-15 距今 4 天）'
    })).toEqual({
      internalStatus: 'stopped',
      display: 'declined',
      reasonCode: 'analysis-event-stale',
      reasonDetailCode: '不能：事件已过时效（2026-12-15 距今 4 天）'
    })
    expect(analysisRunOutcomeOf({ status: 'stopped', failureCode: 'analysis-event-stale' })).toMatchObject({
      internalStatus: 'stopped', display: 'declined'
    })
  })

  it('有效低分：内部 skipped、显示 declined；score-missing 仍是真失败', () => {
    expect(analysisRunOutcomeOf({
      status: 'failed', failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score=7'
    })).toMatchObject({ internalStatus: 'skipped', display: 'declined' })
    expect(analysisRunOutcomeOf({
      status: 'failed', failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score-missing:s1'
    })).toMatchObject({ internalStatus: 'failed', display: 'default' })
    expect(analysisRunOutcomeOf({
      status: 'failed', failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score=abc'
    })).toMatchObject({ internalStatus: 'failed', display: 'default' })
  })

  it('refused 永远 refused/default，不被事件过时/低分借走', () => {
    expect(analysisRunOutcomeOf({ status: 'refused', failureCode: 'analysis-event-stale' })).toMatchObject({
      internalStatus: 'refused', display: 'default'
    })
    expect(analysisRunOutcomeOf({
      status: 'refused', failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score=3'
    })).toMatchObject({ internalStatus: 'refused', display: 'default' })
  })

  it('真失败/其它状态保持原样 default', () => {
    for (const run of [
      { status: 'failed', failureCode: 'analysis-provider-error', failureDetailCode: 'dsh-run-timeout' },
      { status: 'failed', failureCode: 'analysis-invalid-json' },
      { status: 'failed', failureCode: 'analysis-news-input-missing' },
      { status: 'running', failureCode: 'analysis-event-stale' },
      { status: 'succeeded', failureCode: 'analysis-event-stale' },
      { status: 'stopped' },
      { status: 'skipped' }
    ] as const) {
      expect(analysisRunOutcomeOf(run), JSON.stringify(run)).toMatchObject({
        internalStatus: run.status, display: 'default'
      })
    }
  })
})

describe('殿行人话：真失败与正常跳过都有原因，不再落「未记录原因」', () => {
  it('score-missing 指出缺哪几项', () => {
    expect(analysisFailureSentenceOf('analysis-news-score-below-threshold', 'score-missing:s1'))
      .toBe('第一问权重评分缺项（缺 S1）·模型未按格式给出。')
    expect(analysisFailureSentenceOf('analysis-news-score-below-threshold', 'score-missing:s1,s3'))
      .toBe('第一问权重评分缺项（缺 S1、S3）·模型未按格式给出。')
  })

  it('合法低分说清是正常跳过（不是失败）', () => {
    expect(analysisFailureSentenceOf('analysis-news-score-below-threshold', 'score=5'))
      .toBe('第一问权重评分有效但低于进列表门槛（得分 5），按规则没有继续解读、也不推送。')
  })

  it('事件过时效：原因句里带真库那句「事件已过时效」', () => {
    const sentence = analysisFailureSentenceOf('analysis-event-stale', '不能：事件已过时效（2026-12-15 距今 4 天）')
    expect(sentence).toContain('事件已过时效')
    expect(sentence).toContain('2026-12-15 距今 4 天')
    expect(sentence).not.toContain('失败')
  })

  it('入参缺失与真失败码各有一句；认不出的码不编原因', () => {
    expect(analysisFailureSentenceOf('analysis-news-input-missing', 'missing-title-and-item-id'))
      .toBe('第一问缺少标题和条目 id，没有调用模型。')
    expect(analysisFailureSentenceOf('analysis-timeout', 'dsh-run-timeout')).toContain('超时')
    expect(analysisFailureSentenceOf('no-such-code', 'x')).toBeUndefined()
  })

  it('五个原先漏网的真失败码都有句子（2026-12-20 界面设计复核）', () => {
    for (const code of [
      'analysis-unsafe-output', 'analysis-insufficient-data', 'analysis-archive-unavailable',
      'analysis-prediction-unsupported-condition', 'analysis-not-available'
    ] as const) {
      const sentence = analysisFailureSentenceOf(code, undefined)
      expect(sentence, code).toBeDefined()
      expect(sentence, code).not.toBe('')
    }
  })

  it('五个码用产品经理 2026-12-20 定稿逐字；restart-expired 不读成事件过时效', () => {
    expect(analysisFailureSentenceOf('analysis-unsafe-output', undefined)).toBe('这一版结论里有不该出现的内容，没有发布。')
    expect(analysisFailureSentenceOf('analysis-insufficient-data', undefined)).toBe('这次能拿到的证据不够，分析没有做成。')
    expect(analysisFailureSentenceOf('analysis-archive-unavailable', undefined)).toBe('这次要用的原始记录读不到（归档暂不可用），分析没有开始。')
    expect(analysisFailureSentenceOf('analysis-prediction-unsupported-condition', undefined)).toBe('这一版给的条件目前没法按规则核验，分析没有完成。')
    expect(analysisFailureSentenceOf('analysis-not-available', undefined)).toBe('这份分析现在没有可读的结果，可能还没生成，也可能已不在。')
    // 重启对账的过期：说清是重启过期，不说事件过时效。
    const restart = analysisFailureSentenceOf('restart-expired', 'restart-expired')
    expect(restart).toBe('重启后这次分析已过期，没有再补跑。')
    expect(restart).not.toContain('事件已过时效')
  })
})

/**
 * 12-18～12-19 真库失败行回放（8 条新闻线失败 + 1 条资金费率别线，另有一条 score=0 合法低分）：
 * 读侧归类与殿行人话按真值断言，不改历史行。
 */
describe('真库回放：失败 / 正常跳过 / 过时效各自读成什么', () => {
  const realRows = [
    { id: 'mi-ar-87f753d6', status: 'failed', failureCode: 'analysis-event-stale', failureDetailCode: '不能：事件已过时效（2026-12-14 距今 4 天）' },
    { id: 'mi-ar-8c16ad21', status: 'failed', failureCode: 'analysis-event-stale', failureDetailCode: '不能：事件已过时效（2026-11-15 距今 33 天）' },
    { id: 'mi-ar-b0600ea0', status: 'failed', failureCode: 'analysis-event-stale', failureDetailCode: '不能：事件已过时效（2026-12-15 距今 4 天）' },
    { id: 'mi-ar-d2d7ac22', status: 'failed', failureCode: 'analysis-provider-error', failureDetailCode: 'dsh-run-timeout' },
    { id: 'mi-ar-02389376', status: 'failed', failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score-missing' },
    { id: 'mi-ar-93113cc9', status: 'failed', failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score-missing' },
    { id: 'mi-ar-942c754b', status: 'failed', failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score-missing:s1' },
    { id: 'mi-ar-a746c9c6', status: 'failed', failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score=0' }
  ] as const

  it('过时效读成 stale、合法低分读成 skipped、真失败（超时/缺项）仍是 failed', () => {
    const byId = new Map(realRows.map(row => [row.id, analysisRunDisplayStatusOf(row)]))
    expect(byId.get('mi-ar-87f753d6')).toBe('stale')
    expect(byId.get('mi-ar-8c16ad21')).toBe('stale')
    expect(byId.get('mi-ar-b0600ea0')).toBe('stale')
    expect(byId.get('mi-ar-a746c9c6')).toBe('skipped')
    expect(byId.get('mi-ar-d2d7ac22')).toBe('failed')
    expect(byId.get('mi-ar-02389376')).toBe('failed')
    expect(byId.get('mi-ar-93113cc9')).toBe('failed')
    expect(byId.get('mi-ar-942c754b')).toBe('failed')
  })

  it('每一条都有人话原因，没有一条落「未记录原因」', () => {
    for (const row of realRows) {
      const sentence = analysisFailureSentenceOf(row.failureCode, row.failureDetailCode)
      expect(sentence, row.id).toBeDefined()
      expect(sentence, row.id).not.toContain('未记录原因')
      if (row.failureCode === 'analysis-event-stale') {
        expect(sentence, row.id).toContain('事件已过时效')
        expect(sentence, row.id).not.toContain('失败')
      }
    }
    // 真实那 3 条 score-missing：Anglo 是缺 S1，另两条 fear-greed 旧行是缺整组（没有缺项列表）。
    expect(analysisFailureSentenceOf('analysis-news-score-below-threshold', 'score-missing:s1')).toContain('缺 S1')
    expect(analysisFailureSentenceOf('analysis-news-score-below-threshold', 'score-missing')).toContain('缺项')
    expect(analysisFailureSentenceOf('analysis-provider-error', 'dsh-run-timeout')).toContain('超时')
  })
})
