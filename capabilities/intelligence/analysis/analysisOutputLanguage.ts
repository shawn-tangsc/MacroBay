import { analysisProseDirective as platformAnalysisProseDirective } from '@platform/ai/analysis-run'
import type { NewsLanguage } from '../contracts/newsLanguage'

const visibleBodyFields = 'conclusion 的 summary、change、causalChain、conditions、macro、evidenceStrength、dataGaps'
const additionalBodyFields = 'knownFacts / transmissionHypotheses / marketReaction / supportingEvidence / counterEvidence / nextCatalysts 的 statement、scenarios.baseCase、directions.rationale、dataCaveats'
const enumRule = 'direction、horizon、confidence、status 等枚举值必须保持契约给定的 key，不得翻译或改写。'

/**
 * 分析正文的输出语言。
 *
 * 机器要读的值全部是语言无关的 key（`direction: bullish`、`horizon: short`、`confidence: low`），
 * 协议里没有任何自然语言 token，所以这里只负责告诉模型**正文**用哪种语言写。语言名由
 * `Intl.DisplayNames` 解析——增加新语言时不需要新增文案表，传进来的 BCP-47 tag 就是全部输入。
 */
export function analysisProseDirective(language: NewsLanguage): string {
  return platformAnalysisProseDirective({
    language,
    fields: visibleBodyFields,
    additionalFields: additionalBodyFields,
    enumRule,
    numberFormatRule: analysisNumberFormatRule(language)
  })
}

/**
 * 数字与单位也必须跟随正文语言。
 *
 * 提示词里的输入事实会按同一语言预格式化，但模型仍可能照抄另一种语言的单位（英文正文里的
 * 「亿美元」就是这样出现的），所以这里再明确一次写法。
 */
export function analysisNumberFormatRule(language: NewsLanguage): string {
  if (language === 'zh-CN') {
    return '数值与单位必须用中文写法：美元金额写成「4.48 亿美元」「-6.36 亿美元」，不得出现 $ 或 B/M/K 等英文单位后缀。'
  }
  return '数值与单位必须用英文写法：美元金额写成「$4.48B」「-$6.36B」（B=十亿、M=百万、K=千），不得出现「亿」「万」「美元」等中文单位，也不要写 MUSD/BUSD 这类容易与资产代码混淆的后缀。'
}
