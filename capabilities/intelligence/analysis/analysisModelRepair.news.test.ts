import { describe, expect, it } from 'vitest'

import { MARKET_ANALYSIS_ERROR_CODES } from '@capabilities/briefing/browser'
import { newsInterpretationRules } from '@capabilities/intelligence'
import { repairMessage } from '@platform/ai/analysis-run/prompt/analysisModelRepair'

/**
 * 新闻线的修复轮必须**点名缺陷**（用户 2026-12-07：今晚接完申猴）。
 *
 * 现状的形状：新闻线 13 条校验几乎全部走 `failMissing` → `errorCode = analysis-missing-evidence`
 * ＋`rule = news-*`，而 `analysis-missing-evidence` 本来就在可修复集合里——所以修复轮**其实会发**。
 * 缺的是另一头：`repairInstructions` 里一条 `news-*` 都没有，模型拿到的是「上一次输出未通过校验。」
 * 这句既不说哪一段、也不说怎么改；`newsValidation` 给的 `detail`（缺原串、指错的句柄）也没被读进去。
 *
 * 所以这组用例钉两件事：**每条新闻规则都有点名句**；**detail 要进修复消息**。
 */
const previous = {
  what: { evidenceRef: 'e1', actor: '某交易所', action: '下架某永续', whyRelated: '偏空', stance: 'bearish' },
  reading: { checks: [], contradiction: false, verdict: 'unrelated' },
  outlook: { direction: 'bearish', mechanism: '…', watchFor: [], invalidation: { refKind: 'fact', factId: 'f1' } },
  gaps: []
}

describe('新闻线的修复消息', () => {
  it('names every news rule instead of falling back to the generic sentence', () => {
    const codes = Object.values(newsInterpretationRules)
    expect(codes.length).toBe(13)
    for (const rule of codes) {
      const text = repairMessage({ errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence, rule, detail: '<d>' }, previous)
        .map((message) => message.content)
        .join('\n')
      // 通用句是「有状态、没解释」：读者点重试也不会变好，模型也不知道改哪里。
      expect(text, rule).not.toContain('上一次输出未通过校验')
      // 点名句必须比码本身多说一件事：至少提到它要的字段名或动作。
      expect(text.length, rule).toBeGreaterThan(60)
    }
  })

  it('carries the detail so the model knows which value is wrong', () => {
    const text = repairMessage({
      errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      rule: newsInterpretationRules.checkTimeMissing,
      detail: '2026-12-07T01:00:00.000Z'
    }, previous).map((message) => message.content).join('\n')
    expect(text).toContain('observedAtText')
    expect(text).toContain('2026-12-07T01:00:00.000Z')
  })

  it('still hands back the rejected answer, because a repair edits it', () => {
    // 修复轮要改的就是上一版：不带原文，模型只能重写一份，两版结论还会打架。
    const messages = repairMessage({
      errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      rule: newsInterpretationRules.citationMissing
    }, previous)
    expect(messages[0]?.role).toBe('assistant')
    expect(messages[0]?.content).toContain('某交易所')
    expect(messages[1]?.role).toBe('user')
  })

  it('keeps the market instructions working unchanged', () => {
    const text = repairMessage({ errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidJson }).map((m) => m.content).join('\n')
    expect(text).toContain('上一次回复不是合法 JSON')
  })
})
