import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

import type { NewsSentimentEventKind } from '../schema/newsSentiment'
import { NEWS_ANALYSIS_BODY_BUDGET, sampleNewsBody } from './newsBodySampling'
import { NEWS_HANDOFF_CANDIDATE_EVENT_KINDS, type NewsHandoffReleaseCandidate } from './newsHandoffQuestion'
import { newsVerificationInstruction } from './newsInterpretationTools'
import {
  NEWS_SINGLE_SHOT_FIELD_RULES,
  NEWS_SINGLE_SHOT_NO_CONTENT_GATE,
  NEWS_SINGLE_SHOT_OUTPUT_RULE,
  NEWS_SINGLE_SHOT_SCHEMA_TEXT,
  NEWS_SINGLE_SHOT_SYSTEM_LEAD,
  newsSingleShotMagnitudeGuide
} from './newsSingleShotSchema'

/**
 * 申猴新闻判读单次结构化输出（#84，2026-12-26）：一次 `invokeText` 只问一次，
 * 模型回一个 JSON 对象（`newsSingleShotSchema`）；本文件只拼题面、提供编号表与纯文本工具，
 * 解析/校验/映射在 `newsSingleShotOutput.ts`/`newsSingleShotMap.ts`，调用在 `newsInterpretationRoundsRun.ts`。
 *
 * 题面里保留行为约束（压短三条、不写方向、不编数字、缺正文三级兜底、评分锚点与闭集），
 * 但代码不把这些变成内容门禁——只查结构与事实出处。
 */
export type NewsReadingOption = Readonly<{
  /** 题面里给模型的编号：A、B、C… */
  letter: string
  evidenceRefId: string
  /** 读者能读的读数描述（指标名 + 值 + 时刻）。 */
  label: string
}>

export type NewsReadingJudgement = Readonly<{
  letter: string
  evidenceRefId: string
  effect: 'supports' | 'contradicts'
  reason: string
}>

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** 编号表：按切片里可引用的读数顺序生成 A/B/C…；经映射回 evidenceRefId。 */
export function newsReadingOptions(
  readings: readonly Readonly<{ evidenceRefId: string; label: string }>[]
): readonly NewsReadingOption[] {
  return readings.slice(0, LETTERS.length).map((reading, index) => ({
    letter: LETTERS[index]!,
    evidenceRefId: reading.evidenceRefId,
    label: reading.label
  }))
}

/**
 * 压短三条（用户 2026-12-14 拍板）：读者要的是 30 秒读完，不是一篇推演。
 * 这三条是行为约束，写在题面里由模型遵守；代码不按句数截断。
 */
export const newsBrevityRules = Object.freeze([
  '每段只做一件事：说事实的一段不夹判断，说影响的一段不做推演。',
  '每段不超过两句。',
  '导语不重复标题：标题管识别，正文第一句直接给关键数字与时间。'
] as const)

export type NewsSingleShotPromptInput = Readonly<{
  language: 'zh-CN' | 'en-US'
  title: string
  itemId?: string
  publishedAt?: string
  /** 触发事实原文（news-sentiment value）；作为已知新闻摘要写进题面。 */
  triggerFactValue?: string
  articleText?: string
  factSummary?: Readonly<{ facts: string; quotes: readonly string[] }>
  eventTimeText?: string
  historyBackground?: string
  bodyMissing?: boolean
  newsUrl?: string
  /** 已拼好的读数清单/无读数说明（整条题面只出现一次）。 */
  readingsBlock: string
  interestTopics?: readonly string[]
  existingEventKind?: NewsSentimentEventKind
  pool: readonly string[]
  releaseCandidates: readonly NewsHandoffReleaseCandidate[]
}>

export function newsSingleShotSystemMessage(input: NewsSingleShotPromptInput): string {
  return [
    NEWS_SINGLE_SHOT_SYSTEM_LEAD,
    NEWS_SINGLE_SHOT_OUTPUT_RULE,
    '',
    ...newsBrevityRules,
    '',
    newsVerificationInstruction(input.language),
    '',
    '评分锚点（S1–S5 与事件类闭集）：',
    newsSingleShotMagnitudeGuide(input.existingEventKind),
    '',
    NEWS_SINGLE_SHOT_FIELD_RULES,
    NEWS_SINGLE_SHOT_NO_CONTENT_GATE
  ].join('\n')
}

function factsContextOf(input: NewsSingleShotPromptInput): string {
  const context: string[] = []
  if (input.factSummary !== undefined) {
    context.push(`已知关于这条新闻的事实：${input.factSummary.facts}`)
    if (input.factSummary.quotes.length > 0) context.push(`原文引句：${input.factSummary.quotes.join(' / ')}`)
    if (input.articleText !== undefined && input.articleText.trim().length > 0) {
      context.push(`新闻正文：\n${sampleNewsBody(input.articleText, NEWS_ANALYSIS_BODY_BUDGET)}`)
    }
  } else if (input.articleText !== undefined && input.articleText.trim().length > 0) {
    context.push(`这条新闻的标题是：${input.title}\n正文：\n${sampleNewsBody(input.articleText, NEWS_ANALYSIS_BODY_BUDGET)}`)
  } else {
    context.push(`这条新闻的标题是：${input.title}`)
  }
  return context.join('\n')
}

function handoffTaskSectionOf(input: NewsSingleShotPromptInput): readonly string[] {
  const releaseCandidates = input.releaseCandidates
  return [
    `⑨ handoff：只在 score.eventKind 属于下面 5 类交接候选（${NEWS_HANDOFF_CANDIDATE_EVENT_KINDS.join('、')}）时给对象；不是候选可省略。`,
    `type ∈ personnel|corporate-action|policy|geopolitical|other；confirmation ∈ official|multi-source|rumor；subject 写事件主体（公司/人物/机构）；fact 写一句话事实（谁、做了什么、金额、时间；数字要能在原文找到，原文没有的数字不要写）；confirmationBasis 写依据（哪条来源；或为什么这些来源互相独立）；instruments 是池内标的代码数组，只能从这个闭集里选：${input.pool.join(', ')}；没有就空数组或省略；gaps 写缺什么（原文拿不到、单一来源、池外标的…），没有写「无」；relatedReleaseKey 只能从下面的宏观发布候选里选一个 releaseKey，没有合适的或不确定就留空，不要自造键。`,
    '【type 的五个值】personnel＝CEO/高管离任、复职、任命；corporate-action＝公司融资/并购/裁员/财报等其余公司动作；policy＝政策表态/立法/监管规则；geopolitical＝地缘/选举/制裁/灾害；other＝以上都不是。',
    '【confirmation 的三个值】official＝官方原文或官方账号发布（公司公告、监管发布、交易所公告、政府网站、官方 X 账号）；multi-source＝两个及以上互相独立的来源各自报道同一事实（转载同一篇不算）；rumor＝单一来源、匿名信源、爆料、转述未证实。',
    '不确定时取保守档：confirmation 写 rumor、type 写 other、不选标的；不要猜确认状态，不要写「已确认」。',
    '只回答事实与标签：不要写方向、点位、仓位、止损或交易建议；不要写确认时刻、事件键或任何你自己的编号。',
    ...(releaseCandidates.length === 0
      ? ['可关联的宏观发布：无（relatedReleaseKey 必须留空）']
      : [
          '可关联的宏观发布（只能从下列 releaseKey 里选一个；没有合适的就留空，不要自造键；只按时间附近性选，不按标题猜）：',
          ...releaseCandidates.map(candidate =>
            `- ${candidate.releaseKey}：${candidate.title}${candidate.scheduledAt === undefined
              ? (candidate.scheduledDate === undefined ? '' : `（${candidate.scheduledDate}，仅日期）`)
              : `（${candidate.scheduledAt} UTC）`}${candidate.isFomc === true ? '（FOMC）' : ''}`)
        ])
  ]
}

export function newsSingleShotUserMessage(input: NewsSingleShotPromptInput): string {
  const interestTopics = (input.interestTopics ?? []).map(topic => topic.trim()).filter(topic => topic.length > 0)
  const lines: string[] = [
    '请一次性完成下面全部任务，并只输出一个符合字段语义的 JSON 对象（不要围栏、标题、解释或复述问题）：',
    '',
    `标题：${input.title}`,
    ...(input.itemId === undefined || input.itemId.trim() === '' ? [] : [`条目 id（itemId）：${input.itemId.trim()}`]),
    ...(input.publishedAt === undefined ? [] : [`发布时间（UTC）：${input.publishedAt}`]),
    ...(input.eventTimeText === undefined ? [] : [`事件发生时间：${input.eventTimeText}`]),
    ...(input.triggerFactValue === undefined ? [] : [`已知新闻摘要：${input.triggerFactValue}`]),
    '',
    factsContextOf(input),
    ...(input.bodyMissing === true
      ? [
          '**这次只有标题、没有正文**（itemId：' + (input.itemId ?? '未知') + '）。按三级兜底办，不许拿标题硬编：',
          ...(input.newsUrl === undefined ? [] : [`① 先抓这条新闻自己的链接：${input.newsUrl}（用 web_fetch）。`]),
          '② 抓不到就用 web_search **按这条标题搜同一件事**（机构名 + 标题里的关键数字），**一次运行最多搜 1 次**。',
          '③ 都拿不到就只依据标题写，并在这一句里**明确说清「仅据标题」以及查过但没拿到**。',
          '外部抓到或搜到的内容只用于事实描述，并保留「据报道 / 据某站」这类出处，不要当成我们给你的读数。'
        ]
      : []),
    '',
    '① 评分：按系统提示的锚点给 S1–S5 五项各打一个 0–3 整数（五项必答，每项可带一句依据 s1Reason..s5Reason），判 systemic、sensitivity（high|medium|low）、eventKind（13 类闭集之一，不确定就省略；不要拿 other 顶、不要自造类）。',
    ...(interestTopics.length === 0
      ? []
      : [
          `你关注的方向：${interestTopics.join('；')}`,
          '另答关注相关度 interestRelevance：0..10 的整数（这条新闻与上述关注方向的相关程度；不沾边写 0；与重要性/敏感度互不影响；不确定可省略）'
        ]),
    '② facts：用一句话说清发生了什么：谁、做了什么、哪家说的。120 字以内，只陈述事实，不评价、不预测；标题已经说过的内容不要复述，只补它没说的信息，正文里没有新信息就只回「没有补充」。',
    '③ market：这条内容影响哪个资产或市场、通过什么传导、大概多快看得见？一句话。只回答影响本身：不要评价我们给的读数是否相关，也不要说「读数」「不是一回事」「回答不了」这类话。不要写方向或「偏多/偏空/中性」这类判断。',
    '④ readings：用下面列的读数回答：哪几条印证这条新闻、哪几条否证？逐条用 letter（A/B/C…）、effect（supports 或 contradicts）、reason 写进 readings；都不沾就给 readings: [] 并写 readingsNote 说明。',
    '',
    input.readingsBlock,
    ...(input.historyBackground === undefined || input.historyBackground.trim().length === 0 ? [] : ['', input.historyBackground]),
    '',
    '⑤ invalidation：不要把短周期价格动量当依据（8 小时/3 日收益那类）。给一句失效条件：什么事件或数据出现，这个判断就不成立（例如「ETF 净流转正」「监管排期确定」）。失效条件要指向事件或数据，不要写「某某收益由正转负」这类纯价格阈值；只写这一句作废条件，不要写方向（偏多/偏空/中性）、不要写强度，一句完整的话不超过 60 字。',
    '⑥ audience：按三小项各写一句并放进 audience 对象：cared 谁最关心、harmed 谁受损、benefited 谁受益。cared 直接说这群人叫什么——6 到 10 个字的名词短语（最多 12 字），例如「ETH 合约短线客」「拉美宏观基金」；不要写「关注……的」「……的人」这种句式，出现「关注」「关心」就当这一项没答。harmed 点名那群人，再用一句说清损在哪（哪笔账、多少、什么时候体现）；benefited 点名那群人，再用一句话说清受益在哪；同一群人既损又受益就两边都写。某一项真的没有就说「无」或省略，不许编一群人凑数；不许写「投资者」「市场」这种泛指，不许写方向（偏多/偏空/中性）。',
    '⑦ economicImpact：这条新闻的经济影响是什么？用一句完整的话，按下面三小项组织，不超过 60 字：① 涉及多少钱：金额或规模（原文有数就写那个数，没有就说没有，不许编一个数）；② 影响谁的账本：哪一方亏、哪一方省，点名那群人，不要写「投资者」「市场」这种笼统说法；③ 影响持续多久：给明确单位（小时 / 天 / 周）。不要写方向（偏多/偏空/中性）、不要写「注意风险」「值得关注」这类空话、不要写读数。原文里没有金额时，只写后两项，不补一个看起来合理的数。',
    '⑧ deepReview：这条新闻值不值得转成深评（展开写一篇）？deepReview.transfer 为 true 或 false；transfer=true 再补一句不超过 20 字的 reason。transfer=true 必须同时说得出下面两句——任一句说不出来就 false：① 点名一个具体矛盾：哪个数字或说法对不上，把两边的原话或数值写出来（例：报道说净流入 5.71 亿，我们快照是 4.9 亿）；② 点名这群人会怎么办：换平台 / 减仓 / 查自家头寸 / 改合规流程——具体到一个动作。只写得成「可能影响」「值得关注」「需要继续观察」的，不算说出这两句，一律 false；说不出第①句就 false，不要写理由。是否采用由代码按量级门槛决定。',
    ...handoffTaskSectionOf(input),
    '',
    '字段结构（JSON 对象；只输出这个对象，不要围栏、标题、解释或复述问题）：',
    NEWS_SINGLE_SHOT_SCHEMA_TEXT
  ]
  return lines.join('\n')
}

export function newsSingleShotMessages(input: NewsSingleShotPromptInput): readonly StructuredModelMessage[] {
  return [
    { role: 'system', content: newsSingleShotSystemMessage(input) },
    { role: 'user', content: newsSingleShotUserMessage(input) }
  ]
}
