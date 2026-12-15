import type { MarketAnalysisTriggerStatus } from './marketAnalysisTimelineViews'

/**
 * 「最近一次判定」那一行的**规则依据**（用户 2026-12-07：说清刚刚发生了什么）。
 *
 * 从 `marketAnalysisTimelineSanitizers` 抽出来：那份文件贴着 500 行门禁，而这段自身语义完整
 * （一个可选的、自成形状的字段）。
 *
 * 判据一句话：**形状坏就整块不出现**（退回「规则触发」那句），不因此把整行判成读不到——
 * 依据是可选增强，旧主进程本来就不带它。数据日只认 `YYYY-MM-DD`，读数只认有限数：
 * 脏值当没有，宁可不写数，也不把内部 id 或 NaN 端上屏。
 */
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
const DATA_DAY = /^\d{4}-\d{2}-\d{2}$/u

export function sanitizeSignalBasis(value: unknown): MarketAnalysisTriggerStatus['signalBasis'] {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  if (!isText(record.ruleId)) return undefined
  const dataDay = typeof record.dataDay === 'string' && DATA_DAY.test(record.dataDay) ? record.dataDay : undefined
  const readings = Array.isArray(record.readings)
    ? record.readings.flatMap((entry) => {
      if (typeof entry !== 'object' || entry === null) return []
      const reading = entry as Record<string, unknown>
      if (!isText(reading.key) || typeof reading.value !== 'number' || !Number.isFinite(reading.value)) return []
      return [{ key: reading.key, value: reading.value }]
    }).slice(0, 2)
    : []
  return { ruleId: record.ruleId, ...(dataDay === undefined ? {} : { dataDay }), readings }
}
