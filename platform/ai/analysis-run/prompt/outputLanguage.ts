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

/** 分析线共用的输出正文语言（与产品设置的语言联合一致，平台不引能力类型）。 */
export type AnalysisProseLanguage = 'zh-CN' | 'en-US'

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
