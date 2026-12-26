/**
 * 监听作业的盘中异动阶段（R1/R2/R3/R5 只在出现新数据时评估；每拍记录检查过的类别）。
 * 从 verdictWatch 抽出，行为不变。
 */
import type {
  IntradayAnomaly,
  IntradayCheckCategory,
  InstrumentVerdict,
  RecordRevision
} from '../contracts/verdictRecord'
import { verdictExpiresAtOf } from '../contracts/verdictRecord'
import {
  INTRADAY_ANOMALY_RULES_VERSION,
  INTRADAY_LIQUIDATION_SAMPLE_POLICY,
  INTRADAY_R1_MIN_RETURN_FORMULA,
  INTRADAY_R5_THRESHOLD_PERCENT
} from '../contracts/anomalyRules'
import type { VerdictWatchDeps } from './verdictWatch'
import {
  anomalyIdOf,
  anomalyOf,
  canonicalUtc,
  DAY_MS,
  finiteNumber,
  HOUR_MS,
  main24hOf,
  parseNumberText,
  percentileValue,
  type AnomalyCandidate,
  type ClosedPriceReading
} from './verdictWatchSupport'

const INTRADAY_RULE_VERSION = INTRADAY_ANOMALY_RULES_VERSION

export async function runIntradayPhase(input: Readonly<{
  deps: VerdictWatchDeps
  active: readonly RecordRevision[]
  invalidatedInstruments: ReadonlySet<string>
  now: string
  nowMs: number
  closedPriceOf: (instrument: InstrumentVerdict, closeAt: string) => Promise<ClosedPriceReading>
  lastCloseAttempt: Map<string, Readonly<{ closeKey: string; complete: boolean }>>
  anomalyListOf: (recordId: string, version: number) => readonly IntradayAnomaly[]
  frozenScheduleOf: (revision: RecordRevision) => readonly Readonly<{ name: string; scheduledAt?: string; scheduledDate?: string; high: boolean }>[] | undefined
}>): Promise<{ anomaliesInserted: number; newlyDetected: IntradayAnomaly[] }> {
  const { deps, active, invalidatedInstruments, now, nowMs, closedPriceOf, lastCloseAttempt, anomalyListOf, frozenScheduleOf } = input
  // 异动阶段：只在出现新数据时评估（1 小时收线 / 一级发布 / 仓位新一期）；R4 未接不启用。
  let anomaliesInserted = 0
  const newlyDetected: IntradayAnomaly[] = []
  const percentileExtrasPromise: Promise<unknown | undefined> = deps.readPercentileExtras === undefined
    ? Promise.resolve(undefined)
    : deps.readPercentileExtras({ asOf: now }).catch(() => undefined)
  const macroReleasesCache = new Map<string, Promise<unknown | undefined>>()
  const macroReleasesOf = (revision: RecordRevision): Promise<unknown | undefined> => {
    if (deps.readMacroReleases === undefined) return Promise.resolve(undefined)
    const key = `${revision.recordId}|${revision.version}`
    const cached = macroReleasesCache.get(key)
    if (cached !== undefined) return cached
    const expiresAt = verdictExpiresAtOf(revision.publishedAt, '24h')
    const promise = deps.readMacroReleases({ from: revision.publishedAt, to: expiresAt, asOf: now }).catch(() => undefined)
    macroReleasesCache.set(key, promise)
    return promise
  }
  const liquidationCache = new Map<string, Promise<unknown | undefined>>()
  const liquidationOf = (asset: 'btc' | 'eth'): Promise<unknown | undefined> => {
    if (deps.readLiquidationBars === undefined) return Promise.resolve(undefined)
    const cached = liquidationCache.get(asset)
    if (cached !== undefined) return cached
    const promise = deps.readLiquidationBars({ asset, asOf: now }).catch(() => undefined)
    liquidationCache.set(asset, promise)
    return promise
  }

  for (const revision of active) {
    const publishedMs = Date.parse(revision.publishedAt)
    const expiresMs = publishedMs + DAY_MS
    const relevantInstruments = revision.instruments.filter((instrument) => {
      const main = main24hOf(instrument)
      return main !== undefined && main.direction !== 'no-call'
        && !invalidatedInstruments.has(`${revision.recordId}|${revision.version}|${instrument.instrument}`)
        && nowMs < Date.parse(main.expiresAt)
    })
    // 本版这一拍是否检查过哪些类别（不能拿失效求值行去猜；读侧直接读这条真实记录）。
    let macroUnchecked = true
    let priceUnchecked = false
    let positioningUnchecked = false
    if (relevantInstruments.length === 0) {
      deps.store.saveIntradayWatchStatus({
        recordId: revision.recordId, version: revision.version, checkedAt: now,
        uncheckedCategories: ['news']
      })
      continue
    }

    // R3 冻结日程（该版快照里的一级、接下来 24 小时、尚未发布日程）。
    const frozen = frozenScheduleOf(revision)
    if (frozen !== undefined) {
      const releasesResult = await macroReleasesOf(revision)
      if (releasesResult !== undefined) {
        const rows = (releasesResult as { state?: unknown; releases?: unknown }).state === 'available'
          && Array.isArray((releasesResult as { releases?: unknown }).releases)
          ? (releasesResult as { releases: readonly unknown[] }).releases
          : undefined
        if (rows !== undefined) {
          macroUnchecked = false
          for (const raw of rows) {
            if (raw === null || typeof raw !== 'object') continue
            const row = raw as Record<string, unknown>
            const importance = typeof row.importance === 'string' ? row.importance : undefined
            if (importance !== 'high') continue
            const title = typeof row.title === 'string' ? row.title : undefined
            if (title === undefined) continue
            const scheduledAt = typeof row.scheduledAt === 'string' ? row.scheduledAt : undefined
            const scheduledDate = typeof row.scheduledDate === 'string' ? row.scheduledDate : undefined
            const frozenEvent = (frozen ?? []).find((entry) =>
              entry.high && entry.name === title
              && (entry.scheduledAt !== undefined && scheduledAt !== undefined
                ? entry.scheduledAt === scheduledAt
                : (entry.scheduledDate !== undefined && scheduledDate !== undefined
                  ? entry.scheduledDate === scheduledDate
                  : entry.scheduledAt === undefined && entry.scheduledDate === undefined)))
            if (frozenEvent === undefined) continue
            const releaseStatus = typeof row.releaseStatus === 'string' ? row.releaseStatus : undefined
            if (releaseStatus !== undefined && releaseStatus !== 'published') continue
            const publishedAtState = row.publishedAt as Record<string, unknown> | undefined
            const releasePublishedAt = publishedAtState?.state === 'present' && typeof publishedAtState.value === 'string'
              ? publishedAtState.value
              : undefined
            if (releasePublishedAt === undefined && releaseStatus !== 'published') continue
            if (typeof releasePublishedAt === 'string') {
              const releaseMs = Date.parse(releasePublishedAt)
              if (!Number.isFinite(releaseMs) || releaseMs <= publishedMs || releaseMs > nowMs) continue
            }
            const measure = row.primaryMeasure as Record<string, unknown> | undefined
            const actualState = (measure?.actual ?? row.actual) as Record<string, unknown> | undefined
            const consensusState = (measure?.consensus ?? row.consensus) as Record<string, unknown> | undefined
            if (actualState?.state !== 'present' || typeof actualState.value !== 'string') continue
            if (consensusState?.state !== 'present' || typeof consensusState.value !== 'string') continue
            const actualText = actualState.value.trim()
            const consensusText = consensusState.value.trim()
            if (actualText === '' || consensusText === '') continue
            const actualNumber = parseNumberText(actualText)
            const consensusNumber = parseNumberText(consensusText)
            const differ = actualNumber !== undefined && consensusNumber !== undefined
              ? actualNumber !== consensusNumber
              : actualText !== consensusText
            if (!differ) continue
            const releaseKey = typeof row.releaseKey === 'string' && row.releaseKey !== ''
              ? row.releaseKey
              : `${title}|${scheduledAt ?? scheduledDate ?? ''}`
            const observedAt = releasePublishedAt ?? now
            const candidate: AnomalyCandidate = {
              recordId: revision.recordId,
              version: revision.version,
              ruleId: 'R3',
              ruleVersion: INTRADAY_RULE_VERSION,
              asset: 'market',
              triggerKey: `release:${releaseKey}`,
              observedAt,
              observedValue: actualNumber,
              threshold: `consensus!=${consensusText}`,
              facts: {
                releaseKey,
                title,
                actual: actualText,
                consensus: consensusText,
                ...(scheduledAt === undefined ? {} : { scheduledAt }),
                ...(scheduledDate === undefined ? {} : { scheduledDate })
              },
              createdAt: now
            }
            const dedupeKey = [candidate.recordId, `v${candidate.version}`, candidate.asset, candidate.ruleId, candidate.triggerKey, candidate.ruleVersion].join('|')
            const anomaly = anomalyOf(candidate, anomalyIdOf(dedupeKey))
            const outcome = deps.store.appendIntradayAnomaly(anomaly)
            if (outcome === 'inserted') {
              anomaliesInserted += 1
              newlyDetected.push(anomaly)
            } else if (outcome === 'existing') {
              const existing = anomalyListOf(revision.recordId, revision.version).find((entry) => entry.dedupeKey === dedupeKey)
              if (existing !== undefined && existing.reviewId === undefined) newlyDetected.push(existing)
            }
          }
        }
      }
    }

    // R1 / R2：每根 1 小时收线上同一标的的多条价格规则合并。
    const currentCloseKey = canonicalUtc(Math.floor(nowMs / HOUR_MS) * HOUR_MS)
    for (const instrument of relevantInstruments) {
      const watchKey = `${revision.recordId}|${revision.version}|${instrument.instrument}`
      const lastAttempt = lastCloseAttempt.get(watchKey)
      if (lastAttempt !== undefined && lastAttempt.closeKey === currentCloseKey && lastAttempt.complete) continue
      if (Date.parse(currentCloseKey) <= publishedMs || nowMs >= expiresMs) continue
      const main = main24hOf(instrument)!
      const above = instrument.keyLevels.above
      const below = instrument.keyLevels.below
      const sigma = instrument.sigma20d.value
      const r1Enabled = main.direction !== 'no-call' && sigma !== null && sigma > 0
      const r2Enabled = above !== null || below !== null
      if (!r1Enabled && !r2Enabled) {
        lastCloseAttempt.set(watchKey, { closeKey: currentCloseKey, complete: true })
        continue
      }
      const current = await closedPriceOf(instrument, currentCloseKey)
      if (!current.ok) {
        priceUnchecked = true
        lastCloseAttempt.set(watchKey, { closeKey: currentCloseKey, complete: false })
        continue
      }
      const previousCloseKey = canonicalUtc(Date.parse(currentCloseKey) - HOUR_MS)
      let complete = true
      if (r1Enabled) {
        const previous = await closedPriceOf(instrument, previousCloseKey)
        if (!previous.ok) {
          priceUnchecked = true
          complete = false
        } else if (previous.price > 0 && current.price > 0) {
          const ret = current.price / previous.price - 1
          const threshold = (INTRADAY_R1_MIN_RETURN_FORMULA.sigmaMultiplier * sigma!) / Math.sqrt(INTRADAY_R1_MIN_RETURN_FORMULA.hoursPerDay)
          if (Math.abs(ret) >= threshold) {
            const direction = ret >= 0 ? 'up' : 'down'
            const candidate: AnomalyCandidate = {
              recordId: revision.recordId,
              version: revision.version,
              ruleId: 'R1',
              ruleVersion: INTRADAY_RULE_VERSION,
              asset: instrument.instrument,
              triggerKey: currentCloseKey,
              closeAt: currentCloseKey,
              observedAt: current.observedAt,
              observedValue: ret,
              threshold: `|r|>=${threshold}`,
              facts: {
                close: current.price,
                previousClose: previous.price,
                returnPct: ret * 100,
                direction,
                sigma20d: sigma!,
                thresholdReturn: threshold
              },
              createdAt: now
            }
            const dedupeKey = [candidate.recordId, `v${candidate.version}`, candidate.asset, candidate.ruleId, candidate.triggerKey, candidate.ruleVersion].join('|')
            const anomaly = anomalyOf(candidate, anomalyIdOf(dedupeKey))
            const outcome = deps.store.appendIntradayAnomaly(anomaly)
            if (outcome === 'inserted') {
              anomaliesInserted += 1
              newlyDetected.push(anomaly)
            } else if (outcome === 'existing') {
              const existing = anomalyListOf(revision.recordId, revision.version).find((entry) => entry.dedupeKey === dedupeKey)
              if (existing !== undefined && existing.reviewId === undefined) newlyDetected.push(existing)
            }
          }
        }
      }
      if (r2Enabled) {
        const sides: Array<'above' | 'below'> = []
        if (above !== null && current.price >= above.price) sides.push('above')
        if (below !== null && current.price <= below.price) sides.push('below')
        for (const side of sides) {
          const level = side === 'above' ? above! : below!
          const candidate: AnomalyCandidate = {
            recordId: revision.recordId,
            version: revision.version,
            ruleId: 'R2',
            ruleVersion: INTRADAY_RULE_VERSION,
            asset: instrument.instrument,
            triggerKey: currentCloseKey,
            closeAt: currentCloseKey,
            observedAt: current.observedAt,
            observedValue: current.price,
            threshold: side === 'above' ? `>=${level.price}` : `<=${level.price}`,
            facts: {
              close: current.price,
              level: level.price,
              side,
              levelBasis: level.basis
            },
            createdAt: now
          }
          const dedupeKey = [candidate.recordId, `v${candidate.version}`, candidate.asset, candidate.ruleId, candidate.triggerKey, candidate.ruleVersion].join('|')
          const anomaly = anomalyOf(candidate, anomalyIdOf(dedupeKey))
          const outcome = deps.store.appendIntradayAnomaly(anomaly)
          if (outcome === 'inserted') {
            anomaliesInserted += 1
            newlyDetected.push(anomaly)
          } else if (outcome === 'existing') {
            const existing = anomalyListOf(revision.recordId, revision.version).find((entry) => entry.dedupeKey === dedupeKey)
            if (existing !== undefined && existing.reviewId === undefined) newlyDetected.push(existing)
          }
        }
      }
      lastCloseAttempt.set(watchKey, { closeKey: currentCloseKey, complete })
    }

    // R5 分位（只认当时新一期读数；以读数自身 observedAt / 源期次作触发键，同一期不重复触发；stale 不判）。
    const percentileExtras = await percentileExtrasPromise
    const percentileBlock = (percentileExtras as { percentiles?: Record<string, unknown> } | undefined)?.percentiles
    if (percentileBlock === undefined || percentileBlock.state !== 'available') positioningUnchecked = true
    if (percentileBlock !== undefined && percentileBlock.state === 'available') {
      for (const instrument of relevantInstruments) {
        const assetReading = percentileBlock[instrument.instrument] as Record<string, unknown> | undefined
        if (assetReading?.state !== 'available' || assetReading.stale === true) {
          positioningUnchecked = true
          continue
        }
        const value = assetReading.value as Record<string, unknown> | undefined
        if (value === undefined || value === null || typeof value !== 'object') continue
        const observedAtRaw = typeof assetReading.observedAt === 'string' && Number.isFinite(Date.parse(assetReading.observedAt))
          ? new Date(Date.parse(assetReading.observedAt)).toISOString()
          : undefined
        const periodByMetric = assetReading.periodByMetric !== undefined
          && assetReading.periodByMetric !== null
          && typeof assetReading.periodByMetric === 'object'
          ? assetReading.periodByMetric as Record<string, unknown>
          : undefined
        const metricLabels: Readonly<Record<string, string>> = {
          fundingRatePercentile: 'fundingRatePercentile',
          openInterestChange4hPercentile: 'openInterestChange4hPercentile',
          openInterestChange24hPercentile: 'openInterestChange24hPercentile',
          ratioTopPositionsPercentile: 'ratioTopPositionsPercentile'
        }
        const numbers: Record<string, number> = {}
        const hits: Array<{ metric: string; value: number; side: 'high' | 'low'; period: string }> = []
        for (const metric of Object.keys(metricLabels)) {
          const reading = finiteNumber(value[metric])
          if (reading === undefined) continue
          numbers[metric] = reading
          const side = reading >= INTRADAY_R5_THRESHOLD_PERCENT.highPercentile
            ? 'high' as const
            : reading <= INTRADAY_R5_THRESHOLD_PERCENT.lowPercentile ? 'low' as const : undefined
          if (side === undefined) continue
          // 读数自身有逐指标期次（生产装配从原主序列补）；没有逐指标期次时用读数 observedAt 作期次。
          const rawPeriod = periodByMetric !== undefined ? periodByMetric[metric] : observedAtRaw
          if (typeof rawPeriod !== 'string' || !Number.isFinite(Date.parse(rawPeriod))) continue
          const period = new Date(Date.parse(rawPeriod)).toISOString()
          if (Date.parse(period) <= publishedMs) continue
          hits.push({ metric, value: reading, side, period })
        }
        if (hits.length === 0) continue
        const ordered = [...hits].sort((left, right) => left.metric.localeCompare(right.metric))
        const triggerKey = `percentiles:${instrument.instrument}:${ordered.map((hit) => `${hit.metric}@${hit.period}`).join('|')}`
        const observedAt = ordered.map((hit) => hit.period).sort()[ordered.length - 1]!
        const highHits = ordered.filter((hit) => hit.side === 'high')
        const observedValue = highHits.length > 0
          ? Math.max(...highHits.map((hit) => hit.value))
          : Math.min(...ordered.map((hit) => hit.value))
        const candidate: AnomalyCandidate = {
          recordId: revision.recordId,
          version: revision.version,
          ruleId: 'R5',
          ruleVersion: INTRADAY_RULE_VERSION,
          asset: instrument.instrument,
          triggerKey,
          observedAt,
          observedValue,
          threshold: ordered.map((hit) => `${hit.metric}${hit.side === 'high' ? `>=${INTRADAY_R5_THRESHOLD_PERCENT.highPercentile}` : `<=${INTRADAY_R5_THRESHOLD_PERCENT.lowPercentile}`}`).join(';'),
          facts: {
            ...numbers,
            hitMetrics: ordered.map((hit) => hit.metric).join(',')
          },
          createdAt: now
        }
        const dedupeKey = [candidate.recordId, `v${candidate.version}`, candidate.asset, candidate.ruleId, candidate.triggerKey, candidate.ruleVersion].join('|')
        const anomaly = anomalyOf(candidate, anomalyIdOf(dedupeKey))
        const outcome = deps.store.appendIntradayAnomaly(anomaly)
        if (outcome === 'inserted') {
          anomaliesInserted += 1
          newlyDetected.push(anomaly)
        } else if (outcome === 'existing') {
          const existing = anomalyListOf(revision.recordId, revision.version).find((entry) => entry.dedupeKey === dedupeKey)
          if (existing !== undefined && existing.reviewId === undefined) newlyDetected.push(existing)
        }
      }
    }

    // R5 实际爆仓 1h 桶（只读交易所实际强平；不拿估算清算带冒充）。
    for (const instrument of relevantInstruments) {
      const segment = await liquidationOf(instrument.instrument)
      if (segment === undefined || segment === null || typeof segment !== 'object') {
        positioningUnchecked = true
        continue
      }
      const result = segment as Record<string, unknown>
      if (result.state !== 'available' || result.stale === true) {
        positioningUnchecked = true
        continue
      }
      if (!Array.isArray(result.value)) {
        positioningUnchecked = true
        continue
      }
      const bars = result.value
        .map((raw) => {
          if (raw === null || typeof raw !== 'object') return undefined
          const bar = raw as Record<string, unknown>
          const bucketAt = typeof bar.bucketAt === 'string' ? bar.bucketAt : undefined
          const longUsd = finiteNumber(bar.longUsd)
          const shortUsd = finiteNumber(bar.shortUsd)
          if (bucketAt === undefined || longUsd === undefined || shortUsd === undefined) return undefined
          const parsed = Date.parse(bucketAt)
          if (!Number.isFinite(parsed)) return undefined
          return { bucketAt, bucketMs: parsed, totalUsd: longUsd + shortUsd, longUsd, shortUsd }
        })
        .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined)
        .sort((left, right) => left.bucketMs - right.bucketMs)
      if (bars.length === 0) {
        positioningUnchecked = true
        continue
      }
      const latest = bars[bars.length - 1]!
      if (latest.bucketMs <= publishedMs || latest.bucketMs > nowMs) continue
      const minHistoryMs = latest.bucketMs - INTRADAY_LIQUIDATION_SAMPLE_POLICY.windowHours * HOUR_MS
      const history = bars
        .filter((bar) => bar.bucketMs < latest.bucketMs && bar.bucketMs >= minHistoryMs)
        .map((bar) => bar.totalUsd)
        .filter((value) => Number.isFinite(value))
      if (history.length < INTRADAY_LIQUIDATION_SAMPLE_POLICY.minimumHistoryBuckets) {
        positioningUnchecked = true
        continue
      }
      const sorted = [...history].sort((left, right) => left - right)
      const p99 = percentileValue(sorted, INTRADAY_R5_THRESHOLD_PERCENT.liquidationPercentile / 100)
      if (p99 === undefined || latest.totalUsd < p99) continue
      const candidate: AnomalyCandidate = {
        recordId: revision.recordId,
        version: revision.version,
        ruleId: 'R5',
        ruleVersion: INTRADAY_RULE_VERSION,
        asset: instrument.instrument,
        triggerKey: `liquidation:${latest.bucketAt}`,
        observedAt: latest.bucketAt,
        observedValue: latest.totalUsd,
        threshold: `p99>=${p99}`,
        facts: {
          liquidationTotalUsd: latest.totalUsd,
          liquidationLongUsd: latest.longUsd,
          liquidationShortUsd: latest.shortUsd,
          liquidationP99Usd: p99,
          liquidationSampleCount: history.length,
          bucketAt: latest.bucketAt
        },
        createdAt: now
      }
      const dedupeKey = [candidate.recordId, `v${candidate.version}`, candidate.asset, candidate.ruleId, candidate.triggerKey, candidate.ruleVersion].join('|')
      const anomaly = anomalyOf(candidate, anomalyIdOf(dedupeKey))
      const outcome = deps.store.appendIntradayAnomaly(anomaly)
      if (outcome === 'inserted') {
        anomaliesInserted += 1
        newlyDetected.push(anomaly)
      } else if (outcome === 'existing') {
        const existing = anomalyListOf(revision.recordId, revision.version).find((entry) => entry.dedupeKey === dedupeKey)
        if (existing !== undefined && existing.reviewId === undefined) newlyDetected.push(existing)
      }
    }
    // 记下这一拍对该版真实检查到哪：页面据此说「到 HH:mm 检查过」/「{类别}没检查」。
    const uncheckedCategories: IntradayCheckCategory[] = []
    if (priceUnchecked) uncheckedCategories.push('price')
    if (macroUnchecked) uncheckedCategories.push('macro')
    if (positioningUnchecked) uncheckedCategories.push('positioning')
    uncheckedCategories.push('news')
    deps.store.saveIntradayWatchStatus({
      recordId: revision.recordId, version: revision.version, checkedAt: now, uncheckedCategories
    })
  }


  return { anomaliesInserted, newlyDetected }
}
