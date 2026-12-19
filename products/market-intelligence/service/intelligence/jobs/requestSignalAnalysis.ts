import type { JobRuntime } from '@platform/jobs'
import type { AnalysisRun, EventGroup, EventGroupType } from '@capabilities/briefing/browser'
import { REPEATED_FAILURE_BACKOFF_REASON, repeatedFailureBackoffOf } from '../analysis/analysisRepeatedFailureBackoff'
import { queuedSignalEvidence, type SignalWithWindow } from '../../../contracts/moduleSignalEvidence'
import { signalTriggerKey, type ModuleSignal, type SignalWindow } from '@capabilities/briefing/browser'
import { eventGroupPolicy } from '../analysis/eventGroupService'
import { phaseForSignalTriggerKey } from '../analysis/analysisTriggerSourcePolicy'
import { decideSignalRevision, signalRevisionPolicy } from '../analysis/analysisSignalRevisionPolicy'
import { isRetryableRun, signalRunRetryPolicy } from '../analysis/analysisSignalRunRetryPolicy'
import { interpretationKindForGroup } from '../analysis/analysisInterpretationKind'
import { isSignalLedgerError, signalLedgerErrorCodes } from '../../../contracts/signalLedgerErrors'
import { decideSignalWake } from '../analysis/signalWakeCooldown'
import { itemIdOfStoryKey } from '@capabilities/intelligence'
import { signalTriggerRetryPolicy, type MarketAnalysisRepository } from '../store/marketAnalysisRepository'
import { FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB } from './marketAnalysisJobIds'

/**
 * 最后一跳的接收端：把一条模块信号变成一次可排队的分析。
 *
 * 三条自动入口原来都锚在情报条目上（`requestInitialMarketAnalysis` 没有合格条目就抛
 * `analysis-not-eligible`），所以「规则命中」永远走不到分析。这一层补的就是那一段：信号不需要
 * 条目，它有自己的组、自己的账本行，入队以后和别的触发一样过闸门（事件线额度）。
 *
 * 不在这里做的事，说清楚免得实现时又被塞进来：
 * - **不判阈值**：严重度是规则给的，低档根本不该到这里（这里只接受 medium / high）。
 * - **不判去重**：`changeHash` 由规则线按「模块/规则/资产/桶」算出，账本唯一键再挡一次。
 * - **不判额度**：额度在闸门里（`analysisSignificanceGate`），这里只保证它看到的是事件线。
 * - **不做单飞以外的合并**：同一组已有在跑的 freeze/run 就不再入队；同刻多条信号合并成一次
 *   运行是扫描层的职责（04 §11），不是这一层的。
 *
 * 行先写、后入队：入队失败立刻把这一行翻成 `skipped` + `signal-freeze-unavailable`——没花出去的
 * 调用不能算花掉（否则一次入队失败会白扣一次事件线额度）。
 */

/**
 * One batch of signals for one module group: one ledger row and one run carry all of them.
 *
 * The batch shape exists because the accounting unit is a run, not a signal: writing one row per
 * signal would count three model calls for one, and the budget would inflate by exactly the number
 * of signals that arrived together (r9 08 §8). A single signal is a batch of one.
 */
export type SignalAnalysisRequest = Readonly<{
  /** Same module, same tick; the trigger key and the dedupe key come from the most severe one. */
  signals: readonly SignalWithWindow[]
  /** 牌子所属的板子；复用既有 `EventGroupType`，不新增枚举（OI→funding、ETF→capital）。 */
  groupType: EventGroupType
  /**
   * 这一批信号分析的那一场发布（`eventKey`）。只有日历发布路径给；
   * 它随冻结载荷落进运行行，校验宏观档据此要那三条发布读数。
   */
  eventKey?: string
  /**
   * 调用方**显式**要求允许重试的拒绝原因（只加宽，不放宽默认）。
   *
   * 日历发布的到点扫描用这一项：额度被拒的那一行还在发布窗口内，额度下一拍可能就回来了
   * （观察模式期间更是必然），所以它要能把同一行再交一次。默认集合
   * （`signalTriggerRetryPolicy`）不放宽——否则额度类拒绝也会每分钟
   * 重试一次，噪声换个形式回来。
   */
  retryRefusedReasons?: readonly string[]
}>

export type SignalAnalysisOutcome =
  | Readonly<{ state: 'queued'; groupId: string; attemptLedgerId: string; jobRunId: string }>
  | Readonly<{ state: 'disabled' }>
  | Readonly<{ state: 'in-flight'; groupId: string }>
  /**
   * 这个桶已经有过一条记录，且不允许重试：同一件事不再入队。
   *
   * 账本唯一键 (group, triggerKey, changeHash) 才是这件事的判据：它挡住了第二行，但入队发生在
   * 写行之后，所以只靠它挡不住第二次入队；单飞又只在第一次还没跑完时有效。缺了这一道，同一
   * 桶迟到一条修订数据就会跑第二次分析，而账本仍只有一行——花了两次钱算了不到两次。
   *
   * 判据读的是**库里的行**，不是进程内的集合：重启后同一个桶再被读到，仍然要拦住。
   */
  | Readonly<{ state: 'duplicate'; groupId: string; attemptLedgerId: string }>

export type SignalAnalysisService = (request: SignalAnalysisRequest) => Promise<SignalAnalysisOutcome>

/**
 * 按规则换「允许」码：只登记读者该看到另一句话的规则。
 *
 * 键是「模块 + ruleId 前缀」，不是模块：同一个模块里不同规则的读者动作不同（急动看盘面、区间突破
 * 看位置），用模块做键就必然把两句话压成一个码。没有条目的规则沿用按严重度的那两个码，
 * OI / ETF / 舆情一字不动。
 *
 * **这张表就是写入点**：`queuedReasonCodeOf` 是唯一读它的地方，用例按表逐条跑真写入——登记了却
 * 写不出来，当场红。空码这条坑已经踩过两次。
 */
/**
 * 一批信号的证据超过 `maximumMemberKeys` 时的具名原因（2026-12-02）。
 *
 * 这一行是**兜底留痕**：切批之后不该再出现；出现就等于「切批被改坏」或「有人又拼了一个超大批次」，
 * 时间轴上要能读到这句话，而不是像当天那样连一行都没有。
 */
export const signalBatchOversizedReasonCode = 'signal-batch-oversized' as const

const queuedRuleReasonCodes: readonly Readonly<{ moduleId: string; ruleIdPrefix: string; code: string }>[] = Object.freeze([
  Object.freeze({ moduleId: 'market-state', ruleIdPrefix: 'sharp-move', code: 'market-state-sharp-move' }),
  Object.freeze({ moduleId: 'market-state', ruleIdPrefix: 'range-break', code: 'market-state-range-break' }),
  Object.freeze({ moduleId: 'market-state', ruleIdPrefix: 'reading-flip', code: 'market-state-reading-flip' }),
  Object.freeze({ moduleId: 'market-state', ruleIdPrefix: 'reading-no-match', code: 'market-state-no-match' }),
  // 新闻线第二条升级路径（正文缺失 → 升申猴，用户 2026-12-10）：读者与复盘要能一眼看出
  // 「这次不是模型判值得深读，而是我们连正文都没拿到」。
  Object.freeze({ moduleId: 'news-sentiment', ruleIdPrefix: 'body-missing', code: 'escalated-body-missing' })
])

export const signalAnalysisPolicy = Object.freeze({
  version: 'marketAnalysisSignalEntry.v1',
  /** 与条目组同一个复盘窗口：信号组只当锚，不参与条目路径的关闭/继任。 */
  mergeKeyPrefix: 'signal' as const,
  /** 入队失败写进那一行的原因码——与仓库的「可重试」判定同一份常量，不另抄一遍。 */
  // 具名常量，不靠数组顺序取串：谁调整集合顺序都不该把写进账本的原因码换掉。
  freezeUnavailableReasonCode: 'signal-freeze-unavailable' as const,
  /** 账本行先写的「允许」原因码，按严重度二选一（没登记模块码的模块走这一条）。 */
  queuedReasonCodes: Object.freeze({ medium: 'signal-medium-triggered', high: 'signal-high-triggered' }),
  queuedRuleReasonCodes
})

/** 这次运行在账本上写哪个「允许」码：规则码优先，没有就是按严重度那个。 */
export function queuedReasonCodeOf(signal: Readonly<Pick<ModuleSignal, 'moduleId' | 'ruleId' | 'severity'>>): string {
  const byRule = queuedRuleReasonCodes.find(entry =>
    entry.moduleId === signal.moduleId && signal.ruleId.startsWith(entry.ruleIdPrefix))
  if (byRule !== undefined) return byRule.code
  // 低档按设计不叫分析（只打牌子）：到这里就没有一个诚实的「允许」码可写，宁可不写。
  if (signal.severity === 'low') throw new Error('analysis-invalid-request')
  return signalAnalysisPolicy.queuedReasonCodes[signal.severity]
}

export function createSignalAnalysisRequest(deps: Readonly<{
  repository: MarketAnalysisRepository
  jobRuntime: Pick<JobRuntime, 'enqueueDefinition' | 'listRuns'>
  now: () => string
  idFactory: () => string
  /** The capability's switch. Off means no group, no row, no queue — "关闭" must leave nothing behind. */
  isEnabled: () => Promise<boolean>
}>): SignalAnalysisService {
  return async (request) => {
    assertSignalRequest(request)
    if (!await deps.isEnabled()) return { state: 'disabled' }
    const primary = primarySignal(request.signals)
    const group = findOrCreateGroup(primary, request.groupType, request.eventKey)
    const triggerKey = requestTriggerKey(primary.signal)
    // 单飞必须在「抢行」之前：先抢到行再被判在飞退出，那一行会永远算作已花额度却没入队。
    // 信号每次采样都会重算一次，没有这道，同一个桶会进两次。
    const activeFreeze = deps.jobRuntime.listRuns({
      handlerId: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB,
      statuses: ['queued', 'running'],
      payload: { eventGroupId: group.id },
      limit: 1
    })
    const inFlightRun = deps.repository.listRuns().some((run: AnalysisRun) =>
      run.eventGroupId === group.id && (run.status === 'queued' || run.status === 'running'))
    if (activeFreeze.length > 0 || inFlightRun) return { state: 'in-flight', groupId: group.id }
    // 一次动作同时判「新建还是已存在」：唯一键是判据，先查再写会在两步之间留下并发窗口。
    //
    // 拼证据说明这一批「由哪些信号组成」。它有一条硬上限（`maximumMemberKeys`）：超了就是
    // `signal-evidence-shape-mismatch`。切批之后正常不会超，但**超了必须留下可见记录**——
    // 2026-12-02 舆情那条线就是因为这里只抛错、账本一行不写，用户问「为什么没有舆情解读」
    // 时查了半天。所以先落一行 skip（具名原因），再把错误抛出去。

    // 舆情档：这一批的主信号带着 story 键，条目 id 就在里面。别的模块不带（不是猜，是没有）。
    const triggeredItemId = primary.signal.moduleId === 'news-sentiment'
      ? itemIdOfStoryKey(primary.signal.dedupeKey)
      : undefined
    // 同一条**故事**连续失败就先停下（用户 2026-12-08）：判据是 `(triggerKey, 组)` 而不是
    // 光看 triggerKey——新闻一个故事一个组，一条坏故事不许把别的故事一起关掉。
    // 冷却有上限：到点允许一次试探，成功清零、再失败翻倍（判据全在 `repeatedFailureBackoffOf` 一处）。
    const backoff = repeatedFailureBackoffOf(deps.repository.listRuns(), {
      triggerKey, eventGroupId: group.id, now: deps.now(), storyKey: primary.signal.dedupeKey
    })
    if (backoff.state === 'backoff') {
      const backoffId = `mi-ledger-${deps.idFactory()}`
      // 账本的 changeHash 已经带着故事键（`<story>#backoff`）；**下次允许试探的时刻**在行上没地方放，
      // 所以落一条结构化日志，读者问「为什么这条不跑」时能指到一个时间。
      console.log(JSON.stringify({
        marker: 'MI_ANALYSIS_SIGNAL_BACKOFF', triggerKey, eventGroupId: group.id,
        storyKey: primary.signal.dedupeKey, consecutiveFailures: backoff.consecutiveFailures,
        cooldownUntil: backoff.cooldownUntil
      }))
      deps.repository.appendTriggerLedger({
        id: backoffId, eventGroupId: group.id, triggerKey,
        changeHash: `${primary.signal.dedupeKey}#backoff`, decision: 'skipped',
        reasonCode: REPEATED_FAILURE_BACKOFF_REASON, snapshotHash: null, analysisRunId: null, createdAt: deps.now()
      })
      return { state: 'duplicate', groupId: group.id, attemptLedgerId: backoffId }
    }
    /**
     * **唤起去重窗**（用户 2026-12-10 方案 3 的第二层，兜底）：同一规则同一资产 60 分钟内只唤起一次。
     *
     * 主判据是市场状态那条线的**状态机**（一次突破只报一次，回区间内再穿出才算下一次）；
     * 所以 `range-break-*` 这两条**不套时间窗**——否则会出现「状态机判这是新突破、时间窗说不行」
     * 的双重计时（Chief 2026-12-10 明确提醒）。这里只兜「反复进出、每次幅度都不大」的抖动。
     *
     * 被挡的那次不跑分析，但**要留具名原因**（`market-state-cooldown`），可查、不推送；
     * 也不刷新窗口（判据里只看 `queued` 行）。
     */
    const ledgerRows = deps.repository.listTriggerLedger?.(group.id) ?? []
    // 同一个 `dedupeKey` 已经落过账：那是**账本唯一键**的活（同一次触发只跑一次），
    // 交给下面那次 `appendSignalTrigger` 去判重复，这里不插一脚、也不多写一行。
    const sameTriggerAlreadyLedgered = ledgerRows.some(row => row.changeHash === primary.signal.dedupeKey)
    if (!sameTriggerAlreadyLedgered && !isStateMachineWakeKey(triggerKey)) {
      const decided = decideSignalWake({
        triggerKey,
        now: deps.now(),
        rows: ledgerRows.map(row => ({ triggerKey: row.triggerKey, decision: row.decision, createdAt: row.createdAt }))
      })
      if (!decided.wake) {
        const cooledId = `mi-ledger-${deps.idFactory()}`
        deps.repository.appendTriggerLedger({
          id: cooledId, eventGroupId: group.id, triggerKey,
          changeHash: `${primary.signal.dedupeKey}#cooldown`, decision: 'skipped',
          reasonCode: decided.reasonCode, snapshotHash: null, analysisRunId: null, createdAt: deps.now()
        })
        return { state: 'duplicate', groupId: group.id, attemptLedgerId: cooledId }
      }
    }
    const evidence = queuedSignalEvidence(request.signals)
    const reasonCode = queuedReasonCodeOf(primary.signal)
    let claimed: ReturnType<typeof deps.repository.appendSignalTrigger>
    try {
      claimed = deps.repository.appendSignalTrigger({
        id: `mi-ledger-${deps.idFactory()}`,
        eventGroupId: group.id,
        triggerKey,
        changeHash: primary.signal.dedupeKey,
        reasonCode,
        evidence,
        createdAt: deps.now()
      })
    } catch (error) {
      // 证据超成员上限：这条行写不进去，于是「这次为什么没跑」也没有任何记录。
      // 2026-12-02 舆情那条线就这样静默了几天。这里补一行具名 skip，再把错误抛出去。
      if (isSignalLedgerError(error, signalLedgerErrorCodes.shapeMismatch)) {
        deps.repository.appendTriggerLedger({
          id: `mi-ledger-${deps.idFactory()}`,
          eventGroupId: group.id,
          triggerKey,
          // 拒收行不能占用这批信号自己的去重键：否则真正的 queued 行再也写不进来。
          changeHash: `${primary.signal.dedupeKey}#batch-refused`,
          decision: 'skipped',
          reasonCode: signalBatchOversizedReasonCode,
          snapshotHash: null,
          analysisRunId: null,
          createdAt: deps.now()
        })
      }
      throw error
    }
    if (!claimed.created) {
      // 已存在时只有一种情况还能再叫一次分析：上次是**入队失败**（那行没花出去）。
      // `previous === null` 是「行在写与读之间被删了」的竞态，按未抢到处理，fail closed。
      // 已存在时能再叫一次的条件：上次落的是**临时性**原因（集合见 `signalTriggerRetryPolicy`）。
      // `previous === null` 是「行在写与读之间被删了」的竞态，按未抢到处理，fail closed。
      const previousReason = String(claimed.previous?.reasonCode)
      const retryable = claimed.previous?.decision === signalTriggerRetryPolicy.decision &&
        ((signalTriggerRetryPolicy.reasonCodes as readonly string[]).includes(previousReason) ||
          (request.retryRefusedReasons ?? []).includes(previousReason))
      if (!retryable) {
        /**
         * **补跑**（用户 2026-12-08 真缺陷）：账本行写好了，但它指向的那次运行**没跑成**——
         * 2026-12-08 早 00:20 用户重启，运行变成 `analysis-run-interrupted`，之后每 15 分钟的扫描
         * 都因为「账本里已有行」判重复，一整天一条分析都没有。
         *
         * 判据只看库里的运行状态（重启后要能补），每个数据日最多补一次：`:retry1` 键存在就止。
         */
        const previousRunId = claimed.previous?.analysisRunId
        const previousRun = previousRunId === null || previousRunId === undefined ? undefined : deps.repository.getRun(previousRunId)
        if (isRetryableRun(previousRun)) {
          const retried = deps.repository.appendSignalTrigger({
            id: `mi-ledger-${deps.idFactory()}`,
            eventGroupId: group.id,
            triggerKey,
            changeHash: `${primary.signal.dedupeKey}${signalRunRetryPolicy.retryKeySuffix}`,
            reasonCode,
            evidence,
            createdAt: deps.now()
          })
          // 补跑那行已经在（当天补过一次）：不再补——一次中断不该变成无限重试。
          if (!retried.created) return { state: 'duplicate', groupId: group.id, attemptLedgerId: retried.id }
          claimed = retried
        } else {
        /**
         * **数据修订**（用户 2026-12-08 拍板 A 方案）：同一数据日、同一规则，数被改了且改得够大，
         * 允许再跑一次。案例：ETF 12-04 那天先跑过一次（4.8 亿），T+1 补报把它改成 10.6 亿，
         * 通知照发、分析却被去重吞掉，读者只看到「有新数据」没有任何解读。
         *
         * 判据只在 `decideSignalRevision` 一处；这里只负责用 `:rev1` 键再抢一行——抢不到
         * （当天已经修订过）就照旧算重复，一天最多一次修订。
         */
        const revision = decideSignalRevision({
          previousValues: claimed.previous?.values,
          currentValues: primary.signal.values
        })
        if (!revision.revision) return { state: 'duplicate', groupId: group.id, attemptLedgerId: claimed.id }
        const revised = deps.repository.appendSignalTrigger({
          id: `mi-ledger-${deps.idFactory()}`,
          eventGroupId: group.id,
          triggerKey,
          changeHash: `${primary.signal.dedupeKey}:rev${signalRevisionPolicy.maximumRevisionsPerDay}`,
          reasonCode,
          evidence,
          createdAt: deps.now()
        })
        // 当天已经修订过（rev1 行在）：这一次仍算重复——「又改了」不值得第二条解读。
        if (!revised.created) return { state: 'duplicate', groupId: group.id, attemptLedgerId: revised.id }
        claimed = revised
        }
      } else try {
        deps.repository.rewriteSignalTrigger(claimed.id, { decision: 'queued', reasonCode, evidence, deliveredAt: deps.now() },
          // 显式请求只加宽它自己点名的那些原因；不给就是全局那份集合。
          [...signalTriggerRetryPolicy.reasonCodes, ...(request.retryRefusedReasons ?? [])])
      } catch (error) {
        // 只吞「守卫拒绝」这一种：另一个调用方已经抢到这次重试（CAS），按重复处理。
        // 其余一律往上抛——最要紧的是 evidence 形状不符，那是我们拼错了，绝不能伪装成
        // 「去重生效」：一旦被吞掉，真 bug 会以正常分支的样子活下去，谁也不报错。
        if (!isSignalLedgerError(error, signalLedgerErrorCodes.rewriteRefused)) throw error
        return { state: 'duplicate', groupId: group.id, attemptLedgerId: claimed.id }
      }
    }
    const attemptLedgerId = claimed.id
    try {
      const job = await deps.jobRuntime.enqueueDefinition({
        id: `market-analysis:signal-freeze:${group.id}`,
        owner: 'product',
        productId: 'market-intelligence',
        handlerId: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB,
        title: 'Freeze signal analysis snapshot',
        trigger: { kind: 'manual' },
        // 相位跟着规则名走（`phaseForSignalTriggerKey`）：日历发布的首份是 `initial`、复盘是
        // `review`，其余信号仍是对已有判断的修正。写死 `correction` 会让时间轴的 review 分支
        // 永远不命中（2026-12-02 库里 15 条日历 run 全是 correction）。
        payload: {
          // **哪条线由组类型决定，不在这里写死**（用户 2026-12-07：自动触发也按新闻解读）。
          // 舆情强档的组是 sentiment 组，于是自动那份与读者右键那份是同一套提示词、同一套校验、
          // 同一份证据——两条链只在「准入」与「去向」上不同，不再各写一篇。
          // 判据复用 `interpretationKindForGroup`（与手动入口同一个函数），不在这里另写一份。
          // 信号组必须按**模块身份**分线：fear-greed 与 news-sentiment 同属 sentiment 板，
          // 只看 groupType 会把 fear-greed 的 correction 送进新闻评分链（2026-12-19 真库两条空标题）。
          analysisKind: interpretationKindForGroup(group, deps.repository, { moduleId: primary.signal.moduleId }),
          // 徽记来源：这一批信号属于哪个模块。冻结作业把它原样带到运行行上，不在这里另算一次。
          moduleId: primary.signal.moduleId,
          // 舆情这条腿必须把「哪条新闻」带进去（用户 2026-12-02：解读要围绕那条新闻）。
          // 条目 id 从这一批的主信号去重键（`story:<日>:<itemId>`）解出来；解不出就不带，
          // 由冻结那一步按「这条没记录是哪条新闻」处理——不猜。
          ...(triggeredItemId === undefined ? {} : { triggeredItemId }),
          ...(request.eventKey === undefined ? {} : { triggeredEventKey: request.eventKey }),
          eventGroupId: group.id,
          triggerKey,
          analysisPhase: phaseForSignalTriggerKey(triggerKey),
          // **冻结的 asOf 是「这次入队的时刻」，不是信号自己的观测时刻**（架构师 2026-12-02 实测）：
          // 舆情信号的 `observedAt` 是新闻 `publishedAt`，而判定按 `scored_at <= asOf` 取。
          // 评分总晚于发布几分钟（实例：发布 11:19:24、评分 11:24:32.850），于是冻结永远取不到判定
          // → `news-trigger-evidence-missing:verdict-missing` → 作业失败。事件时刻仍由 `observedAt`
          // 表达（快照事实、触发状态行都读它），两者不是同一个值，不许合并。
          asOf: deps.now(),
          attemptLedgerId
        }
      })
      return { state: 'queued', groupId: group.id, attemptLedgerId, jobRunId: job.id }
    } catch (error) {
      // 没花出去就不算花掉：这一行本来要算一次事件线调用，现在它不是了。
      deps.repository.updateTriggerLedgerDecision(attemptLedgerId, 'skipped', signalAnalysisPolicy.freezeUnavailableReasonCode)
      throw error
    }
  }

  function findOrCreateGroup(primary: SignalWithWindow, groupType: EventGroupType, releaseKey?: string): EventGroup {
    const mergeKey = signalGroupMergeKey(primary.signal.moduleId, primary.signal.observedAt, primary.signal.dedupeKey, releaseKey)
    const existing = deps.repository.findEventGroupByMergeKey(mergeKey)
    if (existing) return existing
    // 信号不是条目：`eventRefs` 留空比塞一个假 itemId 诚实。组只当锚：其余模块的 `mergeKey`
    // 带 UTC 日，免得和昨天的组撞唯一键；舆情带的是那条新闻自己的 story 键，两条新闻不会撞组。
    const createdAt = deps.now()
    const group: EventGroup = {
      id: `mi-eg-${deps.idFactory()}`,
      schemaVersion: 1,
      status: 'open',
      groupType,
      mergeKey,
      firstObservedAt: primary.signal.observedAt,
      lastObservedAt: primary.signal.observedAt,
      reviewDeadlineAt: new Date(Date.parse(primary.signal.observedAt) + eventGroupPolicy.reviewWindowMs).toISOString(),
      eventRefs: [],
      triggerCount: 0,
      reviewCount: 0,
      currentSummaryId: null,
      supersededByGroupId: null,
      revision: 1,
      createdAt,
      updatedAt: createdAt
    }
    deps.repository.appendEventGroup(group)
    return group
  }
}

/**
 * 组键：`<前缀>|<模块 id>|<锚>`。
 *
 * 锚有两档，按模块定：
 * - **舆情**：锚是**哪一条新闻**（信号自己的去重键 `story:<日>:<itemId>`）。2026-12-02 的事故是
 *   一天一个组：13:46 那一拍扫到 114 条、够格 110 条，全落进当天那个已经跑过的组里，其余批次
 *   全走 `duplicate`，`queued:0`、账本一行不写。用户要的是「每条新闻都出解读」，所以一条一锚。
 * - **其余模块**：锚仍是 UTC 日（一天一组，行为不变）。
 *
 * 舆情这一档取不到 story 键时退回按日锚——这是**退路**，不是正常路径：老信号没有可用于成组的
 * 去重键时，宁可落回今天的旧行为（按日合组），也不据一个编出来的键建组。取到的是别的形状的
 * 去重键（不是 `story:`）同样退回，理由相同：那个键不代表「哪一条新闻」。
 */
export function signalGroupMergeKey(moduleId: string, observedAt: string, storyKey?: string, releaseKey?: string): string {
  const story = typeof storyKey === 'string' && storyKey.startsWith('story:') ? storyKey : undefined
  if (moduleId === 'news-sentiment' && story !== undefined) {
    return [signalAnalysisPolicy.mergeKeyPrefix, moduleId, story].join('|')
  }
  // **日历发布同样一条发布一个组**（2026-12-03 用户报「21:30 那场没有解读」）：
  // 按天折叠时所有宏观发布共用 11-29 那个组，组里早有结论 → 新发布被判 `analysis-already-available`
  // → 没有解读。锚换成这场发布自己的键（`eventKey`），首份与复盘自然同组、换一场就是新组。
  const release = typeof releaseKey === 'string' && releaseKey.trim().length > 0 ? releaseKey.trim() : undefined
  if (moduleId === 'macro-calendar' && release !== undefined) {
    return [signalAnalysisPolicy.mergeKeyPrefix, moduleId, release].join('|')
  }
  return [signalAnalysisPolicy.mergeKeyPrefix, moduleId, observedAt.slice(0, 10)].join('|')
}

/**
 * 收下的请求必须是**能排队的**信号。
 *
 * 键由契约的 `signalTriggerKey` 拼（两段齐全才拼得出来），所以 `signal.debug` 这种没有规则名的
 * 形状在这里直接拒绝；低档只显示牌子、不叫分析，进来就等于让「只展示」也花一次模型调用。
 */
function assertSignalRequest(request: SignalAnalysisRequest): void {
  if (request.signals.length === 0) throw new Error('analysis-invalid-request')
  const moduleId = request.signals[0]!.signal.moduleId
  for (const entry of request.signals) {
    // One batch is one module group; mixing modules would make the trigger key and the group lie.
    if (entry.signal.moduleId !== moduleId) throw new Error('analysis-invalid-request')
    requestTriggerKey(entry.signal)
    if (entry.signal.severity !== 'medium' && entry.signal.severity !== 'high') throw new Error('analysis-invalid-request')
    if (!Number.isFinite(Date.parse(entry.signal.observedAt))) throw new Error('analysis-invalid-request')
    // 两档读取失败与「事件已有别人的键接管」都不该叫分析：前者是数据没到，花一次调用只会得到
    // 一份「我不知道」；后者由 `calendar.refresh` 那条线负责，再跑一次就是同一件事花两次钱。
    if (entry.signal.readiness !== 'available') throw new Error('analysis-invalid-request')
    if (entry.signal.triggerOwner !== 'module-signal') throw new Error('analysis-invalid-request')
  }
}

/**
 * The one signal the row and the run are named after: most severe, then earliest.
 *
 * The ledger keeps one row, so exactly one trigger key and one dedupe key can be stored. Choosing
 * the most severe matches the prompt's own truncation order, so the "main" signal the panel shows
 * is the one whose key the row carries.
 */
function primarySignal(signals: readonly SignalWithWindow[]): SignalWithWindow {
  return [...signals].sort((left, right) =>
    severityOrder(left.signal.severity) - severityOrder(right.signal.severity) ||
    left.signal.observedAt.localeCompare(right.signal.observedAt))[0]!
}

function severityOrder(severity: ModuleSignal['severity']): number {
  return severity === 'high' ? 0 : severity === 'medium' ? 1 : 2
}

/** The one key the signal is queued under; a signal without a complete key cannot be queued. */
function requestTriggerKey(signal: ModuleSignal): string {
  const key = signalTriggerKey(signal.moduleId, signal.ruleId)
  if (!key) throw new Error('analysis-invalid-request')
  return key
}

/** 状态机已接管的规则：时间窗不套（避免双重计时）。 */
function isStateMachineWakeKey(triggerKey: string): boolean {
  return triggerKey.startsWith('signal.market-state.range-break-')
}
