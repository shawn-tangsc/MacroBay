/**
 * 触发来源分类 → 导读 profile：**只有这一张表**。
 *
 * 用户 2026-11-28 定：分析 agent 只有一个，按来源换导读。分类标签与导读档必须同源产出——
 * 标签告诉读者「这是哪条线跑的」，导读决定「这条线怎么起笔」；两套映射各写一份，迟早对不上
 * （某天加了一档，标签有了、导读还停在上一条线）。
 *
 * 三条纪律：
 *
 * 1. **键就是已定稿的十一档分类**（`analysisTriggerOrigin` 那一套），不另造第二套词汇。
 *    `analysisRuleAlignment.test.ts` 会比对两边的键集合，少一档就红。
 * 2. **profileId 带版本**：`<文件基名>@<版本>`。文本一改必须换版本——同一份快照 + 同一个 hash
 *    得出两套结论，是这套设计最贵的错；版本号就是那条边界的唯一标识。
 * 3. **`unknown` 没有 profile**：判不出来源时按骨架给最小结论，缺口里写「这次判不出触发来源」。
 *    不建一份「通用导读」——那等于给所有认不出的情况编一个来源。
 */

/** 分析对象三档：结论落在哪里。事件档与叙事档允许「这次对加密资产没有直接传导」。 */
export type AnalysisProfileObject = 'coin' | 'event' | 'narrative'

export type AnalysisProfile = Readonly<{
  /** `<文件基名>@<版本>`：版本随文本走，改文本必须改这里。 */
  id: string
  /** 相对 `agents/skills/market-analysis/profiles/` 的文件名。 */
  file: string
  object: AnalysisProfileObject
}>

/** 美债利率与利率路径是同一条线的两个档：共用一份 profile，不拆两份。 */
const UST_RATES_POLICY_PATH: AnalysisProfile = Object.freeze({
  id: '02-ust-rates-policy-path@1',
  file: '02-ust-rates-policy-path.md',
  object: 'event' as const
})

/**
 * 十一档 → 十份 profile（`unknown` 不在此表，理由见文件头）。
 *
 * 键名与 `analysisTriggerOrigin` 的分类一一对应；那边加一档，这里必须同笔加。
 *
 * 一处已知的合并：十一档里「资金面」同时收着稳定币（`capital`）与 ETF 净流（`etf-flows`）两条腿，
 * 而它们是两份 profile（04 / 05）。按分类分不出来，只能按模块 id 分——这一步留到第二期随注入一起做，
 * 现在**不**在这张表里塞第二个键：一张表里出现两套键，守卫就再也说不清「少了一档」是哪种少。
 */
export const analysisProfilesByCategory = Object.freeze({
  marketStatus: { id: '01-market-state@1', file: '01-market-state.md', object: 'coin' as const },
  treasuryYield: UST_RATES_POLICY_PATH,
  ratePath: UST_RATES_POLICY_PATH,
  fearGreed: { id: '03-fear-greed@1', file: '03-fear-greed.md', object: 'coin' as const },
  funds: { id: '04-capital@1', file: '04-capital.md', object: 'coin' as const },
  perpetualPosition: { id: '06-positioning@1', file: '06-positioning.md', object: 'coin' as const },
  scheduledOpen: { id: '09-session-open@1', file: '09-session-open.md', object: 'coin' as const },
  readerRerun: { id: '10-manual-rerun@1', file: '10-manual-rerun.md', object: 'coin' as const },
  macroRelease: { id: '08-macro-calendar@1', file: '08-macro-calendar.md', object: 'event' as const },
  keySentiment: { id: '07-news-sentiment@1', file: '07-news-sentiment.md', object: 'narrative' as const }
})

export type AnalysisProfileCategory = keyof typeof analysisProfilesByCategory

/**
 * 分类档 → profile。认不出的分类返回 `undefined`：调用方按骨架给最小结论，
 * **不许**退回某一份具体 profile——那会把这条结论说成另一条线跑的。
 */
export function analysisProfileOf(category: string | undefined): AnalysisProfile | undefined {
  if (category === undefined) return undefined
  return (analysisProfilesByCategory as Readonly<Record<string, AnalysisProfile | undefined>>)[category]
}

/** 全部 profile（按 id 去重：美债利率与利率路径共用同一份，只算一次）。 */
export function listAnalysisProfiles(): readonly AnalysisProfile[] {
  const seen = new Map<string, AnalysisProfile>()
  for (const profile of Object.values(analysisProfilesByCategory)) {
    if (!seen.has(profile.id)) seen.set(profile.id, profile)
  }
  return [...seen.values()].sort((left, right) => left.id.localeCompare(right.id))
}