import type { TraceabilityEntry, TraceabilityFamilyId } from '../contracts/provenanceContracts'

/**
 * 口径目录（设计 144）：每个"读者能看到的数"是从哪来、什么时候的、怎么算的。
 *
 * 2026-12-20 B1：下沉平台
 * `platform/ai/analysis-run/provenance/`。**平台不 import 能力/产品**：条目的策略值与函数引用
 * 改由产品装配经 `configureTraceabilityOwners` 注入（同一份平台机制，不把业务策略写进平台）。
 *
 * 三条不可违反的写法：
 * 1. **按 owner 分处**：服务侧不能 import 渲染代码，两侧各有一张目录，合起来等于契约里
 *    `traceabilityPolicy.families` 那一份读者可见族的清单。
 * 2. **数字与阈值只引用策略常量**：条目的 `policyRefs` 是 id，取值由注入的 owner 在**回答时**读出，
 *    策略改了回答跟着改，不存在第二套口径。
 * 3. **算式里的函数按名字引用**，并且那名字必须真实存在：由装配注入 `functionRefs` 后测试对账。
 */
export type PolicyRefId =
  | 'flat-band.dxy' | 'flat-band.gold' | 'flat-band.index' | 'flat-band.btc'
  | 'band.window-scale-24h'
  | 'reading.window' | 'correlation.interval' | 'correlation.minimumPairs' | 'correlation.expectedPairs'
  | 'retention.hot-ms' | 'retention.cold-ms'
  | 'chart.stride-7d' | 'macro.carry-ms' | 'macro.anchor-lookback-ms'
  | 'bar.interval-ms'

/**
 * 策略取值与函数引用的 owner 端口：平台只认 ref id，真正的值由产品装配从各能力策略注入。
 * 回答时现读（不是目录里抄的快照）。未配置就显式报错；IPC 层会按 unavailable 回，不编值。
 */
export type TraceabilityOwners = Readonly<{
  policyRefs: Readonly<Record<PolicyRefId, () => number | string>>
  functionRefs: Readonly<Record<string, unknown>>
}>

let owners: TraceabilityOwners | undefined

export function configureTraceabilityOwners(next: TraceabilityOwners): void {
  owners = Object.freeze({ ...next })
}

export function resetTraceabilityOwnersForTests(): void {
  owners = undefined
}

export function currentTraceabilityOwners(): TraceabilityOwners {
  if (owners === undefined) throw new Error('traceability-owners-unconfigured')
  return owners
}

export function traceabilityPolicyRefOf(ref: PolicyRefId): number | string {
  const read = currentTraceabilityOwners().policyRefs[ref]
  if (typeof read !== 'function') throw new Error(`traceability-policy-ref-unconfigured:${ref}`)
  return read()
}

/**
 * 这一侧负责的族。渲染侧负责它自己算的那些（日频行的 bp 取整）；两边合起来必须等于契约里的族清单，
 * 且互不重叠——那条断言写在渲染侧的测试里（那一侧可以同时 import 两张表）。
 */
export const traceabilityFamiliesOwnedHere: readonly TraceabilityFamilyId[] = Object.freeze(['cross-market-reading', 'chart-sampling'])

export const traceabilityCatalog: readonly TraceabilityEntry[] = Object.freeze([
  Object.freeze({
    id: 'cross-market-reading' as const,
    nameKey: 'provenance.cross-market-reading.title', label: '跨市场判读',
    source: Object.freeze({
      route: 'cross-asset snapshot (derived, not a provider)',
      providerIds: Object.freeze(['binance-cross-asset', 'macro-market']),
      seriesIds: Object.freeze(['index/btc/eth bars', 'dxy-real|dxy-synthetic', 'xau-usd'])
    }),
    cadence: Object.freeze({ kind: 'bar' as const, intervalMsRef: 'bar.interval-ms' }),
    instant: Object.freeze({ rule: 'bar-end' as const }),
    formula: Object.freeze({
      id: 'leg-direction-then-scenario-match',
      expression: '每条腿：收益 > 界线 → 涨；< −界线 → 跌；否则没变化。界线 = 该腿典型 1h 波动 × √(窗口小时 / 1)。'
        + '五剧本按固定顺序比对四条腿（美元、黄金、纳指、BTC）；恰好一条腿不符的剧本列为「不像」；ρ 只作背书，'
        + '且恒为 24 小时 5 分钟收益算出的那一个。',
      policyRefs: Object.freeze([
        'flat-band.dxy', 'flat-band.gold', 'flat-band.index', 'flat-band.btc',
        'band.window-scale-24h', 'reading.window', 'correlation.interval', 'correlation.minimumPairs', 'correlation.expectedPairs'
      ]),
      functionRefs: Object.freeze(['crossAssetLegDirection', 'resolveCrossAssetReading'])
    }),
    substitutions: Object.freeze(['index-proxy', 'dxy-synthetic', 'gold-synthetic']),
    // 与契约 `readingReasons` 同一套词表（架构师 2026-12-13）：漏一个值就是两份词表，对账用例会红。
    degradations: Object.freeze(['legs-missing', 'legs-closed', 'stale', 'window-not-judged', 'no-match']),
    caveatIds: Object.freeze([])
  }),
  Object.freeze({
    id: 'chart-sampling' as const,
    nameKey: 'provenance.chart-sampling.title', label: '同起点收益率取样',
    source: Object.freeze({
      route: 'cross-asset + macro stores under the retention policy',
      providerIds: Object.freeze(['binance-cross-asset', 'macro-market']),
      seriesIds: Object.freeze(['index/btc/eth bars', 'dxy-real|dxy-synthetic', 'xau-usd'])
    }),
    cadence: Object.freeze({ kind: 'bar' as const, intervalMsRef: 'bar.interval-ms' }),
    instant: Object.freeze({ rule: 'bar-end' as const }),
    formula: Object.freeze({
      id: 'same-anchor-return-on-a-sampled-grid',
      expression: '同起点收益 = 100 × (该点收盘 / 锚点收盘 − 1)。1H/24H 每 5 分钟一点，7D 每小时一点；'
        + '锚点取窗口起点（或之前最近一根收盘）；准入窗口都在 8 天热层以内，因此每个点取的是**精确同一时刻**的收盘，'
        + '没有携带、也没有冷层取点；覆盖按该窗口自己的网格计数。',
      policyRefs: Object.freeze([
        'retention.hot-ms', 'retention.cold-ms', 'chart.stride-7d',
        'macro.carry-ms', 'macro.anchor-lookback-ms', 'bar.interval-ms'
      ]),
      functionRefs: Object.freeze(['analyzeCrossAssetHistory', 'crossAssetMacroCurves'])
    }),
    substitutions: Object.freeze(['index-proxy', 'dxy-synthetic', 'gold-synthetic']),
    // 准入窗口都在热层、且都有锚点：被稀释与携带受限这两条对已交付的图表不可达。
    degradations: Object.freeze(['no-anchor']),
    caveatIds: Object.freeze(['proxy-tokenised-index', 'synthetic-dollar'])
  })
])

/** 这一族有口径记录时返回它，否则 undefined —— 目录之外的族宁可说"没有"，也不猜（设计 144 §5.7）。 */
export function resolveTraceability(id: string): TraceabilityEntry | undefined {
  return traceabilityCatalog.find(entry => entry.id === id)
}

/** 这一侧是否负责该族：问别的族要老实说"不在这一侧"，而不是编一条。 */
export function isTraceabilityFamilyOwnedHere(id: string): boolean {
  return (traceabilityFamiliesOwnedHere as readonly string[]).includes(id)
}

/** 回答时现读每个引用：返回的就是 owner 此刻的值，不是目录里抄下来的快照。 */
export function resolveTraceabilityPolicyRefs(entry: TraceabilityEntry): Readonly<Record<string, number | string>> {
  return Object.fromEntries(entry.formula.policyRefs.map(ref => [ref, traceabilityPolicyRefOf(ref as PolicyRefId)]))
}
