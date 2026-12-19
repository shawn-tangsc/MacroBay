import type { MacroMarketPoint, MacroMarketStore } from '@capabilities/market-watch'
import {macroMarketTreasurySeries } from './macroMarketSeries'
import { readTreasuryTgaCloses } from '../adapters/metricParsers/treasuryFiscalDataParser'

/**
 * 财政部每日报表的 TGA 收盘余额写进宏观市场库（`macro_market_points`，series `tga`）。
 *
 * 与 FRED 的日频收盘同一形状：报表给一整段（400 行，约一年半），**窗口就是价值**，所以整段写；
 * 主键是 `(series, at_ms)`，`at_ms` 是报表覆盖日（UTC 0 点），重复写同一段不新增行。
 * 没有收盘行的那天**没有行**——缺口是源的事实，不补 0、不插值。
 *
 * 这是 pipeline 的第二个整窗出口（第一个是 FRED）：它只认 `sourceId + metricKey`，解析失败或
 * 写库失败都只记一行日志，不把已经成功的采集判死。
 */
export const treasuryTgaHistorySourceId = 'treasury-fiscal-data'
export const treasuryTgaHistoryMetricKey = 'US_TGA_BALANCE'

export function treasuryTgaHistoryPoints(input: Readonly<{
  payload: unknown
  /** When this window was written, so a reader can tell a backfill from a fresh fetch. */
  observedAtMs: number
}>): MacroMarketPoint[] {
  const series = macroMarketTreasurySeries.US_TGA_BALANCE
  const points: MacroMarketPoint[] = []
  for (const close of readTreasuryTgaCloses(input.payload)) {
    const atMs = Date.parse(`${close.recordDate}T00:00:00.000Z`)
    if (!Number.isSafeInteger(atMs) || atMs < 0) continue
    points.push({ series, atMs, value: close.value, observedAtMs: input.observedAtMs })
  }
  return points
}

export type TreasuryTgaWindowIngest = Readonly<{ sourceId: string; payloadBody?: string; payloadMetaJson?: string }>
export type TreasuryTgaHistoryWrite =
  | Readonly<{ state: 'stored' | 'unchanged'; added: number }>
  | Readonly<{ state: 'skipped' | 'unrecognized'; added: 0 }>

export function createTreasuryTgaHistorySink(deps: Readonly<{
  store: Pick<MacroMarketStore, 'append'>
  now?: () => number
  log?: (event: string, fields: Readonly<Record<string, unknown>>) => void
}>) {
  const log = deps.log ?? ((event: string, fields: Readonly<Record<string, unknown>>) => {
    console.log(JSON.stringify({ marker: 'MI_TREASURY_TGA_HISTORY', event, ...fields }))
  })

  return (input: TreasuryTgaWindowIngest): TreasuryTgaHistoryWrite => {
    if (input.sourceId !== treasuryTgaHistorySourceId) return { state: 'skipped', added: 0 }
    if (!input.payloadBody) return { state: 'skipped', added: 0 }
    const metricKey = readMetricKey(input.payloadMetaJson)
    if (metricKey !== treasuryTgaHistoryMetricKey) return { state: 'skipped', added: 0 }

    try {
      const points = treasuryTgaHistoryPoints({
        payload: JSON.parse(input.payloadBody),
        observedAtMs: (deps.now ?? Date.now)()
      })
      if (!points.length) return { state: 'skipped', added: 0 }
      const appended = deps.store.append(points)
      if (appended.state === 'invalid-input') {
        log('invalid-input', { metricKey, points: points.length })
        return { state: 'skipped', added: 0 }
      }
      return { state: appended.state, added: appended.added }
    } catch (error) {
      log('write-failed', { metricKey, reason: error instanceof Error ? error.message : String(error) })
      return { state: 'skipped', added: 0 }
    }
  }
}

/** The metric key the collector recorded beside the payload, when it recorded a usable one. */
function readMetricKey(payloadMetaJson: string | undefined): string | undefined {
  if (!payloadMetaJson) return undefined
  try {
    const meta = JSON.parse(payloadMetaJson) as { metricKey?: unknown }
    return typeof meta.metricKey === 'string' && meta.metricKey.trim() ? meta.metricKey.trim() : undefined
  } catch { return undefined }
}
