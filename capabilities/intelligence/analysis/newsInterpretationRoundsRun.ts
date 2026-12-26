import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'
import type { AnalysisConclusionDirection, EvidenceSnapshot, NewsInterpretationBody } from '@capabilities/briefing/browser'
import { emptyAnalysisModelVocabulary, type MarketAnalysisReadableNames } from '@capabilities/shared-contracts'
import { eventKindOf, type NewsSentimentEventKind } from '../schema/newsSentiment'
import { meetsEnterListScore } from '../news-sentiment/newsSentimentMagnitude'
import { newsTitleOf } from './newsConclusionCopy'
import { selectNewsPromptFacts, selectNewsRelevantReadings } from './newsPromptSlice'
import {
  isNewsHandoffCandidate,
  parseNewsHandoffObject,
  type NewsHandoffReleaseCandidate
} from './newsHandoffQuestion'
import type { NewsHandoffWriteInput } from './monkeyHandoffWrite'
import { MONKEY_HANDOFF_INSTRUMENT_POOL } from '../contracts/monkeyHandoff'
import { isNewsInterestProfileActive, readInterestProfileForPipeline, type NewsInterestProfile } from '../store/newsInterestProfileStore'
import { newsHistoryBackgroundBlock, type NewsHistoryLookup } from './newsHistoryBm25'
import {
  newsNoBaselineNoticeOf, newsReadingBaselineLineOf, newsReadingBaselinesHaveComparison, newsReadingBaselinesOf,
  type NewsReadingHistoryLookup
} from './newsReadingBaseline'
import { decideNewsEventStaleness, newsEventStaleSentenceOf } from './newsEventStaleness'
import { readingValueText } from './newsReadingValueText'
import {
  newsReadingOptions, newsSingleShotMessages, type NewsReadingOption
} from './newsInterpretationRounds'
import { newsSingleShotRepairMessage } from './newsSingleShotSchema'
import { newsAnalysisPackOf, newsAnalysisPackToPromptInput } from './newsAnalysisPack'
import {
  parseSingleShotJson, readSingleShotReadings, readSingleShotScore, trimmedSingleShotText
} from './newsSingleShotOutput'
import { mapSingleShotOutput, type SingleShotMapped } from './newsSingleShotMap'

/**
 * 申猴新闻判读主链**单次结构化输出**执行器（#84，2026-12-26）。
 *
 * 一次 `invokeText` 返回一个 JSON 对象；仅结构性缺陷最多 1 次形状修复（总 2 次）。
 * 顺序：score 形状 → eventKind 回写 → 进列表门槛 → event-stale 判定（用当前可得 facts 字符串）→
 * facts 必需/形状与修复 → readings 必需/修复 → 映射 → 交接写侧。
 * 只查结构与出处；不做内容/措辞/字数门禁；失败不发布、不落半成品、不回退旧多问链。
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
    /** 「谁最关心」那一项（同时是评分库 audience_tag 的来源）。 */
    audienceText?: string
    /** 回答里出现、但被丢弃的读数编号（只记录，不影响出稿）。 */
    ignoredLetters: readonly string[]
    /** 实际 invokeText 调用次数（正常 1、一次形状修复后成功 2）。 */
    calls: number
    modelId?: string
  }>
  | Readonly<{ ok: false; errorCode: string; detailCode?: string; calls: number }>

/** 丑牛公开读口的结构形状（intelligence 不 import event-watch 内部类型）。 */
export type NewsMacroReleaseLookup = (input: Readonly<{
  from: string
  to: string
  asOf: string
  locale?: 'zh' | 'en'
}>) => Promise<unknown>

const RELATED_RELEASE_WINDOW_MS = 24 * 60 * 60 * 1000
const RELATED_RELEASE_MAX_CANDIDATES = 12

/** 取新闻时刻附近的丑牛宏观发布候选：只留 eligible，优先有精确 scheduledAt，最多 12 条；拿不到/抛错 → []。 */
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
        ? row.scheduledAt : undefined
      const scheduledDate = typeof row.scheduledDate === 'string' ? row.scheduledDate : undefined
      const anchorMs = scheduledAt !== undefined ? Date.parse(scheduledAt)
        : (scheduledDate === undefined ? Number.NaN : Date.parse(scheduledDate))
      ranked.push({
        candidate: {
          releaseKey: row.releaseKey.trim(), title: row.title,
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

type AttemptResult =
  | Readonly<{ kind: 'ok'; mapped: SingleShotMapped; score: number; magnitudeSensitivity?: 'high' | 'medium' | 'low'; eventKind?: NewsSentimentEventKind; value: Readonly<Record<string, unknown>> }>
  | Readonly<{ kind: 'defect'; defects: readonly string[] }>
  | Readonly<{ kind: 'fail'; errorCode: string; detailCode?: string }>

export async function runNewsInterpretationRounds(input: Readonly<{
  runId: string
  snapshot: EvidenceSnapshot
  invokeText: NewsRoundInvokeText
  language: 'zh-CN' | 'en-US'
  title?: string
  newsUrl?: string
  eventTimeText?: string
  sourceLabel?: string
  sourceUrl?: string
  factSummary?: Readonly<{ facts: string; quotes: readonly string[] }>
  readingHistory?: NewsReadingHistoryLookup
  eventKind?: string
  recordNewsEventKind?: (itemId: string, eventKind: NewsSentimentEventKind | undefined) => void
  recordNewsHandoff?: (input: NewsHandoffWriteInput) => Promise<void> | void
  publishedAt?: string
  queryMacroReleases?: NewsMacroReleaseLookup
  articleText?: string
  timeoutMs?: number
  signal?: AbortSignal
  vocabulary?: MarketAnalysisReadableNames
  readInterestProfile?: () => NewsInterestProfile
  newsHistoryLookup?: NewsHistoryLookup
}>): Promise<NewsRoundOutcome> {
  const vocabulary = input.vocabulary ?? emptyAnalysisModelVocabulary
  const facts = (input.snapshot.facts ?? []).filter(fact => fact.evidenceRefId)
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
  const baselines = newsReadingBaselinesOf(marketFacts, input.snapshot.facts ?? [], input.readingHistory)
  const options: readonly NewsReadingOption[] = newsReadingOptions(baselines.map(baseline => ({
    evidenceRefId: baseline.fact.evidenceRefId!,
    label: newsReadingBaselineLineOf(
      baseline, input.language,
      (value, unit) => readingValueText(baseline.fact, value, unit, input.language, vocabulary),
      vocabulary
    )
  })))
  const title = [triggerFact?.subjectLabel, newsTitleOf(input.snapshot), triggerFact?.subject]
    .map(value => (typeof value === 'string' ? value.trim() : ''))
    .find(value => value.length > 0) ?? ''
  const itemId = input.snapshot.trigger?.itemId
  if (title.length === 0 && (itemId === undefined || itemId.trim().length === 0)) {
    console.log(JSON.stringify({ marker: 'MI_NEWS_INPUT_MISSING', runId: input.runId }))
    return { ok: false, errorCode: 'news-input-missing', detailCode: 'missing-title-and-item-id', calls: 0 }
  }
  const bodyMissing = String((input.snapshot.facts ?? []).find(fact => fact.factId === input.snapshot.trigger?.factId)?.value ?? '')
    .split('｜').slice(2).join('｜').trim().length === 0
  if (bodyMissing) {
    console.log(JSON.stringify({
      marker: 'MI_NEWS_ARTICLE_MISSING', itemId: itemId ?? null,
      reason: 'trigger-excerpt-empty', plan: ['web_fetch', 'web_search<=1', 'title-only'],
      ...(input.newsUrl === undefined ? {} : { url: input.newsUrl })
    }))
  }
  const interestProfile = readInterestProfileForPipeline(input.readInterestProfile, 'interpretation-rounds')
  const interestTopics = isNewsInterestProfileActive(interestProfile) ? interestProfile.topics : []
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
      historyHits = []
    }
  }
  const historyBackground = newsHistoryBackgroundBlock(historyHits)
  const readingsBlock = options.length === 0
    ? '这次没有可用读数：本次快照里没有与这条新闻直接相关的盘面读数（不是你没看到，是确实没有）。不要为了凑数引用无关读数，直接在 readings 里写 [] 并用 readingsNote 说「都不沾」。'
    : [
        '本次可用的盘面读数如下（一行一条，「指标 = 现值（时点）｜上一期 值（时点，间隔）｜变动 差值」；只用这些，别的数不要写，回答里不要复述清单）：',
        ...options.map(option => `${option.letter}. ${option.label}`),
        ...(newsReadingBaselinesHaveComparison(baselines) ? [] : [newsNoBaselineNoticeOf(input.language)])
      ].join('\n')

  // 交接候选数据在调用前一律加载（读失败→空候选，不挡判读）。
  const pool = MONKEY_HANDOFF_INSTRUMENT_POOL.map(entry => entry.symbol)
  const releaseCandidates = await relatedReleaseCandidatesOf({
    ...(input.queryMacroReleases === undefined ? {} : { lookup: input.queryMacroReleases }),
    ...(input.publishedAt === undefined ? {} : { publishedAt: input.publishedAt }),
    asOf: input.snapshot.asOf,
    locale: input.language === 'zh-CN' ? 'zh' : 'en'
  })
  const promptInput = {
    language: input.language,
    title,
    ...(itemId === undefined || itemId.trim() === '' ? {} : { itemId }),
    ...(input.publishedAt === undefined ? {} : { publishedAt: input.publishedAt }),
    ...(triggerFact?.value === undefined ? {} : { triggerFactValue: String(triggerFact.value) }),
    ...(input.articleText === undefined ? {} : { articleText: input.articleText }),
    ...(input.factSummary === undefined ? {} : { factSummary: input.factSummary }),
    ...(input.eventTimeText === undefined ? {} : { eventTimeText: input.eventTimeText }),
    ...(historyBackground === undefined ? {} : { historyBackground }),
    ...(bodyMissing ? { bodyMissing: true } : {}),
    ...(input.newsUrl === undefined ? {} : { newsUrl: input.newsUrl }),
    readingsBlock,
    ...(interestTopics.length === 0 ? {} : { interestTopics }),
    ...(input.eventKind === undefined ? {} : { existingEventKind: eventKindOf(input.eventKind) }),
    pool,
    releaseCandidates
  }
  const analysisPack = newsAnalysisPackOf({
    runId: input.runId,
    ...(input.sourceUrl === undefined ? {} : { sourceUrl: input.sourceUrl }),
    ...(input.sourceLabel === undefined ? {} : { sourceLabel: input.sourceLabel }),
    ...promptInput
  })
  const baseMessages: readonly StructuredModelMessage[] = newsSingleShotMessages(newsAnalysisPackToPromptInput(analysisPack))

  const polarity = /^(bullish|bearish|neutral|mixed)\b/u.exec(String(triggerFact?.value ?? ''))?.[1]
  const direction: AnalysisConclusionDirection = polarity === 'bullish' || polarity === 'bearish' || polarity === 'mixed'
    ? polarity : 'range'
  const publishedAtMs = input.publishedAt === undefined || !Number.isFinite(Date.parse(input.publishedAt))
    ? undefined : Date.parse(input.publishedAt)
  const nowMs = Date.parse(input.snapshot.asOf)
  const eventKindFallback = input.eventKind === undefined ? undefined : eventKindOf(input.eventKind)
  let calls = 0
  let unknownLogged = false

  const evaluate = (rawText: string, canRepair: boolean): AttemptResult => {
    const parsed = parseSingleShotJson(rawText)
    if (!parsed.ok) {
      return canRepair
        ? { kind: 'defect', defects: [`json:${parsed.reason}`] }
        : { kind: 'fail', errorCode: 'news-output-shape-invalid', detailCode: `news-shape:${parsed.reason}` }
    }
    const value = parsed.value
    const scoreRead = readSingleShotScore(value)
    if (scoreRead.state === 'defect') {
      if (canRepair) return { kind: 'defect', defects: scoreRead.defects }
      return scoreRead.container
        ? { kind: 'fail', errorCode: 'news-output-shape-invalid', detailCode: 'news-shape:score-not-object' }
        : { kind: 'fail', errorCode: 'news-score-below-threshold', detailCode: `score-missing:${scoreRead.missingItems.join(',')}` }
    }
    const scoredEventKind = scoreRead.eventKind
    if (itemId !== undefined && itemId.trim().length > 0 && input.recordNewsEventKind !== undefined) {
      try {
        input.recordNewsEventKind(itemId, scoredEventKind)
      } catch (error) {
        console.log(JSON.stringify({
          marker: 'MI_NEWS_EVENT_KIND_WRITE_FAILED', runId: input.runId, itemId,
          message: error instanceof Error ? error.message : String(error)
        }))
      }
    }
    if (!meetsEnterListScore(scoreRead.score)) {
      return { kind: 'fail', errorCode: 'news-score-below-threshold', detailCode: `score=${scoreRead.score}` }
    }
    // 过期判定在 facts 形状修复之前：先用当前可得 facts 字符串（缺失/非字符串按空串）+ 发布时刻判。
    const rawFactsText = typeof value.facts === 'string' ? value.facts : ''
    const staleness = decideNewsEventStaleness({
      answerText: rawFactsText,
      ...(publishedAtMs === undefined ? {} : { publishedAtMs }),
      nowMs,
      ...(scoredEventKind !== undefined ? { eventKind: scoredEventKind } : eventKindFallback === undefined ? {} : { eventKind: eventKindFallback })
    })
    if (staleness.state === 'stale') {
      const sentence = newsEventStaleSentenceOf(staleness)
      console.log(JSON.stringify({
        marker: 'MI_NEWS_EVENT_STALE', runId: input.runId, itemId: input.snapshot.trigger?.itemId ?? null,
        basis: staleness.basis, days: staleness.days, maxAgeHours: Math.round(staleness.maxAgeMs / 3_600_000),
        eventText: staleness.eventText ?? null, calls, sentence
      }))
      return { kind: 'fail', errorCode: 'event-stale', detailCode: sentence }
    }
    if (staleness.state === 'unknown' && !unknownLogged) {
      unknownLogged = true
      console.log(JSON.stringify({
        marker: 'MI_NEWS_EVENT_TIME_UNKNOWN', runId: input.runId,
        itemId: input.snapshot.trigger?.itemId ?? null, maxAgeHours: Math.round(staleness.maxAgeMs / 3_600_000), calls
      }))
    }
    const factsText = rawFactsText.trim()
    const factsDefect = factsText === ''
    const readingsRead = readSingleShotReadings(value, options)
    if (factsDefect || readingsRead.state === 'defect') {
      if (canRepair) {
        return {
          kind: 'defect',
          defects: [
            ...(factsDefect ? ['facts'] : []),
            ...(readingsRead.state === 'defect' ? readingsRead.defects : [])
          ]
        }
      }
      if (factsDefect) return { kind: 'fail', errorCode: 'news-no-output', detailCode: 'news-no-output:summary' }
      if (readingsRead.state === 'defect') {
        return readingsRead.container
          ? { kind: 'fail', errorCode: 'news-output-shape-invalid', detailCode: 'news-shape:readings-not-array' }
          : { kind: 'fail', errorCode: 'news-no-output', detailCode: 'news-no-output:change' }
      }
    }
    const mapped = mapSingleShotOutput({
      value,
      factsText,
      readings: readingsRead,
      magnitude: scoreRead.magnitude,
      score: scoreRead.score,
      direction,
      evidenceRefId: trigger?.evidenceRefId ?? '',
      asOf: input.snapshot.asOf,
      ...(scoredEventKind === undefined ? {} : { eventKind: scoredEventKind }),
      ...(scoreRead.interestRelevance === undefined ? {} : { interestRelevance: scoreRead.interestRelevance }),
      interestTopicsActive: interestTopics.length > 0
    })
    return {
      kind: 'ok', mapped, score: scoreRead.score,
      ...(scoreRead.magnitude.sensitivity === undefined ? {} : { magnitudeSensitivity: scoreRead.magnitude.sensitivity }),
      ...(scoredEventKind === undefined ? {} : { eventKind: scoredEventKind }),
      value
    }
  }

  const callModel = async (taskId: string, messages: readonly StructuredModelMessage[]): Promise<string> => {
    calls += 1
    const answer = await input.invokeText({
      taskId, messages,
      ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
      ...(input.signal === undefined ? {} : { abortSignal: input.signal })
    })
    if (!answer.ok) throw Object.assign(new Error(answer.errorCode), { detailCode: answer.detailCode })
    return answer.text
  }

  try {
    let rawText = await callModel(`${input.runId}:q1`, baseMessages)
    let result = evaluate(rawText, true)
    if (result.kind === 'defect') {
      console.log(JSON.stringify({ marker: 'MI_NEWS_SINGLE_SHOT_REPAIR', runId: input.runId, defects: result.defects, calls }))
      rawText = await callModel(`${input.runId}:q1:repair`, [
        ...baseMessages,
        { role: 'user', content: newsSingleShotRepairMessage(result.defects, rawText) }
      ])
      result = evaluate(rawText, false)
    }
    if (result.kind === 'defect') {
      return { ok: false, errorCode: 'news-output-shape-invalid', detailCode: 'news-shape:defect-unresolved', calls }
    }
    if (result.kind === 'fail') {
      return { ok: false, errorCode: result.errorCode, ...(result.detailCode === undefined ? {} : { detailCode: result.detailCode }), calls }
    }
    // 判断段引用了短周期动量只记内部事件，不拦稿、不改写（内容不判失败）。
    const market = trimmedSingleShotText(result.value.market)
    const invalidation = trimmedSingleShotText(result.value.invalidation)
    if (!priceIsTheNews && /(?:8 ?小时|3 ?日|24 ?小时)/u.test(`${market}${invalidation}`)) {
      console.log(JSON.stringify({ marker: 'MI_NEWS_JUDGEMENT_MOMENTUM_CITED', runId: input.runId }))
    }
    let confirmation: NewsInterpretationBody['confirmation']
    if (input.recordNewsHandoff !== undefined && itemId !== undefined && itemId.trim().length > 0 && result.eventKind !== undefined) {
      try {
        const leadReason = result.mapped.body.what?.whyRelated?.trim()
        const handoffBase = {
          itemId, eventKind: result.eventKind, title, score: result.score,
          ...(result.magnitudeSensitivity === undefined ? {} : { sensitivity: result.magnitudeSensitivity }),
          ...(result.mapped.paragraphs.summary.length === 0 ? {} : { interpretationSummary: result.mapped.paragraphs.summary }),
          ...(leadReason === undefined || leadReason.length === 0 ? {} : { leadReason }),
          ...(input.publishedAt === undefined ? {} : { publishedAt: input.publishedAt }),
          dataCutoff: input.snapshot.asOf,
          ...(typeof triggerFact?.sourceId === 'string' ? { sourceId: triggerFact.sourceId } : {}),
          ...(input.sourceLabel === undefined ? {} : { sourceName: input.sourceLabel }),
          ...(input.sourceUrl === undefined ? {} : { sourceUrl: input.sourceUrl })
        }
        if (isNewsHandoffCandidate(result.eventKind)) {
          const answer = parseNewsHandoffObject(
            result.value.handoff, pool, releaseCandidates.map(candidate => candidate.releaseKey)
          )
          if (answer === undefined) {
            console.log(JSON.stringify({
              marker: 'MI_NEWS_HANDOFF_INVALID', runId: input.runId, itemId,
              reason: result.value.handoff === undefined ? 'missing' : 'shape-invalid'
            }))
          } else {
            confirmation = answer.confirmation
            await input.recordNewsHandoff({ ...handoffBase, answer })
          }
        } else {
          await input.recordNewsHandoff(handoffBase)
        }
      } catch (error) {
        console.log(JSON.stringify({
          marker: 'MI_NEWS_HANDOFF_FAILED', runId: input.runId, itemId,
          message: error instanceof Error ? error.message : String(error)
        }))
      }
    }
    const body: NewsInterpretationBody = confirmation === undefined
      ? result.mapped.body
      : { ...result.mapped.body, confirmation }
    return {
      ok: true, paragraphs: result.mapped.paragraphs, body, calls,
      ignoredLetters: result.mapped.ignoredLetters,
      ...(result.mapped.audienceText === undefined ? {} : { audienceText: result.mapped.audienceText })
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
