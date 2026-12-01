import { describe, expect, it } from 'vitest'

import { analysisFailureReasonOf } from '../../../contracts/analysisFailureReasons'
import { productText } from '../../shared/i18n/productText'

/**
 * 校验码（R44）在**渲染侧**的登记守卫。
 *
 * 服务端把码写进 `failure_detail_code` 只是一半：读者看到的是失败面板按这个码取的句子。
 * 少一处的样子不是报错，而是界面退回「失败原因：<内部码>」——读者拿到一个看不懂的 token，
 * 与 2026-11-28「整条详情读不出来」同一类：主进程正确、渲染侧没登记。
 *
 * 所以这里钉三件事，两种语言各一遍：
 * 1. 契约认得这个码（它是 `kind: 'code'`，不是段落/形状）；
 * 2. 中英文两套文案里都有这个键；
 * 3. 那句话不是退回码本身。
 */
const codes = [
  'analysis-direction-not-allowed',
  'analysis-market-state-without-trigger-leg',
  'analysis-sentiment-without-news-fact',
  'analysis-macro-release-missing-field',
  'trigger-ledger-unreadable'
] as const

describe('failure detail codes have a sentence in both languages', () => {
  for (const language of ['zh-CN', 'en-US'] as const) {
    const text = productText[language].pages.intelligence.portal.analysisTimeline.failure
    for (const code of codes) {
      it(`${language}: ${code}`, () => {
        expect(analysisFailureReasonOf(code)).toEqual({ kind: 'code', code })
        const sentence = (text.details as Readonly<Record<string, string | undefined>>)[code]
        expect(sentence, `${language} 缺少 ${code} 的句子`).toBeTruthy()
        // 退回分支的写法是 `text.code` 里的模板；真句子不能等于它。
        expect(sentence).not.toBe(text.code.replace('{code}', code))
        expect(sentence).not.toContain('{code}')
      })
    }
  }
})
