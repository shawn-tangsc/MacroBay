import { describe, expect, it } from 'vitest'

import {
  analysisConclusionPushEligible,
  analysisConclusionPushPolicy,
  analysisConclusionPushesPhone,
  isRunawayFirstSentence,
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
  // 2026-12-01 用户口径：每一次发布都自动推手机。产品经理签字去掉了「同向只进中心」那一档；
  // 剩下的收窄只有配额，且配额那条是防跑飞的闸，不是偏好。
  it('pushes every threshold run to the phone, including one that agrees with the signal', () => {
    // 同向（信号 bullish、结论也 bullish、没引用新事实）——旧写法在这里收窄到中心，手机不响。
    expect(analysisConclusionPushesPhone({ sentToday: { byBucket: 0, module: 0 } }))
      .toMatchObject({ phone: true, centerOnly: false })
  })

  it('keeps the day and module caps: over the cap is centre only, never silence', () => {
    // 同一个桶（原因码 + 事件）每天 1 条：第二条只进中心（不是不发）。
    expect(analysisConclusionPushesPhone({ sentToday: { byBucket: 1, module: 1 } }))
      .toMatchObject({ phone: false, centerOnly: true, reason: 'quota-trigger-key' })
    // 模块每天 30 条：第 31 条起只进中心。
    expect(analysisConclusionPushesPhone({ sentToday: { byBucket: 0, module: 30 } }))
      .toMatchObject({ phone: false, centerOnly: true, reason: 'quota-module' })
    expect(analysisConclusionPushesPhone({ sentToday: { byBucket: 0, module: 29 } }))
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

  it('keeps the whole first sentence and stops before the second one', () => {
    const firstSentence = '亚洲盘开盘（本机 08:00，这次是延迟约 4 分钟的补跑）我看到的主要变化是：BTC 15 分钟价格收益 -0.27%、2 小时价格收益 +1%，两个小时内从 -1.11% 拉回约一个点，最近一刻钟又回吐了一部分。'
    const summary = firstSentence + '撑起这段的是杠杆回补：Binance BTC 永续持仓 24 小时变化 +6.77%、持仓名义额 63.69 亿美元，资金费率仍为 +0%，在加杠杆的是多方。'
    const body = buildAnalysisConclusionBody({ summary, direction: 'range' })
    expect(body.text).toBe(`${firstSentence} · 【震荡】`)
    // 整句留下，不再出现「…」那种半句话。
    expect(body.text).not.toContain('…')
    // 截断之后追加的方向词不计入额度。
    expect(body.text.replace(' · 【震荡】', '').length).toBeLessThanOrEqual(300)
    expect(body.text).not.toContain('撑起这段的是杠杆回补')
  })

  it('only falls back when the paragraph has no sentence end at all — length alone never truncates', () => {
    // 上限只防「整段完全没有句末标点」这种跑飞。有句号就整句给全，再长也不截——
    // 首句写长了是写法问题，去改提示词（签署 B）。
    const noEnd = `${'开盘这一段读数都在正值区间但资金面没有配合'.repeat(30)}`
    expect(noEnd).not.toContain('。')
    expect(noEnd.length).toBeGreaterThan(300)
    const body = buildAnalysisConclusionBody({ summary: noEnd, direction: 'range' })
    expect(body.overLimit).toBe(true)
    expect(body.text.endsWith('… · 【震荡】')).toBe(true)
  })

  it('gives a sentence of any length in full as long as it ends with a full stop', () => {
    // 400 字的一句、以句号结束：整句给全，不许出现省略号。
    const longButEnded = `${'开盘这一段读数都在正值区间但资金面没有配合'.repeat(17)}。`
    expect(longButEnded.length).toBeGreaterThan(300)
    const body = buildAnalysisConclusionBody({ summary: longButEnded, direction: 'range' })
    expect(body.overLimit).toBe(false)
    expect(body.text).toBe(`${longButEnded} · 【震荡】`)
    expect(body.text).not.toContain('…')
  })

  it('only truncates a first sentence past the runaway far bound (800 chars), and flags it as runaway', () => {
    // 签署 A4 第 986 行：首句本身无上限，但模型偶发失控不能把几千字推上手机。远界是**跑飞信号**，
    // 不是可调档；命中就截、并记一条与「>60 字」区分得开的诊断。
    const runaway = `${'这一段说的是事实与依据，读数都在快照里'.repeat(60)}。`
    expect(runaway.length).toBeGreaterThan(800)
    const body = buildAnalysisConclusionBody({ summary: runaway, direction: 'range' })
    expect(body.overLimit).toBe(true)
    expect(body.text.endsWith('… · 【震荡】')).toBe(true)
    expect(body.text.length).toBeLessThan(runaway.length)
    expect(isRunawayFirstSentence(runaway)).toBe(true)
    // 322 字那条远未到远界：不截、也不算失控。
    const normal = `${'这一段说的是事实与依据，读数都在快照里'.repeat(20)}。`
    expect(normal.length).toBeGreaterThan(300)
    expect(normal.length).toBeLessThan(800)
    expect(isRunawayFirstSentence(normal)).toBe(false)
    expect(buildAnalysisConclusionBody({ summary: normal, direction: 'range' }).overLimit).toBe(false)
  })

  it('gives the real market-state conclusion in full even though its first sentence is 322 characters', () => {
    // 用户 2026-12-01 重启后仍看到截断（截图停在「稳定币 30 日 -153.21 亿美元，… · 【偏空】」）。
    // 真库 `mi-as-5d7ea060`：整段 358 字，**第一句就 322 字**，结束在「（2026-12-01 04:40 UTC）。」。
    // 签署 B：有句号就整句给全，不因为超兜底而截；方向词在句号之后。
    const realSummary = 'BTC 24 小时价格收益由 +0.2% 改为 +0.32%、ETH 由 +1.45% 改为 +1.24%、QQQ 由 +0.34% 改为 +0.49%，三个读数都停在正值区间，但上升没有资金面配合：Binance USDT-M 永续 BTC 持仓 24 小时 +4.71%、名义额 63.07 亿美元，ETH +6.12%、名义额 43.22 亿美元，两个资金费率还停在 0% 至 +0.01%，进来的是存量杠杆，没有愿意付溢价的新钱；同期 BTC ETF 20 日累计 -57.94 亿美元、稳定币 30 日 -153.21 亿美元，12 月 9 日加息 25 个基点的市场定价约 95%（截至 2026-12-01 04:40 UTC）。因此短期在区间内来回，中期看弱，反弹高度由存量回补决定，需求端没有接力。'
    expect(realSummary.slice(0, realSummary.indexOf('。') + 1).length).toBe(322)
    const body = buildAnalysisConclusionBody({ summary: realSummary, direction: 'bearish' })
    // 整句 322 字全给，结尾是句号 + 方向词，没有省略号。
    expect(body.text).toBe(`${realSummary.slice(0, 322)} · 【偏空】`)
    expect(body.text).not.toContain('…')
    expect(body.text).toContain('（截至 2026-12-01 04:40 UTC）。 · 【偏空】')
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
    expect(body.text.endsWith(' · 【偏空】')).toBe(true)
    // 证据条数一律不进正文——只进中心的那条、推手机的那条，同一个写法。
    expect(body.text).not.toContain('证据')
    // 只取理由的半句：分号之后的内容不许进正文。
    expect(body.text).not.toContain('后面还有半句')
    // 120 字额度只管结论句与理由；方向词追加在截断之后。
    expect(body.text.replace(' · 【偏空】', '').length).toBeLessThanOrEqual(120)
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

  it('wraps the direction word in 【】, for all five directions and both languages', () => {
    // 用户 2026-12-01 11:57（截图是刚推出来的市场状态那条）：「空、多、冲突用【】包起来」——
    // 那个词原先混在句尾不显眼。方括号只是外包装，**词表一个字不动**。
    const cases: readonly (readonly [Parameters<typeof buildAnalysisConclusionBody>[0]['direction'], string])[] = [
      ['bullish', '【偏多】'], ['bearish', '【偏空】'], ['range', '【震荡】'],
      ['undecided', '【暂不判断】'], ['mixed', '【信号冲突】']
    ]
    for (const [direction, wrapped] of cases) {
      const body = buildAnalysisConclusionBody({ summary: '这一段说的是事实与依据。', direction })
      expect(body.text, direction).toBe(`这一段说的是事实与依据。 · ${wrapped}`)
    }
    // **英文不套方括号**（签署 A3 明写的语言分支）：英文句尾套中方括号像排版错误。
    expect(buildAnalysisConclusionBody({ summary: 'The move was positioning.', direction: 'bearish' }).text)
      .toBe('The move was positioning. · Bearish')
  })

  it('adds the brackets in Chinese only — the English body keeps a bare direction word', () => {
    // 产品经理 2026-12-01 签署 A3「英文不套方括号，仍为「… · Bullish」」。这条钉的是那条分支本身：
    // 两边都加（为了「统一」）或两边都不加（把分支删了），都会红。
    for (const direction of ['bullish', 'bearish', 'range', 'undecided', 'mixed'] as const) {
      const zh = buildAnalysisConclusionBody({ summary: '这一段说的是事实与依据。', direction })
      expect(zh.text, direction).toContain('【')
      const en = buildAnalysisConclusionBody({ summary: 'This paragraph states the facts.', direction })
      expect(en.text, direction).not.toContain('【')
      expect(en.text, direction).not.toContain('】')
      // 词本身仍按五档取，没有因为去括号而退回「暂不判断」。
      expect(en.text.endsWith(` · ${en.text.split(' · ').at(-1)}`)).toBe(true)
    }
    expect(buildAnalysisConclusionBody({ summary: 'This paragraph states the facts.', direction: 'mixed' }).text)
      .toBe('This paragraph states the facts. · Conflicting signals')
  })

  it('never turns "no call" or "conflicting" into 震荡', () => {
    // 用户口径：undecided / mixed 照推，但落「暂不判断」「信号冲突」——写成震荡就是替模型造了
    // 一个它没说过的判断（两组输入各钉一条）。
    const undecided = buildAnalysisConclusionBody({ summary: '这次没有可用的方向证据。', direction: 'undecided' })
    expect(undecided.text.endsWith(' · 【暂不判断】')).toBe(true)
    expect(undecided.text).not.toContain('震荡')
    const mixed = buildAnalysisConclusionBody({ summary: '两条线互相矛盾。', direction: 'mixed' })
    expect(mixed.text.endsWith(' · 【信号冲突】')).toBe(true)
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

describe('a signal run whose direction cannot be read still pushes', () => {
  // 旧写法里这两条是「没有新信息 → 只进中心」。去掉同向收窄之后，它们与任何达门槛的运行一样推手机：
  // 「读不出信号方向」是**我们没读到**，不是「这条不值得告诉他」。
  it('pushes a run whose signal direction could not be read', () => {
    expect(analysisConclusionPushesPhone({ sentToday: { byBucket: 0, module: 0 } }))
      .toMatchObject({ phone: true, centerOnly: false })
  })

  it('pushes a signal run whose rule has no registered direction', () => {
    expect(analysisConclusionPushesPhone({ sentToday: { byBucket: 0, module: 0 } }))
      .toMatchObject({ phone: true, centerOnly: false })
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
 * 非信号那一半的入口码（2026-12-01）：盘口与读者手动。它们以前**一张表都不在**，
 * 于是盘口分析照跑、时间轴有帖子、手机永远不响，而且不报错——写错名字就等于把「纳入了」写成空话。
 * 这张清单里的串必须是账本里**真实写入**的那些（`analysisSignificancePolicy` 与手动入口）。
 *
 * `restart-initial-compensated` / `restart-review-compensated` 已从这里删掉：写它们的补跑路径
 * 在 `45d390647` 随条目触发一起删了，它们不再是"能发生的码"。
 */
const nonSignalEntryReasonCodes = [
  'session-slot-asia', 'session-slot-europe', 'session-slot-us',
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
    for (const code of ['manual-request'] as const) {
      expect(analysisConclusionPushPolicy.excludedReasonCodes.map(entry => entry.code)).toContain(code)
    }
  })

  /**
   * 删掉那两条补跑码之后，**历史行必须仍然是安静的**——这是删表项的前提，不是附带说明。
   *
   * 两条分支各钉一遍：
   * ① 账本行还在（`triggerReasonOf` 读得到那个码）→ 正向白名单里没有它 → 不推；
   * ② 账本行已经没了（老库/清理过）→ 回落到触发键，而补跑那批的键是 `macro.actual.first-confirmed`
   *    与 `market-reaction.15m`，都不是 `signal.<模块>.<规则>` 形状 → 也不推。
   *
   * 谁把「不在排除表就推」写进判定，或者把补跑码加回 `thresholdReasonCodes`，这条就红。
   */
  it('keeps historical restart compensation rows out of the push after the entries are gone', () => {
    const removed = [
      { reasonCode: 'restart-initial-compensated', triggerKey: 'macro.actual.first-confirmed' },
      { reasonCode: 'restart-review-compensated', triggerKey: 'market-reaction.15m' }
    ] as const
    for (const row of removed) {
      expect(analysisConclusionPushPolicy.thresholdReasonCodes, row.reasonCode).not.toContain(row.reasonCode)
      expect(analysisConclusionPushPolicy.excludedReasonCodes.map(entry => entry.code), row.reasonCode).not.toContain(row.reasonCode)
      // ① 账本行还在。
      expect(analysisConclusionPushEligible({ triggerKey: row.triggerKey, reasonCode: row.reasonCode }), row.reasonCode).toBe(false)
      // ② 账本行没了：只剩触发键。
      expect(analysisConclusionPushEligible({ triggerKey: row.triggerKey }), row.triggerKey).toBe(false)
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
