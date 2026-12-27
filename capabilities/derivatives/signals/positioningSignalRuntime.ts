/**
 * 戌狗先行触发的发射 / 日常读数 / 作业调度（2026-12-24 X5/X6）。
 *
 * - 先行触发：从这一次的冻结快照事实求值（`positioningTriggerEvaluation`），命中只进 zsh 例行流水；
 *   ModuleSignal 走既有信号扫描（同一个 producer 注册口），不新开事件 id、不加独立开关。
 *   持久状态签名闸门（2026-12-27）：同 rule+asset 的状态签名未变不再产 ModuleSignal/AI/推送，
 *   状态变化才产并带 `values.stateChanged=1`（平台冷却旁路）；规则命中不再另发 `signal.triggered`
 *   通知，一个命中只由 AI 结论推一条；
 * - 日常读数：每 15 分钟一行；落在结算点后 15 分钟内的是完整版；**不调模型、不推手机、不写工作记录**
 *   （只进 zsh 例行流水）；只有跨档（`crossedTiers`）才在信号侧产一条 `positioning-reading-cross`，由扫描调一次模型；
 *   跨档按一般状态变化（不带 stateChanged、同资产 18h 间隔、只保留仓位档与费率档）；
 * - 失败：只进 zsh 例行流水（带失败原因），不写工作记录、不推；超过新鲜期的信号不推（`freshnessMs`）。
 *
 * 本文件不自己读外网：所有读数由 `PositioningSignalReads` 注入；调度只经 `platform/jobs`。
 */
import type { JobRuntime } from '@platform/jobs'
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'
import {
  buildSignalDedupeKey,
  moduleSignalContract,
  withRuleWindow,
  type ModuleSignal,
  type SignalWithWindow
} from '@capabilities/shared-contracts'

import { DERIVATIVES_NOTIFICATION_EVENT_IDS, POSITIONING_SIGNAL_JOB_ID, derivativesJobId } from '../contracts/derivativesIdentity'
import {
  crossedTiers,
  evaluateDailyTiers,
  evaluateLeadingTriggers,
  isSettlementReading,
  type PositioningGateState,
  type PositioningTierSnapshot,
  type PositioningTriggerGap,
  type PositioningTriggerHit
} from '../analysis/positioningTriggerEvaluation'
import { readPositioningGateState, type PositioningSignalReads } from './positioningGateState'
import { renderPositioningTrigger, triggerTitleOf } from './positioningTriggerCopy'

export { renderPositioningTrigger } from './positioningTriggerCopy'
import {
  appendPositioningDailyStreamLine,
  appendPositioningReadFailedStreamLine,
  appendPositioningTriggerStreamLine
} from './positioningSignalStreamLine'
import {
  positioningSettlementPointsOf,
  type PositioningSettlementEnqueueOutcome
} from './positioningSettlementTrigger'
import {
  POSITIONING_LEADING_TRIGGER_RULE_IDS,
  classifyPositioningLeadingAttention,
  classifyPositioningLiquidationGeneral,
  createMemoryPositioningTriggerSignatureStore,
  currentPositioningTriggerStateGate,
  gatePositioningTriggerSignatures,
  isPositioningHighAttentionHit,
  positioningCrossSignatureOf,
  positioningLiquidationGeneralPolicy,
  positioningReadingCrossPolicy,
  positioningTriggerSignatureKey,
  positioningTriggerSignatureOf,
  withPositioningStateChanged,
  type PositioningTriggerSignatureStore
} from './positioningTriggerStateGate'

export type { PositioningSignalReads }

export const positioningSignalPolicy = Object.freeze({
  /** 15 分钟一轮（与信号的 15 分钟桶同节律）。 */
  intervalMs: 15 * 60 * 1_000,
  /** 超过 2 个 15 分钟桶的命中不再推 / 不再交分析，不推旧闻。 */
  freshnessMs: 2 * 15 * 60 * 1_000,
  /** 跨档那条信号的规则 id：daily 读数跨越档位线时由扫描调一次模型。 */
  crossRuleId: 'positioning-reading-cross',
  eventId: DERIVATIVES_NOTIFICATION_EVENT_IDS.signalTriggered,
  producerId: derivativesJobId('collectSource')
})

export function buildPositioningTriggerNotification(hit: PositioningTriggerHit): NotificationSubmitRequest {
  const asset = hit.asset === 'BTC' ? 'btc' : 'eth'
  return {
    eventTypeId: positioningSignalPolicy.eventId,
    producerId: positioningSignalPolicy.producerId,
    signalSeverity: hit.strength,
    dedupeVars: {
      builder: 'moduleSignal',
      moduleId: hit.moduleId,
      ruleId: hit.triggerType,
      asset,
      cadence: 'intraday'
    },
    rendered: renderPositioningTrigger(hit),
    actions: [],
    occurredAt: hit.observedAt
  }
}

/** 命中 → ModuleSignal（给既有扫描用）。`observedAt` 必须在桶网格上。 */
export function moduleSignalOf(hit: PositioningTriggerHit): ModuleSignal | undefined {
  const asset = hit.asset === 'BTC' ? 'btc' : 'eth'
  const cadence = Object.freeze({ kind: 'intraday' as const, bucketMs: hit.bucketMs })
  const dedupeKey = buildSignalDedupeKey({
    moduleId: hit.moduleId,
    ruleId: hit.triggerType,
    asset,
    observedAt: hit.observedAt,
    cadence
  })
  if (dedupeKey === undefined) return undefined
  return Object.freeze({
    version: moduleSignalContract.version,
    moduleId: hit.moduleId,
    ruleId: hit.triggerType,
    asset,
    severity: hit.strength,
    observedAt: hit.observedAt,
    cadence,
    values: hit.values,
    dedupeKey,
    readiness: 'available' as const,
    triggerOwner: 'module-signal' as const,
    subjectLabel: `${hit.asset} 永续 · ${triggerTitleOf(hit)}`,
    subjectSummary: `${triggerTitleOf(hit)}（${hit.strength}）`
  })
}

function crossSignalOf(
  asset: 'BTC' | 'ETH',
  crossed: number,
  asOf: string
): ModuleSignal | undefined {
  const signalAsset = asset === 'BTC' ? 'btc' : 'eth'
  const observedAt = new Date(Math.floor(Date.parse(asOf) / 900_000) * 900_000).toISOString()
  const cadence = Object.freeze({ kind: 'intraday' as const, bucketMs: 900_000 })
  const dedupeKey = buildSignalDedupeKey({
    moduleId: 'open-interest',
    ruleId: positioningSignalPolicy.crossRuleId,
    asset: signalAsset,
    observedAt,
    cadence
  })
  if (dedupeKey === undefined) return undefined
  return Object.freeze({
    version: moduleSignalContract.version,
    moduleId: 'open-interest',
    ruleId: positioningSignalPolicy.crossRuleId,
    asset: signalAsset,
    severity: 'medium' as const,
    observedAt,
    cadence,
    values: Object.freeze({ crossed: crossed }),
    dedupeKey,
    readiness: 'available' as const,
    triggerOwner: 'module-signal' as const,
    subjectLabel: `${asset} 永续 · 日常读数跨档`,
    subjectSummary: `${asset} 日常读数跨档（${crossed} 条）`
  })
}

function crossLastPushAtOf(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined
  try {
    const value = JSON.parse(raw) as { lastPushAt?: unknown }
    return typeof value.lastPushAt === 'number' && Number.isFinite(value.lastPushAt) ? value.lastPushAt : undefined
  } catch {
    return undefined
  }
}

/**
 * 注册给平台查询分发的信号 producer：扫到的先行触发与跨档日常读数。
 * 不写记录、不发通知（那是 runner 的事）；只返回信号。
 *
 * 平台信号扫描与 `queryModuleSignals` 期望每条是 `SignalWithWindow = { signal, window }`
 * （2026-12-25 修复）：新 producer 曾直接返回裸 `ModuleSignal[]`，导致 `planSignalScan`
 * 读 `entry.signal.moduleId` 抛错、session-slots 作业每 15 分钟失败一次、所有模块信号进不了 AI 分析。
 */
export function positioningSignalRuleWindowBuckets(ruleId: string): number {
  // 规则实际读的窗口（按信号自己的 cadence 计桶）：结算前预估比较本次预估与上次结算 → 2 个结算点；
  // 其余触发都是各自桶宽里的单桶读数（4h / 15m / 8h / 1h）。
  return ruleId === 'funding-pre-settlement' ? 2 : 1
}

export function createPositioningSignalProducer(deps: Readonly<{
  reads: PositioningSignalReads
  now: () => string
  readPreviousTiers: () => Promise<PositioningTierSnapshot | undefined>
  /** 生产装配传持久化 store；测试/窄调用省略时用进程内内存（同 producer 复用）。 */
  signatureStore?: PositioningTriggerSignatureStore
}>): Readonly<{ query: (input: Readonly<{ asOf: string }>) => Promise<readonly SignalWithWindow[]> }> {
  const store = deps.signatureStore ?? currentPositioningTriggerStateGate()?.store
  const fallbackStore = createMemoryPositioningTriggerSignatureStore()
  return Object.freeze({
    async query(input) {
      const asOf = input.asOf
      const { state } = await readPositioningGateState(deps.reads, asOf)
      const { hits } = evaluateLeadingTriggers(state)
      const current = evaluateDailyTiers(state)
      const nowMs = Date.parse(deps.now())
      type Candidate = Readonly<{ hit: PositioningTriggerHit; key: string; signal: ModuleSignal }>
      const candidates: Candidate[] = []
      for (const hit of hits) {
        const observedMs = Date.parse(hit.observedAt)
        if (!Number.isFinite(observedMs)) continue
        // 旧闻不交分析：超过新鲜期的命中只留记录（runner 写），不再进扫描。
        // 4h 桶的 observedAt 是桶边界，年龄上限要跟着桶宽走；结算前预估的 observedAt 在未来。
        const maxAgeMs = Math.max(positioningSignalPolicy.freshnessMs, hit.bucketMs + positioningSignalPolicy.intervalMs)
        if (Number.isFinite(nowMs) && nowMs - observedMs > maxAgeMs) continue
        const signal = moduleSignalOf(hit)
        if (signal === undefined) continue
        candidates.push({
          hit,
          key: positioningTriggerSignatureKey(hit.triggerType, hit.asset),
          signal: withPositioningStateChanged(signal)
        })
      }
      const effectiveStore = store ?? fallbackStore
      // 必达档滞回（用户 2026-12-27 11:18）：进入用严格门槛，退出用更宽门槛；只有连续严格桶
      // 才每次发必达；从滞回带回到严格档的那一桶压一次，避免阈值上下抖动反复横跳。
      const decisions = await classifyPositioningLeadingAttention({
        store: effectiveStore, ruleIds: POSITIONING_LEADING_TRIGGER_RULE_IDS, candidates
      })
      const criticalSignals: ModuleSignal[] = []
      const liqGeneralSignals: ModuleSignal[] = []
      const gateEntries: Array<Readonly<{ key: string; signature: string; value: ModuleSignal; suppress?: boolean }>> = []
      const liqEntries: Record<'BTC' | 'ETH', Readonly<{ tier: 'high' | 'medium' | 'none'; eligible: boolean }>> = {
        BTC: { tier: 'none', eligible: false }, ETH: { tier: 'none', eligible: false }
      }
      for (const { candidate, decision } of decisions) {
        if (candidate.hit.triggerType === 'liq-band-near') {
          const distance = candidate.hit.values.distancePct
          const tier: 'high' | 'medium' | 'none' = distance !== undefined && Number.isFinite(distance)
            && Math.abs(distance) <= positioningLiquidationGeneralPolicy.nearDistancePct ? 'high' : 'medium'
          liqEntries[candidate.hit.asset] = { tier, eligible: decision === 'normal' || decision === 'exit' }
        }
      }
      const asOfMs = Date.parse(asOf)
      const bucketMs = Math.floor((Number.isFinite(asOfMs) ? asOfMs : nowMs) / 900_000) * 900_000
      const liqGeneral = await classifyPositioningLiquidationGeneral({
        store: effectiveStore, bucketMs, entries: liqEntries
      })
      for (const { candidate, decision } of decisions) {
        if (decision === 'critical') {
          // 必达档：不写 emitted 签名，下一次仍严格达标继续发；退出档位结束后自然清掉。
          criticalSignals.push(candidate.signal)
        } else if (candidate.hit.triggerType === 'liq-band-near') {
          if ((decision === 'normal' || decision === 'exit') && liqGeneral[candidate.hit.asset]) {
            liqGeneralSignals.push(candidate.signal)
          }
        } else if (decision === 'normal') {
          gateEntries.push({
            key: candidate.key,
            signature: positioningTriggerSignatureOf(candidate.hit),
            value: candidate.signal
          })
        } else if (decision === 'exit') {
          // 真正离开必达区的那一桶不补推一般档；记下当前一般签名，避免退出瞬间变成一条新推送。
          gateEntries.push({
            key: candidate.key,
            signature: positioningTriggerSignatureOf(candidate.hit),
            value: candidate.signal, suppress: true
          })
        }
      }
      const previous = await deps.readPreviousTiers().catch(() => undefined)
      const crossed = crossedTiers(previous, current)
      // 跨档按一般状态变化（2026-12-27）：不再无条件带 stateChanged=1；同资产 6h 最短间隔；
      // 纯距离档 close↔far 摆动不再单独触发（强平带规则自己负责必达/12h 一般档）。
      const excludedCrosses = new Set<string>(positioningReadingCrossPolicy.excludedCrosses)
      let crossState: Readonly<Record<string, string>> = {}
      try {
        crossState = await effectiveStore.updateCross(currentState => ({ next: currentState, result: { ...currentState } }))
      } catch {
        crossState = {}
      }
      for (const asset of ['BTC', 'ETH'] as const) {
        const assetCrosses = crossed.filter(entry => entry.asset === asset && !excludedCrosses.has(entry.cross))
        if (assetCrosses.length === 0) continue
        const key = positioningTriggerSignatureKey(positioningSignalPolicy.crossRuleId, asset)
        const lastPushAt = crossLastPushAtOf(crossState[key])
        if (lastPushAt !== undefined && bucketMs - lastPushAt < positioningReadingCrossPolicy.minimumIntervalMs) continue
        const signal = crossSignalOf(asset, assetCrosses.length, asOf)
        if (signal === undefined) continue
        gateEntries.push({
          key,
          signature: positioningCrossSignatureOf(asset, assetCrosses.map(entry => entry.cross), current[asset]),
          value: signal
        })
      }
      const gated = await gatePositioningTriggerSignatures({
        store: effectiveStore, field: 'emitted', ruleIds: POSITIONING_LEADING_TRIGGER_RULE_IDS,
        entries: gateEntries
      })
      const emittedCross = gated.filter(signal => signal.ruleId === positioningSignalPolicy.crossRuleId && signal.asset !== null)
      if (emittedCross.length > 0) {
        await effectiveStore.updateCross(currentState => {
          const next = { ...currentState }
          for (const signal of emittedCross) {
            const asset = signal.asset === 'btc' ? 'BTC' : 'ETH'
            next[positioningTriggerSignatureKey(positioningSignalPolicy.crossRuleId, asset)] = JSON.stringify({ lastPushAt: bucketMs })
          }
          return { next, result: undefined }
        }).catch(() => undefined)
      }
      const signals: ModuleSignal[] = [...criticalSignals, ...liqGeneralSignals, ...gated]
      // 每条信号都按自己的 cadence/规则窗口包成 `{ signal, window }`（与旧两条 producer 同形）。
      return Object.freeze(signals.flatMap((signal) =>
        withRuleWindow([signal], positioningSignalRuleWindowBuckets(signal.ruleId))))
    }
  })
}

export type PositioningWorkRecord = Readonly<{
  workKey: string
  actorId: string
  event: 'finish' | 'fail'
  occurredAt: string
  titleKey: string
  titleParams?: Readonly<Record<string, string | number | boolean | null>>
  payload?: Readonly<Record<string, unknown>>
  moduleId?: string | null
  triggerRuleId?: string
  reasonKey?: string
  idempotencyKey?: string
}>

/**
 * 15 分钟一轮：求值 → 新状态命中的 zsh 流水与日常读数 → 记下这一轮档位（供跨档比较）。
 * 规则命中不再推 `signal.triggered`（唯一推送是 AI 结论）；同状态连续桶不重复记命中流水。
 * 读失败只进 zsh 流水（带原因），不写工作记录、不推；一条失败不拖垮其它命中。
 */
export function createPositioningTriggerRunner(deps: Readonly<{
  reads: PositioningSignalReads
  now: () => string
  writeRecord?: (record: PositioningWorkRecord) => unknown
  readPreviousTiers: () => Promise<PositioningTierSnapshot | undefined>
  writePreviousTiers: (tiers: PositioningTierSnapshot, asOf: string) => Promise<void>
  /** 状态签名 store（生产传持久化文件；测试省略用内存）。 */
  signatureStore?: PositioningTriggerSignatureStore
  /** 结算点定期快评：窗口内调一次平台信号分析入口（每结算点一份，由信号账本去重）。 */
  requestSettlementAnalysis?: (settlementAt: string) => Promise<PositioningSettlementEnqueueOutcome>
  log?: (level: 'info' | 'warn', event: string, fields?: Readonly<Record<string, unknown>>) => void
}>): Readonly<{ run: () => Promise<Readonly<{
  hits: number
  gaps: number
  records: number
  notified: number
}>> }> {
  const store = deps.signatureStore ?? currentPositioningTriggerStateGate()?.store
  const fallbackStore = createMemoryPositioningTriggerSignatureStore()
  return Object.freeze({
    async run() {
      const asOf = deps.now()
      let state: PositioningGateState
      try {
        const read = await readPositioningGateState(deps.reads, asOf)
        state = read.state
      } catch (error) {
        const reason = error instanceof Error ? error.message.slice(0, 80) : 'read-failed'
        appendPositioningReadFailedStreamLine({ reason })
        deps.log?.('warn', 'MI_POSITIONING_SIGNAL_READ_FAILED', { reason })
        return Object.freeze({ hits: 0, gaps: 0, records: 0, notified: 0 })
      }

      const { hits, gaps } = evaluateLeadingTriggers(state)
      const tiers = evaluateDailyTiers(state)
      // 规则命中只进 zsh 例行流水；交给 AI 的 ModuleSignal 走 producer（单一推送 = AI 结论），
      // runner 不再另发 signal.triggered 规则通知（用户 2026-12-27：一个命中只推一条）。
      // zsh 也按状态签名去重：同状态连续桶只记一次，别刷屏；离开条件清掉签名、再进入再记。
      const criticalHits = hits.filter(isPositioningHighAttentionHit)
      const nonCriticalHits = hits.filter(hit => !isPositioningHighAttentionHit(hit))
      const changedHits = await gatePositioningTriggerSignatures({
        store: store ?? fallbackStore, field: 'seen', ruleIds: POSITIONING_LEADING_TRIGGER_RULE_IDS,
        entries: nonCriticalHits.map(hit => ({
          key: positioningTriggerSignatureKey(hit.triggerType, hit.asset),
          signature: positioningTriggerSignatureOf(hit),
          value: hit
        }))
      })
      for (const hit of [...criticalHits, ...changedHits]) {
        appendPositioningTriggerStreamLine({
          asset: hit.asset,
          triggerLabel: (language) => triggerTitleOf(hit, language)
        })
      }
      const notified = 0

      // 日常读数：每资产一行；不调模型、不推手机、不写工作记录/任务列表，只进 zsh 例行流水。
      // 跨档比较的上一轮档位由 writePreviousTiers 落 positioning-reading-tiers.json，不依赖工作记录。
      const settlement = isSettlementReading(state)
      for (const asset of ['BTC', 'ETH'] as const) {
        appendPositioningDailyStreamLine({ asset, settlement })
      }

      try {
        await deps.writePreviousTiers(tiers, asOf)
      } catch {
        deps.log?.('warn', 'MI_POSITIONING_TIER_STATE_FAILED', {})
      }
      // 结算点定期快评（用户 2026-12-25）：即使没有事件命中也出一份；同结算点由信号账本去重。
      for (const settlementAt of positioningSettlementPointsOf(state)) {
        if (deps.requestSettlementAnalysis === undefined) break
        try {
          const outcome = await deps.requestSettlementAnalysis(settlementAt)
          deps.log?.('info', 'MI_POSITIONING_SETTLEMENT_REQUESTED', { settlementAt, outcome })
        } catch (error) {
          deps.log?.('warn', 'MI_POSITIONING_SETTLEMENT_FAILED', {
            settlementAt, reason: String(error).slice(0, 200)
          })
        }
      }
      const newHits = criticalHits.length + changedHits.length
      deps.log?.('info', 'MI_POSITIONING_SIGNALS_RUN', { hits: newHits, gaps: gaps.length, records: 0, notified })
      return Object.freeze({ hits: newHits, gaps: gaps.length, records: 0, notified })
    }
  })
}

/** 作业调度：15 分钟一轮；按源开关挂 / 摘（不新造定时器）。 */
export function createPositioningSignalSchedule(deps: Readonly<{
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule'>
  run: () => Promise<unknown>
  isEnabled: () => Promise<boolean>
  log?: (level: 'info' | 'warn', event: string, fields?: Readonly<Record<string, unknown>>) => void
}>): Readonly<{ sync: () => Promise<void> }> {
  return Object.freeze({
    async sync() {
      deps.jobRuntime.registerHandler(POSITIONING_SIGNAL_JOB_ID, async () => {
        try {
          // 读者中途关掉源项：作业定义还挂着，但这一轮不跑（与采集作业同一道自查）。
          if (!(await deps.isEnabled())) return
          await deps.run()
        } catch (error) {
          deps.log?.('warn', 'MI_POSITIONING_SIGNALS_JOB_FAILED', { reason: String(error).slice(0, 200) })
        }
      })
      try {
        if (!(await deps.isEnabled())) {
          await deps.jobRuntime.removeSchedule(POSITIONING_SIGNAL_JOB_ID)
          return
        }
        await deps.jobRuntime.setSchedule({
          id: POSITIONING_SIGNAL_JOB_ID,
          owner: 'capability',
          capabilityId: 'derivatives',
          handlerId: POSITIONING_SIGNAL_JOB_ID,
          title: 'Positioning signals and daily reading',
          audience: 'internal',
          trigger: { kind: 'interval', intervalMs: positioningSignalPolicy.intervalMs, anchor: 'lastComplete' },
          payload: {}
        })
      } catch (error) {
        deps.log?.('warn', 'MI_POSITIONING_SIGNAL_SCHEDULE_FAILED', { reason: String(error).slice(0, 200) })
      }
    }
  })
}
