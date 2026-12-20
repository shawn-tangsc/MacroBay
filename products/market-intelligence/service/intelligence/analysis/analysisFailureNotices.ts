import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'
import { renderPlatformEventCopy } from '@platform/notifications/producers/platformEventCopy'

import { RUN_MARKET_ANALYSIS_JOB } from '../jobs/marketAnalysisJobIds'
import { analysisRunLineOf } from './analysisTriggerSourcePolicy'
import { analysisRunDisplayStatusOf } from '@platform/ai/analysis-run/run/runFailureDisplay'
import { ANALYSIS_NOTIFICATION_EVENT_IDS } from '@products/market-intelligence/catalogs/notificationEventKeys'

/**
 * 三档自动分析的提醒：连续失败、被放弃、恢复。
 *
 * 三档是三件不同的事，读者对它们能做的事也不同：**连着好几次都不成**（去看看模型配置）、
 * **这一次在排队阶段就被放弃**（这次不会有结果了）、**恢复了**（可以回来看结论）。所以三个事件、
 * 三套独立额度，不合并成一个「分析有状况」。
 *
 * 这一层只做判定和请求构造：输入是已经按时间排好的运行结果，输出是「该发哪一档」。它不读库、
 * 不判额度（额度由平台按 UTC 日算），也不落任何状态——那三件事各有各的主人。
 */

export const ANALYSIS_REPEATED_FAILURE_EVENT_ID = ANALYSIS_NOTIFICATION_EVENT_IDS.repeatedFailure
export const ANALYSIS_ATTEMPT_ABANDONED_EVENT_ID = ANALYSIS_NOTIFICATION_EVENT_IDS.attemptAbandoned
export const ANALYSIS_RECOVERED_EVENT_ID = ANALYSIS_NOTIFICATION_EVENT_IDS.recovered

export type AnalysisRunLine = 'event' | 'calendar' | 'scheduled' | 'news'
/**
 * Success, failure, or neutral.
 *
 * `cancelled` is neutral, not a failure: the reader closed the window or the app quit. Counting it as
 * a failure would send "the model service may be having problems" for something we stopped ourselves.
 */
export type AnalysisRunOutcomeStatus = 'succeeded' | 'failed' | 'invalid-output' | 'cancelled' | 'stale' | 'superseded' | 'skipped'

const isFailure = (status: AnalysisRunOutcomeStatus): boolean => status === 'failed' || status === 'invalid-output'
const isNeutral = (status: AnalysisRunOutcomeStatus): boolean => !isFailure(status) && status !== 'succeeded'

/** One finished attempt, newest first when collected. */
export type AnalysisRunOutcome = Readonly<{
  id: string
  line: AnalysisRunLine
  status: AnalysisRunOutcomeStatus
  failureCode: string | null
  /** The instant the attempt was queued; the day bucket and the wording both read it. */
  queuedAt: string
}>

export const analysisFailureNoticePolicy = Object.freeze({
  version: 'analysisFailureNotice.v1',
  /** Six failures out of the last ten is a pattern, not a bad afternoon. */
  repeatedFailureWindow: 10,
  repeatedFailureMinimumFailures: 6,
  /** Two successes in a row after a failure ends the episode. */
  recoverySuccessStreak: 2,
  /** A gap smaller than this between the same notice is noise; the platform applies it. */
  repeatedFailureMinimumGapMs: 6 * 60 * 60 * 1_000
})

/**
 * The first failure of the current episode — the run id the recovery notice is keyed by.
 *
 * It has to survive a restart, so the caller reads it from the run record rather than recomputing it
 * from a list: a process that restarted mid-episode would otherwise forget which failure opened it
 * and the recovery notice would never be sent, silently.
 */
export function failureEpisodeRunId(runs: readonly AnalysisRunOutcome[]): string | undefined {
  // Newest first: walk back while it is still the same episode (failures, with successes only after
  // the episode has recovered), and keep the oldest failure that is still adjacent to today.
  let episode: string | undefined
  for (const run of runs) {
    if (run.status === 'succeeded') break
    // Neutral runs neither open an episode nor close one: they are skipped, not treated as a gap.
    if (isNeutral(run.status)) continue
    episode = run.id
  }
  return episode
}

/**
 * Why a release was abandoned. A code, not a word: the sentence is written in the reader's language,
 * and passing one word for both languages puts "发布" inside an English sentence.
 */
export type AnalysisAbandonKind = 'release' | 'slot' | 'signal'

export type AnalysisFailureNoticeDecision =
  | Readonly<{ kind: 'repeated-failure'; line: AnalysisRunLine; failures: number; sample: number }>
  | Readonly<{ kind: 'attempt-abandoned'; line: AnalysisRunLine; runId: string; abandon: AnalysisAbandonKind }>
  | Readonly<{ kind: 'recovered'; line: AnalysisRunLine; episodeRunId: string; missingCount: number }>
  | Readonly<{ kind: 'none' }>

/**
 * Which notice, if any, this history asks for.
 *
 * One decision per call, and the order matters: a run that just succeeded after failures is a
 * recovery, and reporting "repeated failure" for the same moment would tell the reader the opposite
 * of what happened. Recovery is therefore judged first.
 */
export function decideAnalysisFailureNotice(input: Readonly<{
  runs: readonly AnalysisRunOutcome[]
  line: AnalysisRunLine
  /**
   * 覆盖「故障期间有几篇分析没有生成」。**不传就按这一场故障自己的失败次数算**
   * （每一次失败都没有产出分析），不再固定写 0——2026-12-14 真机两条恢复通知都写「0 篇」，
   * 而故障里明明有失败。
   */
  missingCount?: number
}>): AnalysisFailureNoticeDecision {
  const runs = input.runs.filter(run => run.line === input.line)
  const newest = runs[0]
  if (!newest) return { kind: 'none' }

  if (newest.status === 'succeeded') {
    const streak = runs.findIndex(run => run.status !== 'succeeded')
    const successes = streak === -1 ? runs.length : streak
    if (successes >= analysisFailureNoticePolicy.recoverySuccessStreak) {
      const episodeRunId = failureEpisodeRunId(runs.slice(successes))
      if (episodeRunId) {
        /**
         * **恢复只在「那一场真的够格发过失败提醒」时发**（2026-12-14 真机：19:49 与 20:23 两条
         * 「分析已恢复正常」，而全日志里 `platform.analysis.repeated-failure` 一条都没发过）。
         * 文案写着「故障期间发过失败提醒」，读者却从没收到过任何故障提醒——那就是凭空出现的假消息。
         * 判据与「连续失败」同一档：这一场里的失败数到了 `repeatedFailureMinimumFailures` 才算发过。
         */
        /**
         * 只数**这一场**的失败：从连续成功之后的第一段失败算起，遇到下一次成功就停。
         * 不能拿 `runs.slice(successes)` 整段去做 `filter`——2026-12-14 真库里那样会把
         * 半年前的 205 次旧失败算进「昨晚那一次失败」那一场（missing 直接变成 207）。
         */
        let episodeFailures = 0
        for (const run of runs.slice(successes)) {
          if (run.status === 'succeeded') break
          if (isNeutral(run.status)) continue
          if (isFailure(run.status)) episodeFailures += 1
        }
        if (episodeFailures < analysisFailureNoticePolicy.repeatedFailureMinimumFailures) return { kind: 'none' }
        return {
          kind: 'recovered',
          line: input.line,
          episodeRunId,
          // 每一次失败都没有产出分析：这个数就是「故障期间有 N 篇分析没有生成」。
          missingCount: input.missingCount ?? episodeFailures
        }
      }
    }
    return { kind: 'none' }
  }

  // Neutral runs are not evidence either way: they stay out of both the sample and the count.
  const sample = runs.filter(run => !isNeutral(run.status)).slice(0, analysisFailureNoticePolicy.repeatedFailureWindow)
  const failures = sample.filter(run => isFailure(run.status)).length
  if (sample.length >= analysisFailureNoticePolicy.repeatedFailureMinimumFailures &&
    failures >= analysisFailureNoticePolicy.repeatedFailureMinimumFailures) {
    return { kind: 'repeated-failure', line: input.line, failures, sample: sample.length }
  }
  return { kind: 'none' }
}

/**
 * The abandonment notice is a fact about one attempt, not a streak: the scheduler gave up on this
 * release, so this release will never be analysed. It carries no count.
 */
export function decideAttemptAbandoned(input: Readonly<{
  line: AnalysisRunLine
  runId: string
  abandon: AnalysisAbandonKind
}>): AnalysisFailureNoticeDecision {
  return input.runId ? { kind: 'attempt-abandoned', line: input.line, runId: input.runId, abandon: input.abandon } : { kind: 'none' }
}

/** The word for the thing that did not get written, in each language. */
const ABANDON_COPY: Readonly<Record<AnalysisAbandonKind, Readonly<{ 'zh-CN': string; 'en-US': string }>>> = Object.freeze({
  release: { 'zh-CN': '发布', 'en-US': 'a release' },
  slot: { 'zh-CN': '定时分析', 'en-US': 'a scheduled analysis' },
  signal: { 'zh-CN': '信号解读', 'en-US': 'a signal reading' }
})

/**
 * The three variables the declaration names, and nothing else.
 *
 * Exported for its test: the key string is the platform's to compose, and a second composer here
 * would produce a key its counter never sees.
 */
/** One id per decision kind; the only place the three map to their events. */
export const ANALYSIS_EVENT_ID_BY_KIND = Object.freeze({
  'repeated-failure': ANALYSIS_NOTIFICATION_EVENT_IDS.repeatedFailure,
  'attempt-abandoned': ANALYSIS_NOTIFICATION_EVENT_IDS.attemptAbandoned,
  'recovered': ANALYSIS_NOTIFICATION_EVENT_IDS.recovered
} as const)

export function analysisFailureNoticeDedupeVars(
  decision: Exclude<AnalysisFailureNoticeDecision, { kind: 'none' }>,
  occurredAt: string
): Readonly<Record<string, string>> {
  // The UTC day is part of the key on purpose. Without it, yesterday's record is still "active"
  // today, so today's notice would be merged into it: the reader would see an old record rewritten
  // instead of a new reminder, and the daily cap would never come into play.
  const date = occurredAt.slice(0, 10)
  if (decision.kind === 'repeated-failure') return { line: decision.line, date }
  if (decision.kind === 'attempt-abandoned') return { kind: decision.abandon, date }
  return { episodeRunId: decision.episodeRunId }
}

/**
 * The submit request for one decision.
 *
 * The dedupe key is expanded by the platform from the declaration; this layer only passes the three
 * variables the declaration names (`line` / `kind` / `episodeRunId`), never a composed key. Composing
 * it here would create a second key format that the platform's counter cannot see.
 */
export function buildAnalysisFailureNoticeRequest(
  decision: AnalysisFailureNoticeDecision,
  occurredAt: string
): NotificationSubmitRequest | undefined {
  if (decision.kind === 'none') return undefined
  const vars = analysisFailureNoticeDedupeVars(decision, occurredAt)
  // 封闭表查表，不是三元链：门禁要能在提交点认出「这条事件到底是谁在发」，三元挑出来的整
  // request 在它眼里是个不透明变量。表里每个值都是 id，整张表就算可解析。
  const eventTypeId = ANALYSIS_EVENT_ID_BY_KIND[decision.kind]
  // Per language, never one bag for both: a shared `{kind}` value puts a Chinese word inside an
  // English sentence. The abandoned body carries no count — the platform's shared sentence reports
  // "共 N 次", and printing a second number in the body contradicts it on the same screen.
  const zhParams: Record<string, string> = decision.kind === 'repeated-failure'
    ? { failures: String(decision.failures), sample: String(decision.sample) }
    : decision.kind === 'attempt-abandoned'
      ? { kind: ABANDON_COPY[decision.abandon]['zh-CN'] }
      : { missing: String(decision.missingCount) }
  const enParams: Record<string, string> = decision.kind === 'repeated-failure'
    ? { failures: String(decision.failures), sample: String(decision.sample) }
    : decision.kind === 'attempt-abandoned'
      ? { kind: ABANDON_COPY[decision.abandon]['en-US'] }
      : { missing: String(decision.missingCount) }
  const rendered = renderPlatformEventCopy({
    eventTypeId,
    paramsByLanguage: { 'zh-CN': zhParams, 'en-US': enParams }
  })
  if (rendered === undefined) return undefined
  // No action button yet: a button needs a signed copy key, and those land with the platform's
  // declaration rows. A notice without its action is still readable; a notice with an unresolved
  // label key would render blank.
  // `actions: []` 不是可省字段：声明里 `requiresUserAction: false` 只表示「不需要按钮」，
  // 提交契约仍然要求这个数组在（规划器会遍历它）。2026-11-08 线上 P12 每次提交都抛
  // `TypeError`、通知静默丢失，就是这里少了它——而末尾那个 `as NotificationSubmitRequest`
  // 把「少一个必填字段」压成了编译通过。**不许再把类型断言加回来**：让它编不过才是对的。
  return {
    eventTypeId,
    producerId: RUN_MARKET_ANALYSIS_JOB,
    actions: [],
    dedupeVars: { builder: 'template', vars },
    rendered,
    // No destination: the run log is an audit screen with no entry points (user 2026-11-11), so the
    // notice reports the failure and stops there instead of pointing at a page we no longer expose.
    occurredAt
  }
}

/**
 * The decision's input, read off stored run rows.
 *
 * The decision itself must not know where the history came from: keeping the mapping here makes the
 * wiring a single call, and keeps `line` derived from `trigger_key` in one place instead of being
 * stored a second time. Newest first, because the decision walks the history in that direction.
 */
export function analysisRunOutcomesOf(runs: readonly Readonly<{
  id: string
  triggerKey: string
  status: string
  failureCode: string | null
  failureDetailCode?: string | null
  queuedAt: string
}>[]): readonly AnalysisRunOutcome[] {
  return [...runs]
    .sort((left, right) => right.queuedAt.localeCompare(left.queuedAt) || right.id.localeCompare(left.id))
    .map(run => ({
      id: run.id,
      line: analysisRunLineOf(run.triggerKey),
      // 历史行不改写：按 `failure_code` 归类——旧的 failed + event-stale / 低于门槛不再算失败。
      status: analysisRunDisplayStatusOf({
        status: run.status as AnalysisRunOutcomeStatus,
        failureCode: run.failureCode,
        failureDetailCode: run.failureDetailCode ?? null
      }) as AnalysisRunOutcomeStatus,
      failureCode: run.failureCode,
      queuedAt: run.queuedAt
    }))
}
