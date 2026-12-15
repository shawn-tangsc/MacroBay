import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'

import { NEWS_SENTIMENT_PROMPT_VERSION, isNewsSymbol, type NewsSentimentJudgment } from '../schema/newsSentiment'
import { buildNewsSentimentMessages, parseNewsPolarityModelOutput } from './newsSentimentModel'
import { scoreWithFieldQuestions, type FieldAudienceState, type FieldCallResult, type FieldQuestionMessage } from './newsSentimentFieldScoring'

/**
 * 一条新闻 → 一次判定：两条通道共用一个出口。
 *
 * - **四问字段流**（默认，走 `invokeText`）：逐问短答，答案由代码拼成记录；
 * - **整块 JSON**（回退，走 `invoke`）：切换当天必须能退回旧链路，不是要长期维护两套。
 *
 * 抽取理由：`newsSentimentScoringService.ts` 贴着 500 行门禁，而「怎么问模型」与
 * 「什么时候问、写哪个库、推不推」本来就是两件事。
 */

export type NewsSentimentInvoke = StructuredModelInvocationService['invoke']
export type NewsSentimentInvokeText = StructuredModelInvocationService['invokeText']

/** 四问链路的提示词版本（`isCurrent` 只比引擎与模型，升版本不触发重评）。 */
/**
 * 题面版本：**改题面就要 bump**（2026-12-12）。
 *
 * 之前一直是 v1，而 `af24817f2` 改了三个题面却没 bump：于是日志与库里都是
 * `news-field-v1`，分不出某一天的分布是旧标尺还是新标尺跑出来的。以后每次动题面都 bump。
 * （`isCurrent` 不比这个值，所以 bump 不会把历史行变成待判。）
 *
 * v5（2026-12-13）：量级那一问改为**按类锚点 + 真实例子**（先判类、再判量级）；问序与其余各问不变。
 * v6（2026-12-13）：判类那一问补**真库反例**与两条类间边界（价格/流量、ETF 流量/其他流量）。
 * v7（2026-12-13）：标题翻译那一问补**专名口径**（贝莱德 ≠ 黑石、ETF 代码保留英文、不确定留英文）。
 */
export const NEWS_SENTIMENT_FIELD_PROMPT_VERSION = 'news-field-v10'

/** 整块 JSON 那一支的尝试次数（154 §7.1：一次调用 + 一次重试）。 */
const MAX_ATTEMPTS_PER_ITEM = 2

export type NewsSentimentItemJudgeOutcome =
  | Readonly<{
    kind: 'ok'
    judgment: NewsSentimentJudgment
    promptVersion: string
    /** 走了哪条通道；四问链路才带语言快照。 */
    channel: 'field' | 'json'
    scoredLanguage?: 'zh-CN' | 'en-US'
  }>
  | Readonly<{ kind: 'fail'; error: 'invalid' | 'failed' | 'budget' }>

/** 日志里的受众状态：答了就带前 20 字，没答就写状态词，别只落一个 NULL。 */
function audienceLogValue(state: FieldAudienceState, tag: string | undefined): string {
  return state === 'answered' ? `answered:${(tag ?? '').slice(0, 20)}` : state
}

export function createNewsSentimentItemJudge(deps: {
  invoke: NewsSentimentInvoke
  invokeText?: NewsSentimentInvokeText
  /** 评分那一刻的界面语言（通用设置唯一读口）。 */
  language: 'zh-CN' | 'en-US'
  /** 日志里的主机名（失败归因要能看出是哪台模型服务）。 */
  host?: string
  /** 从整轮预算里取一次调用；取不到就是这一轮预算用完。 */
  takeCall: () => boolean
  log: (fields: Readonly<Record<string, unknown>>) => void
}) {
  /**
   * 整块 JSON 的一支（回退）。`'invalid'` 是模型答了但破了契约；`'failed'` 是可以重试一次的
   * 传输类失败。
   */
  const invokeOnce = async (
    target: { itemId: string; sourceId: string; publishedAt: string; title: string },
    body: string,
    providerId: string,
    modelId: string
  ): Promise<NewsSentimentJudgment | 'invalid' | 'failed'> => {
    try {
      const result = await deps.invoke<NewsSentimentJudgment | null>({
        taskId: `market-intelligence.news-sentiment:${target.itemId}`,
        providerId,
        modelId,
        messages: buildNewsSentimentMessages({
          sourceName: target.sourceId,
          publishedAt: target.publishedAt,
          title: target.title,
          body
        }),
        parse: (raw) => {
          const parsed = parseNewsPolarityModelOutput(raw, body)
          return parsed.ok ? parsed.value : null
        },
        timeoutMs: 30_000
      })
      if (!result.ok) return 'failed'
      return result.output ?? 'invalid'
    } catch {
      return 'failed'
    }
  }

  /**
   * 四问链路：一次一条，逐问调 `invokeText`，每次调用都从同一份预算里扣。
   * 方向/强度问不完整条未评分——不写半份记录。
   */
  const judgeWithFieldQuestions = async (
    target: { itemId: string; sourceId: string; publishedAt: string; title: string },
    body: string,
    providerId: string,
    modelId: string
  ): Promise<
    Readonly<{ kind: 'ok'; judgment: NewsSentimentJudgment }> | Readonly<{ kind: 'fail'; error: 'invalid' | 'failed' | 'budget' }>
  > => {
    let budgetHit = false
    let lastFailure: Readonly<{ errorCode: string; httpStatus?: number; bodyPreview?: string }> | undefined
    let lastText: string | undefined
    const call = async (
      field: string,
      messages: readonly FieldQuestionMessage[],
      _maxTokens: number
    ): Promise<FieldCallResult> => {
      if (!deps.takeCall()) {
        budgetHit = true
        return { ok: false, errorCode: 'model-budget-exhausted', durationMs: 0 }
      }
      const startedAt = Date.now()
      const result = await deps.invokeText!({
        taskId: `market-intelligence.news-sentiment:${target.itemId}:${field}`,
        providerId,
        modelId,
        messages: [...messages],
        timeoutMs: 30_000
      })
      const durationMs = Date.now() - startedAt
      if (!result.ok) {
        lastFailure = {
          errorCode: result.errorCode,
          ...(result.httpStatus === undefined ? {} : { httpStatus: result.httpStatus }),
          ...(result.responseBodyPreview === undefined ? {} : { bodyPreview: result.responseBodyPreview })
        }
        return { ok: false, errorCode: result.errorCode, durationMs }
      }
      if (!('text' in result)) {
        lastFailure = { errorCode: 'invalid-json' }
        return { ok: false, errorCode: 'invalid-json', durationMs }
      }
      lastText = result.text
      // 服务端报的真实用量（有就带出去，让日志记 prompt_tokens 而不是估算）。
      return { ok: true, text: result.text, durationMs, ...(result.usage?.promptTokens === undefined ? {} : { promptTokens: result.usage.promptTokens }) }
    }

    const scored = await scoreWithFieldQuestions({
      title: target.title,
      body,
      sourceName: target.sourceId,
      language: deps.language,
      ...(typeof target.publishedAt === 'string' ? { publishedAt: target.publishedAt } : {}),
      call
    })

    if (scored.ok) {
      // 分问的 token 估算与耗时进结构化日志（用户 2026-12-08 的预算口径）。
      deps.log({
        marker: 'mi.news-sentiment.scoring.item',
        itemId: target.itemId,
        channel: 'field',
        language: deps.language,
        providerId,
        modelId,
        host: deps.host,
        calls: scored.calls,
        durations: scored.durations,
        // 真实用量：每问一条（服务端不回的那一问缺席，不用估算冒充）。
        promptTokens: scored.promptTokens,
        estimatedInputTokens: scored.estimatedInputTokens,
        // 主流资产那一问的答案与它对应的强度：收标尺改完之后要看分布
        // （「否 + 4」还剩多少条），两个数必须写进同一条日志，否则没法对账。
        mainstream: scored.mainstream,
        impactGrade: scored.impactGrade,
        // 受众那一问的结局：`answered:<前 20 字>` / `empty` / `failed:<码>`。
        // 2026-12-09 事故：库里 735 条受众全空，日志里连「问没问」都看不出来，所以这个字段必须有。
        audience: audienceLogValue(scored.audienceState, scored.audience),
        audienceFollowUp: scored.audienceFollowUp,
        deepRead: scored.deepRead,
        reasonState: scored.reasonState,
        titleTranslationState: scored.titleTranslationState
      })
      // 受众标签的两个「不完美」各记一条 warn：整句保留（太长切不出短语）、追问了还是废话。
      // 两者都照常落库、不判失败——读者看到的是一句读得通的话，但这两种要去调题面。
      if (scored.audienceKeptWhole !== undefined) {
        deps.log({
          marker: 'mi.news-sentiment.audience.kept-whole',
          itemId: target.itemId,
          channel: 'field',
          label: scored.audienceKeptWhole
        })
      }
      // 事实句里的名字在正文找不到原词：记一条 warn，让「同类错还在不在」能从日志里数出来。
      if (scored.fact !== undefined && scored.fact.namesUnverified.length > 0) {
        deps.log({
          marker: 'mi.news-sentiment.facts.names-unverified',
          itemId: target.itemId,
          channel: 'field',
          label: scored.fact.namesUnverified.join(' / ')
        })
      }
      if (scored.audienceFollowUp === 'still-unclear') {
        deps.log({
          marker: 'mi.news-sentiment.audience.follow-up-unclear',
          itemId: target.itemId,
          channel: 'field',
          label: scored.audience
        })
      }
      if (Object.keys(scored.truncated).length > 0) {
        // 单问超 8k 被按 500 字步长截过正文：留一条 warn，别让「模型没看到全文」变成猜。
        deps.log({
          marker: 'mi.news-sentiment.scoring.truncated',
          itemId: target.itemId,
          channel: 'field',
          truncated: scored.truncated,
          providerId,
          modelId,
          host: deps.host
        })
      }
      const symbols = scored.entities
        .filter((entity) => entity.kind === 'asset')
        .map((entity) => entity.name.toUpperCase())
        .filter((name) => isNewsSymbol(name))
      return {
        kind: 'ok',
        judgment: {
          polarity: scored.polarity,
          ...(scored.impactGrade === undefined ? {} : { impactGrade: scored.impactGrade }),
          // 置信不问：缺席，不填 50/0。
          symbols: [...new Set(symbols)] as NewsSentimentJudgment['symbols'],
          // 闭集的事件类就是这次判定「因为什么」，不再另造一个自由文本理由码。
          reasonCode: scored.eventKind,
          ...(scored.titleZh === undefined ? {} : { titleZh: scored.titleZh }),
          // 事实段（抽取）：失败就缺席，不写半截；下游回退读原文。
          factState: scored.factState,
          ...(scored.fact === undefined
            ? {}
            : {
                factText: scored.fact.text,
                factQuotes: scored.fact.quotes.map((quote) => quote.text),
                ...(scored.fact.quotes.some((quote) => !quote.verified)
                  ? { factQuotesUnverified: scored.fact.quotes.filter((quote) => !quote.verified).map((quote) => quote.text) }
                  : {}),
                // 事实句里的名字在正文找不到原词：照样落库，只把这份名单带上（内容判断不许卡输出）。
                ...(scored.fact.namesUnverified.length === 0
                  ? {}
                  : { factNamesUnverified: scored.fact.namesUnverified })
              }),
          // 深读闸（v11）：本地模型的「要不要升级」结论 + 一句理由。
          deepRead: scored.deepRead,
          ...(scored.deepReadReason === undefined ? {} : { deepReadReason: scored.deepReadReason }),
          // 受众标签（开放文本）：模型说什么就是什么，空就不落；原话另存一份（R67 要原文）。
          ...(scored.audience === undefined ? {} : { audienceTag: scored.audience }),
          ...(scored.audienceRaw === undefined ? {} : { audienceRaw: scored.audienceRaw }),
          ...(scored.reason === undefined ? {} : { reasonText: scored.reason }),
          reasonState: scored.reasonState,
          titleTranslationState: scored.titleTranslationState,
          entities: [...scored.entities],
          eventKind: scored.eventKind,
          caveats: []
        }
      }
    }

    // 失败必须留痕：状态码 + 响应体前 200 字 + provider/host，再加模型原话前 500 字。
    deps.log({
      marker: 'mi.news-sentiment.scoring.failed',
      itemId: target.itemId,
      channel: 'field',
      code: scored.code,
      errorCode: lastFailure?.errorCode,
      httpStatus: lastFailure?.httpStatus,
      bodyPreview: lastFailure?.bodyPreview,
      providerId,
      modelId,
      host: deps.host,
      language: deps.language,
      rawPreview: lastText === undefined ? undefined : lastText.slice(0, 500)
    })
    if (budgetHit) return { kind: 'fail', error: 'budget' }
    return { kind: 'fail', error: lastFailure === undefined ? 'invalid' : 'failed' }
  }

  return {
    /** 问一次模型，拿回一条判定（或一个具名失败类别）。 */
    async judge(
      target: { itemId: string; sourceId: string; publishedAt: string; title: string },
      body: string,
      providerId: string,
      modelId: string
    ): Promise<NewsSentimentItemJudgeOutcome> {
      if (deps.invokeText !== undefined) {
        const outcome = await judgeWithFieldQuestions(target, body, providerId, modelId)
        return outcome.kind === 'ok'
          ? {
              kind: 'ok',
              judgment: outcome.judgment,
              promptVersion: NEWS_SENTIMENT_FIELD_PROMPT_VERSION,
              channel: 'field',
              scoredLanguage: deps.language
            }
          : outcome
      }

      let modelJudgment: NewsSentimentJudgment | null = null
      let modelError: 'invalid' | 'failed' | 'budget' = 'failed'
      for (let attempt = 0; attempt < MAX_ATTEMPTS_PER_ITEM; attempt += 1) {
        if (!deps.takeCall()) {
          modelError = 'budget'
          break
        }
        const outcome = await invokeOnce(target, body, providerId, modelId)
        if (typeof outcome === 'object') {
          modelJudgment = outcome
          break
        }
        modelError = outcome
        // 154 §7.1 retries a failed call once. An invalid output is an answer, not a transient
        // fault — it keeps its own caveat instead of buying a second identical prompt.
        if (outcome === 'invalid') break
      }
      if (modelJudgment === null) return { kind: 'fail', error: modelError }
      // 旧结构通道不逐问，也就没有受众那一问：日志里标「没问」，与「答了为空」分开。
      deps.log({
        marker: 'mi.news-sentiment.scoring.item',
        itemId: target.itemId,
        channel: 'json',
        language: deps.language,
        providerId,
        modelId,
        host: deps.host,
        audience: 'not-asked',
        mainstream: 'not-asked'
      })
      return { kind: 'ok', judgment: modelJudgment, promptVersion: NEWS_SENTIMENT_PROMPT_VERSION, channel: 'json' }
    }
  }
}
