/**
 * 账户快照拉取（技术设计 §4.2 / §5 / §3.4）：只调适配器定义里的只读端点。
 * - 同一端点只请求一次（OKX 交易账户余额同时给现货钱包与合约摘要）；
 * - 任一钱包/账户失败只影响自己的 account，整体 status 落 partial/unavailable；
 * - 元数据缺失不猜张数面值：positions 落 unmapped（quantity null + instrument-metadata-unavailable）；
 * - 失败原因用闭集 ReasonCode，不把「拿不到」写成空数组或 0。
 */
import type {
  ExchangeDefinition,
  InstrumentMeta
} from '../contracts/exchangeDefinition'
import type {
  AccountSnapshot,
  AccountSnapshotAccount,
  AccountSnapshotStatus
} from '../contracts/portfolioSnapshot'
import type { ConnectionFailureCode, ReasonCode } from '../contracts/states'
import { callReadEndpoint, type EndpointCallResult } from './exchangeProbe'

function reasonOfFailure(failure: ConnectionFailureCode): ReasonCode {
  return failure
}

export async function fetchExchangeInstruments(input: Readonly<{
  definition: ExchangeDefinition
  credentials: Readonly<Record<string, string>>
  fetchImpl: typeof fetch
  nowMs: number
}>): Promise<Readonly<{ instruments: readonly InstrumentMeta[]; failed: boolean }>> {
  const instruments: InstrumentMeta[] = []
  let failed = false
  const markets = [
    ['spot', input.definition.instrumentMetadata.endpoints.spot],
    ['derivative', input.definition.instrumentMetadata.endpoints.derivative]
  ] as const
  for (const [marketKind, endpoint] of markets) {
    const result = await callReadEndpoint({
      definition: input.definition,
      endpoint,
      credentials: input.credentials,
      nowMs: input.nowMs,
      fetchImpl: input.fetchImpl,
      afterCredentialProbe: true
    })
    if (!result.ok) {
      failed = true
      continue
    }
    try {
      instruments.push(...input.definition.instrumentMetadata.parser(result.raw, marketKind))
    } catch {
      failed = true
    }
  }
  return Object.freeze({ instruments: Object.freeze(instruments), failed })
}

export async function fetchAccountSnapshot(input: Readonly<{
  definition: ExchangeDefinition
  connectionId: string
  credentials: Readonly<Record<string, string>>
  fetchImpl: typeof fetch
  now: () => string
  /** 可选：已缓存的标的元数据；不给则本次顺带取两份 metadata 端点。 */
  instruments?: readonly InstrumentMeta[]
  /** 元数据缓存陈旧且刷新失败：沿用旧缓存/不猜，快照标 partial 并带 instrument-metadata-unavailable。 */
  metadataMissing?: boolean
  snapshotId?: string
}>): Promise<AccountSnapshot> {
  const fetchedAt = input.now()
  const observedAt = fetchedAt
  const nowMs = Number.isFinite(Date.parse(observedAt)) ? Date.parse(observedAt) : Date.now()
  const missingReasons = new Set<ReasonCode>()

  let instruments = input.instruments
  if (instruments === undefined) {
    const loaded = await fetchExchangeInstruments({
      definition: input.definition,
      credentials: input.credentials,
      fetchImpl: input.fetchImpl,
      nowMs
    })
    instruments = loaded.instruments
    if (loaded.failed) missingReasons.add('instrument-metadata-unavailable')
  }

  const endpointOrder: string[] = []
  const endpointsById = new Map<string, ExchangeDefinition['snapshot'][number]['endpoint']>()
  for (const source of input.definition.snapshot) {
    if (endpointsById.has(source.endpoint.id)) continue
    endpointsById.set(source.endpoint.id, source.endpoint)
    endpointOrder.push(source.endpoint.id)
    for (const companion of source.companions ?? []) {
      if (endpointsById.has(companion.id)) continue
      endpointsById.set(companion.id, companion)
      endpointOrder.push(companion.id)
    }
  }
  const raws = new Map<string, EndpointCallResult>()
  for (const endpointId of endpointOrder) {
    const endpoint = endpointsById.get(endpointId)!
    raws.set(endpointId, await callReadEndpoint({
      definition: input.definition,
      endpoint,
      credentials: input.credentials,
      nowMs,
      fetchImpl: input.fetchImpl,
      afterCredentialProbe: true
    }))
  }

  const accounts: AccountSnapshotAccount[] = []
  for (const source of input.definition.snapshot) {
    const base = {
      accountScope: source.accountScope,
      kind: source.kind,
      ...(source.wallet === undefined ? {} : { wallet: source.wallet })
    }
    const result = raws.get(source.endpoint.id)!
    if (!result.ok) {
      const reason = reasonOfFailure(result.failure)
      const accountReasons: ReasonCode[] = source.wallet === undefined
        ? [reason]
        : ['wallet-unavailable', reason]
      for (const item of accountReasons) missingReasons.add(item)
      accounts.push(Object.freeze({
        ...base,
        status: 'unavailable' as const,
        missingReasons: Object.freeze(accountReasons)
      }))
      continue
    }
    try {
      const companionRaws: unknown[] = []
      let companionFailed = false
      for (const companion of source.companions ?? []) {
        const companionResult = raws.get(companion.id)!
        if (companionResult.ok) companionRaws.push(companionResult.raw)
        else companionFailed = true
      }
      const parsed = source.parse(result.raw, {
        exchangeId: input.definition.exchangeId,
        accountScope: source.accountScope,
        ...(source.wallet === undefined ? {} : { wallet: source.wallet }),
        instruments
      }, companionRaws)
      const withCompanion = companionFailed && !parsed.missingReasons.includes('missing-field')
        ? Object.freeze({
          ...parsed,
          missingReasons: Object.freeze([...parsed.missingReasons, 'missing-field' as const])
        })
        : parsed
      const accountReasons = withCompanion.status === 'unavailable' && source.wallet !== undefined
        ? Object.freeze([...new Set<ReasonCode>(['wallet-unavailable', ...withCompanion.missingReasons])])
        : withCompanion.missingReasons
      for (const reason of accountReasons) missingReasons.add(reason)
      accounts.push(Object.freeze({
        ...base,
        status: withCompanion.status,
        ...(withCompanion.balances === undefined ? {} : { balances: withCompanion.balances }),
        ...(withCompanion.positions === undefined ? {} : { positions: withCompanion.positions }),
        ...(withCompanion.summary === undefined ? {} : { summary: withCompanion.summary }),
        missingReasons: accountReasons
      }))
    } catch {
      const fallbackReasons: ReasonCode[] = source.wallet === undefined
        ? ['source-unreadable']
        : ['wallet-unavailable', 'source-unreadable']
      for (const reason of fallbackReasons) missingReasons.add(reason)
      accounts.push(Object.freeze({
        ...base,
        status: 'unavailable' as const,
        missingReasons: Object.freeze(fallbackReasons)
      }))
    }
  }

  const okCount = accounts.filter((account) => account.status === 'ok').length
  if (input.metadataMissing === true) missingReasons.add('instrument-metadata-unavailable')
  const status: AccountSnapshotStatus = okCount === 0
    ? 'unavailable'
    : okCount === accounts.length && missingReasons.size === 0
      ? 'complete'
      : 'partial'
  return Object.freeze({
    snapshotId: input.snapshotId ?? `${input.definition.exchangeId}:${input.connectionId}:${fetchedAt}`,
    connectionId: input.connectionId,
    exchangeId: input.definition.exchangeId,
    observedAt,
    fetchedAt,
    status,
    accounts: Object.freeze(accounts),
    missingReasons: Object.freeze([...missingReasons])
  })
}
