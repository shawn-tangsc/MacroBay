/**
 * 「一问一答、说人话」的原型件（用户 2026-12-06 17:1x）。
 *
 * **不接生产链路**：这里只有三件可判定的东西，用来证明这条路能落：
 * 1. 四问的任务消息（每轮只问一件事，只带该轮需要的东西，不塞大 JSON）；
 * 2. 回答末尾那一行极短芯片（`方向：偏空｜置信度：中`）的解析；
 * 3. 散文里的数字核出处：每个百分比必须能在本次快照里找到，找不到就点名是哪句哪个数。
 *
 * 之所以先做成原型：现在发布体是结构化 JSON，改成散文要动契约（`AnalysisSummary` 加
 * `sessionNarrative` 或另开文档型记录），那是单独一笔，不在原型里偷改。
 */

export type SessionOpenQuestionId = 'previous' | 'judgement' | 'expectation' | 'plan' | 'chip'

export type SessionOpenQuestion = Readonly<{ id: SessionOpenQuestionId; zh: string; en: string }>

/** 四问：顺序就是读者读的顺序（上一段 → 我判断 → 这一段预期 → 怎么做）。 */
export const sessionOpenQuestions: readonly SessionOpenQuestion[] = Object.freeze([
  { id: 'previous', zh: '上一轮读数怎么变的？用本次快照与上一次运行的读数比出方向与幅度，给具体数值；比不出来就说不可比，并说清为什么。', en: 'How did the readings move since the previous run? Give the numbers; if they are not comparable, say why.' },
  { id: 'judgement', zh: '现在是什么在主导？一句话结论，说清你依据哪几条读数。', en: 'What is driving the tape now? One conclusion and the readings behind it.' },
  { id: 'expectation', zh: '接下来这段时间可能会怎样？给方向与大致节奏，不写点位。', en: 'What is likely next? Direction and rough pace, no price targets.' },
  { id: 'plan', zh: '该怎么做？先说一句怎么打，然后另起两行，固定写「建议：…」与「避免：…」各一句。', en: 'What should the reader do? One sentence, then two fixed lines: 建议 and 避免.' },
  // 用户 17:2x：**只有这一问是结构化的**，不混进别的回答。
  { id: 'chip', zh: '只回答一行：方向：偏多/偏空/震荡｜置信度：高/中/低。不要写别的。', en: 'One line only: direction and confidence. Nothing else.' }
])

/** 每问的返回形状：前四问是人话，第五问是唯一的结构化一行。 */
export type SessionOpenAnswerShape = 'prose' | 'prose-plus-two-lines' | 'chip-line'

export function answerShapeOf(id: SessionOpenQuestionId): SessionOpenAnswerShape {
  if (id === 'chip') return 'chip-line'
  if (id === 'plan') return 'prose-plus-two-lines'
  return 'prose'
}

/**
 * 某一问失败时的语义（用户 2026-12-06 建议，按此原型实现）。
 *
 * - Q1/Q2 是这条结论的骨架：拿不到就**整条失败**，不发布半截；
 * - Q3/Q4/Q5 是该段的补充：失败就**该段写缺口**，其余照常发布。
 */
export type SessionAnswerFailurePolicy = 'fail-run' | 'gap-section'

export function failurePolicyOf(id: SessionOpenQuestionId): SessionAnswerFailurePolicy {
  return id === 'previous' || id === 'judgement' ? 'fail-run' : 'gap-section'
}

/** 五段按序拼成一条正文（详情渲染用）；时间轴取 Q1 首句 + 方向芯片。 */
export function composeSessionNarrative(answers: readonly Readonly<{ id: SessionOpenQuestionId; text: string }>[]): string {
  return answers
    .filter(answer => answer.id !== 'chip')
    .map(answer => answer.text.trim())
    .filter(text => text !== '')
    .join('\n\n')
}

/** Q4 的两行固定形状：`建议：…` / `避免：…`。 */
export function parsePlanLines(text: string): Readonly<{ suggested?: string; avoid?: string }> {
  const suggested = /建议[：:]\s*(.+)/u.exec(text)?.[1]?.trim()
  const avoid = /避免[：:]\s*(.+)/u.exec(text)?.[1]?.trim()
  return { ...(suggested === undefined ? {} : { suggested }), ...(avoid === undefined ? {} : { avoid }) }
}

/** 每轮消息：只问一件，附该问自己的输出约定。 */
export function buildSessionOpenQuestionMessage(input: Readonly<{
  question: SessionOpenQuestion
  language: 'zh-CN' | 'en-US'
  /** 这一轮之前已经问到的答案（保持上下文，节省重发快照）。 */
  previousAnswers?: readonly Readonly<{ id: SessionOpenQuestionId; text: string }>[]
}>): readonly Readonly<{ role: 'user'; content: string }>[] {
  const ask = input.language === 'zh-CN' ? input.question.zh : input.question.en
  const prior = (input.previousAnswers ?? []).map(answer => `- ${answer.id}: ${answer.text}`).join('\n')
  const shape = answerShapeOf(input.question.id)
  const contract = shape === 'chip-line'
    ? '**只回一行**：`方向：偏多/偏空/震荡｜置信度：高/中/低`，不要别的字。'
    : shape === 'prose-plus-two-lines'
      ? '**先用一句话说怎么打**，然后另起两行固定写「建议：…」与「避免：…」各一句；不要 JSON。'
      : '**用大白话说，2–4 句，不要 JSON、不要 Markdown**；数字给具体值；引用只用时间窗口（15 分钟 / 2 小时 / 24 小时 / 3 天），不要给时段安名字。'
  const lines = [
    ...(prior === '' ? [] : ['## 前面几问的答案（沿用，不要重复写）', prior, '']),
    `## 这一问：${ask}`,
    '',
    contract
  ]
  return [{ role: 'user', content: lines.join('\n') }]
}

export type SessionOpenChip = Readonly<{ direction?: '偏多' | '偏空' | '震荡'; confidence?: '高' | '中' | '低' }>

/** 从一段人话里抽末尾那行芯片；没有就返回空对象（不猜方向）。 */
export function parseSessionOpenChip(text: string): SessionOpenChip {
  const match = /方向[：:]\s*(偏多|偏空|震荡)(?:\s*[｜|]\s*置信度[：:]\s*(高|中|低))?/u.exec(text)
  if (match === null) return {}
  return {
    direction: match[1] as SessionOpenChip['direction'],
    ...(match[2] === undefined ? {} : { confidence: match[2] as SessionOpenChip['confidence'] })
  }
}

/**
 * 散文里的百分比必须能在本次快照里找到出处；找不到就点名「哪一句、哪个数」。
 *
 * 只核**百分比**（`12.4%` 这种）：整数金额、点位、条数不是判据，误杀比漏判更贵。
 * 允许「75」这种与快照值相等的整百分点写法（与既有 `untracedProsePercentageDefect` 同一口径）。
 */
export function untracedProseNumber(input: Readonly<{
  text: string
  /** 本次快照里所有数值（facts 的 value，字符串里的百分数已抽出）。 */
  snapshotNumbers: readonly number[]
}>): Readonly<{ sentence: string; number: string }> | undefined {
  const sentences = input.text.split(/(?<=[。！？!?])|\n/u).map(part => part.trim()).filter(part => part !== '')
  const allowed = new Set(input.snapshotNumbers.map(value => Math.abs(value)))
  for (const sentence of sentences) {
    for (const match of sentence.matchAll(/(-?\d+(?:\.\d+)?)%/gu)) {
      const value = Math.abs(Number(match[1]))
      if (allowed.has(value)) continue
      // 整数写法（3% 对 3.1%）：与快照值同整百分点即可，和既有散文判据同一口径。
      if ([...allowed].some(candidate => Math.round(candidate) === Math.round(value))) continue
      return { sentence, number: match[0] }
    }
  }
  return undefined
}
