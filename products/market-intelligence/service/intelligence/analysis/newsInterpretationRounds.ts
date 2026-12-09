import { newsAudienceTextOf } from '../../../contracts/newsAudience'
import { newsInterpretationSectionTitles, renderNewsInterpretationText } from './newsInterpretationTemplate'

/**
 * 申猴新闻解读改**三轮问答**（用户 2026-12-09）：不再让它一次性吐 `{what, reading, outlook, gaps}`，
 * 而是每轮只问一件事、回**纯文本**，由代码拼成五段。理由：十二生肖其它档早就这样了，一次要 JSON
 * 等于逼模型背格式，背错就整块作废——而按团队原则，内容不许判失败。
 *
 * 三轮固定：
 * 1. 发生了什么（给它事实段 + 引句，写一句 ≤120 字的事实）；
 * 2. 哪些读数印证 / 否证（**用编号 A/B/C**，代码把编号映射回 evidenceRefId）；
 * 3. 什么情况失效（可核对的价位或读数区间）。
 *
 * 这一层只做「题面怎么问、回答怎么读、五段怎么拼」，不调模型。阅读与判断的边界写死：
 * 编号对不上就**丢掉那一条**（不判整条失败），回答带围栏或多余话也照用。
 */
export type NewsReadingOption = Readonly<{
  /** 题面里给模型的编号：A、B、C… */
  letter: string
  evidenceRefId: string
  /** 读者能读的读数描述（指标名 + 值 + 时刻）。 */
  label: string
}>

export type NewsRoundQuestions = Readonly<{
  facts: string
  readings: string
  invalidation: string
  /** 第 4 问：谁会最关心（**开放回答**，用户 2026-12-09 改掉闭集）。 */
  audience: string
}>

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** 编号表：按切片里可引用的读数顺序生成 A/B/C…；经映射回 evidenceRefId。 */
export function newsReadingOptions(
  readings: readonly Readonly<{ evidenceRefId: string; label: string }>[]
): readonly NewsReadingOption[] {
  return readings.slice(0, LETTERS.length).map((reading, index) => ({
    letter: LETTERS[index]!,
    evidenceRefId: reading.evidenceRefId,
    label: reading.label
  }))
}

/**
 * 三轮题面。**不出现 JSON、不出现字段结构**——这一层就是要它说人话。
 *
 * 每问都短：一问只问一件事，问三句模型就开始选择性回答。
 */
export function newsRoundQuestions(input: Readonly<{
  factSummary?: Readonly<{ facts: string; quotes: readonly string[] }>
  options: readonly NewsReadingOption[]
  title: string
  eventTimeText?: string
}>): NewsRoundQuestions {
  const factsContext = input.factSummary === undefined
    ? `这条新闻的标题是：${input.title}`
    : [
        `已知关于这条新闻的事实：${input.factSummary.facts}`,
        ...(input.factSummary.quotes.length === 0 ? [] : [`原文引句：${input.factSummary.quotes.join(' / ')}`])
      ].join('\n')
  return {
    facts: [
      factsContext,
      ...(input.eventTimeText === undefined ? [] : [`事件发生时间：${input.eventTimeText}`]),
      '用一句话说清发生了什么：谁、做了什么、哪家说的。120 字以内，只陈述事实，不评价、不预测。'
    ].join('\n'),
    readings: [
      '这次可用的盘面读数如下（只用它们，别的数不要写）：',
      ...input.options.map(option => `${option.letter}. ${option.label}`),
      '哪几条印证这条新闻、哪几条否证？逐条用「编号 + 印证/否证 + 一句为什么」回答；都不沾就说都不沾。'
    ].join('\n'),
    invalidation: '什么价位、或哪条读数到什么区间，这个判断就不成立？一句话，指到具体数字。',
    // 开放题：不给编号、不给候选清单——一旦列清单，模型就会挑，反而丢了它自己的判断。
    audience: '谁会最关心这条内容？用一句不超过 12 个字的中文说清楚（例如「做 ETH 合约的短线交易者」）。'
  }
}

/** 去掉围栏与多余空行：模型很爱包 ```，按团队原则这不算错，也不该改写内容。 */
function plainText(answer: string): string {
  return answer
    .replace(/^\s*```[a-zA-Z]*\s*/u, '')
    .replace(/\s*```\s*$/u, '')
    .trim()
}

export type NewsReadingJudgement = Readonly<{
  letter: string
  evidenceRefId: string
  effect: 'supports' | 'contradicts'
  reason: string
}>

export type NewsReadingParseResult = Readonly<{
  judgements: readonly NewsReadingJudgement[]
  /** 回答里出现了、但编号对不上的那些行：**只记录**，不判失败、不显示。 */
  ignoredLetters: readonly string[]
}>

/**
 * 读第 2 问的答案。判据只认「字母 + 印证/否证」，其余照收：
 * - 编号不在本次给出的表里 → 丢掉那一条并记下（不失败）；
 * - 一行里没写印证/否证 → 按「印证」处理并保留理由（模型说了哪条，就算它相信哪条）。
 */
export function parseReadingAnswers(
  answer: string,
  options: readonly NewsReadingOption[]
): NewsReadingParseResult {
  const byLetter = new Map(options.map(option => [option.letter, option]))
  const judgements: NewsReadingJudgement[] = []
  const ignored: string[] = []
  for (const rawLine of plainText(answer).split('\n')) {
    const line = rawLine.trim()
    if (line.length === 0) continue
    const match = /^[^A-Za-z]*([A-Za-z])[\s.、:：)）-]*(.*)$/u.exec(line)
    if (match === null) continue
    const letter = match[1]!.toUpperCase()
    const option = byLetter.get(letter)
    const rest = (match[2] ?? '').trim()
    if (option === undefined) {
      ignored.push(letter)
      continue
    }
    const contradicts = /否证|不印证|反对|contradict/iu.test(rest)
    judgements.push({
      letter,
      evidenceRefId: option.evidenceRefId,
      effect: contradicts ? 'contradicts' : 'supports',
      reason: rest.length === 0 ? option.label : rest
    })
  }
  return { judgements, ignoredLetters: [...new Set(ignored)] }
}

/** 第 4 问：开放回答，只做形状处理（去引号、截 12 字、空则不落），认不出不判失败。 */
export function parseAudienceAnswer(answer: string): string | undefined {
  return newsAudienceTextOf(answer)
}

/** 第 3 问：一句失效条件；空回答就留空（由模板决定不显示），不判失败。 */
export function parseInvalidationAnswer(answer: string): string {
  return plainText(answer).split('\n')[0]?.trim() ?? ''
}

/**
 * 三轮答案 → 五段正文。
 *
 * 段 2「发生了什么」用第 1 问的原话；段 3 用第 2 问里**编号对得上**的那几条（按原顺序）；
 * 段 4 = 方向（沿用既有判定）+ 失效条件（第 3 问）。
 */
export function assembleNewsInterpretation(input: Readonly<{
  whenText?: string
  sourceLabel?: string
  facts: string
  judgements: readonly NewsReadingJudgement[]
  invalidation: string
  sourceUrl?: string
  language: 'zh-CN' | 'en-US'
}>): string {
  const titles = newsInterpretationSectionTitles[input.language]
  const readings = input.judgements
    .map(judgement => `${judgement.effect === 'contradicts' ? '否证' : '印证'}：${judgement.reason}`)
    .join('；')
  const judgement = [readings, input.invalidation].filter(part => part.length > 0).join('。')
  return renderNewsInterpretationText({
    ...(input.whenText === undefined ? {} : { eventTimeText: input.whenText }),
    ...(input.sourceLabel === undefined ? {} : { sourceLabel: input.sourceLabel }),
    what: input.facts,
    market: titles.market.length > 0 ? input.judgements.length > 0 ? readings : '' : '',
    judgement,
    ...(input.sourceUrl === undefined ? {} : { sourceUrl: input.sourceUrl })
  }, input.language)
}
