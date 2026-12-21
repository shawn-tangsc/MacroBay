import { describe, expect, it, vi } from 'vitest'

import {
  analysisConclusionPushBadgeKeyOf,
  analysisConclusionPushBadges,
  analysisConclusionPushEligible,
  analysisConclusionPushPolicy,
  buildAnalysisConclusionBody,
  buildAnalysisConclusionRequest,
  percentCountOf,
  sessionOpenPushBodyBudget,
  splitConclusionLines
} from '@capabilities/briefing'
import { analysisConclusionPushesPhone as platformConclusionPushesPhone } from '@platform/ai/analysis-run/run/conclusionPushQuota'
// 同字守卫要读渲染层与文案表：只在这个测试文件里跨层，生产代码两个方向都不许跨。
import { analysisConclusionDirectionPolicy } from '@capabilities/briefing/ui'
import { explainableTriggerReasonCodes } from '../desktop/shared/ipc/marketAnalysisTimelineSanitizers'
import { productText } from '../desktop/shared/i18n/productText'
import { analysisPosterBadgeKeyFor, analysisPosterModuleBadges, analysisPosterNonModuleBadges } from '../desktop/pages/intelligence/analysisPosterBadges'
import { marketAnalysisSignalPolicy as signalAnalysisPolicy } from '../catalogs/analysisSignalPolicy'

const analysisConclusionPushesPhone = (input: Parameters<typeof platformConclusionPushesPhone>[0]) =>
  platformConclusionPushesPhone(input, analysisConclusionPushPolicy.perBucketDailyLimit)
import { significanceBypassTriggerKeys } from '../catalogs/analysisSignificanceGate'
import { dailyMacroTriggerPolicy } from '@capabilities/market-watch/browser'

/**
 * N12 判定层的三条判据（`02` 通知表）：**同向不推手机**、**配额上限**、**去重键不随 runId 变**。
 * 句子那条另有一组：正文**逐字全文**（2026-12-02 用户「AI 返回多少就推多少，不做代码层面的压缩」），
 * 代码里只剩排版（一句一行 + 末行方向词），一个字符都不切。
 */

const basePhone = {
  signalDirection: 'bearish' as const,
  conclusionDirection: 'bullish' as const,
  signalFactIds: ['mi-fact-flow'],
  citedFactIds: ['mi-fact-flow', 'mi-fact-price'],
  sentToday: { byBucket: 0, module: 0 }
}

describe('盘口推送的预算与读数', () => {
  const build = (summary: string) => buildAnalysisConclusionBody({
    summary, direction: 'bearish',
    sessionPlan: { avoid: '别在薄盘追第一根', suggested: '等回踩确认再分批进' }
  })

  it('keeps a realistic session-open push within 300 characters', () => {
    const body = build('亚洲开盘这一段 BTC 从 92,000 跌到 90,500，跌幅约 1.6%，一路没有像样的反弹；现在欧洲开盘接手，盘面偏弱但没有加速下跌的迹象。')
    expect([...body.text].length).toBeLessThanOrEqual(sessionOpenPushBodyBudget)
    expect(percentCountOf(body.text)).toBeLessThan(3)
  })

  it('flags a push that blows the budget or turns into a reading list, without truncating it', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    try {
      const long = build(`${'这一段行情很弱，'.repeat(60)}15 分钟 -0.16%、2 小时 -0.18%、24 小时 -2.24%、3 天 -21.15%。`)
      expect([...long.text].length).toBeGreaterThan(sessionOpenPushBodyBudget)
      const markers = spy.mock.calls.map(call => String(call[0])).filter(line => line.includes('MI_ANALYSIS_PUSH_BODY_LONG'))
      expect(markers).toHaveLength(1)
      // 不截断：正文仍是完整的（诊断只留痕）。
      expect(long.text).toContain('3 天 -21.15%')
    } finally {
      spy.mockRestore()
    }
  })
})

describe('盘口推送带上两段动作', () => {
  it('puts 建议 and 避免 on their own lines before the direction, and keeps readings out', () => {
    const body = buildAnalysisConclusionBody({
      summary: '这一盘由欧洲盘短线资金主导，反弹乏力。',
      direction: 'bearish',
      sessionPlan: { avoid: '别在薄盘追第一根', suggested: '等回踩确认再分批进' }
    })
    const lines = body.text.split('\n')
    expect(lines).toContain('建议：等回踩确认再分批进')
    expect(lines).toContain('避免：别在薄盘追第一根')
    // 方向不再进推送正文（用户 2026-12-13）：只有一段局面 + 两段动作。
    expect(body.text).not.toContain('【')
    expect(body.text).not.toContain('偏空')
    expect(body.text).not.toMatch(/\d+(\.\d+)?%/)
  })
})

describe('盘口推送仍是压缩版，不是四段全文', () => {
  /**
   * 用户 18:4x 要四段，但那四段给**详情与时间轴行**；手机上只留一句局面 + 两段动作 + 方向。
   * 判据：四个小标题不许作为独立行出现在推送正文里（那是详情版式）。
   */
  it('keeps the four detail headings out of the phone body and keeps the lead first', () => {
    const body = buildAnalysisConclusionBody({
      summary: '过去 8 小时 BTC 涨 2.79%，后面 8 小时偏震荡，这一盘别追高。',
      direction: 'range',
      sessionPlan: { avoid: '别在薄盘追第一根', suggested: '等回踩确认再分批进' }
    })
    const lines = body.text.split('\n')
    for (const heading of ['过去 8 小时', '后面 8 小时预期', '原因', '操作建议']) {
      expect(lines).not.toContain(heading)
    }
    expect(lines[0]).toContain('这一盘别追高')
    expect(lines).toContain('建议：等回踩确认再分批进')
    expect(lines).toContain('避免：别在薄盘追第一根')
    // 摘要自己可以写「震荡」（那是模型的话）；这里只钉「不再单独挂一行方向标记」。
    expect(body.text).not.toContain('【')
  })
})

describe('who gets woken up', () => {
  // 2026-12-01 用户口径：每一次发布都自动推手机。产品经理签字去掉了「同向只进中心」那一档；
  // 剩下的收窄只有配额，且配额那条是防跑飞的闸，不是偏好。
  it('pushes every threshold run to the phone, including one that agrees with the signal', () => {
    // 同向（信号 bullish、结论也 bullish、没引用新事实）——旧写法在这里收窄到中心，手机不响。
    expect(analysisConclusionPushesPhone({ sentToday: { byBucket: 0, module: 0 } }))
      .toMatchObject({ phone: true, centerOnly: false })
  })

  it('keeps the bucket cap, and the module cap is gone (user 2026-12-09)', () => {
    // 额度放开是**按观察窗**判的（用户 2026-12-09）：这条用例钉的是窗口之外的老规矩，
    // 所以显式给一个窗外时刻，免得「今天正好在观察期」把这条判据测没。
    const enforcedAt = '2026-11-01T00:00:00.000Z'
    // 同一个桶（原因码 + 事件组）每天 30 条（A6）：第 31 条起只进中心（不是不发）。
    expect(analysisConclusionPushesPhone({ sentToday: { byBucket: 30, module: 1 }, now: enforcedAt }))
      .toMatchObject({ phone: false, centerOnly: true, reason: 'quota-trigger-key' })
    expect(analysisConclusionPushesPhone({ sentToday: { byBucket: 29, module: 1 }, now: enforcedAt }))
      .toMatchObject({ phone: true })
    // **模块额度已撤**（用户「频道要个毛线额度？？」）：一条线一天推 40 条也照推，不再收窄到中心。
    // 防「同一件事推两遍」的是去重键，不是日额度——两者别再混。
    expect(analysisConclusionPushesPhone({ sentToday: { byBucket: 0, module: 40 }, now: enforcedAt }))
      .toMatchObject({ phone: true, centerOnly: false })
    expect(analysisConclusionPushesPhone({ sentToday: { byBucket: 0, module: 200 }, now: enforcedAt }))
      .toMatchObject({ phone: true, centerOnly: false })
  })
})

describe('正文按语言给好时原样用（舆情解读五段模板）', () => {
  const request = (bodyByLanguage?: Readonly<Record<'zh-CN' | 'en-US', string>>) => buildAnalysisConclusionRequest({
    summary: '据报道，某公司宣布裁员。这会压低风险偏好。',
    direction: 'bearish',
    triggerKey: 'news.manual',
    cutoff: '2026-12-07T15:24:00.988Z',
    occurredAt: '2026-12-07T15:24:00.988Z',
    centerOnly: false,
    ...(bodyByLanguage === undefined ? {} : { bodyByLanguage })
  })
  const bodyOf = (bodyByLanguage?: Readonly<Record<'zh-CN' | 'en-US', string>>, language: 'zh-CN' | 'en-US' = 'zh-CN'): string => {
    const copy = request(bodyByLanguage).rendered?.[language] as { body?: string } | undefined
    return copy?.body ?? ''
  }

  it('给了模板渲好的正文就逐字用，推送侧不再包一层', () => {
    // 模板是唯一实现（用户 2026-12-07）：这里再拼一次，就是「提示词写一套、推送印一套」的第二份文案。
    const rendered = '刚刚收到消息\n12-07 15:24 · 币安广场\n\n发生了什么\n某公司宣布裁员。'
    expect(bodyOf({ 'zh-CN': rendered, 'en-US': 'Just received' })).toBe(rendered)
    expect(bodyOf({ 'zh-CN': rendered, 'en-US': 'Just received' }, 'en-US')).toBe('Just received')
  })

  it('没给模板正文时仍走 summary（市场线那条路不受影响）', () => {
    expect(bodyOf()).toContain('据报道，某公司宣布裁员')
  })
})

describe('末尾那句「你在等的分析」不再上屏（用户 2026-12-14）', () => {
  const request = () => buildAnalysisConclusionRequest({
    summary: '据报道，某公司宣布裁员。',
    direction: 'bearish',
    triggerKey: 'news.manual',
    cutoff: '2026-12-14T01:00:00.000Z',
    occurredAt: '2026-12-14T01:00:00.000Z',
    centerOnly: false
  })
  const reasonOf = () =>
    request().rendered?.['zh-CN'] as { reason?: string; reasonKind?: string } | undefined

  it('固定句照交但标成 internal：过校验、留档、不上屏', () => {
    // 平台要求三段齐（空串会被 copy-missing 拒收），所以**不置空**，只声明它不上屏。
    const copy = reasonOf()
    expect(copy?.reason).toBe('这条提醒来自你正在等的这次分析。')
    expect(copy?.reasonKind).toBe('internal')
  })

  it('素材 id 不再挂在理由上：那条线已挪到正文首行，由产品侧正文拼装承载', () => {
    // 2026-12-13 的做法是把「素材 id：…」拼在 reason 后面；2026-12-14 用户要求放正文第一行后，
    // 两边不许再同时出现（会重复）。构造器上已经没有这个入参，理由恒为固定句。
    expect(reasonOf()?.reason).not.toContain('素材 id')
    expect(request()).not.toHaveProperty('reasonSuffixByLanguage')
  })
})

describe('the dedupe key ignores the run id', () => {
  it('is built from the bucket and the cutoff, and the template names no run', () => {
    // 桶 = 原因码 + 事件：不同事件各算一次，同一条事件重复触发仍被合并。
    // 同一份证据重跑会得到新 runId；键里带它就等于给读者发两条同样的结论。
    expect(analysisConclusionPushPolicy.dedupeKeyTemplate).toBe('analysis:{triggerKey}:{cutoff}')
    expect(analysisConclusionPushPolicy.dedupeKeyTemplate).not.toContain('run')
    expect(analysisConclusionPushPolicy.perBucketDailyLimit).toBe(30)
    // **模块日额度已撤**（用户 2026-12-09「频道要个毛线额度？？」）：这个键不该再存在——
    // 留着它，下一个人就会把它加回判断里。
    expect(analysisConclusionPushPolicy).not.toHaveProperty('moduleDailyLimit')
  })
})

describe('the sentence', () => {
  it('gives the whole conclusion, one sentence per line, with the direction on its own last line', () => {
    // 2026-12-02 用户「发到手机上的还是不全啊」：他 05:53 收到的那条真结论（真库
    // `mi-as-48898b73`，2026-12-01T21:53Z，218 字）。此前只推第一句，读者看不到后两句。
    const realSummary = '这次没有新的宏观读数落地，压制来自紧缩定价与资金外流，方向偏空。最近的两场是 12 月 3 日 15:00 UTC 的 ISM 服务业活动（前值 53.8）和 12 月 9 日的政策声明，市场定价那次会议加息约 94%，截至 2026-12-01 21:37 UTC。24 小时内 BTC 涨 2.48%、ETH 涨 2.23%，同时 BTC 持仓减少 1.97%、资金费率 +0.01%，价格在涨而资金在撤，这波反弹没有新增买盘托底。'
    expect(realSummary.length).toBe(218)
    const sentences = splitConclusionLines(realSummary)
    expect(sentences).toHaveLength(3)

    const body = buildAnalysisConclusionBody({ summary: realSummary, direction: 'bearish' })
    const lines = body.text.split('\n')
    // 行数 = 句数；正文一句不少，也不再单独挂一行方向。
    expect(lines).toHaveLength(sentences.length)
    expect(lines).toEqual([...sentences])
    // 全文都在：每一句的开头那一段字都要出现，不许只剩第一句。
    expect(body.text).toContain('24 小时内 BTC 涨 2.48%')
    expect(body.text).toContain('ISM 服务业活动')
  })

  it('never appends a direction line — in either language, for all five directions', () => {
    // 用户 2026-12-13：方向只作内部标签，不进推送正文。守卫是「正文里一个方向字符都没有」：
    // 把那一行加回来，这条与下面两条一起红。
    for (const direction of ['bullish', 'bearish', 'range', 'undecided', 'mixed'] as const) {
      const body = buildAnalysisConclusionBody({ summary: '这一段说的是事实与依据。', direction })
      expect(body.text, direction).toBe('这一段说的是事实与依据。')
      expect(body.text).not.toContain('【')
      expect(body.text).not.toContain('偏多')
      expect(body.text).not.toContain('偏空')
      expect(body.text).not.toContain('震荡')
      expect(body.text).not.toContain('暂不判断')
      expect(body.text).not.toContain('信号冲突')
    }
    const english = buildAnalysisConclusionBody({ summary: 'The move is positioning, not a reversal.', direction: 'bearish' })
    expect(english.text).toBe('The move is positioning, not a reversal.')
    expect(english.text).not.toContain('Bearish')
  })

  it('pushes a 900-character summary verbatim — code never truncates', () => {
    // 2026-12-02 用户：「AI 返回多少，就推多少，不做代码层面的压缩」。
    // 这条断言是**逐字相等**：谁把截断（上限、省略号、兜底切句）加回来，它就红。
    const long = `${'这一段说的是事实与依据，读数都在快照里。'.repeat(50)}`
    expect(long.length).toBeGreaterThan(800)
    const body = buildAnalysisConclusionBody({ summary: long, direction: 'range' })
    // 排版只加换行（一句一行）：把换行去掉必须**逐字**还原原文，一个字符都不许少。
    expect(body.text.split('\n').join('')).toBe(long)
    expect(body.text).not.toContain('【')
    expect(body.text).not.toContain('…')
  })

  it('pushes a 120-character summary verbatim too', () => {
    const short = `${'读数都在快照里，方向由资金面决定。'.repeat(8)}`
    expect(short.length).toBeGreaterThan(100)
    const body = buildAnalysisConclusionBody({ summary: short, direction: 'bullish' })
    expect(body.text.split('\n').join('')).toBe(short)
    expect(body.text).not.toContain('【')
  })

  it('does not split at commas or semicolons — only at sentence ends', () => {
    // 分号/逗号是句子内部，切开就成了半句话。
    const one = '价格在涨，同时资金在撤；这波反弹没有新增买盘托底。'
    expect(splitConclusionLines(one)).toEqual([one])
    expect(splitConclusionLines('A 股涨了。B 股跌了！C 股没动？')).toEqual(['A 股涨了。', 'B 股跌了！', 'C 股没动？'])
  })

  it('keeps the reasoning that explains a conflicting tag when the text is long', () => {
    // 产品经理 2026-12-02 给的反向夹具：真库 `mi-as-2744741e`（139 字，mixed）。前一句说「温和的负面
    // 影响」、后一句说「两股力量相互抵消，方向暂时打平」——只推第一句时牌子看着自相矛盾。
    // A5 给全文后矛盾消失；**截断回退必须红**（这条断言挡的就是「只取首句」复活）。
    const realSummary = '营建支出 1.7% 远高于市场预期 0.4%，这条增长读数把 12 月 9 日加息 25 个基点的路径压得更实，对加密资产是温和的负面影响。但同一天 BTC 24 小时涨 3.6%，主要来自杠杆回补和空头爆仓；现货端 ETF 与稳定币仍在净流出，两股力量相互抵消，方向暂时打平。'
    expect(realSummary.length).toBe(139)
    const body = buildAnalysisConclusionBody({ summary: realSummary, direction: 'mixed' })
    expect(body.text.split('\n')).toHaveLength(2) // 两句，不再单独挂一行方向
    expect(body.text).toContain('两股力量相互抵消')
    expect(body.text).not.toContain('【')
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
 * 周档（技术方案 184 §1.2）：`market-state-weekly` 必须登记进正向白名单，否则
 * 「跑了、账本正常、手机永远不响，而且不报错」——184 把这一条列为本方案第一风险。
 *
 * 这条守卫不去数「表里有没有这个串」（那种断言会被注释和 import 行满足），它问的是判定函数
 * 对着**一次真实的周档运行**给出的答案：把登记那一行删掉，这条立刻红。
 *
 * 第二条钉住 fail closed 的另一半：周档的触发键是 `market-state.weekly.<周>`，不是 `signal.`
 * 形状，所以账本行丢了就**不推**——不会退化成「每跑一次都叫醒手机」。
 */
describe('周档真的进推送', () => {
  it('pushes the weekly regime run by its reason code', () => {
    expect(analysisConclusionPushPolicy.thresholdReasonCodes).toContain('market-state-weekly')
    expect(analysisConclusionPushEligible({
      triggerKey: 'market-state.weekly.2026-W50',
      reasonCode: 'market-state-weekly'
    })).toBe(true)
  })

  it('stays quiet when the ledger row is gone — the weekly key is not a signal key', () => {
    expect(analysisConclusionPushEligible({ triggerKey: 'market-state.weekly.2026-W50' })).toBe(false)
  })
})

/**
 * 每日兜底（用户 2026-12-08「宁可每天一条，也不要两天静默」；2026-12-15 手机没响那次）。
 *
 * 2026-12-15 06:18 的现场：`schedule.macro.daily` 跑完、结论写了、推送却在 `eligibility` 这一步被
 * 跳过，日志是 `no-reason-code:schedule.macro.daily`——闸门没为它写原因码行，判定只好回落到
 * `signal.<模块>.<规则>` 键形，而它根本不是那个形状。下面三条钉住三面：带码要推、没码不推（fail
 * closed 不变）、别的码照旧不推（不许把「不在排除表就推」写进判定）。
 */
describe('每日兜底真的进推送', () => {
  const dailyKey = dailyMacroTriggerPolicy.triggerKey

  it('pushes the daily fallback by its reason code', () => {
    expect(analysisConclusionPushPolicy.thresholdReasonCodes).toContain('macro-daily-fallback')
    expect(analysisConclusionPushEligible({ triggerKey: dailyKey, reasonCode: 'macro-daily-fallback' })).toBe(true)
  })

  it('stays quiet when the decision row is gone — the daily key is not a signal key', () => {
    expect(analysisConclusionPushEligible({ triggerKey: dailyKey })).toBe(false)
  })

  it('keeps manual runs and unknown codes out, so the fallback cannot be a backdoor', () => {
    expect(analysisConclusionPushEligible({ triggerKey: 'manual.refresh', reasonCode: 'manual-request' })).toBe(false)
    expect(analysisConclusionPushEligible({ triggerKey: dailyKey, reasonCode: 'macro-daily' })).toBe(false)
  })
})

/**
 * 防复发守卫：闸门**不判显著性**却必须写原因码的那几类键（`significanceBypassTriggerKeys`），
 * 每一个码都要有推送决定。加一类这样的键而忘了给码一个决定，这条立刻红——「跑了、有记录、手机不响」
 * 不许再靠读者发现。
 */
describe('every gate-recorded bypass code has a push decision', () => {
  it('decides push or no-push for each of them', () => {
    const decided = new Set([
      ...analysisConclusionPushPolicy.thresholdReasonCodes,
      ...analysisConclusionPushPolicy.excludedReasonCodes.map(entry => entry.code)
    ])
    const undecided = significanceBypassTriggerKeys.map(entry => entry.reasonCode).filter(code => !decided.has(code))
    expect(undecided).toEqual([])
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
  'manual-request',
  // 每日兜底（2026-12-15）：`schedule.macro.daily` 不判显著性，闸门为它写这个码。
  'macro-daily-fallback'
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

describe('title badge: three-way alignment with the renderer and the copy table', () => {
  const zh = productText['zh-CN'].pages.intelligence.portal.analysisWorkspace.triggerOrigin.zodiac
  const en = productText['en-US'].pages.intelligence.portal.analysisWorkspace.triggerOrigin.zodiac
  const rendererBadges = { ...analysisPosterModuleBadges, ...analysisPosterNonModuleBadges } as Readonly<
    Record<string, { emoji: string }>>

  it('holds the same keys in all three places, minus the ones that never push', () => {
    // A7 附录 A 1019–1041：服务侧词表 = 渲染层徽记表 = productText 干支名。
    // 少一枚、多一枚都红；**例外要具名**：日历播报的标题归播报自己那份常量
    // （`calendarBroadcastBadge`，用户 2026-12-04），它不走结论推送，所以这里不比它。
    const neverPushed = ['calendarBroadcast']
    const serviceKeys = Object.keys(analysisConclusionPushBadges).sort()
    expect(serviceKeys).toEqual(Object.keys(rendererBadges).filter((key) => !neverPushed.includes(key)).sort())
    expect(serviceKeys).toEqual(Object.keys(zh).filter((key) => !neverPushed.includes(key)).sort())
    expect(serviceKeys).toEqual(Object.keys(en).filter((key) => !neverPushed.includes(key)).sort())
  })

  it('matches every emoji, every Chinese stem-branch word and every English animal name', () => {
    for (const [key, badge] of Object.entries(analysisConclusionPushBadges)) {
      expect(badge.emoji, key).toBe(rendererBadges[key]!.emoji)
      expect(badge.zodiac['zh-CN'], key).toBe((zh as Readonly<Record<string, string>>)[key])
      expect(badge.zodiac['en-US'], key).toBe((en as Readonly<Record<string, string>>)[key])
      // 中文干支二字、英文只写动物名（不带地支音译）。
      expect(badge.zodiac['zh-CN'].length === 2 || badge.zodiac['zh-CN'] === '' ).toBe(true)
      expect(badge.zodiac['en-US']).not.toMatch(/[\u3400-\u9fff]/)
    }
  })

  it('picks the same badge as the renderer for the same run', () => {
    // 同一条运行在时间轴与手机上必须是同一枚，否则「时间轴是子鼠、手机是牛」。
    for (const [moduleId] of Object.entries(analysisPosterModuleBadges)) {
      expect(analysisConclusionPushBadgeKeyOf({ moduleId, category: 'marketStatus' }), moduleId)
        .toBe(analysisPosterBadgeKeyFor({ moduleId }))
    }
    for (const category of ['scheduledOpen', 'readerRerun', 'unknown'] as const) {
      expect(analysisConclusionPushBadgeKeyOf({ category })).toBe(analysisPosterBadgeKeyFor({ category }))
    }
  })
})

describe('两个生肖不许同名（2026-12-03 用户报「两个都是资金面」）', () => {
  it('gives ETF flows and capital different names, in both languages', () => {
    // 卯兔=市场资金流、未羊=资金面：徽记按 moduleId 分，名字若同档就看着像同一个来源。
    const zh = analysisConclusionPushPolicy.renderedCopy['zh-CN'].titleByCategory
    const en = analysisConclusionPushPolicy.renderedCopy['en-US'].titleByCategory
    expect(zh.marketFlows).toBe('市场资金流')
    expect(zh.funds).toBe('资金面')
    expect(zh.marketFlows).not.toBe(zh.funds)
    expect(en.marketFlows).not.toBe(en.funds)
  })

  it('keeps every module category name unique, so no two modules read as one source', () => {
    // 顺带自查：同一张表里任意两档显示名都不许相同。
    for (const language of ['zh-CN', 'en-US'] as const) {
      const names = Object.values(analysisConclusionPushPolicy.renderedCopy[language].titleByCategory)
      expect(new Set(names).size, language).toBe(names.length)
    }
  })
})

describe('额度与观察窗整体退役（2026-12-15 `8b2181361`）', () => {
  /**
   * 观察窗曾经让「同桶 30 / 模块 30」在窗口内不生效。额度与观察窗整体退役后**没有这个特例**了：
   * 任何时刻都只看同桶那 30 条，窗口字段也不再存在（留一个 `now` 只是签名兼容，判据不读它）。
   */
  it('enforces the bucket cap at any instant, and the retired window does not soften it', () => {
    const duringFormerWindow = '2026-12-09T00:30:00.000Z'
    const outside = '2026-11-01T00:00:00.000Z'
    expect(analysisConclusionPushesPhone({ sentToday: { byBucket: 300, module: 300 }, now: duringFormerWindow }))
      .toMatchObject({ phone: false, centerOnly: true, reason: 'quota-trigger-key' })
    // 时刻不再是判据：窗外窗外一个结果。
    expect(analysisConclusionPushesPhone({ sentToday: { byBucket: 300, module: 300 }, now: outside }))
      .toMatchObject({ phone: false, centerOnly: true, reason: 'quota-trigger-key' })
    // 没到桶上限时照推，哪怕模块那一列很大（模块额度已撤）。
    expect(analysisConclusionPushesPhone({ sentToday: { byBucket: 29, module: 300 }, now: duringFormerWindow }))
      .toMatchObject({ phone: true, centerOnly: false })
  })
})

describe('频道日额度已撤（用户 2026-12-09「频道要个毛线额度？？」）', () => {
  it('结论事件不再声明 dailyLimit——留着它，下一个人就会把它当额度加回判断里', async () => {
    const { marketIntelligenceProductNotifications } = await import('@products/generated/productNotificationCatalogs')
    const event = marketIntelligenceProductNotifications.events
      .find(candidate => candidate.id === 'market-intelligence.analysis.conclusion')
    expect(event).toBeDefined()
    // 省略 = 不限（平台 `notificationSubmitPlan.ts:188` 判的是 `dailyLimit !== undefined`，
    // 不是当 0）。写回 30 就在这里红。
    expect(event).not.toHaveProperty('dailyLimit')
    // 去重键仍在：同一触发 + 同一截止时刻只发一条——防重复靠它，不靠额度。
    expect(event).toMatchObject({ dedupeKeyTemplate: 'analysis:{triggerKey}:{cutoff}' })
  })
})
