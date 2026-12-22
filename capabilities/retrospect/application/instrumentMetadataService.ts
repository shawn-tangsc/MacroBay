/**
 * 标的元数据 TTL 缓存（技术设计 §6.1）：TTL 24 小时；刷新失败沿用旧缓存并标 stale；缺失不猜。
 */
import type { ExchangeDefinition, InstrumentMeta } from '../contracts/exchangeDefinition'
import type { InstrumentMetadataStore } from './instrumentMetadataStore'
import { fetchExchangeInstruments } from './snapshotFetch'

export const INSTRUMENT_METADATA_TTL_MS = 24 * 60 * 60 * 1_000

export async function loadExchangeInstruments(input: Readonly<{
  definition: ExchangeDefinition
  credentials: Readonly<Record<string, string>>
  fetchImpl: typeof fetch
  now: () => string
  store: InstrumentMetadataStore
}>): Promise<Readonly<{ instruments: readonly InstrumentMeta[]; stale: boolean }>> {
  const cached = input.store.read(input.definition.exchangeId)
  const nowMs = Date.parse(input.now())
  if (cached.fetchedAt !== null && cached.instruments.length > 0) {
    const fetchedMs = Date.parse(cached.fetchedAt)
    if (Number.isFinite(nowMs) && Number.isFinite(fetchedMs) && nowMs - fetchedMs <= INSTRUMENT_METADATA_TTL_MS) {
      return Object.freeze({ instruments: cached.instruments, stale: false })
    }
  }
  const nowIso = input.now()
  const requestMs = Date.parse(nowIso)
  const loaded = await fetchExchangeInstruments({
    definition: input.definition,
    credentials: input.credentials,
    fetchImpl: input.fetchImpl,
    nowMs: Number.isFinite(requestMs) ? requestMs : Date.now()
  })
  if (loaded.failed) {
    if (cached.instruments.length > 0) return Object.freeze({ instruments: cached.instruments, stale: true })
    return Object.freeze({ instruments: loaded.instruments, stale: true })
  }
  input.store.replace(input.definition.exchangeId, loaded.instruments, nowIso)
  return Object.freeze({ instruments: loaded.instruments, stale: false })
}
