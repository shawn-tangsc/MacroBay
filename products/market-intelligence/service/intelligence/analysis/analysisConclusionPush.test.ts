import { describe, expect, it } from 'vitest'

import {
  analysisConclusionPushPolicy,
  analysisConclusionPushesPhone,
  buildAnalysisConclusionBody,
  cutAtSentenceEnd
} from './analysisConclusionPush'
// 同字守卫要读渲染层与文案表：只在这个测试文件里跨层，生产代码两个方向都不许跨。
import { analysisConclusionDirectionPolicy } from '../../../desktop/pages/intelligence/analysisConclusionDirectionPolicy'
import { explainableTriggerReasonCodes } from '../../../desktop/shared/ipc/marketAnalysisTimelineSanitizers'
import { productText } from '../../../desktop/shared/i18n/productText'
import { signalAnalysisPolicy } from '../jobs/requestSignalAnalysis'

/**
 * N12 判定层的三条判据（`02` 通知表）：**同向不推手机**、**配额上限**、**去重键不随 runId 变**。
 * 句子那条另有一组：中文 ≤40 / 英文 ≤90，超了截到句末、绝不截半句。
 */

const basePhone = {
  signalDirection: 'bearish' as const,
  conclusionDirection: 'bullish' as const,
  signalFactIds: ['mi-fact-flow'],
  citedFactIds: ['mi-fact-flow', 'mi-fact-price'],
  sentToday: { byBucket: 0, module: 0 }
}

describe('who gets woken up', () => {
  it('does not push the phone when the analysis agrees with the signal', () => {
    const decision = analysisConclusionPushesPhone({ ...basePhone, conclusionDirection: 'bearish', citedFactIds: ['mi-fact-flow'] })
    expect(decision).toMatchObject({ phone: false, centerOnly: true, reason: 'same-direction' })
  })

  it('pushes a threshold-triggered run that had no signal to compare against', () => {
    // 消息面达门槛的运行没有信号方向：没有"同向"可谈，达门槛本身就是新信息 → 该推手机。
    const decision = analysisConclusionPushesPhone({
      signalDriven: false, conclusionDirection: 'bearish', citedFactIds: ['mi-fact-flow'], sentToday: { byBucket: 0, module: 0 }
    })
    expect(decision).toMatchObject({ phone: true, centerOnly: false })
  })

  it('pushes a threshold run that could not take a side', () => {
    // 用户 2026-11-09：达门槛的运行即使结论是 undecided/mixed 也照推——达门槛本身就是新信息。
    for (const direction of ['undecided', 'mixed'] as const) {
      expect(analysisConclusionPushesPhone({
        signalDriven: false, conclusionDirection: direction, citedFactIds: ['mi-fact-flow'], sentToday: { byBucket: 0, module: 0 }
      })).toMatchObject({ phone: true, centerOnly: false })
    }
  })

  it('still keeps a no-signal run quiet when the quota is used up', () => {
    expect(analysisConclusionPushesPhone({
      signalDriven: false, conclusionDirection: 'bearish', citedFactIds: ['mi-fact-flow'], sentToday: { byBucket: 1, module: 1 }
    })).toMatchObject({ phone: false, centerOnly: true, reason: 'quota-trigger-key' })
  })

  it('pushes the phone when the conclusion goes the other way', () => {
    expect(analysisConclusionPushesPhone(basePhone)).toMatchObject({ phone: true, centerOnly: false })
  })

  it('pushes the phone when the conclusion cites something the signal did not carry', () => {
    const decision = analysisConclusionPushesPhone({ ...basePhone, conclusionDirection: 'bearish', citedFactIds: ['mi-fact-flow', 'mi-fact-etf'] })
    expect(decision).toMatchObject({ phone: true, centerOnly: false })
  })

  it('keeps the day and module caps: over the cap is centre only, never silence', () => {
    // 同一触发键每天 1 条：第二条只进中心（不是不发）。
    expect(analysisConclusionPushesPhone({ ...basePhone, sentToday: { byBucket: 1, module: 1 } }))
      .toMatchObject({ phone: false, centerOnly: true, reason: 'quota-trigger-key' })
    // 模块每天 30 条：第 31 条起只进中心。
    expect(analysisConclusionPushesPhone({ ...basePhone, sentToday: { byBucket: 0, module: 30 } }))
      .toMatchObject({ phone: false, centerOnly: true, reason: 'quota-module' })
    expect(analysisConclusionPushesPhone({ ...basePhone, sentToday: { byBucket: 0, module: 29 } }))
      .toMatchObject({ phone: true })
  })
})

describe('the dedupe key ignores the run id', () => {
  it('is built from the bucket and the cutoff, and the template names no run', () => {
    // 桶 = 原因码 + 事件：不同事件各算一次，同一条事件重复触发仍被合并。
    // 同一份证据重跑会得到新 runId；键里带它就等于给读者发两条同样的结论。
    expect(analysisConclusionPushPolicy.dedupeKeyTemplate).toBe('analysis:{triggerKey}:{cutoff}')
    expect(analysisConclusionPushPolicy.dedupeKeyTemplate).not.toContain('run')
    expect(analysisConclusionPushPolicy.perBucketDailyLimit).toBe(1)
    // 4 → 30：近 14 天已发布条数中位 8.5、峰值 17，4 会压掉真分析（2026-12-01）。
    expect(analysisConclusionPushPolicy.moduleDailyLimit).toBe(30)
  })
})

describe('the sentence', () => {
  it('cuts at a sentence end, never in the middle of a sentence', () => {
    const long = '比特币在消息后先跌后涨。资金面没有跟着恶化，说明抛压有限。后半句很长，长到必须被切掉。'
    const cut = cutAtSentenceEnd(long, 20)
    expect(cut.text).toBe('比特币在消息后先跌后涨。')
    expect(cut.overLimit).toBe(true)
  })

  it('keeps the whole first sentence at the 120-character limit, and stops before the second one', () => {
    // 用户 2026-12-01 截图里的那条结论（整段）。120 档下：第一句完整留下，第二句之后一个字都不进正文。
    const firstSentence = '亚洲盘开盘（本机 08:00，这次是延迟约 4 分钟的补跑）我看到的主要变化是：BTC 15 分钟价格收益 -0.27%、2 小时价格收益 +1%，两个小时内从 -1.11% 拉回约一个点，最近一刻钟又回吐了一部分。'
    const summary = firstSentence + '撑起这段的是杠杆回补：Binance BTC 永续持仓 24 小时变化 +6.77%、持仓名义额 63.69 亿美元，资金费率仍为 +0%，在加杠杆的是多方。'
    const body = buildAnalysisConclusionBody({ summary, direction: 'range' })
    expect(body.text).toBe(`${firstSentence} · 震荡`)
    // 整句留下，不再出现「…」那种半句话。
    expect(body.text).not.toContain('…')
    // 截断之后追加的方向词不计入 120 额度。
    expect(body.text.replace(' · 震荡', '').length).toBeLessThanOrEqual(120)
    expect(body.text).not.toContain('撑起这段的是杠杆回补')
  })

  it('still falls back to a clause boundary when one sentence alone exceeds 120 characters', () => {
    const longSentence = '亚洲盘开盘（本机 08:00，这次是延迟约 4 分钟的补跑）我看到的主要变化是：BTC 15 分钟价格收益 -0.27%、2 小时价格收益 +1%，两个小时内从 -1.11% 拉回约一个点，最近一刻钟又回吐了一部分，而稳定币七日在流出、ETF 二十日在流出、费率贴着零、杠杆没方向，所以我按区间内修复处理。'
    expect(longSentence.length).toBeGreaterThan(120)
    const body = buildAnalysisConclusionBody({ summary: longSentence, direction: 'range' })
    expect(body.overLimit).toBe(true)
    expect(body.text.endsWith('… · 震荡')).toBe(true)
    expect(body.text.replace(' · 震荡', '').length).toBeLessThanOrEqual(120)
  })

  it('falls back to the nearest clause boundary when the first sentence alone exceeds the limit', () => {
    // 用户 2026-12-01 真机截图里的那条正文：第一句本身就一百多字，旧写法在 40 字内找不到句末，
    // 于是把整段原样推上手机（「内容都挤在一起，看都看不清」）。首句优先：退到最近的分句边界。
    const firstSentence = '亚洲盘开盘（本机 08:00，这次是延迟约 4 分钟的补跑）我看到的主要变化是：BTC 15 分钟价格收益 -0.27%、2 小时价格收益 +1%，两个小时内从 -1.11% 拉回约一个点，最近一刻钟又回吐了一部分。'
    expect(firstSentence.length).toBeGreaterThan(40)
    const cut = cutAtSentenceEnd(firstSentence, 40)
    expect(cut.overLimit).toBe(true)
    expect(cut.text.endsWith('…')).toBe(true)
    expect(cut.text.length).toBeLessThanOrEqual(40)
    // 切点之后的字一个都不许进来——「整段推进手机」就是这条缺陷。
    expect(cut.text).not.toContain('BTC 15 分钟价格收益')

    // 函数层的行为与额度无关：这一段钉的是「40 档下切在哪」，正文整体那两条见上面 120 档的用例。
    expect(cut.text.startsWith('亚洲盘开盘（本机 08:00，这次是延迟约 4 分钟的补跑）')).toBe(true)
  })

  it('hard-cuts only when there is no clause boundary either, so the whole paragraph never ships', () => {
    // 连分句边界都没有：按字符数硬切（最后的兜底，不是常规路径）。省略号算在上限里。
    const noBoundary = '这句话没有任何句末标点也没有任何分句边界所以只能按字数硬切后面这些字都不该出现'
    const cut = cutAtSentenceEnd(noBoundary, 20)
    expect(cut.overLimit).toBe(true)
    expect(cut.text.endsWith('…')).toBe(true)
    expect(cut.text.length).toBeLessThanOrEqual(20)
    expect(cut.text).not.toContain('硬切后面这些字')
  })

  it('leaves a sentence that already fits alone', () => {
    const fits = '抛压来自被动减仓，不是趋势反转。'
    const cut = cutAtSentenceEnd(fits, 40)
    expect(cut).toEqual({ text: fits, overLimit: false })
  })

  it('adds the direction word at the end and never the evidence count', () => {
    // 用户 2026-12-01：手机上要的是「哪条线叫我、这次偏哪边」，不是这次引了几条证据。
    const input = { summary: '抛压来自被动减仓，不是趋势反转。', reason: 'ETF 流出与价格同步，属于仓位调整；后面还有半句不该进来。', direction: 'bearish' as const }
    const body = buildAnalysisConclusionBody(input)
    expect(body.language).toBe('zh-CN')
    expect(body.text.startsWith('抛压来自被动减仓，不是趋势反转。')).toBe(true)
    expect(body.text.endsWith(' · 偏空')).toBe(true)
    // 证据条数一律不进正文——只进中心的那条、推手机的那条，同一个写法。
    expect(body.text).not.toContain('证据')
    // 只取理由的半句：分号之后的内容不许进正文。
    expect(body.text).not.toContain('后面还有半句')
    // 120 字额度只管结论句与理由；方向词追加在截断之后。
    expect(body.text.replace(' · 偏空', '').length).toBeLessThanOrEqual(120)
  })

  it('keeps the English body within 90 characters and ends with the English direction', () => {
    const body = buildAnalysisConclusionBody({
      summary: 'The move is positioning, not a reversal. Flows and price fell together, which points to de-risking rather than a new trend.',
      reason: 'Flows fell alongside price, so this is a position adjustment.',
      direction: 'bullish'
    })
    expect(body.language).toBe('en-US')
    expect(body.text.endsWith(' · Bullish')).toBe(true)
    expect(body.text).not.toContain('evidence refs')
    expect(body.text.replace(' · Bullish', '').length).toBeLessThanOrEqual(240)
  })

  it('never turns "no call" or "conflicting" into 震荡', () => {
    // 用户口径：undecided / mixed 照推，但落「暂不判断」「信号冲突」——写成震荡就是替模型造了
    // 一个它没说过的判断（两组输入各钉一条）。
    const undecided = buildAnalysisConclusionBody({ summary: '这次没有可用的方向证据。', direction: 'undecided' })
    expect(undecided.text.endsWith(' · 暂不判断')).toBe(true)
    expect(undecided.text).not.toContain('震荡')
    const mixed = buildAnalysisConclusionBody({ summary: '两条线互相矛盾。', direction: 'mixed' })
    expect(mixed.text.endsWith(' · 信号冲突')).toBe(true)
    expect(mixed.text).not.toContain('震荡')
    const english = buildAnalysisConclusionBody({ summary: 'No usable direction evidence this time.', direction: 'mixed' })
    expect(english.text.endsWith(' · Conflicting signals')).toBe(true)
  })

  it('keeps the direction vocabulary identical on both sides of the boundary', () => {
    // 服务层拿不到 i18n 表，所以照 `renderedCopy` 的做法留一份同字副本；这条守卫把那三处逐字对上。
    const zh = analysisConclusionPushPolicy.conclusionDirectionTerms['zh-CN']
    expect(zh).toEqual(analysisConclusionDirectionPolicy.markers)
    const en = analysisConclusionPushPolicy.conclusionDirectionTerms['en-US']
    const table = productText['en-US'].pages.intelligence.portal.analysisWorkspace.conclusionDirection
    expect(en).toEqual({
      bullish: table.bullish, bearish: table.bearish, range: table.range, undecided: table.undecided, mixed: table.mixed
    })
  })
})

describe('an unreadable signal widens nothing', () => {
  it('does not treat "no known signal facts" as new information', () => {
    // 空数组会让每一条引用都像新事实 → 每次都能叫醒手机；读不出来必须按"没有新信息"算。
    const decision = analysisConclusionPushesPhone({
      signalDirection: 'bearish',
      conclusionDirection: 'bearish',
      citedFactIds: ['mi-fact-flow', 'mi-fact-price'],
      sentToday: { byBucket: 0, module: 0 }
    })
    expect(decision).toMatchObject({ phone: false, centerOnly: true, reason: 'same-direction' })
  })

  it('keeps a signal run centre-only when its rule has no registered direction', () => {
    // 信号唤起、但规则方向没登记：没有证据说"反了"，不叫醒（这是信号那一档的旧口径）。
    const decision = analysisConclusionPushesPhone({
      signalDriven: true,
      conclusionDirection: 'bullish',
      citedFactIds: ['mi-fact-flow'],
      sentToday: { byBucket: 0, module: 0 }
    })
    expect(decision).toMatchObject({ phone: false, centerOnly: true })
  })
})

/**
 * 防复发守卫：模块规则码**每一个都要被决定过**「推 / 不推」。
 *
 * 同一个坑埋过两次——补 `market-state-sharp-move` 那次注释写得很清楚，可后面三条规则落地时没人
 * 回头看这里，于是分析照跑、账本正常、推送里永远没有，而且不报错。所以这条用例不列码，它**枚举
 * 规则码表**：新加一条模块规则码却没决定推不推，这里就红。
 */
/**
 * 非信号那一半的入口码（2026-12-01）：盘口、重启补跑、读者手动。它们以前**一张表都不在**，
 * 于是盘口分析照跑、时间轴有帖子、手机永远不响，而且不报错——写错名字就等于把「纳入了」写成空话。
 * 这张清单里的串必须是账本里真实写入的那些（`analysisSignificancePolicy` 与补跑路径）。
 */
const nonSignalEntryReasonCodes = [
  'session-slot-asia', 'session-slot-europe', 'session-slot-us',
  'restart-initial-compensated', 'restart-review-compensated',
  'manual-request'
] as const

/**
 * 码表的两条底线（2026-12-01，产品经理 B′ 签署）：
 * ① 生产已经不再写的码不许留在表里——留着它就是「有决定」的假象；
 * ② 表里每个码都必须是渲染层认得的可解释码——写错一个字母，这条码就永远不命中，而且不报错。
 */
describe('the entry tables only name codes that can actually happen', () => {
  it('keeps no code production stopped writing', () => {
    for (const dead of ['severity-confirmed', 'medium-score-confirmed', 'market-reaction-confirmed']) {
      expect(analysisConclusionPushPolicy.thresholdReasonCodes, dead).not.toContain(dead)
      expect(analysisConclusionPushPolicy.excludedReasonCodes.map(entry => entry.code), dead).not.toContain(dead)
    }
  })

  it('names only codes the renderer can explain — for the codes that have to be reachable', () => {
    // 只查「达门槛」那张：这些码必须在界面投影里也认得，否则时间轴说不出来源、推送也解析不到。
    // 排除表里那两条补跑码本来就不给读者看，不进这条断言。
    for (const code of analysisConclusionPushPolicy.thresholdReasonCodes) {
      expect(explainableTriggerReasonCodes, code).toContain(code)
    }
  })
})

describe('every entry reason code has a push decision', () => {
  it('leaves no non-signal entry code undecided', () => {
    const decided = new Set([
      ...analysisConclusionPushPolicy.thresholdReasonCodes,
      ...analysisConclusionPushPolicy.excludedReasonCodes.map(entry => entry.code)
    ])
    expect(nonSignalEntryReasonCodes.filter(code => !decided.has(code))).toEqual([])
  })

  it('narrows only the codes that are meant to be quiet', () => {
    for (const code of ['session-slot-asia', 'session-slot-europe', 'session-slot-us'] as const) {
      expect(analysisConclusionPushPolicy.thresholdReasonCodes).toContain(code)
    }
    for (const code of ['restart-initial-compensated', 'restart-review-compensated', 'manual-request'] as const) {
      expect(analysisConclusionPushPolicy.excludedReasonCodes.map(entry => entry.code)).toContain(code)
    }
  })
})

describe('every module trigger code has a push decision', () => {
  it('leaves nothing undecided', () => {
    const decided = new Set([
      ...analysisConclusionPushPolicy.thresholdReasonCodes,
      ...analysisConclusionPushPolicy.excludedReasonCodes.map(entry => entry.code)
    ])
    const undecided = signalAnalysisPolicy.queuedRuleReasonCodes
      .map(entry => entry.code)
      .filter(code => !decided.has(code))
    expect(undecided).toEqual([])
  })

  it('makes every "do not push" entry say why, in its own words', () => {
    for (const entry of analysisConclusionPushPolicy.excludedReasonCodes) {
      expect(entry.reason.trim().length, `${entry.code} needs a reason`).toBeGreaterThan(8)
    }
  })
})
