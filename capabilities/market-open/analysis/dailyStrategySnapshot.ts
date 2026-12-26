import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import type { AgentFact, EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { MARKET_ANALYSIS_CONTRACT_POLICY, fact, type AnalysisDomain } from '@capabilities/shared-contracts'
import { projectDerivativesCockpitFacts } from '@capabilities/derivatives'
import { projectSentimentVolatility } from '@capabilities/sentiment'

import { marketOpenRecordIdOf } from '../contracts/verdictRecord'
import { watchableReadingsOfSnapshotFacts } from '../contracts/watchableReadings'
import { slotDedupeDay } from '../jobs/sessionSlotCoverage'
import { buildSixDomainContext, fnOf, prepareSixDomainSnapshot } from './sixDomainContext'
import { marketOpenRuntimePorts } from './sessionOpenSnapshot'

const UNCONFIGURED_ERROR = 'analysis-read-runtime-unconfigured'
const MARKET_OPEN_POLICY_VERSION = 'cryptoMarketAnalysisTriggerPolicy.v1'
const INSTRUMENTS = ['btc', 'eth'] as const

type AnyReadPort = Readonly<Record<string, unknown>>

async function addPriceBasisFacts(
  runtime: NonNullable<ReturnType<typeof marketOpenRuntimePorts>>,
  input: Readonly<{ asOf: string; facts: AgentFact<AnalysisDomain>[]; caveats: Set<string> }>
): Promise<void> {
  const marketWatch = runtime.readPorts.get<AnyReadPort>('market-watch')
  const readSnapshot = fnOf<(input: Readonly<{ instrument: 'btc' | 'eth'; asOf: string }>) => Promise<unknown>>(marketWatch?.readPriceBasisSnapshot)
  if (readSnapshot === undefined) {
    input.caveats.add('price-basis-read-port-missing')
    return
  }
  for (const instrument of INSTRUMENTS) {
    const subject = instrument.toUpperCase()
    let snapshot: unknown
    try {
      snapshot = await readSnapshot({ instrument, asOf: input.asOf })
    } catch {
      input.caveats.add('price-basis-query-unavailable')
      continue
    }
    const record = snapshot as {
      ok?: boolean
      reason?: string
      priceBasis?: { sourceId?: string }
      series?: Partial<Record<'24h' | '7d', {
        ok?: boolean
        points?: readonly { at: string; close: number }[]
        extremes?: { high: number; low: number; highAt: string; lowAt: string } | null
      }>>
      sigma20d?: {
        value: number | null
        sampleCount: number
        fromDay: string
        toDay: string
        resolution: string | null
        missingReason?: string
      }
    }
    if (record.ok !== true) {
      input.caveats.add('price-basis-query-unavailable')
      continue
    }
    const sourceId = record.priceBasis?.sourceId ?? 'binance-spot-market'
    const add = (metric: string, value: string | number | null, unit: string | null, observedAt: string | null): void => {
      input.facts.push(fact<AnalysisDomain>('cross-asset', subject, metric, value, unit, sourceId, observedAt, input.asOf, 'comparable'))
    }
    const series24 = record.series?.['24h']
    const series7d = record.series?.['7d']
    const latest = series24?.ok === true ? series24.points?.at(-1) : undefined
    if (latest !== undefined && typeof latest.close === 'number' && Number.isFinite(latest.close)) {
      add('start-price', latest.close, 'USDT', latest.at)
    }
    if (series24?.ok === true && series24.extremes !== null && series24.extremes !== undefined) {
      add('24h-high', series24.extremes.high, 'USDT', series24.extremes.highAt)
      add('24h-low', series24.extremes.low, 'USDT', series24.extremes.lowAt)
    }
    if (series7d?.ok === true && series7d.extremes !== null && series7d.extremes !== undefined) {
      add('7d-high', series7d.extremes.high, 'USDT', series7d.extremes.highAt)
      add('7d-low', series7d.extremes.low, 'USDT', series7d.extremes.lowAt)
    }
    const sigma = record.sigma20d
    if (sigma !== undefined && typeof sigma.value === 'number' && Number.isFinite(sigma.value)) {
      // market-watch 的 sigma20d 单位是百分点（%）；发布路径约定存比例值（0.024 = 2.4%）。
      add('sigma20d', sigma.value / 100, 'ratio', input.asOf)
      add('sigma20d-sample-count', sigma.sampleCount, null, input.asOf)
      add('sigma20d-from-day', sigma.fromDay, null, input.asOf)
      add('sigma20d-to-day', sigma.toDay, null, input.asOf)
      if (typeof sigma.resolution === 'string') add('sigma20d-resolution', sigma.resolution, null, input.asOf)
    } else {
      add('sigma20d-missing-reason', sigma?.missingReason ?? 'sigma-unavailable', null, input.asOf)
    }
  }
}

async function addPreviousCallFacts(
  runtime: NonNullable<ReturnType<typeof marketOpenRuntimePorts>>,
  input: Readonly<{ asOf: string; facts: AgentFact<AnalysisDomain>[]; caveats: Set<string> }>
): Promise<void> {
  const sourceId = 'market-open-verdicts'
  const add = (subject: string, metric: string, value: string | number | null, observedAt: string | null): void => {
    input.facts.push(fact<AnalysisDomain>('cross-asset', subject, metric, value, null, sourceId, observedAt, input.asOf, 'comparable'))
  }
  const marketOpen = runtime.readPorts.get<AnyReadPort>('market-open')
  const queryPrevious = fnOf<(input: Readonly<{ recordId: string }>) => Promise<unknown>>(marketOpen?.queryMarketOpenPreviousForNewRevision)
  let result: { state?: string; reasonCode?: string; revision?: unknown } | undefined
  if (queryPrevious === undefined) {
    input.caveats.add('previous-call-read-port-missing')
  } else {
    try {
      result = await queryPrevious({ recordId: marketOpenRecordIdOf(slotDedupeDay(input.asOf)) }) as typeof result
    } catch {
      result = undefined
    }
  }
  if (result?.state === 'available' && result.revision !== undefined) {
    const revision = result.revision as {
      publishedAt: string
      instruments: readonly {
        instrument: string
        keyLevels?: { above?: { price: number } | null; below?: { price: number } | null }
        horizons: readonly {
          horizon: string
          direction: string
          allocation: string | null
          watchpoints?: readonly { text: string }[]
        }[]
        why?: { text: string }
        counterEvidence?: { text: string }
        weighBack?: string
        impactOnInstrument?: string
      }[]
    }
    for (const instrument of INSTRUMENTS) {
      const subject = instrument.toUpperCase()
      const verdict = revision.instruments.find(entry => entry.instrument === instrument)
      if (verdict === undefined) {
        add(subject, 'previous-call-state', 'none', input.asOf)
        continue
      }
      add(subject, 'previous-call-state', 'available', revision.publishedAt)
      const main = verdict.horizons.find(horizon => horizon.horizon === '24h')
      add(subject, 'previous-call-direction-24h', main?.direction ?? 'no-call', revision.publishedAt)
      add(subject, 'previous-call-allocation-24h', main?.allocation ?? 'none', revision.publishedAt)
      add(subject, 'previous-call-published-at', revision.publishedAt, revision.publishedAt)
      add(subject, 'previous-call-why', verdict.why?.text ?? '', revision.publishedAt)
      if (verdict.keyLevels?.above?.price !== undefined) add(subject, 'previous-call-key-level-above', verdict.keyLevels.above.price, revision.publishedAt)
      if (verdict.keyLevels?.below?.price !== undefined) add(subject, 'previous-call-key-level-below', verdict.keyLevels.below.price, revision.publishedAt)
      if (verdict.counterEvidence?.text !== undefined) add(subject, 'previous-call-counter-evidence', verdict.counterEvidence.text, revision.publishedAt)
      if (verdict.weighBack !== undefined) add(subject, 'previous-call-weigh-back', verdict.weighBack, revision.publishedAt)
      if (verdict.impactOnInstrument !== undefined) add(subject, 'previous-call-impact-on-instrument', verdict.impactOnInstrument, revision.publishedAt)
      const watchpoint = main?.watchpoints?.[0]?.text
      if (watchpoint !== undefined) add(subject, 'previous-call-watchpoint-24h', watchpoint, revision.publishedAt)
    }
    return
  }
  const state = result?.state === 'unreadable' ? 'unreadable' : 'none'
  if (state === 'unreadable') input.caveats.add('previous-call-unreadable')
  for (const instrument of INSTRUMENTS) {
    add(instrument.toUpperCase(), 'previous-call-state', state, input.asOf)
  }
}

/**
 * 08:00 新档冻结快照：六域（复用产品上下文投影）+ 价格基/关键位/σ + 衍生品驾驶舱 B10/B11
 * + VIX/DVOL + 上一条判断。所有缺项都按缺口写、不补 0；发布路径从 facts 取 startPrice/σ/关键位。
 */
export async function buildDailyStrategySnapshot(input: AnalysisRunContext): Promise<EvidenceSnapshot> {
  const runtime = marketOpenRuntimePorts()
  if (runtime === undefined) throw new Error(UNCONFIGURED_ERROR)
  const asOf = input.now
  const context = await buildSixDomainContext(runtime, { eventGroupId: input.run.eventGroupId, asOf })
  const { facts, caveats } = context

  try {
    await addPriceBasisFacts(runtime, { asOf, facts, caveats })
  } catch {
    caveats.add('price-basis-query-unavailable')
  }

  const derivatives = runtime.readPorts.get<AnyReadPort>('derivatives')
  if (derivatives !== undefined && typeof derivatives.readCockpitReadings === 'function') {
    try {
      await projectDerivativesCockpitFacts({ service: derivatives as never, asOf, facts, caveats })
    } catch {
      caveats.add('derivatives-cockpit-query-unavailable')
    }
  }

  const sentiment = runtime.readPorts.get<AnyReadPort>('sentiment')
  const optionsCard = fnOf<(input: Readonly<{ asOf: string; timeZone: string; windowDays: number }>) => Promise<unknown>>(sentiment?.querySentimentOptionsCard)
  if (optionsCard !== undefined) {
    try {
      const card = await optionsCard({ asOf, timeZone: 'UTC', windowDays: 30 }) as { vix?: unknown; dvol?: unknown } | undefined
      projectSentimentVolatility({ vix: card?.vix, dvol: card?.dvol } as never, asOf, facts as never, caveats, { fact: fact as never })
    } catch {
      caveats.add('sentiment-volatility-query-unavailable')
    }
  }

  try {
    await addPreviousCallFacts(runtime, { asOf, facts, caveats })
  } catch {
    caveats.add('previous-call-unavailable')
  }

  // 本次可选的读数类失效条件（只列注册表里且在本次快照 facts 中真实存在的）。
  // 放进 meta 域：任务消息把它渲染成输入里的 watchableReadings 清单，不进页面读数块、不作为读数引用。
  const watchableReadings = watchableReadingsOfSnapshotFacts(facts)
    .map(entry => ({ capability: entry.capability, metric: entry.metric, subject: entry.subject, period: entry.period }))
  facts.push(fact<'meta'>(
    'meta', 'system', 'watchable-readings', JSON.stringify(watchableReadings), null,
    'market-open', asOf, asOf, 'comparable'
  ) as unknown as AgentFact<AnalysisDomain>)

  return prepareSixDomainSnapshot({
    run: input.run,
    now: runtime.now,
    asOf,
    context,
    profileId: MARKET_ANALYSIS_CONTRACT_POLICY.dataAccessProfileId,
    policyVersionFallback: MARKET_OPEN_POLICY_VERSION
  })
}
