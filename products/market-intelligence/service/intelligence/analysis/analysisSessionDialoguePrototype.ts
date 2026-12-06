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

export type SessionOpenQuestionId =
  | 'previous' | 'judgement' | 'expectation' | 'plan' | 'chip'
  // 辰龙（日历发布解读，用户 2026-12-06 22:2x）：按 v2 技能的问法走七问。
  | 'event' | 'variables' | 'transmission' | 'pricing' | 'scenarios'

export type SessionOpenQuestion = Readonly<{ id: SessionOpenQuestionId; zh: string; en: string }>

/**
 * 四问：**问的顺序**按推理链（过去 → 原因 → 预期 → 怎么做），**读者看到的顺序**是
 * 过去 8 小时 → 后面 8 小时预期 → 原因 → 操作建议（用户 2026-12-06 18:4x 给的四段）。
 * 预期排在原因之后问，是因为模型要先有原因才写得动预期；上屏时再按用户要的顺序重排。
 */
export const sessionOpenQuestions: readonly SessionOpenQuestion[] = Object.freeze([
  { id: 'previous', zh: '过去 8 小时这一盘是怎么走的？先说涨还是跌、幅度多少（只用这一问给到的 8 小时读数），再说和另一个主流币比谁强谁弱。给具体数值，不许给时段起名字（不要写「亚洲盘」「欧洲盘」这类名字）。', en: 'How did the last 8 hours go? Give the move and the size, using only the 8-hour readings attached here, and say which of the two majors was stronger. Name the window, never the session.' },
  { id: 'judgement', zh: '是什么在主导？一两句说清原因：哪几股力量在推，依据的是哪几条读数。', en: 'What is driving it? One or two sentences: which forces, and on which readings.' },
  { id: 'expectation', zh: '后面 8 小时可能会怎样？只给方向与大致节奏，不写点位，**不要复述原因**（原因单独一段讲）。', en: 'What is likely over the next 8 hours? Direction and rough pace only, no price targets, and do not restate the reasons.' },
  { id: 'plan', zh: '该怎么做？先用一句话把这盘的局面讲清（过去 8 小时怎样、后面 8 小时看什么），然后另起两行，固定写「建议：…」与「避免：…」各一句。**这两行只写动作**（等回踩确认、分批、减半、不追第一根放量、等确认再进），**不要写任何数字、百分比或价位**（例如不要写「跌 2% 再进」）。', en: 'What should the reader do? One sentence on the setup, then two fixed lines: 建议 and 避免. Those two lines name actions only (wait for the retest, scale in, halve, do not chase the first spike) — never a number, percentage or price level.' },
  // 用户 17:2x：**只有这一问是结构化的**，不混进别的回答。
  { id: 'chip', zh: '只回答一行：方向：偏多/偏空/震荡｜置信度：高/中/低。不要写别的。', en: 'One line only: direction and confidence. Nothing else.' }
])

/** 一套问题：哪一档用哪一套（盘口＝五问，发布解读＝七问）。 */
export type SessionOpenQuestionSet = Readonly<{ id: 'session-open' | 'calendar-event'; questions: readonly SessionOpenQuestion[] }>

/**
 * 辰龙的七问（用户 2026-12-06 22:2x，按 v2 技能的问法）：
 * 这场发布 / 关键变量 / 传导 / 定价 / 情景 / 怎么做 / 芯片。
 */
export const calendarEventQuestions: readonly SessionOpenQuestion[] = Object.freeze([
  { id: 'event', zh: '这场发布是什么？谁发布的、什么时候、指标是什么，实际值多少，对比预期与前值偏离多少；预期来源要说清（机构共识 / 市场定价 / 未取到）。', en: 'What was released? Who, when, the indicator, the actual value, and how far it missed or beat the consensus and previous; name the source of the consensus.' },
  { id: 'variables', zh: '3–7 个关键变量，每个写「当前读数（哪个读口、哪个窗口）＋ 关键阈值」；读口里没有阈值读数就写「这次没有对应阈值读数」，不许自己编一个整数。', en: 'Three to seven key variables, each with its current reading (tool and window) and its threshold; if no threshold reading exists, say so instead of inventing a number.' },
  { id: 'transmission', zh: '传导链：主链一条、次链最多两条，每条写「第一环 → … → 最后影响什么」，标时滞（即时 / 1–3 天 / 1–4 周 / 1–3 月）以及是放大还是衰减。', en: 'The transmission: one main chain and up to two secondary, each from the first link to the last, tagged with its lag and whether it amplifies or fades.' },
  { id: 'pricing', zh: '定价：政策区间与市场定价差多少、实际利率读数与方向、发布后 15 分钟跨资产反应（必须写「反应未走完」）。', en: 'Pricing: the gap between the policy range and market pricing, the real-rate level and direction, and the 15-minute cross-asset reaction (say the reaction is not finished).' },
  { id: 'scenarios', zh: '情景：乐观 / 中性 / 悲观三档，各写触发条件与概率粗档（低 / 中 / 高，不写百分数）。', en: 'Scenarios: bull, base and bear, each with its trigger and a coarse probability tier — never a percentage.' },
  { id: 'plan', zh: '该怎么做？先用一句话说这场的含义，然后另起两行「建议：…」「避免：…」；这两行只写动作，不写数字、百分比或价位。', en: 'What should the reader do? One sentence on what this release means, then two lines: 建议 and 避免 — actions only, no numbers or price levels.' },
  { id: 'chip', zh: '只回答一行：方向：偏多/偏空/震荡｜置信度：高/中/低。不要写别的。', en: 'One line only: direction and confidence. Nothing else.' }
])

export const calendarEventQuestionSet: SessionOpenQuestionSet = Object.freeze({ id: 'calendar-event', questions: calendarEventQuestions })
export const sessionOpenQuestionSet: SessionOpenQuestionSet = Object.freeze({ id: 'session-open', questions: sessionOpenQuestions })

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
  // 两套问题的**前两问**都是骨架：盘口是「上一段 / 原因」，发布解读是「这场发布 / 关键变量」。
  return id === 'previous' || id === 'judgement' || id === 'event' || id === 'variables' ? 'fail-run' : 'gap-section'
}

/**
 * 四段的标题与**上屏顺序**（用户 2026-12-06 18:4x）：过去 8 小时 → 后面 8 小时预期 → 原因 → 操作建议。
 * 顺序写在这里一处：推送、时间轴行、详情读的都是同一份正文，不再各排一次。
 */
export const sessionNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '过去 8 小时', expectation: '后面 8 小时预期', judgement: '原因', plan: '操作建议' }),
  'en-US': Object.freeze({ previous: 'Last 8 hours', expectation: 'Next 8 hours', judgement: 'Why', plan: 'What to do' })
})

export type SessionNarrativeParts = Readonly<{
  previous: string
  judgement: string
  expectation: string
  suggested: string
  avoid: string
  language?: 'zh-CN' | 'en-US'
}>

/**
 * 拼成读者读的那条正文：**四个小标题 + 各自的正文**，「建议」「避免」在操作建议里各占一行。
 *
 * 只用四条已经拿到的答案与两段动作，不重写、不改写、不截断。
 */
export function composeSessionNarrative(input: SessionNarrativeParts): string {
  const language = input.language ?? 'zh-CN'
  const labels = sessionNarrativeSectionLabels[language]
  const planCopy = language === 'zh-CN' ? { suggested: '建议：', avoid: '避免：' } : { suggested: 'Do: ', avoid: 'Avoid: ' }
  const body = (text: string) => text.trim() === '' ? (language === 'zh-CN' ? '这次没拿到。' : 'Not available this time.') : text.trim()
  return [
    `${labels.previous}\n${body(input.previous)}`,
    `${labels.expectation}\n${body(input.expectation)}`,
    `${labels.judgement}\n${body(input.judgement)}`,
    `${labels.plan}\n${planCopy.suggested}${body(input.suggested)}\n${planCopy.avoid}${body(input.avoid)}`
  ].join('\n\n')
}

/**
 * 一条**已存摘要**的四段行正文：给时间轴行用。
 *
 * 四段缺席（旧行、别的档）就返回 `undefined`，由调用方落回它自己的旧字段——不在这里猜一份出来。
 * 「建议」「避免」优先取 `sessionPlan` 那两段（推送与详情是同一份），没有才退回 plan 段。
 */
export function sessionNarrativeBodyOf(summary: Readonly<{
  proseLanguage?: 'zh-CN' | 'en-US'
  sessionNarrative?: Readonly<{ previous: string; judgement: string; expectation: string; plan: string }>
  sessionPlan?: Readonly<{ avoid: string; suggested: string }>
}> | undefined): string | undefined {
  const narrative = summary?.sessionNarrative
  if (narrative === undefined) return undefined
  return composeSessionNarrative({
    previous: narrative.previous,
    judgement: narrative.judgement,
    expectation: narrative.expectation,
    suggested: summary?.sessionPlan?.suggested ?? narrative.plan,
    avoid: summary?.sessionPlan?.avoid ?? '',
    ...(summary?.proseLanguage === undefined ? {} : { language: summary.proseLanguage })
  })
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
      ? '**先用一句话说怎么打**，然后另起两行固定写「建议：…」与「避免：…」各一句；这两行只写动作，不许出现数字、百分比或价位；不要 JSON。'
      : '**用大白话说，2–4 句，不要 JSON、不要 Markdown**；数字给具体值；引用只用时间窗口（8 小时 / 24 小时），不要给时段安名字。'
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

/**
 * 模型偶尔把整段答案写成**一个 JSON 字符串**（首尾引号、换行是转义的换行符）：
 * 2026-12-06 20:02 那次第四问就是这样，`建议：` 那一行把后面的 `避免：` 一起吞进了同一行。
 * 纯文本通道不做 JSON 解析，但这一步「还原成普通文本」是排版，不是校验。
 */
export function normalizeProseAnswer(text: string): string {
  const trimmed = text.trim()
  if (!(trimmed.startsWith('"') && trimmed.endsWith('"')) || trimmed.length < 2) return trimmed
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (typeof parsed === 'string') return parsed.trim()
  } catch {
    // 不是合法 JSON 也照样救：去掉首尾引号、把转义换行还原。
  }
  return trimmed.slice(1, -1).replace(/\\n/gu, '\n').replace(/\\"/gu, '"').trim()
}

/** 缺口原因的人话：兜底句要说得清「为什么没给」，不许只写「依据不足」。 */
export function sessionGapReasonText(reason: string): string {
  const copy: Readonly<Record<string, string>> = {
    'plan-contains-number': '写了具体数字，而建议只给动作',
    'number-not-traced': '里面的数字在本次读数里找不到出处',
    'empty-answer': '模型没有给出回答',
    timeout: '没等到回答，超时了',
    'text-invoker-missing': '调用通路没接上',
    'model-not-ready': '模型还没就绪',
    threw: '调用中断了'
  }
  return copy[reason] ?? '这一问没有完成'
}
