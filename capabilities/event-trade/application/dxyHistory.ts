/**
 * 事件交易 · DXY 走势历史：从 market-watch 已建的 macro-market store 读同一份序列。
 * 经 `marketWatchMacroMarket()` 这个公开访问口取已建好的 store，不新建采集、不写库。
 */
import { marketWatchMacroMarket } from '@capabilities/market-watch'

import type { DxyHistoryView } from '../contracts/dxyHistory'

const DAY_MS = 24 * 60 * 60 * 1_000

export function queryDxyHistory(input: Readonly<{ asOf?: string; days?: number }> = {}): DxyHistoryView {
  const access = marketWatchMacroMarket()
  if (access === undefined) return { state: 'unavailable', reason: 'not-wired' }
  const asOf = input.asOf ?? new Date().toISOString()
  const toMs = Date.parse(asOf)
  if (!Number.isFinite(toMs)) return { state: 'unavailable', reason: 'invalid-as-of' }
  const days = input.days ?? 7
  if (!Number.isInteger(days) || days < 1 || days > 30) return { state: 'unavailable', reason: 'invalid-days' }
  try {
    const store = access.store
    const realLatest = store.latest('dxy-real')
    const syntheticLatest = store.latest('dxy-synthetic')
    const realAnswers = realLatest !== undefined && realLatest.atMs <= toMs
      && (syntheticLatest === undefined || realLatest.atMs >= syntheticLatest.atMs)
    const seriesId: 'dxy-real' | 'dxy-synthetic' = realAnswers ? 'dxy-real' : 'dxy-synthetic'
    const fromMs = toMs - days * DAY_MS
    const points = store.series(seriesId, fromMs, toMs)
      .map((point) => ({ at: new Date(point.atMs).toISOString(), value: point.value }))
    if (points.length === 0) return { state: 'empty' }
    return {
      state: 'available',
      seriesId,
      synthetic: seriesId === 'dxy-synthetic',
      from: new Date(fromMs).toISOString(),
      to: new Date(toMs).toISOString(),
      points
    }
  } catch {
    return { state: 'unavailable', reason: 'store-unreadable' }
  }
}
