import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'
import type { AnalysisConclusionDirection, EvidenceSnapshot } from '@capabilities/briefing/browser'
import { newsAudienceGroupsEmpty, newsAudienceTextOf, parseNewsAudienceGroups } from '@capabilities/briefing/browser'
import type { NewsInterpretationBody } from '@capabilities/briefing/browser'
import { emptyAnalysisModelVocabulary, type MarketAnalysisReadableNames } from '@capabilities/shared-contracts'
import { eventKindOf, type NewsSentimentEventKind } from '../schema/newsSentiment'
import { isMarketReading } from './analysisNewsReadingPredicate'
import { meetsDeepReviewScore, meetsEnterListScore } from '../news-sentiment/newsSentimentMagnitude'
import { magnitudeSystemFor } from '../news-sentiment/newsSentimentMagnitudePrompt'
import {
  eventKindOfWeightedScoreAnswer, interestRelevanceOfWeightedScoreAnswer, magnitudeOfWeightedScoreAnswer, missingWeightedScoreItems,
  newsWeightedScoreQuestion, weightedScoreRetryQuestion
} from './newsWeightedScore'
import { newsTitleOf } from './newsConclusionCopy'
import { selectNewsPromptFacts, selectNewsRelevantReadings } from './newsPromptSlice'
import {
  isNewsHandoffCandidate,
  newsHandoffQuestion,
  parseNewsHandoffAnswer,
  type NewsHandoffReleaseCandidate
} from './newsHandoffQuestion'
import type { NewsHandoffWriteInput } from './monkeyHandoffWrite'
import { MONKEY_HANDOFF_INSTRUMENT_POOL } from '../contracts/monkeyHandoff'
import { isNewsInterestProfileActive, readInterestProfileForPipeline, type NewsInterestProfile } from '../store/newsInterestProfileStore'
import { newsHistoryBackgroundBlock, type NewsHistoryLookup } from './newsHistoryBm25'
import { anchorsOf, noteDetachedAnswer } from './newsRoundDetachedNote'
import {
  newsNoBaselineNoticeOf, newsReadingBaselineLineOf, newsReadingBaselinesHaveComparison, newsReadingBaselinesOf,
  type NewsReadingHistoryLookup
} from './newsReadingBaseline'
import { decideNewsEventStaleness, newsEventStaleSentenceOf } from './newsEventStaleness'
import { newsVerificationInstruction } from './newsInterpretationTools'
import { readingValueText } from './newsReadingValueText'
import {
  assembleNewsInterpretation, audienceNeedsFollowUp, newsAudienceFollowUpQuestion, newsReadingOptions, newsReadingsProseOf, newsRoundQuestions,
  parseAudienceAnswer, parseDeepReviewAnswer, parseInvalidationAnswer, parseReadingAnswers, firstSentenceOf
} from './newsInterpretationRounds'

/**
 * 新闻解读的四轮问答**执行器**（用户 2026-12-09）：申猴不再一次吐整块 JSON。
 *
 * 每问一次 `invokeText`、纯文本；任何一问的答案带围栏/多余话都照用（只有「一次调用都没答」
 * 才算失败）。四问固定：发生了什么 / 哪几条读数印证或否证 / 什么时候失效 / 谁会最关心。
 *
 * 这一层不碰发布：它只把四份答案拼成记录形状与三段正文，落库、时间轴、推送仍走既有路径。
 */
export type NewsRoundInvokeText = (request: Readonly<{
  taskId: string
  messages: readonly StructuredModelMessage[]
  timeoutMs?: number
  abortSignal?: AbortSignal
}>) => Promise<
  | Readonly<{ ok: true; text: string; modelId?: string }>
  | Readonly<{ ok: false; errorCode: string; detailCode?: string }>
>

export type NewsRoundOutcome =
  | Readonly<{
    ok: true
    paragraphs: Readonly<{ summary: string; change: string; causalChain: string }>
    body: NewsInterpretationBody
    /** 第 4 问的开放答案（分析侧优先，落库给显示判据用）。 */
    audienceText?: string
    /** 回答里出现、但编号对不上的那些（只记录，不影响出稿）。 */
    ignoredLetters: readonly string[]
    /** 一次运行的模型调用次数（= 问数），给用量统计与日志。 */
    calls: number
    modelId?: string
  }>
  | Readonly<{ ok: false; errorCode: string; detailCode?: string; calls: number }>

/**
 * 压短三条（用户 2026-12-14 拍板）：读者要的是 30 秒读完，不是一篇推演。
 *
 * 这三条是**行为约束**，写在题面里由模型遵守；代码不按句数截断（切句子就是替模型改稿）。
 */
export const newsBrevityRules = Object.freeze([
  '每段只做一件事：说事实的一段不夹判断，说影响的一段不做推演。',
  '每段不超过两句。',
  '导语不重复标题：标题管识别，正文第一句直接给关键数字与时间。'
] as const)

/** 系统提示：逐问作答 + 不说 JSON + **数字不是我们给的就去查**（用户 2026-12-09）+ 压短三条。 */
function systemMessage(language: 'zh-CN' | 'en-US'): string {
  return [
    '你是加密市场的新闻解读器。下面会逐条问你几件事，每次只回答被问的那一件，用中文写人话。',
    '不要输出 JSON，不要加标题、编号或解释你在做什么；不要复述问题。',
    ...newsBrevityRules,
    newsVerificationInstruction(language)
  ].join('\n')
}

function userMessage(question: string): StructuredModelMessage {
  return { role: 'user', content: question }
}

/**
 * 读数标签：编号映射要让人能核对，所以带**人话名**、值与时刻。
 *
 * 名字走 `newsReadingLabelOf`（与读数核对算子同一份）：题面给的英文指标 id 会让模型在正文里
 * 自行翻译成中文，核对时两边名字对不上（2026-12-12：12 个数 11 个 unparsed）。
 */
/** 丑牛公开读口的结构形状（intelligence 不 import event-watch 内部类型）。 */
export type NewsMacroReleaseLookup = (input: Readonly<{
  from: string
  to: string
  asOf: string
  locale?: 'zh' | 'en'
}>) => Promise<unknown>

/** 跨源同题候选窗口：新闻发布时刻前后各 24 小时（时间只用来圈候选，不按标题/关键词猜同题）。 */
const RELATED_RELEASE_WINDOW_MS = 24 * 60 * 60 * 1000
const RELATED_RELEASE_MAX_CANDIDATES = 12

/**
 * 取新闻时刻附近的丑牛宏观发布候选（2026-12-24 晚定）：只留 `eligibility.eligible === true` 的场次，
 * 优先有精确 `scheduledAt` 的（再按与新闻时刻的距离），最多 12 条；拿不到/空/抛错 → []（不挡判读）。
 */
async function relatedReleaseCandidatesOf(input: Readonly<{
  lookup?: NewsMacroReleaseLookup
  publishedAt?: string
  asOf: string
  locale: 'zh' | 'en'
}>): Promise<readonly NewsHandoffReleaseCandidate[]> {
  const lookup = input.lookup
  const publishedMs = input.publishedAt === undefined ? Number.NaN : Date.parse(input.publishedAt)
  if (lookup === undefined || !Number.isFinite(publishedMs)) return []
  const from = new Date(publishedMs - RELATED_RELEASE_WINDOW_MS).toISOString()
  const to = new Date(publishedMs + RELATED_RELEASE_WINDOW_MS).toISOString()
  const asOfMs = Date.parse(input.asOf)
  const asOf = Number.isFinite(asOfMs) ? new Date(asOfMs).toISOString() : new Date().toISOString()
  try {
    const result = await lookup({ from, to, asOf, locale: input.locale })
    if (result === null || typeof result !== 'object') return []
    const record = result as { state?: unknown; releases?: unknown }
    if (record.state !== 'available' || !Array.isArray(record.releases)) return []
    const ranked: Array<{ candidate: NewsHandoffReleaseCandidate; exact: boolean; distance: number }> = []
    for (const raw of record.releases) {
      if (raw === null || typeof raw !== 'object') continue
      const row = raw as Record<string, unknown>
      const eligibility = row.eligibility as { eligible?: unknown } | undefined
      if (eligibility?.eligible !== true) continue
      if (typeof row.releaseKey !== 'string' || row.releaseKey.trim().length === 0) continue
      if (typeof row.title !== 'string') continue
      const scheduledAt = typeof row.scheduledAt === 'string' && Number.isFinite(Date.parse(row.scheduledAt))
        ? row.scheduledAt
        : undefined
      const scheduledDate = typeof row.scheduledDate === 'string' ? row.scheduledDate : undefined
      const anchorMs = scheduledAt !== undefined
        ? Date.parse(scheduledAt)
        : (scheduledDate === undefined ? Number.NaN : Date.parse(scheduledDate))
      ranked.push({
        candidate: {
          releaseKey: row.releaseKey.trim(),
          title: row.title,
          ...(scheduledAt === undefined ? {} : { scheduledAt }),
          ...(scheduledDate === undefined ? {} : { scheduledDate }),
          ...(row.isFomc === true ? { isFomc: true } : {})
        },
        exact: scheduledAt !== undefined,
        distance: Number.isFinite(anchorMs) ? Math.abs(anchorMs - publishedMs) : Number.MAX_SAFE_INTEGER
      })
    }
    return ranked
      .sort((left, right) => (left.exact === right.exact ? left.distance - right.distance : (left.exact ? -1 : 1)))
      .slice(0, RELATED_RELEASE_MAX_CANDIDATES)
      .map((entry) => entry.candidate)
  } catch {
    return []
  }
}

export async function runNewsInterpretationRounds(input: Readonly<{
  runId: string
  snapshot: EvidenceSnapshot
  invokeText: NewsRoundInvokeText
  language: 'zh-CN' | 'en-US'
  /** 新闻标题：与固定句同一行（`刚刚收到消息：<标题>`），并用来避免「发生了什么」复述。 */
  title?: string
  /** 这条新闻自己的链接：正文缺失时题面会先让它抓这个 URL（不许换别的）。 */
  newsUrl?: string
  /** 事件发生时间（读者格式串）：来自快照触发事实，缺省就不问。 */
  eventTimeText?: string
  /** 来源展示名：调用方已按注册表取好，模板侧再做 id 兜底。 */
  sourceLabel?: string
  /** 新闻正文：读数之外，第 1 问只用事实段/引句，不再整篇。 */
  sourceUrl?: string
  /** 评分那次抽好的事实段（有就用，没有就退回标题）。 */
  factSummary?: Readonly<{ facts: string; quotes: readonly string[] }>
  /**
   * 「上一期」的历史库读口（用户 2026-12-14 批，Chief 派）：**运行时创建一次**、随 deps 传进来，
   * 不在这里 new 库（每次分析开一次库既慢又乱）。缺席＝只在当次快照里找同期观测——
   * 那是原来的行为，退回去也不报错。
   */
  readingHistory?: NewsReadingHistoryLookup
  /** 评分阶段判出的事件类（`event_kind`）：只用于时效线的放宽判断，不再问一次模型。 */
  eventKind?: string
  /**
   * 第一问判出的 13 类事件类回写（S4，2026-12-24）：落到 `news_sentiment.event_kind`。
   * 模型没答出类时写 `undefined`（清掉准入占位的 `other`，不拿占位冒充分类）。
   * 回写失败只留一行诊断，不影响这次判读。
   */
  recordNewsEventKind?: (itemId: string, eventKind: NewsSentimentEventKind | undefined) => void
  /**
   * 候选新闻的突发交接写侧（A6–A9，2026-12-24）：只对 `event_kind` 落在候选集的条目跑一次交接题面
   * （整条最多 +1 次调用），解析结果交给写侧；非候选不调用模型，只由写侧记一条 `not-handoff:not-breaking`。
   */
  recordNewsHandoff?: (input: NewsHandoffWriteInput) => Promise<void> | void
  /** 这条新闻的发布时刻（ISO）：事件时间取不到时拿它当上限。 */
  publishedAt?: string
  /**
   * 丑牛 event-watch 公开读口 `queryMacroReleases`（跨源同题，2026-12-24 晚定）：
   * 按新闻 publishedAt 附近时间窗取 eligible 候选，供交接题面选一个 relatedReleaseKey 或留空。
   * 拿不到/空/抛错 → 候选为空，不挡判读。
   */
  queryMacroReleases?: NewsMacroReleaseLookup
  /** 新闻正文（本地只做翻译后，申猴第一问评分与事实摘取要自己读原文）。 */
  articleText?: string
  timeoutMs?: number
  signal?: AbortSignal
  /** 装配注入的合并词表；缺省只按裸标识符显示，生产由产品装配注入。 */
  vocabulary?: MarketAnalysisReadableNames
  /** 关注画像读口（r57 P1-3）：启用且 topics 非空时第一问多问一行「关注相关度」；缺省/空 = 与现状字节一致。 */
  readInterestProfile?: () => NewsInterestProfile
  /** BM25 历史背景检索（r57 P1-2）：只进判读题面的背景区块；缺省/无命中不注。 */
  newsHistoryLookup?: NewsHistoryLookup
}>): Promise<NewsRoundOutcome> {
  const vocabulary = input.vocabulary ?? emptyAnalysisModelVocabulary
  const facts = (input.snapshot.facts ?? []).filter(fact => fact.evidenceRefId)
  // 这条新闻本身是不是价格异动：触发事实的 value 里带事件类时以它为准（拿不到就当不是）。
  const priceIsTheNews = /(?:^|[｜|\s])market-move(?:[｜|\s]|$)/u.test(String((input.snapshot.facts ?? []).find(fact => fact.factId === input.snapshot.trigger?.factId)?.value ?? ''))
  const trigger = input.snapshot.trigger
  const triggerFact = trigger === undefined ? undefined : facts.find(fact => fact.factId === trigger.factId)
  const slice = selectNewsPromptFacts({
    facts: input.snapshot.facts ?? [], asOf: input.snapshot.asOf,
    ...(input.snapshot.trigger === undefined ? {} : { trigger: input.snapshot.trigger }),
    citableEvidenceRefIds: (input.snapshot.evidenceRefs ?? []).map(ref => ref.evidenceRefId),
    priceIsTheNews
  })
  const marketFacts = selectNewsRelevantReadings(
    slice.marketFacts,
    `${triggerFact?.subjectLabel ?? ''} ${String(triggerFact?.value ?? '')} ${input.factSummary?.facts ?? ''}`
  )
  /**
   * 对比基线（用户 2026-12-14 批的第 ② 条）：上一期只在**整份快照事实**里找（切片按指标只留最新
   * 一条，回到切片前才看得见同指标的多期观测）。差值由 `newsReadingBaselinesOf` 算，题面里不给
   * 模型自己减；行怎么拼只有 `newsReadingBaselineLineOf` 一处，不再另有一套读数拼法。
   */
  const baselines = newsReadingBaselinesOf(marketFacts, input.snapshot.facts ?? [], input.readingHistory)
  const options = newsReadingOptions(baselines.map(baseline => ({
    evidenceRefId: baseline.fact.evidenceRefId!,
    label: newsReadingBaselineLineOf(
      baseline,
      input.language,
      (value, unit) => readingValueText(baseline.fact, value, unit, input.language, vocabulary),
      vocabulary
    )
  })))
  /**
   * 标题回退（2026-12-20）：`subjectLabel` → 快照里的标题段（`newsTitleOf`，中文译文优先）→ `subject`。
   * `subject` 在舆情事实里常是资产名（BTC）或空串，不能压在快照标题前面。
   */
  const title = [triggerFact?.subjectLabel, newsTitleOf(input.snapshot), triggerFact?.subject]
    .map(value => (typeof value === 'string' ? value.trim() : ''))
    .find(value => value.length > 0) ?? ''
  // 正文是否缺失：触发事实里那段引句为空，说明这条新闻只有标题。
  const itemId = input.snapshot.trigger?.itemId
  /**
   * 第一问的预检（2026-12-20 真库两条 fear-greed correction 被当新闻评分、标题与 itemId 全空）：
   * 两样都没有时**不调用模型**，具名失败——没有标题也没有条目 id，模型只能把七项全留空。
   */
  if (title.length === 0 && (itemId === undefined || itemId.trim().length === 0)) {
    console.log(JSON.stringify({ marker: 'MI_NEWS_INPUT_MISSING', runId: input.runId }))
    return { ok: false, errorCode: 'news-input-missing', detailCode: 'missing-title-and-item-id', calls: 0 }
  }
  const bodyMissing = String((input.snapshot.facts ?? []).find(fact => fact.factId === input.snapshot.trigger?.factId)?.value ?? '')
    .split('｜').slice(2).join('｜').trim().length === 0
  if (bodyMissing) {
    // 三级兜底由模型自己走（web_fetch 链接 → web_search 一次 → 仅据标题）；我们这侧只能记下
    // 「这次是缺正文进场的」，真实工具调用要等端口回传 tool-call 事件。
    console.log(JSON.stringify({
      marker: 'MI_NEWS_ARTICLE_MISSING', itemId: itemId ?? null,
      reason: 'trigger-excerpt-empty', plan: ['web_fetch', 'web_search<=1', 'title-only'],
      ...(input.newsUrl === undefined ? {} : { url: input.newsUrl })
    }))
  }
  // 关注画像（r57 P1-3）：只在启用且 topics 非空时生效；读取失败记内部日志、按「未启用」不挡判读。
  const interestProfile = readInterestProfileForPipeline(input.readInterestProfile, 'interpretation-rounds')
  const interestTopics = isNewsInterestProfileActive(interestProfile) ? interestProfile.topics : []
  // 历史背景（r57 P1-2）：只用更早且保留期内的历史；无命中/读不到不注背景，不挡判读。
  let historyHits: ReturnType<NonNullable<NewsHistoryLookup>> = []
  if (input.newsHistoryLookup !== undefined) {
    try {
      historyHits = input.newsHistoryLookup({
        text: [title, input.factSummary?.facts ?? '', triggerFact?.subjectLabel ?? ''].join(' '),
        beforeIso: input.publishedAt ?? input.snapshot.asOf,
        ...(itemId === undefined ? {} : { excludeItemId: itemId }),
        ...(input.newsUrl === undefined ? {} : { excludeUrl: input.newsUrl })
      })
    } catch {
      // BM25 历史背景只作背景读物：读不到/抛错 → 空背景，不挡判读（r57 P1-2）。
      historyHits = []
    }
  }
  const historyBackground = newsHistoryBackgroundBlock(historyHits)
  const questions = newsRoundQuestions({
    ...(historyBackground === undefined ? {} : { historyBackground }),
    ...(input.factSummary === undefined ? {} : { factSummary: input.factSummary }),
    options,
    title,
    ...(itemId === undefined ? {} : { itemId }),
    ...(bodyMissing ? { bodyMissing: true } : {}),
    ...(input.newsUrl === undefined ? {} : { newsUrl: input.newsUrl }),
    ...(input.articleText === undefined ? {} : { articleText: input.articleText }),
    ...(input.eventTimeText === undefined ? {} : { eventTimeText: input.eventTimeText })
  })

  /**
   * 读数清单（用户 2026-12-14 重做）：**贴在「问读数」那一条消息里**，一行一条「指标 = 值（时点）」。
   *
   * 为什么不再贴在第一问、靠会话上下文承接：真机那条第 3 问原话是「都不沾——这轮对话里没有列出过
   * 任何一条读数」——会话上下文（甚至 part）中途换掉时，第一问里贴的清单根本不在它眼前。
   * 整条分析仍只贴一次（只贴给真正要核对的那一问），token 不多花。
   */
  const readingsBlock = options.length === 0
    ? '这次没有可用读数：本次快照里没有与这条新闻直接相关的盘面读数（不是你没看到，是确实没有）。不要为了凑数引用无关读数，直接在回答里写「都不沾」。'
    : [
        '本次可用的盘面读数如下（一行一条，「指标 = 现值（时点）｜上一期 值（时点，间隔）｜变动 差值」；只用这些，别的数不要写，回答里不要复述清单）：',
        ...options.map(option => `${option.letter}. ${option.label}`),
        ...(newsReadingBaselinesHaveComparison(baselines) ? [] : [newsNoBaselineNoticeOf(input.language)])
      ].join('\n')
  /**
   * 会话是否被切断的**事后诊断**（Chief 2026-12-13）：第 2 问起，回答若与题面给过的
   * 读数名、标题与事实词**一个都不沾**，说明它没看到前文（真事：多问链中途换 part，
   * 后面几问答成了寒暄）。这里**只记一行日志**：不改判、不拦、不重问、不判失败。
   */
  const detachedAnchors = anchorsOf([
    title,
    input.factSummary?.facts ?? '',
    ...(input.factSummary?.quotes ?? []),
    ...options.map(option => option.label)
  ])

  /**
   * 每问一次：第一条带系统规则，**问读数那一问自带读数清单**，其余只发问题本身。
   *
   * 清单跟着问题走而不是跟着第一问：模型答的是「这一问」，就把它要核对的东西放在同一条消息里。
   */
  const ask = async (question: string, index: number, attachment?: string, systemExtra?: string): Promise<string> => {
    const body = attachment === undefined ? question : `${attachment}\n\n${question}`
    const systemContent = systemExtra === undefined
      ? systemMessage(input.language)
      : `${systemMessage(input.language)}\n\n${systemExtra}`
    const messages = index === 0
      ? [{ role: 'system' as const, content: systemContent }, userMessage(body)]
      : [userMessage(body)]
    const answer = await input.invokeText({
      taskId: `${input.runId}:q${index + 1}`,
      messages,
      ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
      ...(input.signal === undefined ? {} : { abortSignal: input.signal })
    })
    if (!answer.ok) throw Object.assign(new Error(answer.errorCode), { detailCode: answer.detailCode, calls: index + 1 })
    noteDetachedAnswer({ runId: input.runId, index, answer: answer.text, anchors: detachedAnchors })
    if (answer.text.trim().length > 0) return answer.text
    // 回空不是结论（用户 2026-12-11，25 条分析死在「空段落」）：同一问**再问一次**，
    // 只发问题本身——规则与读数清单整条分析仍只出现一次。再问还空就交给下面的具名出口。
    console.log(JSON.stringify({ marker: 'MI_NEWS_ROUND_BLANK', runId: input.runId, q: index + 1 }))
    const again = await input.invokeText({
      taskId: `${input.runId}:q${index + 1}:r`,
      messages: [userMessage(question)],
      ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
      ...(input.signal === undefined ? {} : { abortSignal: input.signal })
    })
    if (!again.ok) throw Object.assign(new Error(again.errorCode), { detailCode: again.detailCode, calls: index + 2 })
    return again.text
  }

  let calls = 0
  try {
    /**
     * 第一问：申猴自己给这条新闻打权重分（2026-12-16）。
     *
     * 量级此前由本地判定模型打分，质量不可靠；现在由申猴做第一问，分数不够直接停，
     * 后面几问一次都不花。阈值仍只有 `newsSentimentMagnitude` 一处（进列表门槛）。
     */
    const scoringContext = newsWeightedScoreQuestion({
      title,
      ...(itemId === undefined || itemId.trim() === '' ? {} : { itemId }),
      ...(input.publishedAt === undefined ? {} : { publishedAt: input.publishedAt }),
      ...(triggerFact?.value === undefined ? {} : { triggerFactValue: String(triggerFact.value) }),
      ...(input.articleText === undefined ? {} : { articleText: input.articleText }),
      ...(input.factSummary === undefined ? {} : { factSummary: input.factSummary }),
      ...(interestTopics.length === 0 ? {} : { interestTopics })
    })
    let scoringAnswer = await ask(scoringContext, calls, undefined,
      magnitudeSystemFor(input.eventKind === undefined ? undefined : eventKindOf(input.eventKind))); calls += 1
    /**
     * S1–S5 缺项时**同一问再问一次**（最多一次，2026-12-20 真库 Anglo American 那条：
     * 模型把没有金额的 S1 留空，原解析直接 `score-missing`）。只发问题本身 + 指出缺哪几项；
     * 仍缺才落 `score-missing:<缺项>`，不把缺失默认成 0。
     */
    const missingBefore = missingWeightedScoreItems(scoringAnswer)
    if (missingBefore.length > 0 && scoringAnswer.trim().length > 0) {
      const retryQuestion = weightedScoreRetryQuestion(scoringContext, missingBefore)
      console.log(JSON.stringify({
        marker: 'MI_NEWS_SCORE_INCOMPLETE', runId: input.runId, missing: missingBefore, retry: true
      }))
      calls += 1
      const retry = await input.invokeText({
        taskId: `${input.runId}:q1:r`,
        messages: [userMessage(retryQuestion)],
        ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
        ...(input.signal === undefined ? {} : { abortSignal: input.signal })
      })
      if (!retry.ok) throw Object.assign(new Error(retry.errorCode), { detailCode: retry.detailCode, calls })
      scoringAnswer = retry.text
    }
    const missingAfter = missingWeightedScoreItems(scoringAnswer)
    const magnitude = magnitudeOfWeightedScoreAnswer(scoringAnswer)
    // 关注相关度（r57 P1-3）：只在画像启用时解析；0–10 整数闭集，缺/越界 = 未判（不补 0）。
    const interestRelevance = interestTopics.length === 0
      ? undefined
      : interestRelevanceOfWeightedScoreAnswer(scoringAnswer)
    const score = magnitude?.score
    if (missingAfter.length > 0) {
      return {
        ok: false,
        errorCode: 'news-score-below-threshold',
        detailCode: `score-missing:${missingAfter.join(',')}`,
        calls
      }
    }
    // 13 类事件类（S4）：第一问顺手判的 `eventKind=` 一行，不另开调用、也不进分数。
    // 缺/越界 = 这次没有类（不猜、不拿 other 顶），回写 NULL 让下游「没有 event_kind 就不进候选」。
    const scoredEventKind = eventKindOfWeightedScoreAnswer(scoringAnswer).eventKind
    if (itemId !== undefined && itemId.trim().length > 0 && input.recordNewsEventKind !== undefined) {
      try {
        input.recordNewsEventKind(itemId, scoredEventKind)
      } catch (error) {
        console.log(JSON.stringify({
          marker: 'MI_NEWS_EVENT_KIND_WRITE_FAILED',
          runId: input.runId,
          itemId,
          message: error instanceof Error ? error.message : String(error)
        }))
      }
    }
    if (score === undefined || !meetsEnterListScore(score)) {
      return {
        ok: false,
        errorCode: 'news-score-below-threshold',
        detailCode: score === undefined ? `score-missing:${missingAfter.join(',') || 'unknown'}` : `score=${score}`,
        calls
      }
    }
    const factsAnswer = await ask(questions.facts, calls); calls += 1
    /**
     * 硬时效线（用户 2026-12-14 定）：**第 1 问回来就判**——超时效当场停，后面的问一次都不花。
     * 判据在 `newsEventStaleness`（72 小时；policy/enforcement/corporate 7 天），这里只做决定。
     */
    const staleness = decideNewsEventStaleness({
      answerText: factsAnswer,
      ...(input.publishedAt === undefined || !Number.isFinite(Date.parse(input.publishedAt)) ? {} : { publishedAtMs: Date.parse(input.publishedAt) }),
      nowMs: Date.parse(input.snapshot.asOf),
      // 本次第一问判出的类优先（不再问一次模型）；没答出类才退回调用方给的已有类。
      ...(scoredEventKind !== undefined
        ? { eventKind: scoredEventKind }
        : input.eventKind === undefined ? {} : { eventKind: input.eventKind })
    })
    if (staleness.state === 'stale') {
      const sentence = newsEventStaleSentenceOf(staleness)
      // 一条日志说清「为什么这一单没写」：依据是事件时间还是发布时刻、距今几天、用的是哪一档窗口。
      console.log(JSON.stringify({
        marker: 'MI_NEWS_EVENT_STALE', runId: input.runId, itemId: input.snapshot.trigger?.itemId ?? null,
        basis: staleness.basis, days: staleness.days, maxAgeHours: Math.round(staleness.maxAgeMs / 3_600_000),
        eventText: staleness.eventText ?? null, calls, sentence
      }))
      return { ok: false, errorCode: 'event-stale', detailCode: sentence, calls }
    }
    if (staleness.state === 'unknown') {
      // 事件时间完全未知：**不阻断**（不当新事件放行、也不当旧事件拦），只记一笔，便于日后回看。
      console.log(JSON.stringify({
        marker: 'MI_NEWS_EVENT_TIME_UNKNOWN', runId: input.runId,
        itemId: input.snapshot.trigger?.itemId ?? null, maxAgeHours: Math.round(staleness.maxAgeMs / 3_600_000), calls
      }))
    }
    // 影响先问、读数后给：它还没看到读数，就不可能去评价读数（真机那条的根因）。
    const marketAnswer = await ask(questions.market, calls); calls += 1
    const readingsAnswer = await ask(questions.readings, calls, readingsBlock); calls += 1
    const invalidationAnswer = await ask(questions.invalidation, calls); calls += 1
    // 受众那一问：语言裁剪由调用方决定；这里始终问（开放回答，12 字上限在解析里处理）。
    let audienceAnswer = await ask(questions.audience, calls); calls += 1
    // 三小项（用户 2026-12-14）：一次问、按 `|` 切三段；缺哪项只缺哪项。
    let audienceGroups = parseNewsAudienceGroups(audienceAnswer)
    // 追问只针对「谁最关心」那一项（另两项是句子，不按人群名判）；追问后的答案无条件采用。
    if (audienceGroups.cared === undefined || audienceNeedsFollowUp(audienceGroups.cared)) {
      const followUp = await ask(newsAudienceFollowUpQuestion, calls); calls += 1
      const replaced = parseNewsAudienceGroups(followUp)
      audienceGroups = Object.freeze({
        ...audienceGroups,
        ...(replaced.cared === undefined ? {} : { cared: replaced.cared })
      })
    }
    // 第 7 问（用户 2026-12-13）：经济影响——涉及多少钱 / 影响谁的账本 / 持续多久，一句话。
    // 这一问失败或没答都只让这一块缺席，不影响出稿（内容不判失败）。
    const economicImpactAnswer = await ask(questions.economicImpact, calls); calls += 1
    // 第 7 问（Chief 2026-12-12）：要不要转深评。答不成是/否就缺席，不编、不默认否。
    // 硬门槛（Chief 2026-12-13）：量级不到系统性档的**不问**，直接记「否」——用申猴第一问自己的分数。
    const deepReviewAsked = meetsDeepReviewScore(score)
    const deepReviewAnswer = deepReviewAsked ? await ask(questions.deepReview, calls) : ''
    if (deepReviewAsked) calls += 1
    // 判断段引用了短周期动量只**记内部事件**，不拦稿、不改写（团队原则：内容不判失败）。
    if (!priceIsTheNews && /(?:8 ?小时|3 ?日|24 ?小时)/u.test(`${marketAnswer}${invalidationAnswer}`)) {
      console.log(JSON.stringify({ marker: 'MI_NEWS_JUDGEMENT_MOMENTUM_CITED', runId: input.runId }))
    }

    // **唯一的失败条件**：四问都没拿到任何文本。有字就组稿——内容从不判失败
    // （`ai-output-no-gating`），JSON 那一套在这里根本没有解析步骤。
    const allText = [factsAnswer, readingsAnswer, invalidationAnswer, audienceAnswer]
      .map(answer => answer.replace(/```[a-zA-Z]*/gu, '').trim())
    if (allText.every(text => text.length === 0)) {
      return { ok: false, errorCode: 'news-no-output', calls }
    }
    const parsed = parseReadingAnswers(readingsAnswer, options)
    const invalidation = parseInvalidationAnswer(invalidationAnswer)
    // 事实那一问只取第一句人话：围栏、多余空行都不算错（格式从不判失败）。
    const factsText = factsAnswer
      .replace(/```[a-zA-Z]*/gu, ' ')
      .split('\n').map(line => line.trim()).filter(line => line.length > 0)[0] ?? ''
    // 「谁最关心」这一项同时仍是评分库里 `audience_tag` 的来源（同一个值，不两处各算一遍）。
    const audienceText = audienceGroups.cared
    const economicImpactText = firstSentenceOf(economicImpactAnswer)
    const deepReview = deepReviewAsked ? parseDeepReviewAnswer(deepReviewAnswer) : ({ transfer: false } as const)

    // 方向：沿用评分给出的极性（触发事实的 value 开头），拿不到就退 range——不编方向。
    const polarity = /^(bullish|bearish|neutral|mixed)\b/u.exec(String(triggerFact?.value ?? ''))?.[1]
    const direction: AnalysisConclusionDirection = polarity === 'bullish' || polarity === 'bearish' || polarity === 'mixed'
      ? polarity : 'range'
    const strengthValue = Number(/strength\s+(\d)\/5/u.exec(String(triggerFact?.value ?? ''))?.[1] ?? NaN)

    const readingsText = parsed.judgements.length > 0
      ? parsed.judgements
        .map(judgement => `${judgement.effect === 'contradicts' ? '否证' : '印证'}：${judgement.reason}`)
        .join('；')
      // 编号一条都对不上（`都不沾`、或没用编号答）：**用它自己的原话**当第二段。
      // 这不是放行「格式不对」，而是第二段本来就有内容可发——空串才是没内容（2026-12-11）。
      : newsReadingsProseOf(readingsAnswer)
    const paragraphs = {
      summary: factsText,
      change: readingsText,
      causalChain: invalidation.length > 0 ? `${directionText(direction)}；${invalidation}` : directionText(direction)
    }
    // 三段都非空才发得出去（渲染侧会静默丢掉空段，等于少一段）。哪一段真的没内容，
    // 就在这里具名退出——绝不落到 `analysis-storage-failed`（那是「写库失败」，会把人引向数据库）。
    const missingSection = (['summary', 'change'] as const)
      .find(section => paragraphs[section].trim().length === 0)
    if (missingSection !== undefined) {
      return { ok: false, errorCode: 'news-no-output', detailCode: `news-no-output:${missingSection}`, calls }
    }
    /**
     * 突发交接（A6–A9）：只对候选（`event_kind` 落在候选集）跑一次题面，整条最多 +1 次调用；
     * 解析不出形状就这次不写（不猜、不写 not-handoff）；非候选不调用模型，由写侧记 not-breaking。
     * 交接失败只留一行诊断——判读已经成功，不因内部线索失败改判。
     */
    let handoffConfirmation: NewsInterpretationBody['confirmation']
    if (input.recordNewsHandoff !== undefined && itemId !== undefined && itemId.trim().length > 0 && scoredEventKind !== undefined) {
      try {
        const handoffBase = {
          itemId,
          eventKind: scoredEventKind,
          title,
          ...(score === undefined ? {} : { score }),
          ...(magnitude?.sensitivity === undefined ? {} : { sensitivity: magnitude.sensitivity }),
          ...(factsText.length === 0 ? {} : { interpretationSummary: factsText }),
          ...(input.publishedAt === undefined ? {} : { publishedAt: input.publishedAt }),
          dataCutoff: input.snapshot.asOf,
          ...(typeof triggerFact?.sourceId === 'string' ? { sourceId: triggerFact.sourceId } : {}),
          ...(input.sourceLabel === undefined ? {} : { sourceName: input.sourceLabel }),
          ...(input.sourceUrl === undefined ? {} : { sourceUrl: input.sourceUrl })
        }
        if (isNewsHandoffCandidate(scoredEventKind)) {
          const pool = MONKEY_HANDOFF_INSTRUMENT_POOL.map(entry => entry.symbol)
          // 跨源同题（2026-12-24 晚定）：按新闻时刻附近取丑牛 eligible 候选；拿不到/空 → 空候选，不挡判读。
          const releaseCandidates = await relatedReleaseCandidatesOf({
            ...(input.queryMacroReleases === undefined ? {} : { lookup: input.queryMacroReleases }),
            ...(input.publishedAt === undefined ? {} : { publishedAt: input.publishedAt }),
            asOf: input.snapshot.asOf,
            locale: input.language === 'zh-CN' ? 'zh' : 'en'
          })
          const handoffAnswerText = await ask(newsHandoffQuestion({
            title,
            itemId,
            ...(input.publishedAt === undefined ? {} : { publishedAt: input.publishedAt }),
            ...(input.articleText === undefined ? {} : { articleText: input.articleText }),
            ...(input.factSummary === undefined ? {} : { factSummary: input.factSummary }),
            pool,
            releaseCandidates
          }), calls); calls += 1
          const handoffAnswer = parseNewsHandoffAnswer(
            handoffAnswerText,
            pool,
            releaseCandidates.map(candidate => candidate.releaseKey)
          )
          if (handoffAnswer !== undefined) {
            handoffConfirmation = handoffAnswer.confirmation
            await input.recordNewsHandoff({ ...handoffBase, answer: handoffAnswer })
          }
        } else {
          await input.recordNewsHandoff(handoffBase)
        }
      } catch (error) {
        console.log(JSON.stringify({
          marker: 'MI_NEWS_HANDOFF_FAILED',
          runId: input.runId,
          itemId,
          message: error instanceof Error ? error.message : String(error)
        }))
      }
    }
    // 完整五段文案：模板负责身份行、来源、链接与顺序（推送与卡片读同一份）。
    const rendered = assembleNewsInterpretation({
      ...(input.eventTimeText === undefined ? {} : { whenText: input.eventTimeText }),
      ...(input.sourceLabel === undefined ? {} : { sourceLabel: input.sourceLabel }),
      ...(input.title === undefined ? {} : { title: input.title }),
      directionText: directionText(direction),
      ...(Number.isInteger(strengthValue) && strengthValue >= 1 && strengthValue <= 5 ? { strength: strengthValue } : {}),
      facts: factsText,
      marketText: firstSentenceOf(marketAnswer),
      judgements: parsed.judgements,
      invalidation,
      ...(input.sourceUrl === undefined ? {} : { sourceUrl: input.sourceUrl }),
      language: input.language
    })
    const body: NewsInterpretationBody = {
      analysisKind: 'news',
      schemaVersion: 1,
      what: {
        evidenceRefId: trigger?.evidenceRefId ?? '',
        // 恒为空串（2026-12-12 用户拍定）：模型只答一句事实，主体在那句里、也在标题里；
        // 不为「谁」再加一问多花一次调用。详情页那块按 `action` 画，不看 actor。
        actor: '',
        action: factsText,
        // 「影响哪个市场」段由推送/卡片从 `what.whyRelated` 取——原来这里是空串，那一段就丢了。
        whyRelated: firstSentenceOf(marketAnswer),
        stance: direction === 'bullish' ? 'bullish' : direction === 'bearish' ? 'bearish' : 'neutral'
      },
      reading: {
        checks: parsed.judgements.map(judgement => ({
          evidenceRefId: judgement.evidenceRefId,
          effect: judgement.effect === 'contradicts' ? 'contradicts' : 'supports',
          statement: judgement.reason
        })),
        contradiction: parsed.judgements.some(judgement => judgement.effect === 'contradicts'),
        verdict: 'supports'
      },
      outlook: {
        direction,
        // 「传导」只放第 3 问那一句（影响哪个资产、走什么传导、多快）。早先这里放的是
        // 「方向；失效条件」，作废句和方向都挤在这一格，详情页拆不出「作废条件」一块（2026-12-12）。
        mechanism: firstSentenceOf(marketAnswer),
        watchFor: [],
        ...(invalidation.length === 0 ? {} : { invalidationText: invalidation }),
        ...(economicImpactText.length === 0 ? {} : { economicImpactText }),
        invalidation: { refKind: 'instant', at: input.snapshot.asOf }
      },
      // 恒为 []：缺口计算**尚未实现**（2026-12-12 用户拍定先不画这一块）。
      // 「空」表示没算，不是「确实没有缺口」；算出「缺哪个域/哪条读数」之后再填。
      gaps: [],
      ...(deepReview === undefined ? {} : { deepReview }),
      ...(newsAudienceGroupsEmpty(audienceGroups) ? {} : { audience: audienceGroups }),
      ...(handoffConfirmation === undefined ? {} : { confirmation: handoffConfirmation }),
      magnitude: magnitude === undefined
        ? magnitude
        : {
            ...magnitude,
            ...(scoredEventKind === undefined ? {} : { eventKind: scoredEventKind }),
            ...(interestRelevance === undefined ? {} : { interestRelevance })
          }
    }
    return {
      ok: true, paragraphs, body, calls,
      ignoredLetters: parsed.ignoredLetters,
      ...(audienceText === undefined ? {} : { audienceText })
    }
  } catch (error) {
    const detail = (error as { detailCode?: string }).detailCode
    return {
      ok: false, calls,
      errorCode: error instanceof Error ? error.message : 'news-rounds-failed',
      ...(detail === undefined ? {} : { detailCode: detail })
    }
  }
}


function directionText(direction: AnalysisConclusionDirection): string {
  return { bullish: '偏多', bearish: '偏空', range: '看不出方向', undecided: '看不出方向', mixed: '方向混合' }[direction] ?? '看不出方向'
}

/** 受众文本落库前的唯一形状判据（12 字、去引号、空则不落）。 */
export function newsAudienceForRecord(answer: string): string | undefined {
  return newsAudienceTextOf(answer)
}
