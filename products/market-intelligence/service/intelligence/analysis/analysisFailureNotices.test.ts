import { describe, expect, it } from 'vitest'

import { createNotificationEventCatalog } from '@platform/notifications/contracts/notificationEventCatalog'
import { createDefaultNotificationRuntimeSettings } from '@platform/notifications/contracts/notificationContracts'
import { PLATFORM_NOTIFICATION_APPROVALS, PLATFORM_NOTIFICATION_EVENTS } from '@platform/notifications/contracts/platformNotificationEvents'
import { planNotificationSubmit } from '@platform/notifications/runtime/notificationSubmitPlan'

import {
  analysisFailureNoticePolicy,
  analysisRunOutcomesOf as platformAnalysisRunOutcomesOf,
  analysisEventIdByKind,
  analysisFailureNoticeDedupeVars,
  buildAnalysisFailureNoticeRequest as platformBuildAnalysisFailureNoticeRequest,
  decideAnalysisFailureNotice,
  decideAttemptAbandoned,
  failureEpisodeRunId,
  type AnalysisRunOutcome
} from '@platform/ai/analysis-run/run/failureNotices'
import { analysisRunLineOf } from '../analysis-runtime/analysisTriggerSourcePolicy'
import { analysisFailureNoticesBindings } from '../jobs/analysisReleaseNoticeWiring'

const analysisRunOutcomesOf = (runs: Parameters<typeof platformAnalysisRunOutcomesOf>[0]) =>
  platformAnalysisRunOutcomesOf(runs, analysisRunLineOf)

const buildAnalysisFailureNoticeRequest = (
  decision: Parameters<typeof platformBuildAnalysisFailureNoticeRequest>[0],
  occurredAt: string
) => platformBuildAnalysisFailureNoticeRequest(decision, occurredAt, analysisFailureNoticesBindings)

const at = (minutesAgo: number): string => new Date(Date.UTC(2026, 10, 6, 12, 0) - minutesAgo * 60_000).toISOString()

const failed = (index: number): AnalysisRunOutcome => ({ id: `run-${index}`, line: 'event', status: 'failed', failureCode: 'analysis-provider-error', queuedAt: at(index) })
const ok = (index: number): AnalysisRunOutcome => ({ id: `run-${index}`, line: 'event', status: 'succeeded', failureCode: null, queuedAt: at(index) })

describe('the three failure notices', () => {
  it('calls six failures in the last ten a pattern, five not one', () => {
    expect(decideAnalysisFailureNotice({ line: 'event', runs: Array.from({ length: 6 }, (_, index) => failed(index)) }))
      .toMatchObject({ kind: 'repeated-failure', failures: 6, sample: 6 })
    expect(decideAnalysisFailureNotice({ line: 'event', runs: Array.from({ length: 5 }, (_, index) => failed(index)) }))
      .toEqual({ kind: 'none' })
    // 十次里六次失败：样本够了，比例也够。
    const mixed = [0, 1, 2, 3, 4, 5].map(failed).concat([6, 7, 8, 9].map(ok))
    expect(decideAnalysisFailureNotice({ line: 'event', runs: mixed })).toMatchObject({ kind: 'repeated-failure', failures: 6, sample: 10 })
  })

  it('reports a recovery only after two successes, and keys it by the run that opened the episode', () => {
    const episode = [0, 1, 2, 3, 4, 5].map(failed)
    expect(decideAnalysisFailureNotice({ line: 'event', runs: [ok(10), ok(11), ...episode], missingCount: 6 }))
      .toMatchObject({ kind: 'recovered', episodeRunId: 'run-5', missingCount: 6 })
    // 一次成功还不够：故障可能是间歇的，报「恢复」会变成假消息。
    expect(decideAnalysisFailureNotice({ line: 'event', runs: [ok(10), failed(11), ...episode] }))
      .toMatchObject({ kind: 'none' })
  })

  it('never turns a recovery back into a repeated failure, even when the window is full of failures', () => {
    const decision = decideAnalysisFailureNotice({ line: 'event', runs: [ok(0), ok(1), ...Array.from({ length: 8 }, (_, index) => failed(index + 2))] })
    // 恢复优先：同一个时刻报「连续失败」会把刚恢复的事说反。
    expect(decision.kind).toBe('recovered')
  })

  it('does not let a cancellation look like a failure or a recovery', () => {
    // 读者关窗、任务取消、应用退出：这是我们把它停了，不是它坏了。
    const cancels = Array.from({ length: 6 }, (_, index): AnalysisRunOutcome => ({ ...failed(index), status: 'cancelled', failureCode: null }))
    expect(decideAnalysisFailureNotice({ line: 'event', runs: cancels })).toEqual({ kind: 'none' })
    // 取消不打断已经开着的故障段：取消失败之间仍算同一段。
    expect(failureEpisodeRunId([{ ...failed(0), status: 'cancelled' }, failed(1), failed(2)])).toBe('run-2')
    // 取消夹在两次成功后面，不构成恢复。
    expect(decideAnalysisFailureNotice({ line: 'event', runs: [ok(0), { ...failed(1), status: 'cancelled' }] }))
      .toEqual({ kind: 'none' })
  })

  it('keeps the lines apart: one line failing is not another line failing', () => {
    const calendar: AnalysisRunOutcome[] = Array.from({ length: 6 }, (_, index) => ({ ...failed(index), line: 'calendar' }))
    expect(decideAnalysisFailureNotice({ line: 'event', runs: calendar })).toEqual({ kind: 'none' })
  })

  it('reads the episode id from the run record, so a restart does not lose it', () => {
    expect(failureEpisodeRunId([failed(2), failed(5), ok(9)])).toBe('run-5')
    expect(failureEpisodeRunId([ok(1), ok(2)])).toBeUndefined()
  })

  /**
   * 2026-12-14 真机：19:49 与 20:23 两次「分析已恢复正常」，而全日志里 `platform.analysis.repeated-failure`
   * **一次都没发过**（0 条）。文案写着「故障期间发过失败提醒」，读者却从没收到过任何故障提醒——
   * 恢复通知只能跟在一条真的发过的故障提醒后面，否则就是凭空出现的假消息。
   */
  it('announces a recovery only when that episode was worth a failure notice in the first place', () => {
    // 一场只有 1 次失败的故障（远不够「连续失败」那一档）+ 连续两次成功：不该报恢复。
    expect(decideAnalysisFailureNotice({ line: 'event', runs: [ok(0), ok(1), failed(2)] }))
      .toEqual({ kind: 'none' })
    // 一场够格发过「连续失败」的故障（6 次失败）+ 连续两次成功：报恢复，键是那场第一次失败。
    const episode = [0, 1, 2, 3, 4, 5].map(failed)
    expect(decideAnalysisFailureNotice({ line: 'event', runs: [ok(10), ok(11), ...episode] }))
      .toMatchObject({ kind: 'recovered', episodeRunId: 'run-5' })
  })

  it('counts the analyses the outage did not generate, instead of always reporting zero', () => {
    // 故障期间那几次失败都没有产出分析：这个数就是「故障期间有 N 篇分析没有生成」。
    const episode = [0, 1, 2, 3, 4, 5, 6].map(failed)
    expect(decideAnalysisFailureNotice({ line: 'event', runs: [ok(10), ok(11), ...episode] }))
      .toMatchObject({ kind: 'recovered', missingCount: 7 })
  })

  it('counts only this episode, not every older failure after it', () => {
    // 2026-12-14 真库形状：昨晚到今早整段旧失败之后隔了一次成功，今天又只有 1 次失败。
    // 那一场（1 次）既不该报恢复，也不该把旧失败算进「故障期间没有生成」的篇数。
    const oldBlock = Array.from({ length: 30 }, (_, index) => failed(index + 20))
    const today = [ok(10), ok(11), failed(0)]
    expect(decideAnalysisFailureNotice({ line: 'event', runs: [...today, ok(12), ...oldBlock] }))
      .toEqual({ kind: 'none' })
    // 同一段旧失败 + 今天这一场够格（6 次）：missing 只数今天这 6 次，不是 36。
    const qualifying = [ok(10), ok(11), ...[0, 1, 2, 3, 4, 5].map(failed)]
    expect(decideAnalysisFailureNotice({ line: 'event', runs: [...qualifying, ok(12), ...oldBlock] }))
      .toMatchObject({ kind: 'recovered', missingCount: 6 })
  })

  it('allows one notice per episode and per line, never two for the same episode', () => {
    const episode = [0, 1, 2, 3, 4, 5].map(failed)
    const recovered = decideAnalysisFailureNotice({ line: 'event', runs: [ok(10), ok(11), ...episode] })
    // 同一场故障判两次：键相同（平台按这个键去重，只发一条）——这是「同一场只发一条」的机制。
    expect(analysisFailureNoticeDedupeVars(recovered as never, at(0))).toEqual({ episodeRunId: 'run-5' })
    expect(analysisFailureNoticeDedupeVars(recovered as never, at(30))).toEqual({ episodeRunId: 'run-5' })
    // 另一条线、另一场故障：两条各自一条，但键各不相同（各自一条是既定口径，不是去重失效）。
    const calendar: AnalysisRunOutcome[] = [
      { ...ok(10), line: 'calendar' },
      { ...ok(11), line: 'calendar' },
      ...Array.from({ length: 6 }, (_, index) => ({ ...failed(index), line: 'calendar' as const }))
    ]
    const otherLine = decideAnalysisFailureNotice({ line: 'calendar', runs: calendar })
    expect(otherLine).toMatchObject({ kind: 'recovered', episodeRunId: 'run-5' })
    // 同一场故障重复判（时间不同也一样）：键相同——平台据此只发一条。
    expect(analysisFailureNoticeDedupeVars(otherLine as never, at(0)))
      .toEqual(analysisFailureNoticeDedupeVars(otherLine as never, at(120)))
    // 换了那场故障第一次失败那一行：键就不同，可以再发一条（不同故障）。
    expect(analysisFailureNoticeDedupeVars({ kind: 'recovered', line: 'event', episodeRunId: 'run-other', missingCount: 6 }, at(0)))
      .not.toEqual(analysisFailureNoticeDedupeVars(recovered as never, at(0)))
  })

  it('treats an abandoned attempt as one fact, not a streak', () => {
    expect(decideAttemptAbandoned({ line: 'event', runId: 'run-9', abandon: 'release' }))
      .toMatchObject({ kind: 'attempt-abandoned', runId: 'run-9' })
    expect(decideAttemptAbandoned({ line: 'event', runId: '', abandon: 'release' })).toEqual({ kind: 'none' })
  })

  it('reads the decision input off stored rows, deriving the line from the trigger key', () => {
    const outcomes = analysisRunOutcomesOf([
      { id: 'r1', triggerKey: 'signal.open-interest.oi-liquidation-proxy', status: 'failed', failureCode: 'analysis-provider-error', queuedAt: at(10) },
      { id: 'r2', triggerKey: 'calendar.refresh', status: 'succeeded', failureCode: null, queuedAt: at(1) },
      { id: 'r3', triggerKey: 'signal.etf-flows.etf-flow-anomaly', status: 'cancelled', failureCode: null, queuedAt: at(5) }
    ])
    expect(outcomes.map(run => [run.id, run.line])).toEqual([['r2', 'calendar'], ['r3', 'event'], ['r1', 'event']])
  })

  it('carries no destination at all — the run log is audit-only and has no entry points', () => {
    // 用户 2026-11-11：运行记录不设入口（审计用）。通知只报事，不许把人送进任何一屏。
    const request = buildAnalysisFailureNoticeRequest(
      { kind: 'recovered', line: 'event', episodeRunId: 'run-5', missingCount: 3 },
      at(0)
    )
    expect(request).not.toHaveProperty('deeplink')
    expect(request?.actions).toEqual([])
  })

  it('passes only the declaration’s variables and lets the platform compose the key', () => {
    // 键字符串由平台按声明展开：这里只传声明点名的变量，不自己拼。
    expect(analysisFailureNoticeDedupeVars({ kind: 'recovered', line: 'event', episodeRunId: 'run-5', missingCount: 3 }, at(0)))
      .toEqual({ episodeRunId: 'run-5' })
    expect(analysisFailureNoticeDedupeVars({ kind: 'repeated-failure', line: 'event', failures: 6, sample: 10 }, at(0)))
      .toEqual({ line: 'event', date: '2026-11-06' })
    expect(analysisFailureNoticeDedupeVars({ kind: 'attempt-abandoned', line: 'event', runId: 'r', abandon: 'release' }, at(0)))
      .toEqual({ kind: 'release', date: '2026-11-06' })
    // 三个 id 由封闭表解析：门禁要能在提交点认出谁在发。
    expect(Object.values(analysisEventIdByKind(analysisFailureNoticesBindings))).toEqual([
      'platform.analysis.repeated-failure', 'platform.analysis.attempt-abandoned', 'platform.analysis.recovered'
    ])
    expect(analysisFailureNoticePolicy.recoverySuccessStreak).toBe(2)
  })
  it('states the counts and stops guessing at a cause', () => {
    // 2026-11-11 的真机追问：正文原来写「可能是模型服务或网络的问题」，而那天的根因是我们自己的
    // 输出校验规则（负号被吃掉）。把责任推给外部，读者会去查网络、重启模型，永远查不到。
    // 这里的判据是**不许猜**：只写事实，原因指向那一次自己的失败说明。
    // 2026-12-14：次数已从正文退役（`70cce9cc9`，用户定「正文与标题不再出现次数，共 N 次整句退役」），
    // 所以这里不再断言正文含 6/10；仍钉住「不猜原因」这一条。
    const request = buildAnalysisFailureNoticeRequest(
      { kind: 'repeated-failure', line: 'event', failures: 6, sample: 10 }, at(0))
    const rendered = request?.rendered
    if (rendered === undefined) throw new Error('repeated-failure must build its copy')
    for (const language of ['zh-CN', 'en-US'] as const) {
      const body = rendered[language]?.body ?? ''
      expect(body, language).not.toBe('')
      expect(body, language).not.toMatch(/模型服务|网络|model service|network/iu)
      expect(body, language).toContain(language === 'zh-CN' ? '失败说明' : 'failure note')
    }
  })

  it('carries the actions array every request must have, for all three kinds', () => {
    // 2026-11-08 线上：P12（恢复）每次提交都抛 `TypeError`，通知静默丢失。原因是这里少了
    // `actions: []`，而末尾的 `as NotificationSubmitRequest` 把「少一个必填字段」压成了编译通过。
    // 契约里 `requiresUserAction: false` 只表示「不需要按钮」，不是「可以不给这个数组」。
    const decisions = [
      { kind: 'recovered', line: 'event', episodeRunId: 'run-5', missingCount: 2 },
      { kind: 'repeated-failure', line: 'event', failures: 6, sample: 10 },
      { kind: 'attempt-abandoned', line: 'event', runId: 'run-5', abandon: 'release' }
    ] as const
    for (const decision of decisions) {
      const request = buildAnalysisFailureNoticeRequest(decision, at(0))
      expect(request, decision.kind).toBeDefined()
      expect(request?.actions, decision.kind).toEqual([])
    }
  })

  it('produces a request the platform planner can actually plan instead of throwing', () => {
    // 光有 `actions: []` 还不够：整个 request 要过得了规划器。这条会跑真实目录与批准，
    // 少任何必填字段都会在 `invalidExternalAction` 那一层变成异常（线上就是 `submit-failed` 的形态）。
    const catalog = createNotificationEventCatalog({
      sources: [{ productId: 'platform', events: PLATFORM_NOTIFICATION_EVENTS, approval: PLATFORM_NOTIFICATION_APPROVALS }]
    })
    const plan = planNotificationSubmit({
      catalog,
      settings: createDefaultNotificationRuntimeSettings(),
      desktopSupported: true,
      request: buildAnalysisFailureNoticeRequest({ kind: 'recovered', line: 'event', episodeRunId: 'run-5', missingCount: 2 }, at(0))!,
      now: at(0),
      timeZone: 'Asia/Shanghai'
    })
    expect(plan.kind).toBe('new')
  })
})
