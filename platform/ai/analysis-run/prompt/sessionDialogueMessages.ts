/**
 * 多轮会话的通用消息与解析件：题面拼一条 user 消息、解析末尾芯片/动作两行、
 * 核对散文里的百分比在快照里有出处、缺口原因的人话。
 *
 * 平台只做这一层：问题文本与档位由调用方（能力公开入口聚合后的 profile）注入，
 * 方向词闭集也由调用方传入；这里不 import 任何能力或产品代码。
 */

export type SessionDialogueAnswerShape = 'prose' | 'prose-plus-two-lines' | 'chip-line'

export type SessionDialogueQuestionLike = Readonly<{
  id: string
  zh: string
  en: string
  /** 这一问的返回形状；缺省按 id 落入旧口径。 */
  shape?: SessionDialogueAnswerShape
  /**
   * 这一问自己的输出约定：给了就替代平台按 shape 追加的通用约定；空串＝不追加。
   * 不给＝沿用通用约定（其它档不改）。
   */
  outputContract?: string
}>

export type SessionAnswerFailurePolicy = 'fail-run' | 'gap-section'

export function answerShapeOf(id: string, shape?: SessionDialogueAnswerShape): SessionDialogueAnswerShape {
  if (shape !== undefined) return shape
  if (id === 'chip') return 'chip-line'
  if (id === 'plan') return 'prose-plus-two-lines'
  return 'prose'
}

/**
 * 某一问失败时的语义：
 * - 骨架两问（上一段/原因、这场发布/关键变量）拿不到就整条失败，不发布半截；
 * - 其余问只缺自己那一段。
 */
export function failurePolicyOf(id: string): SessionAnswerFailurePolicy {
  return id === 'previous' || id === 'judgement' || id === 'event' || id === 'variables' ? 'fail-run' : 'gap-section'
}

/** 每轮消息：只问一件，附该问自己的输出约定。 */
export function buildSessionQuestionMessage(input: Readonly<{
  question: SessionDialogueQuestionLike
  language: 'zh-CN' | 'en-US'
  /** 这一轮之前已经问到的答案（保持上下文，节省重发快照）。 */
  previousAnswers?: readonly Readonly<{ id: string; text: string }>[]
  /** 前面几问已确认的读数行（读者可读）：有它就只灌事实、不回灌原句。只放新增的那些。 */
  priorFacts?: readonly string[]
  /** 前面几问一共确认过多少条读数（只用来写「无新增」那一句，不重印内容）。 */
  priorConfirmedCount?: number
}>): readonly Readonly<{ role: 'user'; content: string }>[] {
  const ask = input.language === 'zh-CN' ? input.question.zh : input.question.en
  // 前面几问回灌：只灌事实，不灌原句；读数里只发新增，没有新增时只报个数。
  const newFacts = input.priorFacts ?? []
  const prior = newFacts.length > 0
    ? newFacts.map(fact => `- ${fact}`).join('\n')
    : (input.priorFacts !== undefined && (input.priorConfirmedCount ?? 0) > 0
      ? `（已确认 ${input.priorConfirmedCount} 条读数，这一问没有新增）`
      : (input.previousAnswers ?? []).map(answer => `- ${answer.id}: ${answer.text}`).join('\n'))
  const priorHeading = input.priorFacts !== undefined && (newFacts.length > 0 || (input.priorConfirmedCount ?? 0) > 0)
    ? '## 前面几问已经确认的读数'
    : '## 前面几问的答案'
  const shape = answerShapeOf(input.question.id, input.question.shape)
  const genericContract = shape === 'chip-line'
    ? '**只回一行**：`方向：偏多/偏空/震荡`，不要别的字。'
    : shape === 'prose-plus-two-lines'
      ? '**先用一句话说怎么打**，然后另起两行固定写「建议：…」与「避免：…」各一句；这两行只写动作，不许出现数字、百分比或价位；不要 JSON。'
      : ''
  const contract = input.question.outputContract === undefined
    ? genericContract
    : input.question.outputContract.trim()
  const lines = [
    ...(prior === '' ? [] : [priorHeading, prior, '']),
    `## ${ask}`,
    ...(contract === '' ? [] : ['', contract])
  ]
  return [{ role: 'user', content: lines.join('\n') }]
}

export type SessionDialogueChip = Readonly<{
  /** 方向词取调用方给的闭集。 */
  direction?: string
  confidence?: '高' | '中' | '低'
  /** 这一次有没有下判断（模型标，不由方向推断）。 */
  judged?: 'judged' | 'undecided'
}>

/** 从一段人话里抽末尾那行芯片；没有就返回空对象（不猜方向）。 */
export function parseSessionChip(text: string, directionTerms: readonly string[]): SessionDialogueChip {
  const judgedMatch = /判定[：:]\s*(有判断|判不出)/u.exec(text)
  const judged = judgedMatch === null ? undefined : judgedMatch[1] === '判不出' ? 'undecided' as const : 'judged' as const
  // 词表与题面同源：模型照题面写的各档都要认。转义后拼成闭集之一。
  const terms = directionTerms.map(term => term.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('|')
  const match = new RegExp(`方向[：:]\\s*(${terms})(?:\\s*[｜|]\\s*置信度[：:]\\s*(高|中|低))?`, 'u').exec(text)
  if (match === null) return judged === undefined ? {} : { judged }
  return {
    direction: match[1]!,
    ...(match[2] === undefined ? {} : { confidence: match[2] as SessionDialogueChip['confidence'] }),
    ...(judged === undefined ? {} : { judged })
  }
}

/**
 * 动作段的两行固定形状：`建议：…` / `避免：…`。
 *
 * 这是解析，不是判定：认得的写法放宽到 markdown 加粗、「建议如下」「建议——」「建议 …」
 * 等常见形态；真拆不出来也不判模型写错，原文照旧进正文，两行动作由调用方写具名缺口。
 */
export function parseSessionPlanLines(text: string): Readonly<{ suggested?: string; avoid?: string }> {
  const lineOf = (label: string): string | undefined => {
    const pattern = new RegExp(`^[\\s>*#]*${label}[^\\n：:]{0,4}?[：:、—–-]?\\s*(.+)$`, 'mu')
    return pattern.exec(text)?.[1]?.trim()
  }
  const suggested = lineOf('建议')
  const avoid = lineOf('避免')
  return { ...(suggested === undefined || suggested === '' ? {} : { suggested }), ...(avoid === undefined || avoid === '' ? {} : { avoid }) }
}

/**
 * 散文里的百分比必须能在本次快照里找到出处；找不到就点名「哪一句、哪个数」。
 *
 * 这是事实核对，不是写法判定：判据只有一条——这个数在本次冻结快照里有没有出处。
 * 写几位小数、用哪种说法都不算罪：拿「正文写的那个数」和「快照值按同样位数舍入后的数」比，
 * 相等就放行。只核百分比；整数金额、点位、条数不是判据。
 */
export function untracedProseNumber(input: Readonly<{
  text: string
  snapshotNumbers: readonly number[]
}>): Readonly<{ sentence: string; number: string }> | undefined {
  const sentences = input.text.split(/(?<=[。！？!?])|\n/u).map(part => part.trim()).filter(part => part !== '')
  const candidates = input.snapshotNumbers.map(value => Math.abs(value))
  for (const sentence of sentences) {
    for (const match of sentence.matchAll(/(-?\d+(?:\.\d+)?)%/gu)) {
      const written = match[1]!
      const value = Math.abs(Number(written))
      const decimals = (written.split('.')[1] ?? '').length
      if (candidates.some(candidate => Number(candidate.toFixed(decimals)) === value)) continue
      return { sentence, number: match[0] }
    }
  }
  return undefined
}

/** 缺口原因的人话：兜底句要说得清「为什么没给」，不许只写「依据不足」。 */
export function sessionGapReasonText(reason: string): string {
  const copy: Readonly<Record<string, string>> = {
    'number-not-traced': '里面的数字在本次读数里找不到出处',
    'empty-answer': '模型没有给出回答',
    timeout: '没等到回答，超时了',
    'text-invoker-missing': '调用通路没接上',
    'model-not-ready': '模型还没就绪',
    threw: '调用中断了'
  }
  return copy[reason] ?? '这次没有完成'
}
