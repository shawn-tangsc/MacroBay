/**
 * 分析正文的输出语言指令骨架。
 *
 * 机器要读的值一律是语言无关的 key；语言名只由 `Intl.DisplayNames` 解析，平台不认识能力字段。
 * 正文覆盖哪些字段、数字/单位怎么写，由能力注入。
 */
export type AnalysisProseDirectiveInput = Readonly<{
  language: string
  /** 用户可见正文的主要字段，如 `conclusion 的 summary、change…`。 */
  fields: string
  /** 正文里其余字段清单；缺省时不写第二段。 */
  additionalFields?: string
  /** 枚举值必须保持契约 key 的那一句。 */
  enumRule: string
  /** 数字/单位写法规则。 */
  numberFormatRule: string
}>

const standardVisibleBodyFields = 'conclusion 的 summary、change、causalChain、conditions、macro、evidenceStrength、dataGaps'
const standardAdditionalBodyFields = 'knownFacts / transmissionHypotheses / marketReaction / supportingEvidence / counterEvidence / nextCatalysts 的 statement、scenarios.baseCase、directions.rationale、dataCaveats'
const standardEnumRule = 'direction、horizon、confidence、status 等枚举值必须保持契约给定的 key，不得翻译或改写。'

export function composeAnalysisProseDirective(input: AnalysisProseDirectiveInput): string {
  return [
    `输出语言：${displayLanguageName(input.language)}（${input.language}）。`,
    `所有用户可见正文都必须使用该语言书写：${input.fields}`,
    input.additionalFields === undefined ? '。' : `，以及 ${input.additionalFields}。`,
    input.enumRule,
    input.numberFormatRule
  ].join('')
}

/**
 * 标准分析输出契约的默认正文语言指令（所有分析线共用）。
 *
 * 字段清单、枚举规则与数字单位写法只在这里定义一次；需要自定义字段的线用
 * `composeAnalysisProseDirective`。
 */
export function analysisProseDirective(language: AnalysisProseLanguage): string {
  return composeAnalysisProseDirective({
    language,
    fields: standardVisibleBodyFields,
    additionalFields: standardAdditionalBodyFields,
    enumRule: standardEnumRule,
    numberFormatRule: analysisNumberFormatRule(language)
  })
}

/**
 * 数字与单位也必须跟随正文语言。
 *
 * 提示词里的输入事实会按同一语言预格式化，但模型仍可能照抄另一种语言的单位（英文正文里的
 * 「亿美元」就是这样出现的），所以这里再明确一次写法。
 */
export function analysisNumberFormatRule(language: AnalysisProseLanguage): string {
  if (language === 'zh-CN') {
    return '数值与单位必须用中文写法：美元金额写成「4.48 亿美元」「-6.36 亿美元」，不得出现 $ 或 B/M/K 等英文单位后缀。'
  }
  return '数值与单位必须用英文写法：美元金额写成「$4.48B」「-$6.36B」（B=十亿、M=百万、K=千），不得出现「亿」「万」「美元」等中文单位，也不要写 MUSD/BUSD 这类容易与资产代码混淆的后缀。'
}

export function displayLanguageName(language: string): string {
  try {
    return new Intl.DisplayNames(['zh-CN'], { type: 'language' }).of(language.split('-')[0]!) ?? language
  } catch {
    return language
  }
}
import type { AnalysisProseLanguage } from '../contracts/analysisOutput'

export type AnalysisPromptSchemaPolicy = Readonly<{
  analysisDirectionKeys: readonly string[]
  scenarioHorizons: readonly string[]
  directionHorizons: readonly string[]
  directionConfidences: readonly string[]
}>

/** 领域占位文案由调用方注入；平台默认使用中性占位符（不含任何领域词）。 */
export type AnalysisPromptSchemaExampleOptions = Readonly<{
  assetPlaceholder?: string
  eventKeyDescription?: string
}>

/**
 * 提示词里的字段结构示例。
 *
 * 方向是 key 而不是词，所以这份示例对所有语言都是同一份：模型不需要挑选「中文版还是英文版
 * 的标记」，只需要按 `analysisProseDirective` 写正文。枚举取值列表由调用方策略注入。
 */
export function analysisPromptSchemaExample(
  policy: AnalysisPromptSchemaPolicy,
  options: AnalysisPromptSchemaExampleOptions = {}
): Record<string, unknown> {
  return {
    conclusion: {
      direction: policy.analysisDirectionKeys.join(' 或 '),
      summary: '<一句结论：当前机制与它对资产的作用方向>',
      change: '<本次数据变化：引用具体字段与数值；没有变化就写没有新变化>',
      causalChain: '<起因事件 → 中间变量 → 对该资产的作用方向 → 因此本判断成立的条件>',
      conditions: ['<一个成立条件>'],
      macro: '<宏观侧的一句话；没有就写 null>',
      evidenceStrength: '<哪一侧证据更强、为什么；没有就写 null>',
      dataGaps: ['<一个数据缺口，以及它如何影响置信度>']
    },
    sessionPlan: {
      avoid: '<尽量避免做什么：这一盘最容易犯的错，写具体动作>',
      suggested: '<建议做什么：动作＋触发条件＋失效条件，不写目标价、不写仓位百分比>'
    },
    knownFacts: [{ factId: '输入事实的 factRef 原文', statement: '<该事实描述>', evidenceRefIds: ['该事实的 evidenceRef 原文'] }],
    transmissionHypotheses: [{ statement: '<条件式传导假设，不能声称因果已确认>', evidenceRefIds: ['输入中的 evidenceRef 原文'] }],
    marketReaction: [{ statement: '<可比行情支持的市场反应>', factIds: ['输入中支持该反应的 factRef 原文'], evidenceRefIds: ['对应证据的 evidenceRef 原文'] }],
    supportingEvidence: [{ statement: '<支持证据描述>', evidenceRefId: '输入中的 evidenceRef 原文' }],
    counterEvidence: [{ statement: '<反向证据描述>', evidenceRefId: '输入中的 evidenceRef 原文' }],
    scenarios: [{
      asset: options.assetPlaceholder ?? '<asset>',
      horizon: policy.scenarioHorizons.join(' 或 '),
      baseCase: '<条件式情景>',
      conditions: ['<非空成立条件>'],
      invalidation: {
        kind: 'fact 或 instant',
        factId: '<输入事实的 factRef，kind=fact 时必填>',
        relation: 'below 或 above（kind=fact 时必填）',
        at: '<快照里的 ISO 时刻，kind=instant 时必填>',
        statement: '<读者能读到的一句失效条件>'
      },
      status: 'pending'
    }],
    directions: [{
      horizon: policy.directionHorizons.join(' 或 '),
      direction: policy.analysisDirectionKeys.join(' 或 '),
      rationale: '<一句理由，基于本次证据>',
      confidence: policy.directionConfidences.join(' 或 '),
      evidenceRefIds: ['支撑该理由的 evidenceRef 原文']
    }],
    nextCatalysts: [{
      statement: '<有证据的后续催化剂>',
      evidenceRefIds: ['输入中的 evidenceRef 原文'],
      calendarEventKey: options.eventKeyDescription ?? '<可选：输入中的事件键原文；不指向具体事件就删掉这个键>'
    }],
    dataCaveats: ['<输入标注的数据限制>'],
    evidenceRefs: ['本次实际引用的 evidenceRef 原文，至少一个'],
    divergences: [{ pairId: '<输入里 divergence-<pairId> 事实的 pairId 原文；整块可省略>', stance: 'diverging 或 not-diverging' }]
  }
}
