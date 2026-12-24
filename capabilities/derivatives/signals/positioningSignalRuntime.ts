/**
 * 戌狗先行触发的发射 / 日常读数 / 作业调度（2026-12-24 X5/X6）。
 *
 * - 先行触发：从这一次的冻结快照事实求值（`positioningTriggerEvaluation`），命中后写一条工作记录
 *   （`positionsWork.payload.judgement` 与闸门结论同源）并发一条 `signal.triggered` 通知；
 *   ModuleSignal 走既有信号扫描（同一个 producer 注册口），不新开事件 id、不加独立开关；
 * - 日常读数：每 15 分钟一行；落在结算点后 15 分钟内的是完整版；**不调模型、不推手机、不写工作记录**
 *   （只进 zsh 例行流水）；只有跨档（`crossedTiers`）才在信号侧产一条 `positioning-reading-cross`，由扫描调一次模型；
 * - 失败：只进 zsh 例行流水（带失败原因），不写工作记录、不推；超过新鲜期的信号不推（`freshnessMs`）。
 *
 * 本文件不自己读外网：所有读数由 `PositioningSignalReads` 注入；调度只经 `platform/jobs`。
 */
import type { JobRuntime } from '@platform/jobs'
import type { NotificationContentByLanguage } from '@platform/notifications/contracts/notificationContracts'
import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'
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
import { withDogSignalBadge } from '../i18n/dogSignalTitle'
import { readPositioningGateState, type PositioningSignalReads } from './positioningGateState'
import {
  appendPositioningDailyStreamLine,
  appendPositioningReadFailedStreamLine,
  appendPositioningTriggerStreamLine
} from './positioningSignalStreamLine'
import {
  positioningSettlementPointsOf,
  type PositioningSettlementEnqueueOutcome
} from './positioningSettlementTrigger'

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

type Rendered = NotificationContentByLanguage

function pct(value: number, digits = 2): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(digits)}%`
}

function reach(value: number, digits = 2): string {
  return Math.abs(value).toFixed(digits)
}

const TRIGGER_TITLE_TABLE = Object.freeze({
  'crowd-buildup': Object.freeze({
    'zh-CN': Object.freeze({ long: '多头拥挤', short: '空头拥挤' }),
    'en-US': Object.freeze({ long: 'Crowding building (longs)', short: 'Crowding building (shorts)' })
  }),
  'liq-band-near': Object.freeze({ 'zh-CN': '临近强平带', 'en-US': 'Liquidation band nearby' }),
  'funding-pre-settlement': Object.freeze({ 'zh-CN': '结算前预估费率', 'en-US': 'Pre-settlement funding' }),
  'new-long': Object.freeze({ 'zh-CN': '新多进场', 'en-US': 'New longs entering' }),
  'new-short': Object.freeze({ 'zh-CN': '新空在堆', 'en-US': 'New shorts building' }),
  'short-covering': Object.freeze({ 'zh-CN': '空头回补', 'en-US': 'Short covering' }),
  divergence: Object.freeze({ 'zh-CN': '大户与散户背离', 'en-US': 'Smart money vs crowd divergence' }),
  'oi-flush': Object.freeze({ 'zh-CN': '确认 / 记录｜多头被清', 'en-US': 'Confirmed / recorded · longs flushed' }),
  'funding-sign-flip': Object.freeze({ 'zh-CN': '确认 / 记录｜费率符号反转', 'en-US': 'Confirmed / recorded · funding sign flip' }),
  daily: Object.freeze({ 'zh-CN': '日常读数', 'en-US': 'Daily reading' }),
  'data-gap': Object.freeze({ 'zh-CN': '数据缺口', 'en-US': 'Data gap' })
} as const)

/** 触发名的中英两份在同一张表里：标题、正文与信号标签都按语言从这里取。 */
function triggerTitleOf(hit: PositioningTriggerHit, language: 'zh-CN' | 'en-US' = 'zh-CN'): string {
  const entry = TRIGGER_TITLE_TABLE[hit.triggerType] as Readonly<Record<'zh-CN' | 'en-US', string | Readonly<{ long: string; short: string }>>> | undefined
  if (entry === undefined) return hit.triggerType
  const value = entry[language]
  return typeof value === 'string' ? value : value[hit.side === 'short' ? 'short' : 'long']
}

/** 一条命中 → 两种语言的成品标题 / 正文 / 理由（来源文案在能力侧，平台只挑语言）。 */
export function renderPositioningTrigger(hit: PositioningTriggerHit): Rendered {
  const value = hit.values
  const asset = hit.asset
  let zhBody: string
  let enBody: string
  switch (hit.triggerType) {
    case 'crowd-buildup':
      zhBody = `OI 4h ${pct(value.openInterestChange4hPct ?? 0)}（分位 ${reach(value.openInterestChange4hPercentile ?? 0, 0)}）、费率 ${pct(value.fundingRatePct ?? 0, 4)}/8h、大户持仓比 ${reach(value.longShortRatioTopPosition ?? 0, 2)}（分位 ${reach(value.longShortRatioTopPositionPercentile ?? 0, 0)}）——别追${hit.side === 'short' ? '空' : '多'}。`
      enBody = `4h OI ${pct(value.openInterestChange4hPct ?? 0)}, funding ${pct(value.fundingRatePct ?? 0, 4)}/8h, top-trader position ratio ${reach(value.longShortRatioTopPosition ?? 0, 2)} — do not chase ${hit.side === 'short' ? 'shorts' : 'longs'}.`
      break
    case 'liq-band-near':
      zhBody = `最近强平带距现价 ${reach(value.distancePct ?? 0)}%、带厚占当轮清算档 ${reach(value.thicknessShare ?? 0, 0)}%（估算 · 非交易所强平数据）——别接飞刀。`
      enBody = `Nearest liquidation band is ${reach(value.distancePct ?? 0)}% from price and ${reach(value.thicknessShare ?? 0, 0)}% of this window's estimated notional (estimate, not exchange liquidation data) — do not catch the falling knife.`
      break
    case 'funding-pre-settlement': {
      const settlementAt = hit.observedAt
      zhBody = `${settlementAt} 结算预估 ${pct(value.estimatedFundingRatePct ?? 0, 4)}/8h，上次结算 ${pct(value.previousFundingRatePct ?? 0, 4)}/8h——别站在付钱的那边。`
      enBody = `Estimated funding at the ${settlementAt} settlement is ${pct(value.estimatedFundingRatePct ?? 0, 4)}/8h versus ${pct(value.previousFundingRatePct ?? 0, 4)}/8h last time — avoid the side paying.`
      break
    }
    case 'new-long':
    case 'new-short':
    case 'short-covering':
      zhBody = `价格 4h ${pct(value.priceReturn4hPct ?? 0)}、OI 4h ${pct(value.openInterestChange4hPct ?? 0)}——${triggerTitleOf(hit)}。`
      enBody = `Price 4h ${pct(value.priceReturn4hPct ?? 0)} with 4h OI ${pct(value.openInterestChange4hPct ?? 0)} — ${triggerTitleOf(hit, 'en-US')}.`
      break
    case 'divergence':
      zhBody = `大户持仓比 1h ${pct(value.topPositionsChangePct ?? 0)}、全账户比 ${pct(value.allAccountsChangePct ?? 0)}——大户与散户方向相反。`
      enBody = `Top-trader position ratio 1h ${pct(value.topPositionsChangePct ?? 0)} versus all-account ratio ${pct(value.allAccountsChangePct ?? 0)} — large traders and the crowd are moving in opposite directions.`
      break
    default:
      zhBody = '规则命中，且读数达到这条规则的阈值。'
      enBody = 'A rule matched and its reading reached the threshold.'
  }
  return withDogSignalBadge(Object.freeze({
    'zh-CN': Object.freeze({
      title: `${asset} 永续 · ${triggerTitleOf(hit)}`,
      body: zhBody,
      reason: '规则命中，且读数达到这条规则的阈值。'
    }),
    'en-US': Object.freeze({
      title: `${asset} perpetual · ${triggerTitleOf(hit, 'en-US')}`,
      body: enBody,
      reason: 'A rule matched and its reading reached the threshold.'
    })
  }))
}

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
}>): Readonly<{ query: (input: Readonly<{ asOf: string }>) => Promise<readonly SignalWithWindow[]> }> {
  return Object.freeze({
    async query(input) {
      const asOf = input.asOf
      const { state } = await readPositioningGateState(deps.reads, asOf)
      const { hits } = evaluateLeadingTriggers(state)
      const signals: ModuleSignal[] = []
      const nowMs = Date.parse(deps.now())
      for (const hit of hits) {
        const observedMs = Date.parse(hit.observedAt)
        if (!Number.isFinite(observedMs)) continue
        // 旧闻不交分析：超过新鲜期的命中只留记录（runner 写），不再进扫描。
        // 4h 桶的 observedAt 是桶边界，年龄上限要跟着桶宽走；结算前预估的 observedAt 在未来。
        const maxAgeMs = Math.max(positioningSignalPolicy.freshnessMs, hit.bucketMs + positioningSignalPolicy.intervalMs)
        if (Number.isFinite(nowMs) && nowMs - observedMs > maxAgeMs) continue
        const signal = moduleSignalOf(hit)
        if (signal !== undefined) signals.push(signal)
      }
      const current = evaluateDailyTiers(state)
      const previous = await deps.readPreviousTiers().catch(() => undefined)
      const crossed = crossedTiers(previous, current)
      for (const asset of ['BTC', 'ETH'] as const) {
        const count = crossed.filter(entry => entry.asset === asset).length
        if (count === 0) continue
        const signal = crossSignalOf(asset, count, asOf)
        if (signal !== undefined) signals.push(signal)
      }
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
 * 15 分钟一轮：求值 → 命中与日常读数都只进 zsh 例行流水（不经过 AI，不进任务列表）→ 命中的推通知 → 记下这一轮档位（供跨档比较）。
 * 读失败只进 zsh 流水（带原因），不写工作记录、不推；一条失败不拖垮其它命中。
 */
export function createPositioningTriggerRunner(deps: Readonly<{
  reads: PositioningSignalReads
  now: () => string
  submit?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  writeRecord?: (record: PositioningWorkRecord) => unknown
  readPreviousTiers: () => Promise<PositioningTierSnapshot | undefined>
  writePreviousTiers: (tiers: PositioningTierSnapshot, asOf: string) => Promise<void>
  /** 结算点定期快评：窗口内调一次平台信号分析入口（每结算点一份，由信号账本去重）。 */
  requestSettlementAnalysis?: (settlementAt: string) => Promise<PositioningSettlementEnqueueOutcome>
  log?: (level: 'info' | 'warn', event: string, fields?: Readonly<Record<string, unknown>>) => void
}>): Readonly<{ run: () => Promise<Readonly<{
  hits: number
  gaps: number
  records: number
  notified: number
}>> }> {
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
      let notified = 0

      for (const hit of hits) {
        // 规则触发不经过 AI：只进 zsh 例行流水，不写工作记录、不产生任务卡。
        appendPositioningTriggerStreamLine({
          asset: hit.asset,
          triggerLabel: (language) => triggerTitleOf(hit, language)
        })
        const nowMs = Date.parse(asOf)
        const observedMs = Date.parse(hit.observedAt)
        const maxAgeMs = Math.max(positioningSignalPolicy.freshnessMs, hit.bucketMs + positioningSignalPolicy.intervalMs)
        const fresh = !Number.isFinite(nowMs) || !Number.isFinite(observedMs) || nowMs - observedMs <= maxAgeMs
        if (deps.submit !== undefined && fresh) {
          try {
            await deps.submit(buildPositioningTriggerNotification(hit))
            notified += 1
          } catch {
            deps.log?.('warn', 'MI_POSITIONING_SIGNAL_NOTIFY_FAILED', { triggerType: hit.triggerType, asset: hit.asset })
          }
        }
      }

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
      deps.log?.('info', 'MI_POSITIONING_SIGNALS_RUN', { hits: hits.length, gaps: gaps.length, records: 0, notified })
      return Object.freeze({ hits: hits.length, gaps: gaps.length, records: 0, notified })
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
