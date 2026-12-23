/**
 * 戌狗先行触发的发射 / 日常读数 / 作业调度（2026-12-24 X5/X6）。
 *
 * - 先行触发：从这一次的冻结快照事实求值（`positioningTriggerEvaluation`），命中后写一条工作记录
 *   （`positionsWork.payload.judgement` 与闸门结论同源）并发一条 `signal.triggered` 通知；
 *   ModuleSignal 走既有信号扫描（同一个 producer 注册口），不新开事件 id、不加独立开关；
 * - 日常读数：每 15 分钟一行；落在结算点后 15 分钟内的是完整版；**不调模型、不推手机**；
 *   只有跨档（`crossedTiers`）才在信号侧产一条 `positioning-reading-cross`，由扫描调一次模型；
 * - 失败：写 failed + 原因码，不推；超过新鲜期的信号不推（`freshnessMs`）。
 *
 * 本文件不自己读外网：所有读数由 `PositioningSignalReads` 注入；调度只经 `platform/jobs`。
 */
import type { JobRuntime } from '@platform/jobs'
import type { NotificationContentByLanguage } from '@platform/notifications/contracts/notificationContracts'
import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'
import { recordWork } from '@platform/agent-hall'
import {
  buildSignalDedupeKey,
  moduleSignalContract,
  type ModuleSignal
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
import { positioningJudgementFromFacts } from '../analysis/positioningJudgement'
import { withDogSignalBadge } from '../i18n/dogSignalTitle'
import { readPositioningGateState, type PositioningSignalReads } from './positioningGateState'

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

const WORK_LOG_TITLE_KEY = 'pages.intelligence.portal.dashboard.workLog.title.dog.ruleTrigger'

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
 */
export function createPositioningSignalProducer(deps: Readonly<{
  reads: PositioningSignalReads
  now: () => string
  readPreviousTiers: () => Promise<PositioningTierSnapshot | undefined>
}>): Readonly<{ query: (input: Readonly<{ asOf: string }>) => Promise<readonly ModuleSignal[]> }> {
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
      return Object.freeze(signals)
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

function defaultWorkRecordWriter(record: PositioningWorkRecord): unknown {
  return recordWork(record)
}

/**
 * 15 分钟一轮：求值 → 写工作记录（命中 + 日常读数）→ 命中的推通知 → 记下这一轮档位（供跨档比较）。
 * 读失败 / 写失败都按一次运行记 failed + 原因码，不推；一条失败不拖垮其它命中。
 */
export function createPositioningTriggerRunner(deps: Readonly<{
  reads: PositioningSignalReads
  now: () => string
  submit?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  writeRecord?: (record: PositioningWorkRecord) => unknown
  readPreviousTiers: () => Promise<PositioningTierSnapshot | undefined>
  writePreviousTiers: (tiers: PositioningTierSnapshot, asOf: string) => Promise<void>
  log?: (level: 'info' | 'warn', event: string, fields?: Readonly<Record<string, unknown>>) => void
}>): Readonly<{ run: () => Promise<Readonly<{
  hits: number
  gaps: number
  records: number
  notified: number
}>> }> {
  const writeRecord = deps.writeRecord ?? defaultWorkRecordWriter
  return Object.freeze({
    async run() {
      const asOf = deps.now()
      let state: PositioningGateState
      let facts: readonly unknown[]
      try {
        const read = await readPositioningGateState(deps.reads, asOf)
        state = read.state
        facts = read.facts
      } catch (error) {
        const reason = error instanceof Error ? error.message.slice(0, 80) : 'read-failed'
        safeWrite(writeRecord, {
          workKey: `positioning:run:${asOf}`,
          actorId: 'zodiac-dog',
          event: 'fail',
          occurredAt: asOf,
          titleKey: WORK_LOG_TITLE_KEY,
          titleParams: { object: '日常读数 · 读取失败' },
          payload: { failed: true, reasonCode: reason },
          moduleId: 'open-interest',
          reasonKey: reason,
          idempotencyKey: `positioning:run:${asOf}`
        }, deps.log)
        deps.log?.('warn', 'MI_POSITIONING_SIGNAL_READ_FAILED', { reason })
        return Object.freeze({ hits: 0, gaps: 0, records: 0, notified: 0 })
      }

      const { hits, gaps } = evaluateLeadingTriggers(state)
      const tiers = evaluateDailyTiers(state)
      let records = 0
      let notified = 0

      for (const hit of hits) {
        const triggerKey = `signal.${hit.moduleId}.${hit.triggerType}`
        const baseJudgement = positioningJudgementFromFacts({ facts, triggerKey, asOf })
        // 信号强度由闸门给定（medium / high），判断底稿的 triggerStrength 跟它同源，不再恒 null。
        const judgement = baseJudgement === undefined
          ? undefined
          : { ...baseJudgement, triggerStrength: hit.strength }
        const record: PositioningWorkRecord = {
          workKey: `positioning:${hit.triggerType}:${hit.asset}:${hit.observedAt}`,
          actorId: 'zodiac-dog',
          event: 'finish',
          occurredAt: hit.observedAt,
          titleKey: WORK_LOG_TITLE_KEY,
          titleParams: { object: `${hit.asset} 永续 · ${triggerTitleOf(hit)}` },
          payload: {
            ...(judgement === undefined ? {} : { judgement }),
            gate: {
              triggerType: hit.triggerType,
              strength: hit.strength,
              bucketMs: hit.bucketMs,
              moduleId: hit.moduleId,
              values: hit.values
            }
          },
          moduleId: hit.moduleId,
          triggerRuleId: `${hit.moduleId}:${hit.triggerType}`,
          idempotencyKey: `positioning:${hit.triggerType}:${hit.asset}:${hit.observedAt}`
        }
        if (safeWrite(writeRecord, record, deps.log)) records += 1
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

      // 日常读数：每资产一行；不调模型、不推手机。跨档由信号 producer 交给扫描。
      const settlement = isSettlementReading(state)
      for (const asset of ['BTC', 'ETH'] as const) {
        const tier = tiers[asset]
        const judgement = positioningJudgementFromFacts({ facts, triggerKey: 'daily', asOf })
        const record: PositioningWorkRecord = {
          workKey: `positioning:daily:${asset}:${tier.positionState.state}:${asOf.slice(0, 16)}`,
          actorId: 'zodiac-dog',
          event: 'finish',
          occurredAt: asOf,
          titleKey: WORK_LOG_TITLE_KEY,
          titleParams: { object: `${asset} 永续 · 日常读数${settlement ? '（结算点完整版）' : ''}` },
          payload: {
            ...(judgement === undefined ? {} : { judgement }),
            daily: {
              asset,
              full: settlement,
              positionState: tier.positionState.state,
              missing: tier.positionState.missing,
              fundingTier: tier.fundingTier,
              distanceTier: tier.distanceTier,
              openInterestPercentileTier: tier.openInterestPercentileTier,
              ratioPercentileTier: tier.ratioPercentileTier
            },
            gaps: gaps.map(gap => ({ ...gap }))
          },
          moduleId: 'open-interest',
          idempotencyKey: `positioning:daily:${asset}:${asOf.slice(0, 16)}`
        }
        if (safeWrite(writeRecord, record, deps.log)) records += 1
      }

      try {
        await deps.writePreviousTiers(tiers, asOf)
      } catch {
        deps.log?.('warn', 'MI_POSITIONING_TIER_STATE_FAILED', {})
      }
      deps.log?.('info', 'MI_POSITIONING_SIGNALS_RUN', { hits: hits.length, gaps: gaps.length, records, notified })
      return Object.freeze({ hits: hits.length, gaps: gaps.length, records, notified })
    }
  })
}

function safeWrite(
  writeRecord: (record: PositioningWorkRecord) => unknown,
  record: PositioningWorkRecord,
  log?: (level: 'info' | 'warn', event: string, fields?: Readonly<Record<string, unknown>>) => void
): boolean {
  try {
    writeRecord(record)
    return true
  } catch {
    log?.('warn', 'MI_POSITIONING_WORKLOG_FAILED', { workKey: record.workKey })
    return false
  }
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
