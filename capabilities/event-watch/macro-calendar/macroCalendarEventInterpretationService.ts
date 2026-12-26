import type { DatabaseSync } from 'node:sqlite'

import type { MacroCalendarInterpretationInput, MacroCalendarInterpretationView } from '../contracts/economicCalendarQueryContracts'
import type {
  CalendarInternalEvidence,
  CalendarInterpretationEvidenceInput
} from '../contracts/calendarInternalEvidenceContracts'
import { registeredEventNames } from '../contracts/indicatorNames'
import { gradeCalendarEvent } from './calendarEventImportance'
import { nameForMetricKey } from './marketCalendarCodeNames'
import type { MacroCalendarRepository } from './macroCalendarRepository'
import type { MacroCalendarRevision } from '../schema/macroCalendarContracts'
import { buildCalendarInterpretationEnvelope } from './interpretation/calendarEventInterpretationEnvelope'
import type { createCalendarInterpretationGenerator } from './interpretation/calendarEventInterpretationGenerator'
import { calendarInterpretationDataKey, calendarInterpretationTier } from './interpretation/calendarEventInterpretationPolicy'
import { retryOnLaterUtcDay } from './interpretation/calendarEventInterpretationGenerator'
import { assessMarketCalendarSurprise, exceedsSurpriseTrigger } from '../contracts/marketCalendarSurprise'
import {
  nextInterpretationGenerationOf,
  readCalendarInterpretation,
  readLatestCalendarInterpretation
} from './interpretation/calendarEventInterpretationStore'

/**
 * 解读的读写口（R36 #34 第二半）：**档门控在服务侧，界面只是发起方**。
 *
 * 界面不需要知道「这一条是高档还是中档」——它只问「有没有」，没有就说「生成一次」。
 * 低档与未分级在服务侧直接 `not-applicable`，所以「低档也生成」在结构上做不到，
 * 不是靠渲染层记得不去调。
 */
/**
 * **有效事件里的值**（2026-12-10 事故）：`mi_macro_calendar_revisions` 的 `lifecycle_state`
 * 只认计划行（真库 114 行 scheduled / 9 行 released），今天发布的 CPI 在那一张表里是
 * `scheduled`，它的「已发布 + 实际值」是月页/详情在查询时合并进来的。
 *
 * 所以补生成除了 `eventKey` 还交一份**合并后的值**：有它就用它算 dataKey 与正文，
 * 没有就退回 revisions 那一份（原有行为不变）。
 */
export type MacroCalendarInterpretationFacts = Readonly<{
  actual: string
  previous?: string
  consensus?: string
  scheduledDate?: string
  scheduledAt?: string
  /**
   * 下面这几项只在「revisions 里根本没有这条」时才用得上（2026-12-10 真库实况：CPI 这类
   * 标准表已发布的行在 revisions 里一条都没有，只有计划行，且期次写成 `2026-M10` 而不是
   * `2026-10`），所以生成没有 revisions 行也要能工作——但**只有拿到实际值才许生成**。
   */
  metricKey?: string
  title?: string
  country?: string
  importance?: 'high' | 'medium' | 'low'
  periodKey?: string
  sourceLabel?: string
}>

export type MacroCalendarInterpretationService = Readonly<{
  read: (input: MacroCalendarInterpretationInput, facts?: MacroCalendarInterpretationFacts) => MacroCalendarInterpretationView
  request: (input: MacroCalendarInterpretationInput) => Promise<MacroCalendarInterpretationView>
  /** 后台补生成（高档）：失败不重试，口径与 `request` 的自动路径一致。 */
  backfill: (input: MacroCalendarInterpretationInput, facts?: MacroCalendarInterpretationFacts) => Promise<MacroCalendarInterpretationView>
  /**
   * **今天已经失败过、自动路径不会再试**（2026-12-11 真机）：这类候选不该再占批名额——
   * 20:00 那轮 `batchSize=3` 里有 2 格被「今天已失败」的 CORE_CPI 行吃掉，真正该试的
   * CPI 年率/月率永远轮不到。判据与生成器同一条（`retryOnLaterUtcDay`），只在这里复用。
   *
   * 返回**挡住它的那一行**，不只是一个布尔：作业要把「第一条被挡的是谁、那行什么时候写的」
   * 记进每轮日志——只记一个数，下次再出现「skipped 正好等于 candidates」还是查不出来。
   * **没有行不算挡住**：没解读过就是该试，这是 2026-12-11 那轮 48 条全被吃掉的反面。
   */
  autoRetryBlock: (input: MacroCalendarInterpretationInput) => CalendarInterpretationAutoRetryBlock
  /**
   * 内部分析证据读口（§9.45.4）：读 ready 行并用生成器同一个 `buildCalendarInterpretationEnvelope`
   * 重建信封、重算 hash 与行上 `snapshot_hash` 比；读不到/指纹不一致给固定 reason，不重取不猜。
   */
  evidence: (input: CalendarInterpretationEvidenceInput) => CalendarInternalEvidence
}>

/** 「这一条自动路径还会不会再试」的判定结果：挡住它的是哪一行。 */
export type CalendarInterpretationAutoRetryBlock = Readonly<{
  blocked: boolean
  /** 挡住它的那一行的 `generated_at`；没有被挡就没有这个字段。 */
  latestGeneratedAt?: string
}>

export type MacroCalendarInterpretationServiceDeps = Readonly<{
  repository: Pick<MacroCalendarRepository, 'getEffectiveEventAsOf' | 'listEffectiveMonthAsOf'>
  database: DatabaseSync
  generator: ReturnType<typeof createCalendarInterpretationGenerator>
  now: () => string
  /**
   * **出稿的那一刻**（用户 2026-12-11）：解读从「没有」变成 `ready` 时通知一次，殿据此写一行。
   * 正文不经过这里——调用方只拿到身份（事件键 + dataKey + 出稿时刻），正文留在解读表。
   * 没接＝这一路不写殿（测试与演示装配），不是「写了但没人看」。
   */
  onReady?: (input: Readonly<{
    eventKey: string
    dataKey: string
    generatedAt: string
    locale: 'zh-CN' | 'en-US'
    /** 事件显示名与期次：推送正文要「事件名 + 期次」，只从这一份事实取。 */
    title: string
    periodKey?: string
    /** 第几版（重生成 +1）：推送去重键要带它，否则新版会被当成同一份数据重推而丢掉。 */
    generation: number
    /** 这一份是缓存命中（不是「从没有到 ready」的这一刻）：观点卡只投新出稿的那一次。 */
    cached: boolean
    /**
     * 事实自动档（§9.46.1）：只读生成这条解读的同一份 revision —— 高重要级且越过既有意外阈值。
     * 观点卡只在 `true` 时投；内容判断不在这里、也不交给模型。
     */
    candidateEligible: boolean
  }>) => void
  /** 往期读多少个月：够覆盖季度指标的三期即可（GDP 是季频）。 */
  historyMonths?: number
  /** 诊断日志口（`console.*` 进不了 app.log）：读者点了却没反应时，靠它定位卡在哪一步。 */
  log?: (level: 'info' | 'warn' | 'error', event: string, fields: Record<string, unknown>) => void
  /** 一次任务一份独立上下文（§3.6）：手动解读真跑模型时开一条，跑完留一条结束消息。 */
  /**
   * **读者只有事件键（UUID）时的反查口**（2026-12-13 真机）：抽屉手里只有 UUID，没有这一期的
   * 值也算不出 `revisions` 的键，`resolve` 于是直接判 `event-unresolved`——读者点了按钮，日志里
   * 只有一行「解析不出」。这里按标准表反查「这条事件是哪一期、值是多少」，交给同一条生成链。
   *
   * 不传＝没有反查口（补生成自带事实、测试装配）：行为与以前一致，不悄悄换成别的判定。
   */
  readFacts?: (input: Readonly<{ eventKey: string; locale: 'zh-CN' | 'en-US' }>) =>
    MacroCalendarInterpretationFacts | undefined
}>

const historyMonthsDefault = 6
/** 与服务侧同一份上限：`listEffectiveMonthAsOf` 只取一个月的事件，这里不需要翻页。 */
const monthLimit = 40

export function createMacroCalendarInterpretationService(deps: MacroCalendarInterpretationServiceDeps): MacroCalendarInterpretationService {
  /** revisions 那一份 + 有效事件读口合并进来的值：有合并值就用它（判据与正文都按它）。 */
  function mergedRevision(revision: MacroCalendarRevision, facts?: MacroCalendarInterpretationFacts): MacroCalendarRevision {
    if (facts === undefined || facts.actual.trim() === '') return revision
    const value = (displayValue: string | undefined): MacroCalendarRevision['actual'] =>
      displayValue === undefined || displayValue.trim() === '' ? undefined : { displayValue, numericValue: undefined }
    return Object.freeze({
      ...revision,
      actual: value(facts.actual),
      ...(facts.previous === undefined ? {} : { previous: value(facts.previous) }),
      ...(facts.consensus === undefined ? {} : { consensus: value(facts.consensus) }),
      ...(facts.scheduledDate === undefined ? {} : { scheduledDate: facts.scheduledDate }),
      ...(facts.scheduledAt === undefined ? {} : { scheduledAt: facts.scheduledAt })
    })
  }

  /**
   * revisions 那一侧的键（**只当内部查询用**，不再是存储身份）。
   *
   * 2026-12-11：解读的存储身份统一到读者那一侧的标准表 UUID（`calendarEventKeyOfIdentity`），
   * 而修订行仍按 `指标码.RELEASE.期次` 存。两套键各管一件事：`input.eventKey` 是「这一条事件是谁」，
   * 这个函数回答「它的修订行在 revisions 表里叫什么」。缺一个身份段就退回 `input.eventKey`。
   */
  function revisionLookupKeyOf(input: MacroCalendarInterpretationInput, facts?: MacroCalendarInterpretationFacts): string {
    if (facts?.metricKey === undefined || facts.periodKey === undefined) return input.eventKey
    return `${facts.metricKey}.RELEASE.${facts.periodKey}`
  }

  function resolve(input: MacroCalendarInterpretationInput, facts?: MacroCalendarInterpretationFacts): Readonly<{
    revision: MacroCalendarRevision
    dataKey: string
  }> | undefined {
    const stored = deps.repository.getEffectiveEventAsOf({ eventKey: revisionLookupKeyOf(input, facts), asOf: deps.now() })
    const revision = stored === undefined ? synthesisedRevision(input.eventKey, facts) : mergedRevision(stored, facts)
    if (revision === undefined) return undefined
    const effective = revision
    const dataKey = calendarInterpretationDataKey(displayValues(effective))
    return { revision: effective, dataKey }
  }

  function autoRetryBlock(input: MacroCalendarInterpretationInput): CalendarInterpretationAutoRetryBlock {
    const latest = readLatestCalendarInterpretation(deps.database, { eventKey: input.eventKey, locale: input.locale })
    // 没解读过（或只有 ready 行）＝ 该试。把这一类也判成「挡住」过一次吞掉全部 48 条候选。
    if (latest?.state !== 'failed') return { blocked: false }
    return retryOnLaterUtcDay(latest.generatedAt, deps.now())
      ? { blocked: false }
      : { blocked: true, latestGeneratedAt: latest.generatedAt }
  }

  function read(input: MacroCalendarInterpretationInput, facts?: MacroCalendarInterpretationFacts): MacroCalendarInterpretationView {
    const resolved = resolve(input, facts)
    /**
     * **读者那一侧只有事件键**（2026-12-11）：抽屉拿 UUID 来问，手上没有这一期的值，算不出 `data_key`。
     * 这时「这条事件最后出稿的那一段」就是它自己的解读——按身份读，不按指纹读。
     * 只认已有的成品：失败态不在这里装成可重试（重试需要值，服务侧算不出来就不给按钮）。
     */
    if (resolved === undefined) {
      const latest = readLatestCalendarInterpretation(deps.database, { eventKey: input.eventKey, locale: input.locale })
      if (latest?.state !== 'ready' || latest.text === undefined) return { state: 'absent' }
      return { state: 'ready', text: latest.text, generatedAt: latest.generatedAt, evidenceScope: latest.evidenceScope,
        ...(latest.delivered === undefined ? {} : { delivered: latest.delivered }) }
    }
    // 没有实际值就不该有解读：这一段没有「这次偏了多少」可讲，调模型只会写出一段「尚未公布」。
    // 读者提前打开看到的是缺值三态（详情其余部分照旧），不是一段模型文字。
    if (!hasActual(resolved.revision)) return { state: 'absent' }
    if (calendarInterpretationTier({
      importance: resolved.revision.importanceGrade, ...(metricKeyOf(facts, resolved.revision) === undefined
        ? {} : { metricKey: metricKeyOf(facts, resolved.revision)! })
    }) === 'never') return { state: 'not-applicable' }
    const row = readCalendarInterpretation(deps.database, {
      eventKey: input.eventKey, dataKey: resolved.dataKey, locale: input.locale
    })
    // 读口（不是读者点击那一路）不写日志：只如实说「这一行还没有」。
    if (row === undefined) return { state: 'absent', failureCode: 'row-absent' }
    if (row.state === 'ready' && row.text !== undefined) {
      return { state: 'ready', text: row.text, generatedAt: row.generatedAt, evidenceScope: row.evidenceScope,
        ...(row.delivered === undefined ? {} : { delivered: row.delivered }) }
    }
    return { state: 'failed', failureCode: row.failureCode ?? 'provider-error' }
  }

  async function generate(input: MacroCalendarInterpretationInput, trigger: 'auto' | 'request', facts?: MacroCalendarInterpretationFacts): Promise<MacroCalendarInterpretationView> {
    /**
     * **读者点了却没反应这件事要能查**（用户 2026-12-13）：早退点一直静默返回 `absent`，
     * 界面只能说「未生成」，日志里一行都没有。现在每一条早退都带原因码并记一行；
     * 自动路径不记（每 10 分钟一轮会淹掉日志），只有读者点的那一路记。
     */
    const skip = (reason: 'event-unresolved' | 'no-actual' | 'tier-never' | 'row-absent'):
    MacroCalendarInterpretationView => {
      if (trigger === 'request') {
        deps.log?.('warn', 'MI_CALENDAR_INTERPRETATION_REQUEST_SKIPPED',
          { eventKey: input.eventKey, locale: input.locale, reason })
      }
      return reason === 'tier-never' ? { state: 'not-applicable', failureCode: 'tier-never' }
        : { state: 'absent', failureCode: reason }
    }
    /**
     * 事实来源（2026-12-13）：调用方给了就用它（补生成自带），没给就按事件键反查标准表。
     * 两条路进来的都是**同一份** `MacroCalendarInterpretationFacts`，后面的生成链一条不分叉。
     */
    const effectiveFacts = facts ?? deps.readFacts?.({ eventKey: input.eventKey, locale: input.locale })
    const resolved = resolve(input, effectiveFacts)
    if (resolved === undefined) {
      // 找到了事件、但没有实际值：说「等发布」，别说「解析不出」——两句原因对读者是两件事。
      const found = effectiveFacts !== undefined && effectiveFacts.metricKey !== undefined &&
        effectiveFacts.metricKey.trim() !== ''
      return skip(found ? 'no-actual' : 'event-unresolved')
    }
    const revision = resolved.revision
    // 产品 2026-11-25 护栏一：**没有实际值不生成**。这里不落失败标记——还没到生成的时候。
    if (!hasActual(revision)) return skip('no-actual')
    /**
     * **已出稿也允许手动重生成**（用户 2026-12-13）：`trigger==='request'` 且已有 ready 行时，
     * 跳过缓存、真跑一次模型、写新一版（generation +1）；旧稿仍可查。自动路径行为不变。
     */
    const interpretationKey = { eventKey: input.eventKey, dataKey: resolved.dataKey, locale: input.locale }
    // 没有库句柄（用例/演示装配）就按「没有旧稿」处理：不重生成、版本 1，行为与以前一致。
    const existing = deps.database === undefined
      ? undefined : readCalendarInterpretation(deps.database, interpretationKey)
    const regenerate = trigger === 'request' && existing?.state === 'ready' && existing.text !== undefined
    const generation = regenerate
      ? nextInterpretationGenerationOf(deps.database, interpretationKey)
      : (existing?.generation ?? 1)
    const result = await deps.generator.generate({
      eventKey: input.eventKey,
      // 判「该不该自动出」时与重要性一起用（一级/二级也 auto）：判据只在 policy 一处。
      ...(metricKeyOf(effectiveFacts, revision) === undefined
        ? {} : { metricKey: metricKeyOf(effectiveFacts, revision)! }),
      ...(regenerate ? { regenerate: true } : {}),
      generation,
      family: familyOf(revision),
      importance: revision.importanceGrade,
      locale: input.locale,
      values: displayValues(revision),
      trigger,
      buildEnvelope: () => envelopeOf(input.eventKey, revision, input.locale)
    })
    if (result.state === 'ready') {
      // §9.46.1 事实自动档：与生成同一份 revision，只看重要级 + 既有 surprise 阈值，不另查事件/不加阈值。
      const candidateEligible = revision.importanceGrade === 'high'
        && exceedsSurpriseTrigger(assessMarketCalendarSurprise(revision.actual, revision.consensus))
      /**
       * 出稿=殿上那一条的来源（用户 2026-12-11）。跨库事后补：**业务已成功，日志写失败绝不回滚**，
       * 所以这里不 await、不抛——写点自己吞错并留具名日志。
       */
      deps.onReady?.({ eventKey: input.eventKey, dataKey: resolved.dataKey,
        generatedAt: result.generatedAt, locale: input.locale, generation,
        cached: result.cached, candidateEligible,
        title: readableName(revision, input.locale),
        ...(revision.periodKey === undefined || revision.periodKey === '' ? {} : { periodKey: revision.periodKey }) })
      return { state: 'ready', text: result.text, generatedAt: result.generatedAt,
        evidenceScope: result.evidenceScope, generation }
    }
    if (result.state === 'failed') {
      return { state: 'failed', failureCode: result.failureCode }
    }
    return { state: 'not-applicable' }
  }

  /**
   * 没有 revisions 行时，用有效事件读口给的字段拼一份**只读的**修订事实：生成要的族、档、
   * 期次、日期、三个值与来源都在这里定。拿不到实际值或指标键就返回 undefined——那就不生成。
   */
  function synthesisedRevision(
    eventKey: string,
    facts?: MacroCalendarInterpretationFacts
  ): MacroCalendarRevision | undefined {
    if (facts === undefined || facts.metricKey === undefined) return undefined
    if (facts.actual.trim() === '') return undefined
    const value = (displayValue: string | undefined): MacroCalendarRevision['actual'] =>
      displayValue === undefined || displayValue.trim() === '' ? undefined : { displayValue }
    return Object.freeze({
      revisionId: `from-effective:${eventKey}`, eventKey,
      releaseGroupKey: facts.metricKey, eventFamily: facts.metricKey,
      eventNameKey: facts.metricKey, countryCode: facts.country ?? 'US',
      importanceGrade: facts.importance ?? 'high',
      periodKey: facts.periodKey ?? '', lifecycleState: 'released' as const,
      revisionKind: 'official-release', scheduledDate: (facts.scheduledDate ?? '').slice(0, 10),
      detectedAt: deps.now(), recordedAt: deps.now(), providerId: facts.sourceLabel ?? 'unknown',
      descriptorId: 'effective-event', sourceUrl: '', evidenceHash: '', evidenceRefs: [], snapshotHash: '',
      parserVersion: 'effective-event', caveats: [],
      actual: value(facts.actual),
      ...(facts.previous === undefined ? {} : { previous: value(facts.previous) }),
      ...(facts.consensus === undefined ? {} : { consensus: value(facts.consensus) })
    } as MacroCalendarRevision)
  }

  /** 往期：同一指标键、已发布、在本期之前，最近的几条（最多三条，按发布日倒序）。 */
  function historyOf(revision: MacroCalendarRevision): readonly Readonly<{ periodKey: string; actual?: string; previous?: string }>[] {
    const months = deps.historyMonths ?? historyMonthsDefault
    const anchor = new Date(`${revision.scheduledDate}T00:00:00.000Z`)
    const rows: MacroCalendarRevision[] = []
    for (let offset = 1; offset <= months; offset += 1) {
      const start = new Date(anchor)
      start.setUTCMonth(start.getUTCMonth() - offset, 1)
      const end = new Date(start)
      end.setUTCMonth(end.getUTCMonth() + 1, 1)
      rows.push(...deps.repository.listEffectiveMonthAsOf({
        monthStart: start.toISOString().slice(0, 10),
        monthEndExclusive: end.toISOString().slice(0, 10),
        asOf: deps.now(), limit: monthLimit
      }))
    }
    return rows
      .filter((row) => row.eventNameKey === revision.eventNameKey && row.eventFamily === revision.eventFamily &&
        row.lifecycleState === 'released' && row.actual !== undefined && row.scheduledDate < revision.scheduledDate)
      .sort((left, right) => right.scheduledDate.localeCompare(left.scheduledDate))
      .slice(0, 3)
      .map((row) => ({
        periodKey: row.periodKey,
        ...(row.actual === undefined ? {} : { actual: row.actual.displayValue }),
        ...(row.previous === undefined ? {} : { previous: row.previous.displayValue })
      }))
  }

  /** 解读冻结信封的唯一拼装（生成与证据重建共用同一份，口径不漂）。 */
  function envelopeOf(
    eventKey: string,
    revision: MacroCalendarRevision,
    locale: 'zh-CN' | 'en-US'
  ): ReturnType<typeof buildCalendarInterpretationEnvelope> {
    return buildCalendarInterpretationEnvelope({
      event: {
        eventKey,
        title: readableName(revision, locale),
        country: revision.countryCode,
        importance: revision.importanceGrade ?? 'medium',
        periodKey: revision.periodKey,
        scheduledDate: revision.scheduledDate,
        ...(revision.scheduledAt === undefined ? {} : { scheduledAt: revision.scheduledAt }),
        ...(revision.actual === undefined ? {} : { actual: revision.actual.displayValue }),
        ...(revision.previous === undefined ? {} : { previous: revision.previous.displayValue }),
        ...(revision.consensus === undefined ? {} : { consensus: revision.consensus.displayValue }),
        // 原始值只作为「引用的数有没有出处」的补充：展示串会被精度取整，原文的那一位才是源给的数。
        ...(revision.actual?.numericValue === undefined ? {} : { actualNumber: revision.actual.numericValue }),
        ...(revision.previous?.numericValue === undefined ? {} : { previousNumber: revision.previous.numericValue }),
        ...(revision.consensus?.numericValue === undefined ? {} : { consensusNumber: revision.consensus.numericValue }),
        source: sourceNameOf(revision.providerId)
      },
      history: historyOf(revision)
    })
  }

  return {
    autoRetryBlock,
    read,
    request: (input) => generate(input, 'request'),
    backfill: (input, facts) => generate(input, 'auto', facts),
    evidence: (input) => {
      const fetchedAt = deps.now()
      const sourceRef = `calendar-interpretation:${input.eventKey}:${input.dataKey}:${input.locale}`
      const failed = (
        status: 'unavailable' | 'failed',
        reason: CalendarInternalEvidence['reason'],
        publishedAt: string | null = null
      ): CalendarInternalEvidence => Object.freeze({
        sourceRef, status, reason, title: null, publishedAt, fetchedAt, content: null, data: null
      })
      if (input.locale !== 'zh-CN') return failed('failed', 'invalid-shape')
      const row = readCalendarInterpretation(deps.database, {
        eventKey: input.eventKey, dataKey: input.dataKey, locale: input.locale
      })
      if (row === undefined || row.state !== 'ready' || row.text === undefined || row.text.trim() === '') {
        return failed('unavailable', 'not-found')
      }
      // 重建只认事件公开读口当前 facts；读不到就是缺快照（不重取、不猜）。
      const facts = deps.readFacts?.({ eventKey: input.eventKey, locale: 'zh-CN' })
      if (facts === undefined) return failed('unavailable', 'snapshot-missing', row.generatedAt)
      const resolved = resolve({ eventKey: input.eventKey, locale: 'zh-CN' }, facts)
      if (resolved === undefined) return failed('unavailable', 'snapshot-missing', row.generatedAt)
      const rebuilt = envelopeOf(input.eventKey, resolved.revision, 'zh-CN')
      if (rebuilt.snapshotHash !== row.snapshotHash) {
        return failed('failed', 'snapshot-hash-mismatch', row.generatedAt)
      }
      return Object.freeze({
        sourceRef, status: 'ok', reason: null,
        title: rebuilt.envelope.event.title, publishedAt: row.generatedAt, fetchedAt,
        content: row.text,
        data: Object.freeze({
          kind: 'calendar-interpretation',
          eventKey: input.eventKey, dataKey: input.dataKey, locale: input.locale,
          generatedAt: row.generatedAt,
          snapshotHash: rebuilt.snapshotHash,
          evidenceScope: rebuilt.evidenceScope,
          event: rebuilt.envelope.event,
          values: rebuilt.envelope.values,
          ...(rebuilt.envelope.numeric === undefined ? {} : { numeric: rebuilt.envelope.numeric }),
          ...(rebuilt.envelope.history === undefined ? {} : { history: rebuilt.envelope.history }),
          envelope: rebuilt.envelope
        })
      })
    }
  }
}

/**
 * 判「一级/二级」要的指标码。
 *
 * 优先用**有效事件**给的事实（`US.PPI.NSA.YOY` 这种真码）；老修订行的 `eventNameKey` 是
 * `cpi` / `fomc` 这类短名，`tierOfMetricKey` 对它返回 `undefined`——那时判据自然退回只看重要性，
 * 不猜、不按名字硬套一个分级。
 */
function metricKeyOf(
  facts: MacroCalendarInterpretationFacts | undefined, revision: MacroCalendarRevision
): string | undefined {
  const fromFacts = facts?.metricKey
  if (fromFacts !== undefined && fromFacts.trim() !== '') return fromFacts
  const fromRevision = revision.eventNameKey
  return fromRevision === undefined || fromRevision.trim() === '' ? undefined : fromRevision
}

/** 「有实际值」只认展示串非空：空串是源还没给，不是给了 0。 */
/**
 * 族：与重要性表同一套名字（指标码第二段 / 官方标题键归到同一个族名）。
 * 只用于用量计数——**不参与判档**，档仍由 `importanceGrade` 给。
 */
function familyOf(revision: MacroCalendarRevision): string {
  const isMetricKey = revision.eventNameKey.includes('.')
  const graded = gradeCalendarEvent({
    countryCode: revision.countryCode,
    ...(isMetricKey ? { metricKey: revision.eventNameKey } : { titleKey: revision.eventNameKey }),
    eventFamily: revision.eventFamily
  })
  return graded?.family ?? revision.eventFamily
}

function hasActual(revision: MacroCalendarRevision): boolean {
  return revision.actual !== undefined && revision.actual.displayValue.trim().length > 0
}

function displayValues(revision: MacroCalendarRevision): Readonly<{ actual?: string; consensus?: string; previous?: string }> {
  return {
    ...(revision.actual === undefined ? {} : { actual: revision.actual.displayValue }),
    ...(revision.consensus === undefined ? {} : { consensus: revision.consensus.displayValue }),
    ...(revision.previous === undefined ? {} : { previous: revision.previous.displayValue })
  }
}

/**
 * 标题：**读者看到的是名字，不是码**（2026-12-15 真机：推送首页写着
 * `US.JOBLESS_CLAIMS_CONTINUING.SA.COUNT`，读者读不懂那一串）。
 *
 * 三档，顺序固定：
 * 1. 老修订行的 `eventNameKey` 是短名（`cpi`）→ 九张已注册名表；
 * 2. 标准表事件的 `eventNameKey` 是**指标码**（`US.EXISTING_HOME_SALES.SA.MOM`）→
 *    `nameForMetricKey`（日历页取名也是它，同一个名字只此一份）；
 * 3. 都没登记 → 才退回码本身（宁可显示码，也不编一个名字）。
 */
function readableName(revision: MacroCalendarRevision, locale: 'zh-CN' | 'en-US'): string {
  const names = registeredEventNames[locale] as Record<string, string>
  const registered = names[revision.eventNameKey]
  if (registered !== undefined) return registered
  const named = nameForMetricKey(revision.eventNameKey)
  if (named !== undefined) return locale === 'en-US' ? named.enShort : named.zhShort
  return revision.eventNameKey
}

/** 来源显示名：与日历其它面同一套（BLS / BEA / Fed），认不出就用 feed id。 */
function sourceNameOf(providerId: string): string {
  if (providerId === 'macro-calendar-bls') return 'BLS'
  if (providerId === 'macro-calendar-bea') return 'BEA'
  if (providerId === 'macro-calendar-fed') return 'Fed'
  return providerId
}
