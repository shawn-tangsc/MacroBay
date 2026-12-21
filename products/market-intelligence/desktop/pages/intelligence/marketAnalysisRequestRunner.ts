import { isAlreadyAvailableError } from './marketAnalysisTimelineRead'
import type { AnalysisTimelineRefreshPolicy } from './analysisTimelineRefreshPolicy'
import type {
  MarketAnalysisAttempt, MarketAnalysisTimelineClient, MarketAnalysisTimelineEntry
} from '@platform/ai/analysis-run/read/marketAnalysisTimelineClient'
import type { NewsInterpretationRequestClientView as NewsInterpretationRequestView } from '@capabilities/intelligence/ui'
import type { AnalysisRequestFailure, AnalysisRequestState } from './marketAnalysisRequestState'
import { analysisRunTargetModuleId, type AnalysisRunTargetKey } from '@platform/ai/analysis-run/contracts/analysisRunTargets'

/**
 * 「请求一次分析、等它发布」的状态机：排队、有界轮询、终态判别、把拒绝与「跑了没发布」分开报。
 *
 * 从 `useMarketAnalysisTimeline` 抽出来，hook 只留编排与渲染态。时间轴自己的按钮与按条「AI 解读」
 * 共用这一份，所以界面上只有一种「正在解析」；两者只是入口不同、落点不同。
 */
export type PollOutcome = 'published' | 'failed' | 'not-published' | 'pending' | 'unreadable'
export type PollResult = Readonly<{ outcome: PollOutcome }>

/**
 * 「重新生成这一条」的结果。**必须交回调用方**：抽屉点下去要能立刻进加载态、结束说清成了没有，
 * 只有控制台知道的那种反馈等于没做（用户 2026-11-29 点的就是这里）。
 */
export type AnalysisRegenerateResult =
  | Readonly<{ state: 'published' }>
  /** 服务端拒绝：`reason` 与时间轴那几档同一套，句子由调用方取同一份文案。 */
  | Readonly<{ state: 'refused'; reason: AnalysisRequestState }>
  /** 运行跑完却没有发布。 */
  | Readonly<{ state: 'failed' }>
  /** 运行结束但没有产出，不是失败（stale / skipped / cancelled / superseded）。 */
  | Readonly<{ state: 'not-published' }>
  /** 还在跑，本次不再等（不是失败）。 */
  | Readonly<{ state: 'pending' }>
  /** 列表自己读不到，判不出结果。 */
  | Readonly<{ state: 'unreadable' }>

export type AnalysisRequestRunner = Readonly<{
  requestInitialAnalysis: () => Promise<void>
  /** `target`＝「立即分析」下拉里选的那条链路；不传＝盘口（酉鸡），默认行为不变。 */
  requestRefreshAnalysis: (target?: AnalysisRunTargetKey) => Promise<void>
  requestItemAnalysis: (itemId: string) => Promise<NewsInterpretationRequestView>
  regenerateConclusion: (eventGroupId: string) => Promise<AnalysisRegenerateResult>
}>

/**
 * 一个拒绝原因 → 界面状态。分开列，不做（原因 ∪ 状态）的隐式映射：
 * 「服务还没起来」与「还没有可用的模型」对读者是两件事，句子不一样。
 *
 * 导出是因为**首页页头**（§9.12，没有时间轴上下文）也要用同一张表：两处各写一份「原因 → 状态」，
 * 下一次加一档拒绝就会一半新一半旧，读者在两个入口看到不同的句子。
 */
export type AnalysisRequestRefusalReason = 'not-eligible' | 'not-ready' | 'provider-not-ready' | 'insufficient-evidence' | 'internal-failure' | 'failed' | 'already-available' | 'weekly-already-ran'

export function analysisRequestStateForRefusal(reason: AnalysisRequestRefusalReason): AnalysisRequestState {
  if (reason === 'not-eligible') return 'unavailable'
  if (reason === 'not-ready') return 'not-ready'
  if (reason === 'provider-not-ready') return 'provider-not-ready'
  if (reason === 'insufficient-evidence') return 'insufficient-evidence'
  if (reason === 'already-available') return 'already-available'
  // 周档本周已跑过：与「已有结论」分开，句子不一样（他那句说的是这一周那一次已经跑过）。
  if (reason === 'weekly-already-ran') return 'weekly-already-ran'
  // 内部校验没过：不许落成「请稍后重试」——那句话让读者反复点一个不会好的按钮。
  if (reason === 'internal-failure') return 'internal-failure'
  return 'failed'
}

function stateForRefusal(reason: AnalysisRequestRefusalReason): AnalysisRequestState {
  return analysisRequestStateForRefusal(reason)
}

export function createAnalysisRequestRunner(deps: Readonly<{
  policy: AnalysisTimelineRefreshPolicy
  load: (cursor?: string, readAttempt?: boolean) => Promise<{ entries: readonly MarketAnalysisTimelineEntry[]; attempt: MarketAnalysisAttempt | null } | undefined>
  latestEntryId: () => string | undefined
  retryRunId: () => string | undefined
  setRequestState: (state: AnalysisRequestState) => void
  setRequestFailure: (failure?: AnalysisRequestFailure) => void
  pollTimer: { current: ReturnType<typeof setTimeout> | undefined }
  client: Pick<MarketAnalysisTimelineClient, 'requestInitialAnalysis'>
  requestNewsInterpretation: (itemId: string) => Promise<NewsInterpretationRequestView>
}>): AnalysisRequestRunner {
  const pollForCompletion = async (baselineEntryId: string | undefined, pollAttempt = 0, firstState: 'queued' | 'preparing' = 'queued'): Promise<PollResult> => {
    deps.setRequestState(pollAttempt === 0 ? firstState : 'queued')
    const loaded = await deps.load(undefined, true)
    if (!loaded) {
      // The read itself failed. Leaving the request `queued` kept the action disabled forever with
      // no poll left to end it; the list already reports the read failure, so release the action.
      deps.setRequestState('idle')
      return { outcome: 'unreadable' }
    }
    const published = loaded.entries[0]
    if (published && published.id !== baselineEntryId) {
      // 成功也必须留一句：折成 `idle` 时提示行不渲染，读者经历的是「转圈消失、什么都没发生」。
      deps.setRequestState('published')
      return { outcome: 'published' }
    }
    const latest = loaded.attempt
    // 真失败才报 failed；`stale`/`skipped`/`cancelled`/`superseded` 是正常结束但没有产出，
    // 单独一档（2026-12-20）：不能套「这次没跑成，可点重新分析」。
    const terminalFailure = latest && ['failed', 'invalid-output'].includes(latest.status)
    if (terminalFailure) {
      deps.setRequestState('failed')
      deps.setRequestFailure('run')
      return { outcome: 'failed' }
    }
    const terminalNotPublished = latest && ['stale', 'skipped', 'cancelled', 'superseded'].includes(latest.status)
    if (terminalNotPublished) {
      deps.setRequestState('not-published')
      deps.setRequestFailure(undefined)
      return { outcome: 'not-published' }
    }
    if (latest?.status === 'succeeded') {
      // A succeeded run whose node never appeared is a real "not published", unlike a run that
      // is still working inside its budget.
      deps.setRequestState('failed')
      deps.setRequestFailure('run')
      return { outcome: 'failed' }
    }
    if (pollAttempt >= deps.policy.maxPollAttempts) {
      const stillRunning = Boolean(latest && ['queued', 'running'].includes(latest.status))
      if (stillRunning) {
        // Stop watching without claiming a failure: the run is past the job budget but may still
        // land, and the live poll will show it. The action is released and the panel says it is
        // still running; `queued` here would leave the button disabled with no timer left.
        deps.setRequestState('still-running')
        return { outcome: 'pending' }
      }
      deps.setRequestState('failed')
      deps.setRequestFailure('run')
      return { outcome: 'failed' }
    }
    await new Promise<void>(resolve => { deps.pollTimer.current = setTimeout(resolve, deps.policy.pollIntervalMs) })
    return pollForCompletion(baselineEntryId, pollAttempt + 1)
  }

  const requestInitialAnalysis = async (): Promise<void> => {
    deps.setRequestState('loading')
    deps.setRequestFailure(undefined)
    const result = await deps.client.requestInitialAnalysis(deps.retryRunId())
    if (result.state !== 'queued') {
      const next = stateForRefusal(result.reason)
      deps.setRequestState(next)
      if (next === 'failed') deps.setRequestFailure('request')
      return
    }
    // 冻结还在跑：第一拍说「正在准备」，后面照常轮询——不许说失败，按钮也不该再让他点。
    await pollForCompletion(undefined, 0, result.preparing === true ? 'preparing' : 'queued')
  }

  /**
   * One refresh request: queue the run and wait for it to publish or fail.
   *
   * A refusal (`already-available`, `not-ready`, an IPC error) is reported as `request`; a run
   * that finished without publishing is reported as `run`, so the surface can say which happened.
   */
  const enqueueRefresh = async (baselineEntryId: string | undefined, eventGroupId?: string, target?: AnalysisRunTargetKey): Promise<AnalysisRegenerateResult> => {
    deps.setRequestState('loading')
    deps.setRequestFailure(undefined)
    let result: Awaited<ReturnType<MarketAnalysisTimelineClient['requestInitialAnalysis']>>
    try {
      // 选了哪条链路就带哪一档；不选＝不带模块＝盘口（酉鸡），与加下拉之前逐字一致。
      result = await deps.client.requestInitialAnalysis(undefined, 'refresh', eventGroupId, target === undefined ? undefined : analysisRunTargetModuleId(target))
    } catch (error) {
      // The service refuses with `analysis-already-available` when a usable analysis already exists —
      // including the run it just finished. That is not a failure to report as "not published".
      const already = isAlreadyAvailableError(error)
      deps.setRequestState(already ? 'already-available' : 'failed')
      if (!already) deps.setRequestFailure('request')
      return { state: 'refused', reason: already ? 'already-available' : 'failed' }
    }
    if (result.state !== 'queued') {
      const next = stateForRefusal(result.reason)
      deps.setRequestState(next)
      if (next === 'failed') deps.setRequestFailure('request')
      return { state: 'refused', reason: next }
    }
    const polled = await pollForCompletion(baselineEntryId, 0, result.preparing === true ? 'preparing' : 'queued')
    return polled.outcome === 'published' ? { state: 'published' } : { state: polled.outcome }
  }

  /**
   * Per-item request behind "AI 解读". It deliberately reuses `pollForCompletion`, the same state
   * machine the timeline's own action uses: one `queued` means one thing on every surface. A refusal
   * (no judgment, not eligible, not ready, transport) never started a run, so it releases the action
   * instead of pretending something is in flight; the caller shows its own sentence for that case.
   */
  const requestItemAnalysis = async (itemId: string): Promise<NewsInterpretationRequestView> => {
    deps.setRequestState('loading')
    deps.setRequestFailure(undefined)
    const result = await deps.requestNewsInterpretation(itemId)
    if (result.state === 'queued' || result.state === 'in-flight') {
      await pollForCompletion(deps.latestEntryId())
      return result
    }
    if (result.state === 'already-available') {
      deps.setRequestState('already-available')
      void deps.load()
      return result
    }
    deps.setRequestState('idle')
    return result
  }

  const requestRefreshAnalysis = async (target?: AnalysisRunTargetKey): Promise<void> => {
    // The retry after a contract rejection lives in the analysis orchestrator, not here: it must
    // also cover scheduled runs and runs whose panel is closed, and it re-asks against the same
    // frozen snapshot. The poll simply keeps waiting while that second answer is produced.
    await enqueueRefresh(deps.latestEntryId(), undefined, target)
  }

  /**
   * 旧结论的语言与当前界面不同时，读者点的「重新生成」：同一事件组再跑一次，产生**新记录**。
   * 旧记录原样留着（结论可追溯）——这里从不覆盖已发布的东西。
   */
  const regenerateConclusion = async (eventGroupId: string): Promise<AnalysisRegenerateResult> => {
    return await enqueueRefresh(deps.latestEntryId(), eventGroupId)
  }
  return { requestInitialAnalysis, requestRefreshAnalysis, requestItemAnalysis, regenerateConclusion }
}
