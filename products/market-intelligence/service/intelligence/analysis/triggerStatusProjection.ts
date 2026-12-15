import { parseSignalEvidence, type SignalEvidence } from '../../../contracts/moduleSignalEvidence'
import { analysisTriggerSourcePolicy, isSignalTriggerKey } from './analysisTriggerSourcePolicy'
import { slotForTriggerKey, type AnalysisSessionSlot } from './analysisSchedulePolicy'
import { slotInstantAtOrBefore } from './analysisSlotCoverage'

/**
 * Projects the trigger decision that explains one timeline entry's run.
 *
 * This is how the panel answers "why did this analysis run — or not run". It returns tokens only:
 * the reason-code wording is product copy and lives in the renderer's i18n registry, because the
 * main process must not import renderer code.
 *
 * The attribution is per run, not per group. The projection used to hand every row the group's
 * newest explainable decision, so a row the reader produced by pressing 重新分析 showed the
 * staleness floor's wording: a repeated floor decision keeps its original `created_at` (the
 * ledger's dedupe key is group + trigger key + content hash), so the reader saw "结论已超过 8
 * 小时，保底刷新（前天 15:02 起）" under an analysis they had just asked for. Manual runs never
 * write a ledger row at all — the significance gate exempts them, because a human asking is not a
 * data question — so they could only ever be described by someone else's decision.
 *
 * The UI wording says "since <time>" rather than "at the last check" for the same dedupe reason:
 * an unchanged condition keeps the time it was first observed.
 */

export type TriggerStatusRow = Readonly<{
  triggerKey: string
  reasonCode: string
  decision: string
  createdAt: string
  /** Set when the decision was recorded for one specific run; that is the strongest attribution. */
  analysisRunId?: string | null
  /** 判定那一刻写下的读数（`moduleSignalEvidence` 的形状）；读者要知道「刚刚发生了什么」就靠它。 */
  evidenceJson?: string | null
  /** 去重键：修订档带 `:rev1` 后缀，正文那句「数被改了」靠它认出。 */
  changeHash?: string | null
}>

export type TriggerStatus = Readonly<{
  triggerKey: string
  reasonCode: string
  decidedAt: string
  /**
   * The open a session-slot run served, in local wall-clock terms. Without it the panel said
   * "欧洲盘开盘分析（16:00）" for a run that happened at 01:21 the next morning, and the reader had no
   * way to tell which open it was or that it was a catch-up.
   */
  slotOpenAt?: string
  /**
   * True when the run started visibly late for the open it served (beyond the one-minute wording
   * tolerance), i.e. it was a catch-up. The scheduling window (two hours) is not this judgement.
   */
  slotDelayed?: boolean
  /**
   * 规则信号那几行的依据：**哪条规则 + 哪个数据日 + 关键读数**（用户 2026-12-07：
   * 「触发也要说明，刚刚发生了什么事儿」）。
   *
   * 只从账本证据里取，取不到就不写数——「规则触发」四个字看不出是哪条规则、哪天。
   */
  signalBasis?: Readonly<{
    /** 规则 id（如 `etf-flow-anomaly`）；人话名字由渲染层的文案表给。 */
    ruleId: string
    /** 数据日（ETF 是交易日、稳定币是 UTC 数据日）；证据里没有就是 undefined。 */
    dataDay?: string
    /** 关键读数，最多两条；没有读数就是空数组（句子只写规则名 + 数据日）。 */
    readings: readonly Readonly<{ key: string; value: number }>[]
    /** 这一跑是「数据修订」那一档：被改的那一键与前后两个值（正文写「从 X 修到 Y」）。 */
    revision?: Readonly<{ key: string; previous: number; current: number }>
  }>
}>

/**
 * The run a timeline entry was published from: which run, what triggered it, and when it was queued.
 */
export type TriggerStatusRun = Readonly<{ id: string; triggerKey: string; queuedAt: string; completedAt?: string | null }>

export const triggerStatusPolicy = Object.freeze({
  version: 'marketAnalysisTriggerStatusPolicy.v1',
  /** Decisions the panel can explain; anything else would surface an untranslated token. */
  explainableReasonCodes: Object.freeze({
    significanceConfirmed: 'significance-confirmed',
    significanceBelowThreshold: 'significance-below-threshold',
    /**
     * 日历读不到时先放行一次。三种清单（服务端、renderer 白名单、文案表）必须同时有它，
     * 少一处这条判定就会被客户端静默丢掉。
     */
    calendarUnavailable: 'calendar-unavailable',
    /** 只由 provider 发布的"意外"驱动的那次分析（设计 145 §8 A）。 */
    providerSurpriseConfirmed: 'provider-surprise-confirmed',
    /**
     * 模块日上限（12 次）。与线日、全局各一个码：三个上限拒绝时读者要看到三种不同的补救方向，
     * 混成一个码就会有「以为整条线停了、其实只是这个模块到顶」。
     */
    // One per open: the panel explains a run by its reason code, so these are what make the three
    // session slots tellable apart in the timeline.
    sessionSlotAsia: 'session-slot-asia',
    sessionSlotEurope: 'session-slot-europe',
    sessionSlotUs: 'session-slot-us',
    invalidSignificanceInput: 'invalid-significance-input',
    /** Not a ledger decision: the reader asked, and that is its own explanation. */
    manualRequest: 'manual-request',
    // The module signal path's own reasons. Registered here because a code the panel cannot
    // translate is dropped on the way out — the timeline would then show a run with no reason at
    // all, which is exactly the "why did this not get analysed" question this list answers.
    signalHighTriggered: 'signal-high-triggered',
    signalMediumTriggered: 'signal-medium-triggered',
    /** 市场急动过闸：与通用那两个同义（规则触发），只是读者的动作落在盘面而不是某个指标上。 */
    marketStateSharpMove: 'market-state-sharp-move',
    /** 区间突破过闸：读者要去看位置（三日内高低沿），不是看某条指标的读数。 */
    marketStateRangeBreak: 'market-state-range-break',
    /** 判读换成另一个剧本：读者要去看的是「哪个剧本开始像了」。 */
    marketStateReadingFlip: 'market-state-reading-flip',
    /** 读到了但不像任何剧本：最该解释的一次，与「换成另一个剧本」是两个动作、两个码。 */
    marketStateNoMatch: 'market-state-no-match',
    /**
     * 周档：每周一次的环境判断（技术方案 184）。它不是某条规则过闸，读者要看的是「这周的
     * 环境变了没有」——所以单独一个码，不并进上面四条。
     *
     * 它在推送白名单里（`analysisConclusionPushPolicy.thresholdReasonCodes`），而白名单的守卫
     * 要求每个码渲染层都认得；三张表（这里、renderer 白名单、两语文案）少一处就红。
     */
    marketStateWeekly: 'market-state-weekly',
    /**
     * 每日兜底（2026-12-15）：`schedule.macro.daily` 到点自己跑，不判显著性。它同样在推送白名单里，
     * 三张表（这里、renderer 白名单、两语文案）必须同时有它，少一处这条判定就被客户端静默丢掉。
     */
    dailyMacroFallback: 'macro-daily-fallback',
    /** 一批信号的证据超过成员上限：这次没跑，且这一行就是「为什么没跑」。 */
    signalBatchOversized: 'signal-batch-oversized',
    signalFreezeUnavailable: 'signal-freeze-unavailable',
    /** 排上了、冻结作业却失败：读者要看到的是「这次没跑成」，不是「已排队」。 */
    signalFreezeJobFailed: 'signal-freeze-job-failed',
    // 冻结失败按临时/永久分了两个账本码（2026-12-02 收口 A）：投影不认就会把整行判定丢掉。
    signalFreezeJobFailedTransient: 'signal-freeze-job-failed-transient',
    signalFreezeJobFailedPermanent: 'signal-freeze-job-failed-permanent',
    /**
     * 同一条规则连续失败到退避：账本写的是它，读者要看到「先停下等人工」而不是一条没头绪的
     * 「没跑」。**2026-12-13 补登**：这个码早就在生产与两语文案里，唯独服务策略这张表漏了，
     * 于是三表逐字对齐的守卫红、而时间轴上这条拒绝也确实没有解释。
     */
    signalRepeatedFailureBackoff: 'signal-repeated-failure-backoff',
    /** 数据类：三日窗口中间断了一个交易日，规则没判——读者要等数据补齐或去看源。 */
    signalWindowNotConsecutive: 'signal-window-not-consecutive',
    /** 数据类：常态基线还不足 20 个交易日，倍数不可比。 */
    signalBaselineInsufficient: 'signal-baseline-insufficient',
    /** 判了但没到门槛：只在账本与详情，不上牌子（每天挂一个牌子等于没有牌子）。 */
    signalBelowBaseline: 'signal-below-baseline',
    // 舆情（2026-11-27 重新接上自动触发）。八个码一起登记：一个能跑、一个说不清为什么没跑，
    // 时间轴就会在「这条该不该分析」上留一片空白。
    sentimentStoryStrong: 'sentiment-story-strong',
    sentimentRulesEngine: 'sentiment-rules-engine',
    sentimentBelowMagnitude: 'sentiment-below-magnitude',
    sentimentMagnitudeAbsent: 'sentiment-magnitude-absent',
    sentimentNoStoryKey: 'sentiment-no-story-key',
    sentimentStale: 'sentiment-stale',
    sentimentBeforeEnabled: 'sentiment-before-enabled',
    sentimentInvalidTime: 'sentiment-invalid-time',
    /**
     * 本地小模型判过「不值得深读」（2026-12-09 的升级闸）。**2026-12-13 补登**：它是这条线真实
     * 会写的跳过码，此前只在两语文案里，服务策略与渲染白名单都没有——读者看到的就是一行没有
     * 解释的记录。
     */
    deepReadDeclined: 'deep-read-declined',
    /**
     * 正文缺失那条升级链排队的原因（2026-12-10）。它记在 `queued` 行上，与上面那些「没跑」的码
     * 不同：读者要看的是「它去取正文了」。同样在 2026-12-13 补登。
     */
    escalatedBodyMissing: 'escalated-body-missing',
    /**
     * 装配正常、账本行在，但库里没有这条新闻的判定时，模块闸记这一行并跳过
     * （2026-11-30，`b49e5ee18`）。它必须在这里：账本写的是它，投影读的也是它，少一处
     * 客户端就会把这条可见的拒绝静默丢掉。
     */
    sentimentNoJudgment: 'sentiment-no-judgment'
  }),
  /** Reasons that describe a moment rather than a condition the gate keeps re-observing. */
  oneOffReasonCodes: Object.freeze(['manual-request'] as readonly string[]),
  /**
   * Keys this plan introduced, judged by the significance gate, plus the one historical key the
   * schedule replaced: `startup.refresh` was the 6-hour catch-up's key, and rows recorded under it
   * would lose their explanation line if it were dropped here as well as from the gate.
   *
   * Module signals are not listed: there is one key per rule, so `isExplainableTriggerKey` accepts
   * the `signal.` prefix as well. Leaving them out of this array is what keeps "unknown key stays
   * unexplained" true for every other key.
   */
  explainableTriggerKeys: Object.freeze([...analysisTriggerSourcePolicy.gateEligibleTriggerKeys, 'startup.refresh']),
  manualTriggerKeys: ['manual.refresh', 'manual.initial'] as readonly string[]
})

/** True for a key whose decision this panel can explain: a registered key, or any module signal. */
export function isExplainableTriggerKey(triggerKey: string): boolean {
  return isSignalTriggerKey(triggerKey) || triggerStatusPolicy.explainableTriggerKeys.includes(triggerKey)
}

export function projectTriggerStatus(
  rows: readonly TriggerStatusRow[] | undefined,
  run: TriggerStatusRun | undefined,
  timeZone: string
): TriggerStatus | null {
  if (!run) return null
  const reasonCodes: readonly string[] = Object.values(triggerStatusPolicy.explainableReasonCodes)
  if (triggerStatusPolicy.manualTriggerKeys.includes(run.triggerKey)) {
    return withSlotOpen({ triggerKey: run.triggerKey, reasonCode: triggerStatusPolicy.explainableReasonCodes.manualRequest, decidedAt: run.queuedAt }, run, timeZone)
  }
  // Only registered keys are explainable, each from its own ledger rows: the gate writes them for
  // the data-driven sources, the restart compensation writes its own for a re-dispatched run.
  if (!isExplainableTriggerKey(run.triggerKey)) return null
  const decidedBy = run.completedAt ?? run.queuedAt
  const explainable = (rows ?? []).filter(row =>
    row.triggerKey === run.triggerKey &&
    reasonCodes.includes(row.reasonCode) &&
    // A decision taken after this run finished cannot have caused it.
    row.createdAt <= decidedBy)
  if (explainable.length === 0) return null
  // A decision that names this run outranks a same-key decision that merely precedes it in time:
  // that is what tells a restart compensation apart from a decision that happened to land first.
  const forThisRun = explainable.filter(row => row.analysisRunId === run.id)
  const candidates = forThisRun.length > 0 ? forThisRun : explainable.filter(row => !row.analysisRunId)
  if (candidates.length === 0) return null
  const latest = [...candidates].sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0]!
  const basis = signalBasisOf(latest)
  return withSlotOpen({
    triggerKey: latest.triggerKey,
    reasonCode: latest.reasonCode,
    decidedAt: latest.createdAt,
    ...(basis === undefined ? {} : { signalBasis: basis })
  }, run, timeZone)
}

/** 覆盖率那两个数不是「读数」：它们说窗口够不够，说「发生了什么」会把读者带偏。 */
const COVERAGE_KEYS: ReadonlySet<string> = new Set(['coveredDays', 'requiredDays'])

/**
 * 规则信号那一行的依据：**只念账本里真有的东西**。
 *
 * 账本行的 `evidenceJson` 是判定那一刻写下的形状（`moduleSignalEvidence`），这里只挑：
 * 规则 id（从触发键第三段取，和预算、账本同一个来源）、数据日（信号自己的 `observedAt` 的日期，
 * 不是这一轮扫描的时刻）、最多两条读数。证据读不出来时**只给规则 id**——不补一个看起来合理的数。
 */
function signalBasisOf(row: TriggerStatusRow): TriggerStatus['signalBasis'] {
  const evidence = row.evidenceJson === null || row.evidenceJson === undefined
    ? null
    : parseSignalEvidence(row.decision, row.evidenceJson)
  return signalBasisOfKey(row.triggerKey, evidence)
}

/**
 * 同一条依据的另一种入参：**触发键 + 已解析的证据**。
 *
 * 时间轴那一行（上面）与正文开头那句「刚刚发生了什么」读的是同一份账本证据，
 * 两处各拼一次就会出现「行里写 12-04、正文写 12-05」这种没人解释得了的差。
 */
export function signalBasisOfKey(
  triggerKey: string,
  evidence: SignalEvidence | null
): NonNullable<TriggerStatus['signalBasis']> | undefined {
  if (!isSignalTriggerKey(triggerKey)) return undefined
  const ruleId = triggerKey.split('.')[2]
  if (ruleId === undefined) return undefined
  if (evidence === null) return { ruleId, readings: [] }
  // 两种形状：`skipped` 是一行读数，`queued` 是一批信号；取第一条，与「这次为什么跑」同一件事。
  const reading = 'signals' in evidence ? evidence.signals[0] : evidence
  if (reading === undefined) return { ruleId, readings: [] }
  const values = (reading.values ?? {}) as Readonly<Record<string, number>>
  /**
   * 判读变化那两条规则要**四个字段一起**读（2026-12-09）：`readingChange`、`previousLanded`、
   * `previousScenarioIndex`、`scenarioIndex`。原来 `slice(0, 2)` 会把它们切掉几项，
   * 渲染层就拿不到「换成了哪一种」「之前落地过没有」。键是闭集，多带两个也不会串到别的规则。
   */
  const readingKeys = ['readingChange', 'previousLanded', 'previousScenarioIndex', 'scenarioIndex']
  const readings = Object.entries(values)
    .filter(([key, value]) => !COVERAGE_KEYS.has(key) && typeof value === 'number' && Number.isFinite(value))
    .filter(([key], index) => ruleId.startsWith('reading-')
      ? readingKeys.includes(key) || index < 2
      : index < 2)
    .map(([key, value]) => ({ key, value }))
  const observedAt = (reading as { observedAt?: string }).observedAt
  return {
    ruleId,
    ...(typeof observedAt === 'string' && observedAt.length >= 10 ? { dataDay: observedAt.slice(0, 10) } : {}),
    readings
  }
}

/**
 * Adds which open a session-slot run served, and whether it was a catch-up.
 *
 * The open is derived from the run's own queue time — the most recent occurrence of that slot at or
 * before it — rather than from the ledger's day token, which records the day of *delivery*: a 16:00
 * open served at 01:21 the next morning would otherwise be reported as an open that had not happened
 * yet.
 */
function withSlotOpen(status: TriggerStatus, run: TriggerStatusRun, timeZone: string): TriggerStatus {
  const catchUp = slotCatchUpOf(status.triggerKey, run.queuedAt, timeZone)
  if (catchUp === undefined) return status
  return { ...status, slotOpenAt: catchUp.slotOpenAt, slotDelayed: catchUp.slotDelayed }
}

/**
 * 这一跑服务的是哪个开盘、以及是不是迟到补跑。**判据只有这一份**。
 *
 * 时间轴那一行（`withSlotOpen`）与殿上那一行的 `lateCatchUp` 都调它：两处各写一遍，
 * 读者就会在同一件事上看到两种说法（「晚了 3 小时」与「准时」）。
 *
 * **可见判据**（产品经理 2026-12-15 拍）：开跑晚于开盘就算迟到补跑，秒级抖动按 60 秒容忍；
 * 两小时的覆盖窗只留在调度里决定「这一场还补不补」，不上屏、不做可见判据。旧实现用 2 小时，
 * 同一次晚 30 分钟的开跑会在抽屉里写「否」、在时间轴上写「这次晚 30 分开跑」——同一件事两个答案。
 *
 * 读不出开盘时刻就返回 `undefined`——**不返回 `false`**：那会把「算不出」说成「准时」。
 */
const visibleSlotLatenessToleranceMs = 60_000

/** 同一判据的按场次入口：殿行只存了 `session`，不必把触发键拼回来再解析一遍。 */
export function sessionSlotCatchUpOf(
  slot: AnalysisSessionSlot,
  queuedAt: string,
  timeZone: string
): Readonly<{ slotOpenAt: string; slotDelayed: boolean }> | undefined {
  const open = slotInstantAtOrBefore(slot, new Date(queuedAt), timeZone)
  if (!open) return undefined
  return {
    slotOpenAt: open,
    slotDelayed: Date.parse(queuedAt) - Date.parse(open) >= visibleSlotLatenessToleranceMs
  }
}

export function slotCatchUpOf(
  triggerKey: string,
  queuedAt: string,
  timeZone: string
): Readonly<{ slotOpenAt: string; slotDelayed: boolean }> | undefined {
  const slot = slotForTriggerKey(triggerKey)
  if (!slot) return undefined
  return sessionSlotCatchUpOf(slot, queuedAt, timeZone)
}
