/**
 * 监听作业的失效求值阶段（价格 / 读数条件，共用同源价读取；从 verdictWatch 抽出，行为不变）。
 */
import {
  evaluateTradeCondition,
  type TradeConditionContext
} from '@capabilities/event-trade/browser'

import type {
  InstrumentVerdict,
  RecordRevision,
  ResolvedInvalidation,
  VerdictInstrument
} from '../contracts/verdictRecord'
import { conditionTriggerPhraseOf, observedValueLabelOf } from '../contracts/conditionSentence'
import type { VerdictWatchDeps } from './verdictWatch'
import {
  canonicalUtc,
  conditionConfirmationOf,
  dueCloseMsOf,
  levelsOf,
  main24hOf,
  resolvePriceLevelOf,
  rowsOrThrow,
  tradeConditionOf,
  type Capture,
  type ClosedPriceReading,
  type LivePriceReading
} from './verdictWatchSupport'

export function createPriceReaders(deps: VerdictWatchDeps) {
  const closedCache = new Map<string, Promise<ClosedPriceReading>>()
  const closedPriceOf = (instrument: InstrumentVerdict, closeAt: string): Promise<ClosedPriceReading> => {
    const key = `${instrument.instrument}|${instrument.priceBasis.kind}|${instrument.priceBasis.sourceId}|${closeAt}`
    const cached = closedCache.get(key)
    if (cached !== undefined) return cached
    const promise = deps.readClosedPrice(instrument.instrument, closeAt, instrument).catch((): ClosedPriceReading => ({ ok: false, reason: 'provider-unavailable' }))
    closedCache.set(key, promise)
    return promise
  }
  const liveCache = new Map<string, Promise<LivePriceReading>>()
  const livePriceOf = (instrument: InstrumentVerdict): Promise<LivePriceReading> => {
    const key = `${instrument.instrument}|${instrument.priceBasis.kind}|${instrument.priceBasis.sourceId}`
    const cached = liveCache.get(key)
    if (cached !== undefined) return cached
    const promise = deps.readLivePrice(instrument.instrument, instrument).catch((): LivePriceReading => ({ ok: false, reason: 'provider-unavailable' }))
    liveCache.set(key, promise)
    return promise
  }

  return { closedPriceOf, livePriceOf }
}

export async function runInvalidationPhase(input: Readonly<{
  deps: VerdictWatchDeps
  active: readonly RecordRevision[]
  now: string
  nowMs: number
  timeZone: string
  closedPriceOf: (instrument: InstrumentVerdict, closeAt: string) => Promise<ClosedPriceReading>
  livePriceOf: (instrument: InstrumentVerdict) => Promise<LivePriceReading>
}>): Promise<{
  invalidatedResults: Array<{ recordId: string; version: number; instrument: VerdictInstrument; conditionIndex: number; inserted: boolean }>
  invalidatedInstruments: Set<string>
}> {
  const { deps, active, now, nowMs, timeZone, closedPriceOf, livePriceOf } = input
  const invalidatedResults: Array<{ recordId: string; version: number; instrument: VerdictInstrument; conditionIndex: number; inserted: boolean }> = []
  const invalidatedInstruments = new Set<string>()
  for (const revision of active) {
    for (const instrument of revision.instruments) {
      const main = main24hOf(instrument)
      if (main === undefined || main.direction === 'no-call' || main.invalidation.length === 0) continue
      const key = `${revision.recordId}|${revision.version}|${instrument.instrument}`
      const existingEvents = rowsOrThrow(deps.store.listInvalidationEventsOutcome(revision.recordId, revision.version))
      if (existingEvents.some((event) => event.instrument === instrument.instrument)) {
        invalidatedInstruments.add(key)
        for (let conditionIndex = 0; conditionIndex < main.invalidation.length; conditionIndex += 1) {
          deps.store.clearInvalidationChecks(revision.recordId, revision.version, {
            instrument: instrument.instrument, horizon: '24h', conditionIndex
          })
        }
        continue
      }
      const checks = rowsOrThrow(deps.store.listInvalidationChecksOutcome(revision.recordId, revision.version))
      const publishedMs = Date.parse(revision.publishedAt)
      let hit: Readonly<{
        resolved: ResolvedInvalidation
        conditionIndex: number
        confirmation: 'quote' | '1h-close' | 'utc-day-close' | 'reading'
        triggeredAt: string
        closeAt?: string
        capture: Capture
      }> | undefined

      for (let conditionIndex = 0; conditionIndex < main.invalidation.length; conditionIndex += 1) {
        const resolved = main.invalidation[conditionIndex]!
        const condition = resolved.condition
        const windowEndMs = Date.parse(condition.windowEnd)
        if (Number.isFinite(windowEndMs) && nowMs > windowEndMs) {
          deps.store.clearInvalidationChecks(revision.recordId, revision.version, {
            instrument: instrument.instrument, horizon: '24h', conditionIndex
          })
          continue
        }
        const confirmation = conditionConfirmationOf(condition)
        const dueCloseMs = condition.kind === 'price' && condition.confirmation !== 'quote'
          ? dueCloseMsOf(condition.confirmation, nowMs)
          : undefined
        const dueClose = dueCloseMs === undefined ? undefined : canonicalUtc(Math.floor(dueCloseMs))
        const existingCheck = checks.find((check) => check.conditionIndex === conditionIndex)
        // 同一根 1h 收线已经判出 met/not-met 就不再读第二遍；undetermined 下一拍继续重试到有结果。
        if (dueClose !== undefined && existingCheck !== undefined
          && existingCheck.state !== 'undetermined' && existingCheck.observedAt === dueClose) {
          continue
        }
        if (dueCloseMs !== undefined && Number.isFinite(windowEndMs) && dueCloseMs > windowEndMs) continue

        let capture: Capture | undefined
        const tradeCondition = tradeConditionOf(condition)
        const context: TradeConditionContext = {
          resolvePriceLevel: (_instrument, levelRef) => resolvePriceLevelOf(instrument, resolved, levelRef),
          readLivePrice: async () => {
            const reading = await livePriceOf(instrument)
            if (!reading.ok) return { ok: false, reason: reading.reason }
            capture = {
              value: reading.price,
              observedAt: reading.observedAt ?? now,
              sourceId: instrument.priceBasis.sourceId
            }
            return { ok: true, price: reading.price }
          },
          readClosedPrice: async (_instrument, closeAt) => {
            const reading = await closedPriceOf(instrument, closeAt)
            if (!reading.ok) return { ok: false, reason: reading.reason }
            capture = {
              value: reading.price,
              observedAt: reading.observedAt,
              sourceId: reading.sourceId ?? instrument.priceBasis.sourceId
            }
            return { ok: true, price: reading.price, observedAt: reading.observedAt }
          },
          readReading: async () => {
            if (condition.kind === 'price' || deps.readConfirmedReading === undefined) {
              return { ok: false, reasonCode: 'reading-missing' }
            }
            const reading = await deps.readConfirmedReading(condition.reading, now)
            if (reading === undefined) return { ok: false, reasonCode: 'reading-missing' }
            // 日频读数的 owner observedAt 可能是「所属交易日 00:00Z」而不是抓取时刻（macro-research 等）：
            // 当它在发布时刻之上没有更晚（observedAt <= publishedAt）但比发布时冻结的 baseline 更新一期时，
            // 由监听在首次看到该新期读数的时刻确认；否则发布当时的旧期读数永远不会被误当新读数。
            let effectiveObservedAt = reading.observedAt
            const rawMs = Date.parse(reading.observedAt)
            const activeMs = Date.parse(revision.publishedAt)
            const baselineMs = resolved.baseline?.observedAt === undefined ? Number.NaN : Date.parse(resolved.baseline.observedAt)
            if (Number.isFinite(rawMs) && Number.isFinite(activeMs) && rawMs <= activeMs
              && Number.isFinite(baselineMs) && rawMs > baselineMs) {
              effectiveObservedAt = now
            }
            capture = { value: reading.value, observedAt: effectiveObservedAt, sourceId: reading.sourceId }
            return { ok: true, value: reading.value, observedAt: effectiveObservedAt }
          },
          readingBaseline: () => (condition.kind === 'price' ? undefined : resolved.baseline?.value)
        }
        const outcome = await evaluateTradeCondition(tradeCondition, context, {
          evaluatedAt: now,
          activeFrom: revision.publishedAt
        })
        if (outcome.state === 'undetermined' && (outcome.reasonCode === 'close-not-yet' || outcome.reasonCode === 'reading-not-yet')) {
          // 未到确认时点（未收线 / 还没有新一期确认读数）是正常等待：不保存求值行，页面不显示「暂时查不到」。
          deps.store.clearInvalidationChecks(revision.recordId, revision.version, {
            instrument: instrument.instrument, horizon: '24h', conditionIndex
          })
          continue
        }
        if (outcome.state === 'met' && capture !== undefined) {
          hit = {
            resolved,
            conditionIndex,
            confirmation,
            triggeredAt: dueClose ?? capture.observedAt,
            ...(dueClose === undefined ? {} : { closeAt: dueClose }),
            capture
          }
          break
        }
        if (condition.kind !== 'price' && capture !== undefined && existingCheck !== undefined
          && existingCheck.state === outcome.state && existingCheck.observedAt === capture.observedAt) {
          continue
        }
        deps.store.recordInvalidationCheck({
          recordId: revision.recordId,
          version: revision.version,
          instrument: instrument.instrument,
          horizon: '24h',
          conditionIndex,
          state: outcome.state,
          ...(outcome.state === 'undetermined' ? { reasonCode: outcome.reasonCode } : {}),
          ...(dueClose !== undefined ? { observedAt: dueClose } : (capture === undefined ? {} : { observedAt: capture.observedAt })),
          checkedAt: now
        })
        void publishedMs
      }

          if (hit !== undefined) {
            const levels = levelsOf(instrument)
            const reading = hit.resolved.condition.kind === 'price' ? undefined : hit.resolved.condition.reading
            const event = {
          recordId: revision.recordId,
          version: revision.version,
          instrument: instrument.instrument,
          horizon: '24h' as const,
          conditionIndex: hit.conditionIndex,
          triggeredAt: hit.triggeredAt,
          confirmation: hit.confirmation,
          ...(hit.closeAt === undefined ? {} : { closeAt: hit.closeAt }),
          observedAt: hit.capture.observedAt,
          observedValue: hit.capture.value,
          sourceId: hit.capture.sourceId,
          readable: {
                'zh-CN': {
                  condition: conditionTriggerPhraseOf(hit.resolved, levels, 'zh-CN'),
                  observed: observedValueLabelOf(hit.confirmation, hit.capture.value, 'zh-CN', reading)
                },
                'en-US': {
                  condition: conditionTriggerPhraseOf(hit.resolved, levels, 'en-US'),
                  observed: observedValueLabelOf(hit.confirmation, hit.capture.value, 'en-US', reading)
                }
          }
        }
        const writeOutcome = deps.store.appendInvalidationEvent(event)
        const inserted = writeOutcome === 'inserted'
        invalidatedResults.push({
          recordId: revision.recordId,
          version: revision.version,
          instrument: instrument.instrument,
          conditionIndex: hit.conditionIndex,
          inserted
        })
        invalidatedInstruments.add(key)
        for (let conditionIndex = 0; conditionIndex < main.invalidation.length; conditionIndex += 1) {
          deps.store.clearInvalidationChecks(revision.recordId, revision.version, {
            instrument: instrument.instrument, horizon: '24h', conditionIndex
          })
        }
        if (inserted) {
          await deps.notifyVerdictInvalidated({
            revision,
            instrument,
            event,
            timeZone
          }).catch(() => false)
        }
        continue
      }
      // 该版本已到期：清掉剩余的求值行（发出窗口已过）。
      for (const check of checks) {
        const resolved = main.invalidation[check.conditionIndex]
        if (resolved === undefined) continue
        const windowEndMs = Date.parse(resolved.condition.windowEnd)
        if (!Number.isFinite(windowEndMs) || nowMs > windowEndMs) {
          deps.store.clearInvalidationChecks(revision.recordId, revision.version, {
            instrument: instrument.instrument, horizon: '24h', conditionIndex: check.conditionIndex
          })
        }
      }
    }
  }


  return { invalidatedResults, invalidatedInstruments }
}
