import { describe, expect, it } from 'vitest'

import {
  buildSessionOpenQuestionMessage,
  sessionNarrativeBodyOf,
  composeSessionNarrative,
  failurePolicyOf,
  parsePlanLines,
  parseSessionOpenChip,
  untracedProseNumber
} from '../analysis-runtime/analysisSessionDialoguePrototype'
import { sessionOpenQuestions } from '@capabilities/market-open'

/**
 * 「一问一答、说人话」原型（用户 2026-12-06）：四问、每问只带该轮要的东西、末尾一行芯片、
 * 数字必须能在快照里找到出处。这里只证明能判，不接生产链路。
 */

describe('前面几问回灌什么', () => {
  it('feeds confirmed readings instead of the previous answers verbatim', () => {
    // 2026-12-08 真机：第一问写了「这一拍」，后面每一问都跟着学——因为原句被一字不差地回灌。
    // 只灌事实之后，模型没有可照抄的措辞。
    const [message] = buildSessionOpenQuestionMessage({
      question: { id: 'nature', zh: '这一问的题面。', en: 'This question.' },
      language: 'zh-CN',
      previousAnswers: [{ id: 'move', text: '加密两条腿在岔开，美元基本没动。' }],
      priorFacts: ['BTC 15 分钟 −0.21%，ETH −0.02%（截至 22:20）']
    })
    expect(message!.content).toContain('BTC 15 分钟 −0.21%')
    // 原句不许再出现——那是措辞的来源。
    expect(message!.content).not.toContain('加密两条腿在岔开')
    expect(message!.content).not.toContain('- move:')
  })
})

describe('四问一答的原型件', () => {
  it('asks one thing per turn, carries the earlier answers, and never JSON', () => {
    const [previous] = buildSessionOpenQuestionMessage({ question: sessionOpenQuestions[0]!, language: 'zh-CN' })
    expect(previous!.content).toContain('过去 8 小时')
    // 题面是读者面（2026-12-13 真机截图）：**任何写法指令都不许出现在这里**。
    // 「不要 JSON」「沿用，不要重复写」「用连贯的 2–4 句话说清」「第一个词不许是『依据』」
    // 这些现在都在 `capabilities/market-watch/skills/market-state/SKILL.md` 里，题面只留「这一问答什么」。
    for (const instruction of ['用连贯的 2–4 句', '第一个词不许是', '不要给时段安名字', '不要 JSON']) {
      expect(previous!.content, instruction).not.toContain(instruction)
    }
    const [third] = buildSessionOpenQuestionMessage({
      question: sessionOpenQuestions[2]!, language: 'zh-CN',
      previousAnswers: [{ id: 'previous', text: '15 分钟从 -0.16% 转到 +0.31%。' }]
    })
    expect(third!.content).toContain('前面几问的答案')
    expect(third!.content).not.toContain('沿用，不要重复写')
    expect(third!.content).toContain('-0.16%')
    expect(third!.content).not.toContain('15 分钟从 -0.16% 转到 +0.31% 的 JSON 结构')
  })

  it('pulls the tiny chip line out of prose, and refuses to guess one', () => {
    expect(parseSessionOpenChip('……偏弱。\n方向：偏空｜置信度：中')).toEqual({ direction: '偏空', confidence: '中' })
    expect(parseSessionOpenChip('方向：震荡')).toEqual({ direction: '震荡' })
    expect(parseSessionOpenChip('就是偏空吧')).toEqual({})
  })

  it('reads all five words of the direction closed set instead of collapsing the last two', () => {
    // 题面问的是五档（`031346921`），共用渲染契约也写「暂不判断/信号冲突不许写成震荡」；
    // 解析只认三档时，后两个词的差别会在这里被吃掉——「判不出」与「证据打架」变成同一件事。
    expect(parseSessionOpenChip('方向：暂不判断')).toEqual({ direction: '暂不判断' })
    expect(parseSessionOpenChip('方向：信号冲突')).toEqual({ direction: '信号冲突' })
    expect(parseSessionOpenChip('方向：信号冲突｜判定：判不出')).toEqual({ direction: '信号冲突', judged: 'undecided' })
  })

  it('keeps the two hard questions fatal and turns the other three into gaps', () => {
    expect(failurePolicyOf('previous')).toBe('fail-run')
    expect(failurePolicyOf('judgement')).toBe('fail-run')
    for (const id of ['expectation', 'plan', 'chip'] as const) expect(failurePolicyOf(id)).toBe('gap-section')
  })

  it('parses the two fixed plan lines', () => {
    const plan = parsePlanLines('这一盘别追高。\n建议：等回踩确认再分批\n避免：在第一根放量里追')
    expect(plan).toEqual({ suggested: '等回踩确认再分批', avoid: '在第一根放量里追' })
  })

  /**
   * 用户 2026-12-06 18:4x 的四段：过去 8 小时 → 后面 8 小时预期 → 原因 → 操作建议。
   * 标题与顺序只有这一处；缺任一段、或把建议/避免并成一段，都红。
   */
  it('composes the four sections in the reader order with a heading each', () => {
    const body = composeSessionNarrative({
      previous: 'BTC 过去 8 小时涨 2.79%，强过 ETH 的 3.70%。',
      expectation: '后面 8 小时偏震荡。',
      judgement: '杠杆在加仓，现货没跟。',
      suggested: '等回踩确认再分批',
      avoid: '在第一根放量里追',
      language: 'zh-CN'
    })
    const lines = body.split('\n')
    expect(lines[0]).toBe('过去 8 小时')
    expect(body).toContain('后面 8 小时预期')
    expect(body).toContain('原因')
    expect(body).toContain('操作建议')
    // 顺序就是读者读的顺序，也等于 skill 写的那一版（用户 2026-12-06 定、2026-12-09 复查）：
    // 过去 8 小时 → 原因 → 后面 8 小时 → 动作。实现曾把「预期」放在「原因」前面，已改回。
    expect(body.indexOf('过去 8 小时')).toBeLessThan(body.indexOf('原因'))
    expect(body.indexOf('原因')).toBeLessThan(body.indexOf('后面 8 小时预期'))
    expect(body.indexOf('后面 8 小时预期')).toBeLessThan(body.indexOf('操作建议'))
    // 建议与避免各自成段（各占一行），不许并成一句。
    expect(body).toMatch(/建议：等回踩确认再分批\n避免：在第一根放量里追/u)
    expect(body).not.toContain('方向：偏空')
  })

  it('writes a gap instead of an empty section, and never invents a heading', () => {
    const body = composeSessionNarrative({
      previous: '', expectation: '偏震荡。', judgement: '原因', suggested: 'a', avoid: 'b'
    })
    expect(body.split('\n')[1]).toBe('这次没拿到。')
    // 英文读者也一样：缺口句按语言走，不出现中文。
    const en = composeSessionNarrative({
      previous: '', expectation: 'Range-bound.', judgement: 'Leverage.', suggested: 'a', avoid: 'b', language: 'en-US'
    })
    expect(en).toContain('Not available this time.')
  })

  it('rejects a percentage the snapshot does not hold, naming the sentence and the number', () => {
    const bad = untracedProseNumber({
      text: '上一轮 15 分钟从 -0.16% 转到 +0.31%。成交放大到 3.7%。',
      snapshotNumbers: [-0.16, 0.31]
    })
    expect(bad).toEqual({ sentence: '成交放大到 3.7%。', number: '3.7%' })
    // 快照里有的数照过，整百分点写法也照过。
    expect(untracedProseNumber({ text: '24 小时 -2.24%。', snapshotNumbers: [-2.24] })).toBeUndefined()
    expect(untracedProseNumber({ text: '约 3%。', snapshotNumbers: [3.1] })).toBeUndefined()
  })
})

/**
 * 日历发布那档（用户 2026-12-07）：辰龙没有「过去 8 小时」——那是盘口的框架。
 * 四段标题换成 这场发布 / 关键变量 / 传导与定价 / 情景与动作，**顺序**也跟着换。
 */
describe('日历发布的四段：标题与顺序都按档取', () => {
  const parts = {
    previous: '美国 12 月 ISM 制造业 55.4，高于预期 55.0。',
    judgement: '10 年期 4.31%，单日 +1bp。',
    expectation: '贴现率不动，成长股先受益；时滞 1–3 天。',
    suggested: '等确认再分批',
    avoid: '追第一根',
    language: 'zh-CN' as const,
    kind: 'calendar-event' as const
  }

  it('uses the release headings in the release order', () => {
    const body = composeSessionNarrative(parts)
    const lines = body.split('\n')
    expect(lines[0]).toBe('这场发布')
    expect(body).toContain('关键变量')
    expect(body).toContain('传导与定价')
    expect(body).toContain('情景与动作')
    // 盘口那套一个字都不许漏进来。
    expect(body).not.toContain('过去 8 小时')
    expect(body).not.toContain('后面 8 小时预期')
    // 顺序：发布 → 关键变量 → 传导与定价 → 情景与动作。
    expect(body.indexOf('这场发布')).toBeLessThan(body.indexOf('关键变量'))
    expect(body.indexOf('关键变量')).toBeLessThan(body.indexOf('传导与定价'))
    expect(body.indexOf('传导与定价')).toBeLessThan(body.indexOf('情景与动作'))
  })

  it('keeps the session-open and capital headings as they were', () => {
    const open = composeSessionNarrative({ ...parts, kind: undefined })
    expect(open).toContain('过去 8 小时')
    expect(open).toContain('后面 8 小时预期')
    const capital = composeSessionNarrative({ ...parts, kind: 'capital' })
    expect(capital).toContain('钱在往哪走')
    expect(capital).not.toContain('这场发布')
  })

  it('the stored-summary body follows its own kind as well', () => {
    const summary = {
      proseLanguage: 'zh-CN' as const,
      sessionNarrative: { previous: 'p', judgement: 'j', expectation: 'e', plan: 'pl', kind: 'calendar-event' },
      sessionPlan: { suggested: 's', avoid: 'a' }
    }
    const body = sessionNarrativeBodyOf(summary)!
    expect(body).toContain('这场发布')
    expect(body).not.toContain('过去 8 小时')
  })

  it('the market-state row uses the resonance titles, never the session-open ones', () => {
    // 2026-12-07 真机：子鼠那张卡的正文前面挂着「过去 8 小时」——它是盘口的时间尺度。
    // 具名档必须转发到时间轴正文，漏一档那条行就会回落成盘口标题。
    const summary = {
      proseLanguage: 'zh-CN' as const,
      sessionNarrative: { previous: 'p', judgement: 'j', expectation: 'e', plan: 'pl', kind: 'market-state' },
      sessionPlan: { suggested: 's', avoid: 'a' }
    }
    const body = sessionNarrativeBodyOf(summary)!
    expect(body).toContain('谁在一起动')
    expect(body).toContain('共振的结构与来路')
    expect(body).not.toContain('过去 8 小时')
    // 旧记录没有 kind：仍按盘口那套显示（历史不改写）。
    const legacy = sessionNarrativeBodyOf({
      proseLanguage: 'zh-CN' as const,
      sessionNarrative: { previous: 'p', judgement: 'j', expectation: 'e', plan: 'pl' },
      sessionPlan: { suggested: 's', avoid: 'a' }
    })!
    expect(legacy).toContain('过去 8 小时')
  })

})
