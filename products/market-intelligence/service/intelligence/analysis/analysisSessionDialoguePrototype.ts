/**
 * 「一问一答、说人话」的原型件（用户 2026-12-06 17:1x）。
 *
 * **不接生产链路**：这里只有三件可判定的东西，用来证明这条路能落：
 * 1. 四问的任务消息（每轮只问一件事，只带该轮需要的东西，不塞大 JSON）；
 * 2. 回答末尾那一行极短芯片（`方向：偏空`；旧记录带 `｜置信度：中` 也能解析，值丢弃）的解析；
 * 3. 散文里的数字核出处：每个百分比必须能在本次快照里找到，找不到就点名是哪句哪个数。
 *
 * 之所以先做成原型：现在发布体是结构化 JSON，改成散文要动契约（`AnalysisSummary` 加
 * `sessionNarrative` 或另开文档型记录），那是单独一笔，不在原型里偷改。
 */

import { ANALYSIS_DIRECTION_TERMS, type AnalysisDirectionTerm } from '@capabilities/briefing/browser'
import {
  answerShapeOf as engineAnswerShapeOf,
  buildSessionQuestionMessage,
  failurePolicyOf as engineFailurePolicyOf,
  parseSessionChip,
  parseSessionPlanLines,
  sessionGapReasonText as engineSessionGapReasonText,
  untracedProseNumber as engineUntracedProseNumber,
  type SessionAnswerFailurePolicy,
  type SessionDialogueAnswerShape
} from '@platform/ai/analysis-run/prompt/sessionDialogueMessages'

import type { SessionOpenQuestion, SessionOpenQuestionId, SessionOpenQuestionSet } from '@capabilities/shared-contracts'
export type { SessionOpenQuestion, SessionOpenQuestionId, SessionOpenQuestionSet } from '@capabilities/shared-contracts'


/**
 * 辰龙的七问已按能力归属搬进 event-watch；产品这里只转出，旧导入路径不变。
 */
export { calendarEventQuestions, calendarEventQuestionSet } from '@capabilities/event-watch/browser'

/**
 * 未羊的五问（资金面规格，2026-12-06；资金情绪 出规格、框架接线）。
 *
 * 两条腿（稳定币＝链上存量、ETF＝基金申赎）**必须分开说**：一正一负时读者要能看出是哪条腿在动。
 * 两件事在这份文本里写死，因为它们是这一档最容易写错的地方：
 * - **稳定币快照没有百分比读数**（`projectCapital` 只投美元金额），所以不许自己换算成百分比；
 * - **ETF 是 T+1，稳定币是完整 UTC 日**，两条腿不同天时各自写「截至哪天」。
 */
export {
  capitalQuestions,
  capitalQuestionSet,
  capitalQuietQuestions,
  capitalQuietQuestionSet
} from '@capabilities/funds-ledger/browser'

/** 每问的返回形状：前四问是人话，第五问是唯一的结构化一行。 */
export type SessionOpenAnswerShape = SessionDialogueAnswerShape

export function answerShapeOf(id: SessionOpenQuestionId, shape?: SessionOpenAnswerShape): SessionOpenAnswerShape {
  return engineAnswerShapeOf(id, shape)
}

/**
 * 某一问失败时的语义（用户 2026-12-06 建议，按此原型实现）。
 *
 * - Q1/Q2 是这条结论的骨架：拿不到就**整条失败**，不发布半截；
 * - Q3/Q4/Q5 是该段的补充：失败就**该段写缺口**，其余照常发布。
 */
export type { SessionAnswerFailurePolicy }

export function failurePolicyOf(id: SessionOpenQuestionId): SessionAnswerFailurePolicy {
  return engineFailurePolicyOf(id)
}

/**
 * 四段的标题与**上屏顺序**（用户 2026-12-06 18:4x）：过去 8 小时 → 后面 8 小时预期 → 原因 → 操作建议。
 * 顺序写在这里一处：推送、时间轴行、详情读的都是同一份正文，不再各排一次。
 */
export const sessionNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '过去 8 小时', expectation: '后面 8 小时预期', judgement: '原因', plan: '操作建议' }),
  'en-US': Object.freeze({ previous: 'Last 8 hours', expectation: 'Next 8 hours', judgement: 'Why', plan: 'What to do' })
})

/**
 * 资金面那档的四个标题（2026-12-06）：**不沿用盘口那套**。
 *
 * 「过去 8 小时」对资金面没有意义——它是日粒度的存量与净流；套上盘口标题，读者会以为在讲
 * 价格走势。四个标题各自对应一问（或两问）的语义，顺序与 `capitalProfile.narrative` 一致。
 */
export const capitalNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '钱在往哪走', judgement: '是持续还是一次性', expectation: '背离与接下来', plan: '怎么做' }),
  'en-US': Object.freeze({ previous: 'Where the money is going', judgement: 'Persistent or one-off', expectation: 'Divergence and what to watch', plan: 'What to do' })
})

/**
 * 资金面**平静日短版**的两个标题（用户 2026-12-08）：短版只有两段，用「是持续还是一次性」
 * 这种标题会留一个空段，读者会以为那段丢了。
 */
export const capitalQuietNarrativeSectionLabels = Object.freeze({
  // 四段（用户 2026-12-07 定，手动/自动一样）：结论 / 依据 / 判断 / 操作建议。
  'zh-CN': Object.freeze({ previous: '结论', judgement: '论据', expectation: '判断', plan: '操作建议' }),
  'en-US': Object.freeze({ previous: 'The call', judgement: 'Evidence', expectation: 'What is likely', plan: 'What to do' })
})

/**
 * 日历发布那档的四个标题（用户 2026-12-07）：**不沿用盘口那套**——辰龙没有「过去 8 小时」。
 * 四个标题与界面 `calendarEventNarrative` 同字，顺序是发布 → 关键变量 → 传导与定价 → 情景与动作。
 */
export const calendarEventNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '这场发布', judgement: '关键变量', expectation: '传导与定价', plan: '情景与动作' }),
  'en-US': Object.freeze({ previous: 'This release', judgement: 'Key variables', expectation: 'Transmission and pricing', plan: 'Scenarios and what to do' })
})

/**
 * 曲线/利率路径触发那档（2026-12-10 真机）：这次没有「发布」，第一段标题是「这次变动」。
 */
export const ustRatesNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '这次变动', judgement: '关键变量', expectation: '传导与定价', plan: '情景与动作' }),
  'en-US': Object.freeze({ previous: 'This move', judgement: 'Key variables', expectation: 'Transmission and pricing', plan: 'Scenarios and what to do' })
})

/**
 * 子鼠那档的四个标题（用户 2026-12-07 11:5x，共振视角）：**不沿用盘口那套**——
 * 子鼠讲的是「谁跟谁一起动」，写「过去 8 小时」既不是它的视野、也不是它的时间尺度。
 *
 * 与 `productText.marketStateNarrative` 同字（详情卡与时间轴行必须是同一套标题）。
 */
export const marketStateNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '谁在一起动', judgement: '共振的结构与来路', expectation: '后面盯什么', plan: '怎么做' }),
  'en-US': Object.freeze({ previous: 'Who is moving together', judgement: 'The shape and the source', expectation: 'What to watch next', plan: 'What to do' })
})

/**
 * 戌狗的四个标题（用户 2026-12-07）：持仓与价格 / 费率与拥挤 / 环境与接下来盯什么 / 操作建议。
 *
 * 不沿用盘口那套：「过去 8 小时」「原因」对持仓与费率是错的说法——持仓看的是 24 小时变化，
 * 费率看的是一个结算点到下一个；而且持仓段一开头就要答「谁在推」（价与持仓的四象限）。
 */
export const positioningNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '持仓与价格', judgement: '费率与拥挤', expectation: '环境与接下来盯什么', plan: '操作建议' }),
  'en-US': Object.freeze({ previous: 'Open interest and price', judgement: 'Funding and crowding', expectation: 'Backdrop and what to watch', plan: 'What to do' })
})

/** 哪几档有自己的四段标题：其余沿用盘口那套（历史记录也照旧）。 */
export type NamedNarrativeKind = 'capital' | 'calendar-event' | 'ust-rates' | 'market-state' | 'positioning'

export type SessionNarrativeParts = Readonly<{
  previous: string
  judgement: string
  expectation: string
  suggested: string
  avoid: string
  language?: 'zh-CN' | 'en-US'
  /** 有自己一套标题的档（今天只有资金面）；不给就沿用盘口那套。 */
  kind?: NamedNarrativeKind
  /** 平静日短版：按四段写，动作段是一句话（不套「建议：/避免：」两行）。 */
  quiet?: boolean
  /** 短版动作段的正文（一句话）；缺省时退回 `suggested`/`avoid` 那两行。 */
  planText?: string
}>

/**
 * 拼成读者读的那条正文：**四个小标题 + 各自的正文**，「建议」「避免」在操作建议里各占一行。
 *
 * 只用四条已经拿到的答案与两段动作，不重写、不改写、不截断。
 */
export function composeSessionNarrative(input: SessionNarrativeParts): string {
  const language = input.language ?? 'zh-CN'
  const labels = input.quiet === true
    ? capitalQuietNarrativeSectionLabels[language]
    : input.kind === 'capital'
      ? capitalNarrativeSectionLabels[language]
    : input.kind === 'calendar-event'
      ? calendarEventNarrativeSectionLabels[language]
      : input.kind === 'market-state'
        ? marketStateNarrativeSectionLabels[language]
        : input.kind === 'positioning'
          ? positioningNarrativeSectionLabels[language]
          : sessionNarrativeSectionLabels[language]
  /**
   * 四段顺序**全档统一**：过去这一段 → 为什么（原因/性质）→ 后面怎么走 → 怎么做。
   *
   * 2026-12-09 用户口径（Chief 批准）：盘口按 skill 就是「过去 8 小时 → 原因 → 后面 8 小时 → 动作」，
   * 实现却把「后面 8 小时预期」排在「原因」前面，读者会比预期早一段看到预期。别的档（资金面
   * 流向→持续性→背离、持仓→费率、水平→证据→印证、发布→变量→传导）同样是「先讲已发生的与为什么，
   * 再讲接下来」——所以不再按档分叉，只留这一个顺序。
   */
  const order = ['previous', 'judgement', 'expectation', 'plan'] as const satisfies readonly ('previous' | 'judgement' | 'expectation' | 'plan')[]
  const planCopy = language === 'zh-CN' ? { suggested: '建议：', avoid: '避免：' } : { suggested: 'Do: ', avoid: 'Avoid: ' }
  const body = (text: string) => text.trim() === '' ? (language === 'zh-CN' ? '这次没拿到。' : 'Not available this time.') : text.trim()
  const sectionOf = (key: 'previous' | 'judgement' | 'expectation' | 'plan'): string => key === 'plan'
    // 短版的动作是一句话（`planText`）：再套「建议：/避免：」就成了空壳两行。
    ? (input.quiet === true
      ? `${labels.plan}\n${body(input.planText ?? '')}`
      : `${labels.plan}\n${planCopy.suggested}${body(input.suggested)}\n${planCopy.avoid}${body(input.avoid)}`)
    : `${labels[key]}\n${body(input[key])}`
  return order.map(sectionOf).join('\n\n')
}

/**
 * 一条**已存摘要**的四段行正文：给时间轴行用。
 *
 * 四段缺席（旧行、别的档）就返回 `undefined`，由调用方落回它自己的旧字段——不在这里猜一份出来。
 * 「建议」「避免」优先取 `sessionPlan` 那两段（推送与详情是同一份），没有才退回 plan 段。
 * 标题按记录自己的 `kind` 取：资金面那条行必须用资金面的四个标题，不能套盘口的。
 */
export function sessionNarrativeBodyOf(summary: Readonly<{
  proseLanguage?: 'zh-CN' | 'en-US'
  sessionNarrative?: Readonly<{ previous: string; judgement: string; expectation: string; plan: string; kind?: string; quiet?: boolean }>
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
    ...(narrative.quiet === true ? { planText: narrative.plan } : {}),
    ...(summary?.proseLanguage === undefined ? {} : { language: summary.proseLanguage }),
    // 具名档全转发（含子鼠）：漏一档，那条时间轴行就会回落成盘口标题（读者会读到「过去 8 小时」）。
    ...(narrative.kind === 'capital' || narrative.kind === 'calendar-event' || narrative.kind === 'market-state' || narrative.kind === 'positioning'
      ? { kind: narrative.kind }
      : {}),
    // 短版标记一起转：漏了它，所有四段标题都会印出来，两段是空的。
    ...(narrative.quiet === true ? { quiet: true } : {})
  })
}

/**
 * Q4 的两行固定形状：`建议：…` / `避免：…`。
 *
 * **这是解析，不是判定**（用户 2026-12-09：不许拿写法卡正文的输出）。所以：
 * - 认得的写法放宽到 markdown 加粗、「建议如下」「建议——」「建议 …」这几种常见形态；
 * - 真拆不出来也**不判模型写错**：原文照旧进正文（`narrative.plan`），两行动作由调用方
 *   写一句「没能拆出这一行」的具名缺口，而不是说「没有可用的回答」。
 */
export function parsePlanLines(text: string): Readonly<{ suggested?: string; avoid?: string }> {
  return parseSessionPlanLines(text)
}

/** 每轮消息：只问一件，附该问自己的输出约定。 */
export function buildSessionOpenQuestionMessage(input: Readonly<{
  question: SessionOpenQuestion
  language: 'zh-CN' | 'en-US'
  /** 这一轮之前已经问到的答案（保持上下文，节省重发快照）。 */
  previousAnswers?: readonly Readonly<{ id: SessionOpenQuestionId; text: string }>[]
  /** 前面几问已确认的读数行（读者可读）：有它就只灌事实、不回灌原句。**只放新增的那些**。 */
  priorFacts?: readonly string[]
  /** 前面几问一共确认过多少条读数（只用来写「无新增」那一句，不重印内容）。 */
  priorConfirmedCount?: number
}>): readonly Readonly<{ role: 'user'; content: string }>[] {
  return buildSessionQuestionMessage(input)
}

export type SessionOpenChip = Readonly<{
  /** 方向词取共用渲染契约的闭集（`ANALYSIS_DIRECTION_TERMS`）：五个词。 */
  direction?: AnalysisDirectionTerm
  confidence?: '高' | '中' | '低'
  /** 这一次有没有下判断（模型标，不由方向推断）。 */
  judged?: 'judged' | 'undecided'
}>

/** 从一段人话里抽末尾那行芯片；词表由能力按共用闭集注入，没有就返回空对象（不猜方向）。 */
export function parseSessionOpenChip(text: string): SessionOpenChip {
  return parseSessionChip(text, ANALYSIS_DIRECTION_TERMS) as SessionOpenChip
}

/** 散文里的百分比必须能在本次快照里找到出处；找不到就点名「哪一句、哪个数」。 */
export function untracedProseNumber(input: Readonly<{
  text: string
  snapshotNumbers: readonly number[]
}>): Readonly<{ sentence: string; number: string }> | undefined {
  return engineUntracedProseNumber(input)
}

/** 缺口原因的人话：兜底句要说得清「为什么没给」，不许只写「依据不足」。 */
export function sessionGapReasonText(reason: string): string {
  return engineSessionGapReasonText(reason)
}
