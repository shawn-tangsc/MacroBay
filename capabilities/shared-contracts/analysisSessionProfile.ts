import type { DragonSectionKey } from './dragonSections'

/**
 * 多轮问答按档位参数化的**共享形状**：问题、每问读数白名单、四段归属与档位配置。
 *
 * 12 档配置（盘口、发布解读、市场状态……）都按这一份形状描述，产品编排器按它切分切片与执行；
 * 各能力包只放自己那一份配置，不复制形状。原在产品的 `analysisSessionProfiles.ts` /
 * `analysisSessionDialoguePrototype.ts`，为让能力包的档位配置不 import 产品而抬到这里。
 */

export type SessionOpenQuestionId =
  | 'previous' | 'judgement' | 'expectation' | 'plan' | 'chip'
  | 'event' | 'variables' | 'transmission' | 'pricing' | 'scenarios'
  | 'move' | 'nature' | 'sync' | 'watch'
  | 'flow' | 'persistence' | 'divergence'
  | 'conclusion' | 'reasoning' | 'action'
  | 'why' | 'invalidation'
  | 'report'
  | 'story'
  | 'postCard'

export type SessionOpenQuestion = Readonly<{
  id: SessionOpenQuestionId
  zh: string
  en: string
  /** 这一问的返回形状；不给时按问题 id 的旧口径（chip 一行 / plan 两行动作 / 其余散文）。 */
  shape?: 'prose' | 'prose-plus-two-lines' | 'chip-line'
  /**
   * 这一问自己的输出约定：给了就**替代**平台按 shape 追加的通用约定；空串＝不追加任何通用约定。
   * 不给＝沿用平台通用约定（其它档行为不变）。用于题面本身已经写清输出行数的档（如辰龙宏观解读）。
   */
  outputContract?: string
}>

export type SessionOpenQuestionSet = Readonly<{
  id: 'session-open' | 'calendar-event' | 'ust-rates' | 'market-state' | 'market-state-weekly' | 'capital' | 'capital-quiet' | 'fear-greed' | 'positioning'
  questions: readonly SessionOpenQuestion[]
}>

export type SessionProfileId = 'session-open' | 'calendar-event' | 'ust-rates' | 'market-state' | 'market-state-weekly' | 'fear-greed' | 'positioning' | 'capital' | 'capital-quiet'

/**
 * 读者面 narrative 的段键：旧四段（previous/judgement/expectation/plan）与单段正文（report）。
 * 档位可以在 `narrative.sections` 里只声明其中一段（如只声明 `report`），不再要求四段齐全。
 */
export type SessionNarrativeSectionKey = 'previous' | 'judgement' | 'expectation' | 'plan' | 'report'

export type SessionQuestionSpec = Readonly<{
  id: SessionOpenQuestionId
  zh: string
  en: string
  /** 这一问的返回形状：散文 / 散文+两行动作 / 一行芯片。 */
  shape: 'prose' | 'prose-plus-two-lines' | 'chip-line'
  /** 骨架问：拿不到就整条失败；其余只缺自己那一段。 */
  fatal: boolean
  /** 这一问只带哪些读数（精确 metric 名）；空数组＝不带新数据。 */
  metrics: readonly string[]
  /** 只取最近 24 小时内的事件事实（盘口 Q3 用）。 */
  recentEvents?: boolean
  /** 这一问只许引用哪些标的的读数（按事实的 `subject` 精确匹配）；缺席＝不过滤。 */
  subjects?: readonly string[]
  /** 这一问要的是哪一族读数：切出 0 条时用它写具名缺口（可选；不给沿用旧行为）。 */
  family?: SessionQuestionFamily
  /** 这一问自己的输出约定（见 `SessionOpenQuestion.outputContract`）：给了就替代平台按 shape 的通用约定。 */
  outputContract?: string
}>

/** 「缺的是哪一族读数」的读者话术（两种语言各一句）。 */
export type SessionQuestionFamily = Readonly<{ zh: string; en: string }>

export type SessionProfile = Readonly<{
  id: SessionProfileId
  /** 六段结构化记录的顺序（辰龙那档）；没写的档不产六段记录。 */
  dragonSectionOrder?: readonly DragonSectionKey[]
  /**
   * 六段各取哪一问（按档位）：给了就用这份映射；缺席＝沿用全局 `dragonSectionSources`
   * （`calendar-event` 发布解读即此路径）。只列有来源的段，没列的段不写、不造缺口。
   */
  dragonSectionSources?: Readonly<Partial<Record<DragonSectionKey, SessionOpenQuestionId>>>
  questions: readonly SessionQuestionSpec[]
  /** 读者面正文的来源与标题：每段给「从哪几问答里取」与显示用哪套标题；可只声明一段（如 `report`）。 */
  narrative: Readonly<{
    labels: 'session-open' | 'calendar-event' | 'ust-rates' | 'market-state' | 'fear-greed' | 'positioning' | 'capital'
    sections: readonly Readonly<{
      key: SessionNarrativeSectionKey
      from: readonly SessionOpenQuestionId[]
    }>[]
  }>
  /** 动作段（建议/避免）与芯片分别取哪一问；本档没有这两问时不声明（没有就是没有，不落兜底）。 */
  planQuestionId?: SessionOpenQuestionId
  chipQuestionId?: SessionOpenQuestionId
  /** 时间轴那一行（也是推送正文第一行）取哪一问的**首句**；不给就沿用旧口径。 */
  summaryFrom?: SessionOpenQuestionId
  /** 这一档要不要把本次运行的账本触发读数（阈值与触发值）注入问答。 */
  triggerBrief?: boolean
  /** 这一档的 plan 问里要写「数据截至：…」时，把本次快照的截止时刻按读者时区注入那一问。 */
  readerTimeCutoff?: boolean
  /** 账本触发读数注入哪几问（缺省＝辰龙那两问：关键变量、定价）。 */
  triggerBriefQuestionIds?: readonly SessionOpenQuestionId[]
  /** 短版档：只写「一句结论 + 一个观察点 + 芯片」。 */
  quiet?: boolean
}>

/**
 * 「一份题面 + 每问读数白名单」→ 档位配置里的问题列表。
 *
 * 只做映射，不含任何档位自己的数字；与 `SessionProfile` 之间只有类型依赖。
 */
export function specsOf(
  questions: readonly SessionOpenQuestion[],
  metrics: Readonly<Record<string, readonly string[]>>,
  fatal: readonly string[],
  recentEvents: readonly string[] = [],
  families: Readonly<Record<string, SessionQuestionFamily>> = {},
  /** 每问只许引用哪些标的（按事实 `subject` 精确匹配）；缺席＝不过滤。 */
  subjects: Readonly<Record<string, readonly string[]>> = {}
): readonly SessionQuestionSpec[] {
  return questions.map((question) => {
    const family = families[question.id]
    return {
      id: question.id,
      zh: question.zh,
      en: question.en,
      shape: question.shape ?? (question.id === 'chip' ? 'chip-line' as const : question.id === 'plan' ? 'prose-plus-two-lines' as const : 'prose' as const),
      fatal: fatal.includes(question.id),
      metrics: metrics[question.id] ?? [],
      ...(recentEvents.includes(question.id) ? { recentEvents: true } : {}),
      ...(family === undefined ? {} : { family }),
      ...(subjects[question.id] === undefined ? {} : { subjects: subjects[question.id]! }),
      ...(question.outputContract === undefined ? {} : { outputContract: question.outputContract })
    }
  })
}
