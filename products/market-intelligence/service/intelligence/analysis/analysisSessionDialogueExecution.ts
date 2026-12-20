import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

import { MARKET_ANALYSIS_ERROR_CODES } from '@capabilities/briefing/browser'
import type { AnalysisDirectionTerm } from '@capabilities/briefing/browser'
import type { SignalEvidence } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'
import { analysisInvocationPolicy as marketAnalysisInvocationPolicy } from '@platform/ai/analysis-run/run/invocationPolicy'
import { sessionProfileOf, type SessionProfile, type SessionProfileId } from './analysisSessionProfiles'
import { capitalQuietProfile, decideCapitalQuietDay } from '@capabilities/funds-ledger/browser'
import { analysisModelVocabulary, readableFactValueName } from './analysisModelVocabulary'
import { buildAnalysisReferenceMap } from '@platform/ai/analysis-run/prompt/referenceHandles'
import { runSessionOpenDialogue } from './analysisSessionDialogueRun'
import { renderSessionSliceLines, profileSlicesOf } from '@platform/ai/analysis-run/prompt/sessionDialogueSlices'
import { runSelfReview, type SelfReviewRecord } from './analysisSelfReview'
import { fearGreedLegsOf } from '@capabilities/sentiment'
import { manualRatesBriefHeader, manualRatesBriefLines } from '@capabilities/macro-research'
import { triggerBriefLines, triggerBriefOf } from '@platform/ai/analysis-run/prompt/triggerBrief'
import { marketStateRuleNames } from '@capabilities/market-watch/browser'
import { readableAnalysisName } from '@capabilities/briefing/browser'

/**
 * 盘口档把「五问一答」跑起来的那一段（用户 2026-12-06 17:3x / 18:4x）。
 *
 * 从 `analysisOrchestrator` 里抽出来：编排器只该决定「这一档走哪条路」，怎么把每一问的读数切片
 * 渲染成一行人话、每一问怎么落 io、日志记什么，都是这一件事自己的细节。
 *
 * 两件不许在这里悄悄改的事：
 * - 每一问**先落一行 io 再调用**（「有一个录一个」，失败也落）；
 * - 数值出处**按整份冻结快照**核（用户 2026-12-09）：切片只决定给模型看什么，不判它有罪。
 */

type Fact = Readonly<{ metric: string; value: unknown; unit: string | null; observedAt: string | null; asOf?: string; subject?: string; sourceLabel?: string; factId?: string; evidenceRefId?: string | null }>

export type SessionDialogueOutcome =
  | Readonly<{
    kind: 'ok'
    narrative: Readonly<{ previous: string; judgement: string; expectation: string; plan: string; direction?: AnalysisDirectionTerm; confidence?: '高' | '中' | '低' }>
    sessionPlan: Readonly<{ avoid: string; suggested: string }>
    /** 每一问原文（发布解读那档按问题 id 取用）。 */
    answers: Readonly<Partial<Record<string, string>>>
    /** 这一跑缺了哪几问、为什么：结构化缺口要跟着正文一起出去（见 record 的 `dataGaps`）。 */
    gaps: readonly Readonly<{ questionId: string; reason: string }>[]
    /**
     * 「哪几问要、但这次没给到」的读数名（读者可读名）。
     *
     * 2026-12-14 真机（周档 `mi-ar-3dede523`）：正文写「三条腿没有三天读数」，`dataGaps` 是空数组，
     * 界面上「缺口」那栏因此写着「没有缺口」。这一项让结构化缺口点名到读数。
     */
    missingReadings?: readonly string[]
    /**
     * 写这一跑的是哪只 bot（`session-…`）。对话路径以前只回文本，运行行因此永远没有署名，
     * 时间轴上那一行就成了「这次没记录是谁写的」（2026-12-07 真机）。
     */
    authorBotId?: string
    /**
     * 这一跑**实际用了哪一档**（2026-12-07 真机：记录按完整版建，答案 id 对不上，只有 watch 活下来）。
     *
     * 执行层内部会按平静判据换档（`capital` → `capital-quiet`），调用方拿到的必须是换过之后的
     * 那一档；按入参的档位建记录，`conclusion` 在完整版里不存在，整条结论就落成缺口句。
     */
    profileId: SessionProfileId
    /**
     * 每一问引用到的切片证据（2026-12-09）：记录层要把「这一段用的是哪几条证据」原样落库，
     * 同一只数只挂它自己那一条。空数组＝这一问没有挂证据（不代表编造）。
     */
    sectionEvidence?: Readonly<Partial<Record<string, readonly string[]>>>
    /** 自审那一回合的结果（只有寅虎那档跑）；它是事后事实，`unresolved` 也照发。 */
    selfReview?: SelfReviewRecord
  }>
  | Readonly<{
    kind: 'failed'
    questionId: string
    reason: string
    /** 命中的那个值（没核到出处的数字等）：失败码要说清是哪一个。 */
    detailValue?: string
    /** 失败也是这只 bot 写的：失败行必须能署名。 */
    authorBotId?: string
  }>

export type SessionDialogueExecutionInput = Readonly<{
  runId: string
  asOf: string
  facts: readonly Fact[]
  evidenceRefs: readonly unknown[]
  language: 'zh-CN' | 'en-US'
  /** 走哪一档配置：盘口（默认）/ 发布解读 / 市场状态。 */
  profile?: SessionProfile
  /** 这次运行自己的账本证据（阈值与触发值只有这一个出处）；只有 ust-rates 那档需要。 */
  triggerEvidence?: SignalEvidence | null
  /** 这一档是否必须有触发证据：有就必须有，没有就写具名缺口，不让模型猜。 */
  triggerBriefRequired?: boolean
  /** 手动宏观解读：把当前读数与门槛摆给模型看，并标明「未越线、不是触发证据」。 */
  manualRatesBrief?: boolean
  /**
   * 这次运行是怎么被叫醒的：`signal`（规则命中）/ `manual`（读者点）/ `schedule`（盘口到点）。
   *
   * 「刚刚发生了什么」那一段按它分三种写法（用户 2026-12-07）：手动没有触发事件，**不许编一个**；
   * 盘口是到点自动跑，不是「刚刚发生了什么」；只有信号才有读数与阈值。
   */
  triggerKind?: 'signal' | 'manual' | 'schedule'
  /** 盘口那一场（`asia`/`europe`/`us`）：第一段要说是哪一档开盘。 */
  triggerSlotName?: string
  /** 读者时区（IANA）：触发段的观测时刻按它写；不传按 UTC。 */
  timeZone?: () => string
  /** 纯文本调用面：`invoke` 会按 JSON 解析，而 Q1–Q3 是散文（2026-12-06 真机那一档）。 */
  invokeText?: (request: Readonly<{ taskId: string; messages: readonly StructuredModelMessage[]; timeoutMs?: number; abortSignal?: AbortSignal }>) => Promise<
    | Readonly<{ ok: true; text: string; /** 写这一段的是哪只 bot（DSH 的 `session-…`）：运行行据此署名。 */ modelId?: string }>
    | Readonly<{ ok: false; errorCode: string; /** DSH 的真实码，写进 io 的那一栏用它。 */ detailCode?: string }>
  >
  io?: Readonly<{
    begin: (input: Readonly<{ analysisRunId: string; callIndex: number; callKind: 'dialogue'; prompt: readonly StructuredModelMessage[]; modelProviderId: string | null; modelId: string | null; timeoutMs: number }>) => { id: string }
    complete: (input: Readonly<{ id: string; outputStatus: 'answered' | 'transport-error'; output?: string; failureDetailCode?: string; retainBodies?: boolean }>) => void
  }>
  model?: Readonly<{ providerId: string | null; modelId: string | null }> | undefined
  signal: AbortSignal | undefined
  now: () => string
  log?: (line: string) => void
}>

export async function runSessionOpenDialogueForRun(input: SessionDialogueExecutionInput): Promise<SessionDialogueOutcome> {
  const { facts } = input
  const baseProfile = sessionProfileOf(input.profile?.id)
  /**
   * 资金面平静日短版（用户 2026-12-08）：**每天一次分析雷打不动**，平静只决定写多短。
   *
   * 判据在 `analysisCapitalQuietDay` 里算（纯函数、只读本次快照的三个事实）；这里只做一次分派，
   * 两处各判一次就会有一天写短、一天写长的漂移。缺事实＝`undecidable`＝走完整版。
   */
  const profile = baseProfile.id === 'capital' && decideCapitalQuietDay(facts).state === 'quiet'
    ? capitalQuietProfile
    : baseProfile
  const calendarEvent = profile.id === 'calendar-event'
  const triggerEntries = triggerBriefOf({ evidence: input.triggerEvidence ?? null, language: input.language })
  const triggerBrief = triggerEntries === undefined
    ? undefined
    : triggerBriefLines({
      entries: triggerEntries,
      language: input.language,
      // 名字表由产出这些 id 的线提供（`signals/marketStateRuleNames`），这里只查表、不命名。
      // 查不到就不给名字，`triggerBriefLines` 回落成「规则命中」——绝不拿 kebab id 顶上屏。
      ruleName: (ruleId) => {
        const name = marketStateRuleNames[ruleId]
        return name === undefined ? undefined : (input.language === 'zh-CN' ? name.zh : name.en)
      },
      // 观测时刻按读者时区写到分钟：题面里不出现裸 ISO。
      clock: (iso) => {
        const parsed = new Date(iso)
        if (Number.isNaN(parsed.getTime())) return iso.slice(11, 16)
        return new Intl.DateTimeFormat(input.language === 'zh-CN' ? 'zh-CN' : 'en-US', {
          hour: '2-digit', minute: '2-digit', hour12: false, timeZone: input.timeZone?.() ?? 'UTC'
        }).format(parsed)
      }
    })
  // 要不要注入账本触发读数由**配置**说（子鼠、戌狗的「性质」一问只许读账本）。
  // 触发证据只在**运行要求它**时注入（ust-rates 那两条规则）；其余档不塞，免得模型把触发值说成最新价。
  // 触发证据给两档：辰龙（按发布读阈值）与子鼠（`signal.market-state.*` 的急动/突破读数）。
  // 2026-12-07 用户要求「触发也要说明刚刚发生了什么」——没有这一份，第一段只能写缺口。
  const marketState = profile.id === 'market-state'
  const wantsTriggerBrief = (calendarEvent || marketState || profile.triggerBrief === true) && (input.triggerBriefRequired === true || triggerBrief !== undefined)
  /**
   * 该有触发读数却没读到 → 具名缺口。**手动发起不属于这一支**：那一档什么都不带（没有
   * 「刚刚发生了什么」可写），正文直接写现状；「这次是你手动发起的」这类过程话一个字都不进正文。
   */
  const triggerBriefGap = !wantsTriggerBrief || triggerEntries !== undefined
    ? undefined
    : input.triggerKind === 'manual' || input.triggerKind === 'schedule'
      /**
       * 手动与盘口都**不在正文里交代来源**（用户 2026-12-07 原话）：判定行已经有
       * 「最近一次判定：你在界面上手动触发」，正文再说一遍就是同一事实说两遍。
       * 第一段直接写现状——当前是什么状态、处在什么位置、意味着什么。
       */
      ? undefined
      : (input.language === 'zh-CN'
        ? '这次没拿到触发证据（账本里没有这次运行的读数记录），阈值与触发值按缺口写，不猜、不倒推。'
        : 'No trigger evidence was available for this run; report the threshold and trigger value as missing.')
  // 手动宏观解读（Chief 2026-12-07）：没有账本行、没有越线事件；把当前读数与 policy 里的门槛摆出来，
  // 抬头写明「未越线、不是触发证据」。读数只认快照里真有的那几条，缺的不补。
  const manualLines = input.manualRatesBrief === true ? manualRatesBriefLines({ facts, language: input.language }) : undefined
  const manualBrief = manualLines === undefined ? undefined : [manualRatesBriefHeader(input.language), ...manualLines]
  const slices = profileSlicesOf({ profile, facts, asOf: input.asOf }).map(slice => {
    // 这一问**要、但这次没给到**的读数，换成读者可读名（「3 天收益」而不是 `price-return-3d`）。
    // 缺档必须点名到窗口：只写「这一组读数没有」，读者会当成「市场没有数据」。
    const present = new Set(slice.facts.map(fact => (fact as { metric?: string }).metric))
    const question = profile.questions.find(candidate => candidate.id === slice.id)
    const missing = (question?.metrics ?? []).filter(metric => !present.has(metric))
      .map(metric => readableAnalysisName(analysisModelVocabulary, 'metric', metric))
      .filter((name): name is string => typeof name === 'string' && name.trim() !== '' && name !== undefined)
    return {
    ...slice,
    ...(missing.length === 0 ? {} : { missing }),
    lines: renderSessionSliceLines({
      facts: slice.facts as readonly never[],
      factHandleById: buildAnalysisReferenceMap({ facts: facts as never, evidenceRefs: input.evidenceRefs as never }).factHandleById,
      evidenceHandleById: buildAnalysisReferenceMap({ facts: facts as never, evidenceRefs: input.evidenceRefs as never }).evidenceHandleById,
      metricName: (metric) => readableAnalysisName(analysisModelVocabulary, 'metric', metric),
      // 值也要翻译：`extreme-fear` 这类 kebab 进提示词，模型会照抄进正文（2026-12-07 真机）。
      valueName: (metric, value) => readableFactValueName(analysisModelVocabulary, metric, value),
      clock: (iso) => iso.slice(11, 16)
    })
    }
  })
  let authorBotId: string | undefined
  const dialogue = await runSessionOpenDialogue({
    // 问题与骨架都从配置来：新增一档只加配置。
    // 问题集的名字就是档位自己的名字：日志与用例按它认出「这一跑走的是哪一档」。
    questions: { id: profile.id, questions: profile.questions },
    fatalIds: profile.questions.filter(question => question.fatal).map(question => question.id),
    // 触发证据只给发布解读那档，且只进问阈值的两问（运行里由 `triggerBrief` 控制）；
    // 账本里没有就写具名缺口——阈值不许由模型猜，也不许从读数里反推。
    ...(wantsTriggerBrief && triggerBrief !== undefined ? { triggerBrief } : {}),
    ...(wantsTriggerBrief && triggerBriefGap !== undefined ? { triggerBriefGap } : {}),
    ...(profile.triggerBriefQuestionIds === undefined ? {} : { triggerBriefQuestionIds: profile.triggerBriefQuestionIds }),
    ...(manualBrief === undefined ? {} : { manualBrief }),
    invoke: async ({ messages: asked, callIndex }) => {
      // 「有一个录一个」：每一问（含失败）先落一行 io，再返回文本。
      const io = input.io?.begin({
        analysisRunId: input.runId, callIndex, callKind: 'dialogue', prompt: [...asked],
        modelProviderId: input.model?.providerId ?? null, modelId: input.model?.modelId ?? null,
        timeoutMs: marketAnalysisInvocationPolicy.modelTimeoutMs
      })
      const answer = input.invokeText === undefined
        ? { ok: false as const, errorCode: 'text-invoker-missing' }
        : await input.invokeText({ taskId: input.runId, messages: [...asked], timeoutMs: marketAnalysisInvocationPolicy.modelTimeoutMs, abortSignal: input.signal })
      // 失败要留**具名原因**（用户 2026-12-08：io 只有 `transport-error` 这个粗状态，事后查不出是握手、
      // 429、宿主 500 还是响应形状不认识）。
      if (io) input.io?.complete({
        id: io.id, outputStatus: answer.ok ? 'answered' : 'transport-error',
        // 真实码优先：`dialogue:dsh-send-timeout` 能直接回答「没发出去还是没人答」，
        // `dialogue:provider-error` 不能（用户 2026-12-08 05:2x）。
        ...(answer.ok ? { output: answer.text } : { failureDetailCode: `dialogue:${answer.detailCode ?? answer.errorCode}` }),
        // 市场线这几问的成功答复不留原文（用户 2026-12-13）：它已经进结论与工作记录；
        // 这一行只留状态与耗时。失败留着——那正是事后要查的。判读那六/七问不在这条路上。
        ...(answer.ok ? { retainBodies: false } : {})
      })
      // 只填一次：一次运行只有一个作者（重放不该改署名）。
      if (answer.ok && authorBotId === undefined && typeof answer.modelId === 'string' && answer.modelId !== '') authorBotId = answer.modelId
      return answer
    },
    // 切片按**人话**渲染（一条一行）：模型不用从原始 JSON 里自己找数，消息体积也小一个量级。
    slices,
    language: input.language,
    snapshotNumbers: facts.flatMap(fact => numbersIn(fact.value)),
    now: () => Date.parse(input.now()),
    onAnswered: ({ questionId, ms, promptBytes, attempts, gapReason }) => (input.log ?? console.log)(JSON.stringify({
      marker: 'MI_ANALYSIS_DIALOGUE', analysisRunId: input.runId, questionId, ms, promptBytes, attempts,
      ...(gapReason === undefined ? {} : { gapReason })
    })),
    onGap: ({ questionId, reason, detail }) => (input.log ?? console.log)(JSON.stringify({
      marker: 'MI_ANALYSIS_DIALOGUE_GAP', analysisRunId: input.runId, questionId, reason,
      ...(detail === undefined ? {} : { detail })
    })),
    onRetry: ({ questionId, attempt, errorCode }) => (input.log ?? console.log)(JSON.stringify({
      marker: 'MI_ANALYSIS_DIALOGUE_RETRY', analysisRunId: input.runId, questionId, attempt, errorCode
    })),
    // 内部记录（用户 2026-12-10）：哪一问、哪个数在本次读数里没核到出处。
    // **只记录，不回问、不改正文、不给读者加标注**——这是「模型自己写对的比例」的唯一数据源。
    onUnchecked: ({ questionId, kind, number, sentence }) => (input.log ?? console.log)(JSON.stringify({
      marker: 'MI_ANALYSIS_DIALOGUE_UNCHECKED', analysisRunId: input.runId, questionId, kind,
      ...(number === undefined ? {} : { number }), ...(sentence === undefined ? {} : { sentence })
    }))
  })
  if (dialogue.kind !== 'ok') {
    /**
     * **失败也要署名**（用户 2026-12-08 07:3x：失败行看不出是谁写的）。
     * 作者是在这一问里拿到的（`answer.modelId`），失败发生在校验之后，所以它一定有值；
     * 之前只在成功分支带出去，于是 `author_bot_id` 永远空着。
     */
    return {
      kind: 'failed', questionId: dialogue.questionId, reason: dialogue.reason,
      ...(dialogue.detailValue === undefined ? {} : { detailValue: dialogue.detailValue }),
      ...(authorBotId === undefined ? {} : { authorBotId })
    }
  }
  /**
   * 自审（用户 2026-12-09）：写完四段后，拿「自己写的」与「本次读数」再问一次。
   * **它不许卡发布**：pass 原样、fixed 用改后句子、unresolved 照发并带一句「未通过自检」。
   */
  const review = profile.id === 'fear-greed' && input.invokeText !== undefined
    ? await runSelfReview({
        invokeText: input.invokeText,
        taskId: input.runId,
        narrative: dialogue.narrative,
        legs: fearGreedLegsOf({ facts: facts as never, caveats: [] }),
        language: input.language,
        ...(input.signal === undefined ? {} : { abortSignal: input.signal })
      })
    : undefined
  return {
    kind: 'ok', narrative: review?.narrative ?? dialogue.narrative, sessionPlan: dialogue.sessionPlan, answers: dialogue.answers, gaps: dialogue.gaps,
    missingReadings: dialogue.missingReadings,
    sectionEvidence: Object.fromEntries(slices.map(slice => [
      slice.id,
      [...new Set(slice.facts.flatMap(fact => fact.evidenceRefId === null || fact.evidenceRefId === undefined ? [] : [fact.evidenceRefId]))]
    ])),
    profileId: profile.id,
    ...(review === undefined ? {} : { selfReview: review.record }),
    ...(authorBotId === undefined ? {} : { authorBotId })
  }
}

/**
 * 一条事实的数值里能读出哪些数：数字照收，字符串里的数（「+12.6 点」这种）抽出来。
 * 只用于「这一问不许引用别的窗口的数」这一步，不写库、不上屏。
 */
function numbersIn(value: unknown): number[] {
  if (typeof value === 'number') return [value]
  if (typeof value === 'string') return [...value.matchAll(/-?\d+(?:\.\d+)?/gu)].map(match => Number(match[0]))
  return []
}

/**
 * 五问失败的原因码：**按原因给码，不按形状给码**。
 *
 * 2026-12-06 19:2x 真机：第一问超时，界面却显示「模型输出格式不符合要求」——原因是这里一律写了
 * `invalidOutputSchema`。超时/空回答/传输错误各有各的码，读者看到的句子才对得上事实。
 */
/**
 * 失败留痕那一栏的码：`dialogue-<哪一问>:<什么原因>[:<命中的值>]`。
 *
 * 值一定要带（用户 2026-12-08 07:3x）：只写 `number-not-traced` 的话，读者和我们都不知道
 * 是哪个数编的。值统一去掉空白、截 40 字符，避免把那一段正文整段抄进码里。
 */
export function dialogueFailureDetailCodeOf(
  failure: Readonly<{ questionId: string; reason: string; detailValue?: string }>
): string {
  const value = (failure.detailValue ?? '').replace(/\s+/gu, ' ').trim().slice(0, 40)
  return `dialogue-${failure.questionId}:${failure.reason}${value === '' ? '' : `:${value}`}`
}

export function dialogueFailureCodeOf(reason: string): string {
  if (reason === 'timeout') return MARKET_ANALYSIS_ERROR_CODES.timeout
  if (reason === 'empty-answer') return MARKET_ANALYSIS_ERROR_CODES.emptyAnswer
  if (reason === 'number-not-traced') return MARKET_ANALYSIS_ERROR_CODES.missingEvidence
  if (reason === 'model-not-ready' || reason === 'text-invoker-missing') return MARKET_ANALYSIS_ERROR_CODES.providerNotReady
  return MARKET_ANALYSIS_ERROR_CODES.providerError
}
