/**
 * 辰龙宏观解读四段正文（结论 / 为什么 / 已定价+推翻 / 接下来）拆成带标签的展示区块。
 * 卡片只展示前三块（结论 / 为什么 / 已定价多少），详情抽屉展示全部五块。
 */
export type MacroReadSectionKey = 'conclusion' | 'why' | 'pricing' | 'invalidation' | 'plan'

export type MacroReadSection = Readonly<{
  key: MacroReadSectionKey
  label: string
  paragraphs: readonly string[]
  lead?: boolean
}>

export function macroReadSectionsOf(paragraphs: readonly string[]): readonly MacroReadSection[] | undefined {
  if (paragraphs.length !== 4) return undefined
  const [conclusion, why, expectation, plan] = paragraphs
  if (conclusion === undefined || why === undefined || expectation === undefined || plan === undefined) return undefined
  const expectationParts = expectation.split(/\n\s*\n/u).map(part => part.trim()).filter(part => part.length > 0)
  if (expectationParts.length >= 2) {
    return [
      { key: 'conclusion', label: '结论', paragraphs: [conclusion], lead: true },
      { key: 'why', label: '为什么', paragraphs: [why] },
      { key: 'pricing', label: '已定价多少', paragraphs: [expectationParts[0]!] },
      { key: 'invalidation', label: '什么情况推翻', paragraphs: expectationParts.slice(1) },
      { key: 'plan', label: '接下来怎么做', paragraphs: [plan] }
    ]
  }
  return [
    { key: 'conclusion', label: '结论', paragraphs: [conclusion], lead: true },
    { key: 'why', label: '为什么', paragraphs: [why] },
    { key: 'pricing', label: '已定价多少与什么情况推翻', paragraphs: [expectation] },
    { key: 'plan', label: '接下来怎么做', paragraphs: [plan] }
  ]
}
