// Product-owned public boundary for the *sources behind* the dashboard's 市场状态 / 跨市场 rows.
//
// The 来源状态 strip used to have one line for the macro provider, so a credentialed source that had
// no key, was switched off, or had failed read exactly like one that was working — and the dollar row
// silently answered from the synthesis. This boundary carries the three facts the renderer cannot
// read for itself, per source: whether the reader enabled it, whether a credential is stored, and the
// code of the last *terminal* failure.
//
// Two rules keep this payload safe to print:
//
// 1. `hasCredential` is a boolean. No key, no masked preview and no credential reference crosses.
// 2. `failureCode` is a member of the frozen list below. A note that says anything else — a provider
//    message, a URL, a key — is dropped rather than forwarded, so a failure line can never leak the
//    material it failed with.
const dashboardFeedStatusFailureCodes = Object.freeze([
  'credential-missing', 'credential-rejected', 'credential-invalid', 'credential-not-configured',
  'plan-restricted', 'rate-limited', 'transport-unavailable', 'request-timeout',
  'response-invalid', 'response-unavailable', 'authentication-failed', 'decryption-failed',
  /** 这个品种不在当前套餐的授权里：永久拒绝，重试不会好。 */
  'symbol-not-supported'
] as const)

/**
 * The sources the dashboard's reads depend on. The board now decides per cell whether its source is
 * enabled, so this list carries every source those cells can name — the macro/cross-asset feeds,
 * the perpetual one behind 持仓/费率/纳指, the capital providers, the sentiment index, the policy
 * venue, and the six calendar feeds. Nothing else: a source outside this list cannot be judged.
 */
const dashboardFeedSourceIds = Object.freeze([
  'realmarketapi-market', 'twelve-data-market', 'fred-rates-liquidity',
  'binance-xau-futures', 'binance-xau-spot',
  'binance-futures-positioning', 'defillama-stablecoins', '0xrouter-aggregate-provider',
  'alternative-fear-greed', 'policy-path-market',
  'macro-calendar-fed', 'macro-calendar-bea', 'macro-calendar-bls',
  'macro-calendar-narwhal-economic-data', 'macro-calendar-narwhal-financial-events',
  'macro-calendar-narwhal-central-bank-activities',
  /* 持仓卡两张新图（2026-12-07）：看板按格判读时要能查到这两个源的启用状态。
     它们不在这张表里时，`decideCellRead` 对这两格恒为 `source-unknown`——读者把源关掉也判不出来，
     那一天两行图正是因此消失过。加到表里，源状态才判得准。 */
  '0xrouter-futures-long-short-ratio', '0xrouter-futures-liquidation-map'
] as const)

export const dashboardFeedStatusPublicPolicy = Object.freeze({
  method: 'intelligence.macro.dashboardFeedStatus.query',
  sourceIds: dashboardFeedSourceIds,
  failureCodes: dashboardFeedStatusFailureCodes,
  /**
   * The macro-market store's own notes, per source. A note key is store data, never provider data:
   * the collector writes it on every tick, success or failure, which is what makes it the honest
   * answer to "did the last collection work?".
   */
  notesBySource: Object.freeze({
    'realmarketapi-market': Object.freeze({
      outcome: 'realmarketapi.lastOutcome',
      failureCode: 'realmarketapi.lastFailureCode',
      /**
       * 品种级失败：`DXY:symbol-not-supported` 这样的 `代码:码` 列表，采集每轮重写、成功那轮写空。
       * 运行级 `lastOutcome` 装不下"一只品种成功、另一只被拒"，这一条就是那个缺口的出口。
       */
      symbolFailures: 'realmarketapi.lastSymbolFailures',
      // Written only after points were actually appended, so it is a success time and not a run time.
      lastSuccessAtMs: 'realmarketapi.lastRunAtMs'
    }),
    'twelve-data-market': Object.freeze({ lastSuccessAtMs: 'lastRunAtMs' }),
    'binance-xau-futures': Object.freeze({
      outcome: 'binanceXau.lastOutcome',
      failureCode: 'binanceXau.lastFailureCode',
      lastSuccessAtMs: 'binanceXau.lastRunAtMs'
    }),
    'binance-xau-spot': Object.freeze({
      outcome: 'binanceXau.lastOutcome',
      failureCode: 'binanceXau.lastFailureCode',
      lastSuccessAtMs: 'binanceXau.lastRunAtMs'
    }),
    'fred-rates-liquidity': Object.freeze({})
  }) as Readonly<Partial<Record<DashboardFeedSourceId, Readonly<{
    outcome?: string
    failureCode?: string
    symbolFailures?: string
    lastSuccessAtMs?: string
  }>>>>,
  /** `unavailable:<code>` is the one outcome spelling that names a failure. */
  unavailableOutcomePrefix: 'unavailable:',
  maximumSources: 18,
  /** One tick collects a handful of instruments; a long list would be data, not this source's shape. */
  maximumSymbolFailures: 8,
  maximumSnapshotBytes: 8 * 1024
} as const)

export type DashboardFeedSourceId = typeof dashboardFeedSourceIds[number]
export type DashboardFeedFailureCode = typeof dashboardFeedStatusFailureCodes[number]

/**
 * One source's readiness. `enabled` and `hasCredential` are the two switches the collector reads, so
 * a row can say 未配置 / 已配置未启用 instead of guessing from an empty store. `lastSuccessAtMs` and
 * `failureCode` are the last collection's own evidence, when the source keeps any.
 *
 * `symbolFailures` is the per-instrument half of that evidence: a tick that stored one instrument and
 * was refused the other is a success at the run level and a failure for that one series. Without it
 * the board could only say "缺数据" for a series whose plan had been revoked.
 */
export type DashboardFeedSourceStatus = Readonly<{
  sourceId: DashboardFeedSourceId
  enabled: boolean
  hasCredential: boolean
  lastSuccessAtMs?: number
  failureCode?: DashboardFeedFailureCode
  symbolFailures?: readonly DashboardFeedSourceSymbolFailure[]
}>

/** One instrument this source could not collect, and why. `symbol` is our own request symbol. */
export type DashboardFeedSourceSymbolFailure = Readonly<{
  symbol: string
  failureCode: DashboardFeedFailureCode
}>

/**
 * 读不到的原因，**只用于诊断**（DevTools / 日志），渲染层不许拿它做判定或当状态词显示。
 * 闭集三元：IPC 失败（主进程没起来/抛错）、渲染层解析拒绝、主进程侧 notes 读失败。
 */
export const dashboardFeedStatusFailureReasons = Object.freeze([
  'ipc-failed', 'parse-failed', 'notes-unreadable'
] as const)

export type DashboardFeedStatusFailureReason = typeof dashboardFeedStatusFailureReasons[number]

export type DashboardFeedStatusView =
  | Readonly<{ state: 'available'; sources: readonly DashboardFeedSourceStatus[] }>
  | Readonly<{ state: 'unavailable'; reason?: DashboardFeedStatusFailureReason }>

/** The one admitted request shape: no arguments at all — the status is product-wide. */
export function isDashboardFeedStatusQuery(value: unknown): value is Record<string, never> {
  try {
    return plainRecord(value) && Reflect.ownKeys(value).length === 0
  } catch { return false }
}

/**
 * Sanitises the status at both ends of the wire. An entry outside the admitted shape, a source this
 * boundary does not serve, a duplicate source or an unlisted failure code fails the whole answer to
 * `unavailable` — the strip then says it cannot read the sources rather than dressing a guess as one.
 */
export function parseDashboardFeedStatus(value: unknown): DashboardFeedStatusView | undefined {
  try {
    if (!plainRecord(value)) return undefined
    if (value.state === 'unavailable') {
      if (!exactFields(value, ['state'], ['reason'])) return undefined
      if (value.reason !== undefined && !(dashboardFeedStatusFailureReasons as readonly string[]).includes(value.reason as string)) return undefined
      return Object.freeze({ state: 'unavailable' as const, ...(value.reason === undefined ? {} : { reason: value.reason as DashboardFeedStatusFailureReason }) })
    }
    if (value.state !== 'available') return undefined
    if (!exactFields(value, ['state', 'sources'])) return undefined
    const sources = value.sources
    if (!Array.isArray(sources) || sources.length > dashboardFeedStatusPublicPolicy.maximumSources) return undefined
    const parsed: DashboardFeedSourceStatus[] = []
    for (const entry of sources) {
      const source = parseSource(entry)
      if (!source) return undefined
      if (parsed.some(candidate => candidate.sourceId === source.sourceId)) return undefined
      parsed.push(source)
    }
    const view = Object.freeze({ state: 'available' as const, sources: Object.freeze(parsed) })
    return new TextEncoder().encode(JSON.stringify(view)).byteLength <= dashboardFeedStatusPublicPolicy.maximumSnapshotBytes ? view : undefined
  } catch { return undefined }
}

function parseSource(value: unknown): DashboardFeedSourceStatus | undefined {
  if (!exactFields(value, ['sourceId', 'enabled', 'hasCredential'], ['lastSuccessAtMs', 'failureCode', 'symbolFailures'])) return undefined
  const sourceId = value.sourceId
  if (typeof sourceId !== 'string' || !(dashboardFeedSourceIds as readonly string[]).includes(sourceId)) return undefined
  if (typeof value.enabled !== 'boolean' || typeof value.hasCredential !== 'boolean') return undefined
  if (Object.hasOwn(value, 'lastSuccessAtMs') && !(Number.isSafeInteger(value.lastSuccessAtMs) && (value.lastSuccessAtMs as number) >= 0)) return undefined
  if (Object.hasOwn(value, 'failureCode') && !isFailureCode(value.failureCode)) return undefined
  const symbolFailures = Object.hasOwn(value, 'symbolFailures') ? parseSymbolFailures(value.symbolFailures) : undefined
  if (Object.hasOwn(value, 'symbolFailures') && symbolFailures === undefined) return undefined
  return Object.freeze({
    sourceId: sourceId as DashboardFeedSourceId,
    enabled: value.enabled,
    hasCredential: value.hasCredential,
    ...(value.lastSuccessAtMs === undefined ? {} : { lastSuccessAtMs: value.lastSuccessAtMs as number }),
    ...(value.failureCode === undefined ? {} : { failureCode: value.failureCode as DashboardFeedFailureCode }),
    ...(symbolFailures === undefined ? {} : { symbolFailures })
  })
}

/** The provider side is not allowed to widen this: our own request symbols, our own closed code set. */
function parseSymbolFailures(value: unknown): readonly DashboardFeedSourceSymbolFailure[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > dashboardFeedStatusPublicPolicy.maximumSymbolFailures) return undefined
  const parsed: DashboardFeedSourceSymbolFailure[] = []
  for (const entry of value) {
    if (!exactFields(entry, ['symbol', 'failureCode'])) return undefined
    const symbol = entry.symbol
    if (typeof symbol !== 'string' || !/^[A-Z0-9]{1,12}$/.test(symbol)) return undefined
    if (!isFailureCode(entry.failureCode)) return undefined
    if (parsed.some(candidate => candidate.symbol === symbol)) return undefined
    parsed.push(Object.freeze({ symbol, failureCode: entry.failureCode }))
  }
  return Object.freeze(parsed)
}

export function isFailureCode(value: unknown): value is DashboardFeedFailureCode {
  return typeof value === 'string' && (dashboardFeedStatusFailureCodes as readonly string[]).includes(value)
}

function plainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return false
  return Object.getOwnPropertySymbols(value).length === 0 &&
    Object.getOwnPropertyNames(value).every(key => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      return Boolean(descriptor && 'value' in descriptor)
    })
}

/** Own data fields only: no accessors, no symbols, no extra caller fields. */
function exactFields(value: unknown, required: readonly string[], optional: readonly string[] = []): value is Record<string, unknown> {
  if (!plainRecord(value)) return false
  const keys = Reflect.ownKeys(value)
  return required.every(key => keys.includes(key)) && keys.every(key => typeof key === 'string' && (required.includes(key) || optional.includes(key)))
}
