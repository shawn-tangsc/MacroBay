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

export function analysisProseDirective(input: AnalysisProseDirectiveInput): string {
  return [
    `输出语言：${displayLanguageName(input.language)}（${input.language}）。`,
    `所有用户可见正文都必须使用该语言书写：${input.fields}`,
    input.additionalFields === undefined ? '。' : `，以及 ${input.additionalFields}。`,
    input.enumRule,
    input.numberFormatRule
  ].join('')
}

export function displayLanguageName(language: string): string {
  try {
    return new Intl.DisplayNames(['zh-CN'], { type: 'language' }).of(language.split('-')[0]!) ?? language
  } catch {
    return language
  }
}
