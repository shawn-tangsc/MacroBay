import {
  isMacroSeriesReadingDto,
  isMacroSeriesReadingsInput,
  macroSeriesReadingsPublicPolicy,
  type MacroSeriesReadingsResultDto
} from '../../../contracts/macro/macroSeriesReadingsContracts'

const PRODUCT_ID = 'market-intelligence'

/**
 * 日频读数的桌面客户端（用户 2026-12-13）：资金面卡「外部资金条件」按序列取最近 N 条。
 *
 * 渲染层只认三态（available / unavailable + 理由码），**不在这里补 0、不插值**：
 * 缺就是缺，那一行由模型判成「没读到」或「没有读数」。
 */
export type IntelligenceMacroSeriesReadingsClient = Readonly<{
  recent: (input: Readonly<{ series: string; limit?: number }>) => Promise<MacroSeriesReadingsResultDto>
}>

export const intelligenceMacroSeriesReadingsClient: IntelligenceMacroSeriesReadingsClient = {
  async recent(input) {
    if (!isMacroSeriesReadingsInput(input)) {
      return { state: 'unavailable', series: '', reasonCode: 'invalid-input' }
    }
    try {
      const raw = await window.platform?.products?.invoke(PRODUCT_ID, macroSeriesReadingsPublicPolicy.method, input)
      return sanitize(raw, input.series)
    } catch {
      return { state: 'unavailable', series: input.series, reasonCode: 'read-failed' }
    }
  }
}

/** 只放行契约里的形状：不是合法数据日、值不是有限数的读数一律丢掉，不猜。 */
function sanitize(value: unknown, series: string): MacroSeriesReadingsResultDto {
  if (value === null || typeof value !== 'object') {
    return { state: 'unavailable', series, reasonCode: 'read-failed' }
  }
  const record = value as Record<string, unknown>
  if (record.state === 'unavailable') {
    const reason = record.reasonCode
    return {
      state: 'unavailable',
      series,
      reasonCode: reason === 'no-readings' || reason === 'unknown-series' || reason === 'invalid-input' ? reason : 'read-failed'
    }
  }
  if (record.state !== 'available' || !Array.isArray(record.readings)) {
    return { state: 'unavailable', series, reasonCode: 'read-failed' }
  }
  const readings = record.readings.filter(isMacroSeriesReadingDto)
  if (readings.length === 0) return { state: 'unavailable', series, reasonCode: 'no-readings' }
  return { state: 'available', series, readings: readings.map((reading) => ({ date: reading.date, value: reading.value })) }
}
