import type { NewsSentimentRecord, NewsSentimentJudgment, NewsSentimentEntity, NewsSentimentEventKind } from '../schema/newsSentiment'
import { isUsableChineseTitle } from './newsTitleLanguage'

/**
 * 一条判定 → 一条落库记录。
 *
 * 抽出来的原因有两个：`newsSentimentScoringService.ts` 贴着 500 行门禁，而且这一层最容易出事——
 * 判定对象里有什么字段、记录里抄没抄过去，两边不许各写一份。2026-12-09 的事故就是这里：
 * 事实段与受众标签在判定里有、在记录里没抄，库里 735 条 `audience_tag` 全空、`fact_state`
 * 永远是「从没摘过」，日志和用例都看不出来。
 */
export type NewsSentimentRecordInput = Readonly<{
  item: Readonly<{ itemId: string; sourceId: string; publishedAt: string; title: string; sourceTrust?: string }>
  judgment: NewsSentimentJudgment
  /** 评分那一刻的界面语言快照（通用设置唯一读口）。 */
  scoredLanguage?: 'zh-CN' | 'en-US'
  entities: readonly NewsSentimentEntity[]
  eventKind: NewsSentimentEventKind
  storyKey?: string
  modelRef?: string
  promptVersion?: string
  /** 正文层面的附注（如正文拿不到）与调用方附注，与模型自带的 caveats 合并去重。 */
  bodyCaveats: readonly string[]
  caveats: readonly string[]
  now: string
}>

export function buildNewsSentimentRecord(input: NewsSentimentRecordInput): NewsSentimentRecord {
  const { item, judgment, entities, eventKind, storyKey, modelRef, promptVersion, now } = input
  return {
    itemId: item.itemId,
    sourceId: item.sourceId,
    publishedAt: item.publishedAt,
    scoredAt: now,
    // 标题与来源信任度落库（v5）：按条解读要按条目身份建组、拼身份行，而重启后未重新采集的
    // 新闻只在库里——不落这两项，读者点它就只能得到「引用建不出来」。
    ...(item.title ? { title: item.title } : {}),
    ...(item.sourceTrust ? { sourceTrust: item.sourceTrust } : {}),
    polarity: judgment.polarity,
    strength: judgment.strength,
    // GDELT 三字段（2026-12-13）：判定有就抄进记录，缺席不写键——存储那层写进 scoring_json。
    ...(judgment.impactGrade === undefined ? {} : { impactGrade: judgment.impactGrade }),
    // 置信可缺席：四问链路不问它，落库时由存储记成「不可得」，不填 50/0。
    ...(judgment.confidence === undefined ? {} : { confidence: judgment.confidence }),
    ...(input.scoredLanguage === undefined ? {} : { scoredLanguage: input.scoredLanguage }),
    symbols: judgment.symbols,
    reasonCode: judgment.reasonCode,
    ...(judgment.evidenceQuote ? { evidenceQuote: judgment.evidenceQuote } : {}),
    // 记录里的 entities 是可写数组（落库前还要被读一遍），所以拷一份，不共享入参的只读视图。
    ...(entities.length > 0 ? { entities: [...entities] } : {}),
    eventKind,
    ...(storyKey ? { storyKey } : {}),
    ...(judgment.why ? { why: judgment.why } : {}),
    // 同一次评分调用顺带产出的中文标题：只入库供显示，不参与触发/推送。
    // 数据侧兜底（2026-12-07 界面设计签字）：超原题 2 倍或 >90 字视为没有译文，回落原文。
    ...(judgment.reasonText === undefined ? {} : { reasonText: judgment.reasonText }),
    ...(judgment.reasonState === undefined ? {} : { reasonState: judgment.reasonState }),
    ...(judgment.titleTranslationState === undefined ? {} : { titleTranslationState: judgment.titleTranslationState }),
    ...(judgment.titleZh && isUsableChineseTitle(item.title, judgment.titleZh) ? { titleZh: judgment.titleZh } : {}),
    // 事实段与受众标签：判定顺带产出的东西，必须一起落库。
    ...(judgment.factText === undefined ? {} : { factText: judgment.factText }),
    ...(judgment.factQuotes === undefined ? {} : { factQuotes: judgment.factQuotes }),
    ...(judgment.factQuotesUnverified === undefined ? {} : { factQuotesUnverified: judgment.factQuotesUnverified }),
    ...(judgment.factNamesUnverified === undefined ? {} : { factNamesUnverified: judgment.factNamesUnverified }),
    ...(judgment.factState === undefined ? {} : { factState: judgment.factState }),
    ...(judgment.audienceTag === undefined ? {} : { audienceTag: judgment.audienceTag }),
    // 深读闸与它的一句理由（v11）：与受众一样，必须在这一层抄进记录，否则又是「模型答了、库里没有」。
    ...(judgment.deepRead === undefined ? {} : { deepRead: judgment.deepRead }),
    ...(judgment.deepReadReason === undefined ? {} : { deepReadReason: judgment.deepReadReason }),
    // 强度依据（v15）：与受众/深读一样，必须在这一层抄进记录。
    ...(judgment.strengthReason === undefined ? {} : { strengthReason: judgment.strengthReason }),
    ...(judgment.audienceRaw === undefined ? {} : { audienceRaw: judgment.audienceRaw }),
    engine: 'model',
    ...(modelRef ? { modelRef } : {}),
    ...(promptVersion ? { promptVersion } : {}),
    caveats: [...new Set([...judgment.caveats, ...input.bodyCaveats, ...input.caveats])]
  }
}
