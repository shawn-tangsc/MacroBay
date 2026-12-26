import type { DrawingStyle } from 'lightweight-charts-drawing'

import {
  KLINE_DEFAULT_INDICATORS,
  type KlineIndicatorId,
  type KlineIndicatorState
} from './klineModel'
import { KLINE_LIBRARY_INDICATORS } from './klineLibraryIndicatorCatalog'
import {
  KLINE_FAVORITE_CONFIG_DEFAULTS,
  type KlineFavoriteConfigs
} from './klineIndicatorSettings'

export const KLINE_SETTINGS_STORAGE_KEY = 'macrobay.market-watch.kline.settings.v1'
const CATALOG_IDS = new Set(KLINE_LIBRARY_INDICATORS.map(entry => entry.id))

export type KlineStoredSettings = Readonly<{
  indicators: KlineIndicatorState
  standardIndicators: readonly string[]
  favoriteConfigs: KlineFavoriteConfigs
  standardInputs: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  standardColors: Readonly<Record<string, Readonly<Record<string, string>>>>
  drawingStyles: Readonly<Record<string, Partial<DrawingStyle>>>
}>

export function defaultKlineStoredSettings(): KlineStoredSettings {
  return {
    indicators: KLINE_DEFAULT_INDICATORS,
    standardIndicators: [],
    favoriteConfigs: KLINE_FAVORITE_CONFIG_DEFAULTS,
    standardInputs: {},
    standardColors: {},
    drawingStyles: {}
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * 从本地存储读上次的 K 线页设置（指标开关/参数/颜色、画线工具样式）。
 * 读不到或格式不对回落到默认值；只接受已知指标 id 与对应配置形状。
 */
export function loadKlineStoredSettings(storage: Storage | undefined): KlineStoredSettings {
  if (storage === undefined) return defaultKlineStoredSettings()
  let parsed: unknown
  try {
    const raw = storage.getItem(KLINE_SETTINGS_STORAGE_KEY)
    if (raw === null || raw === '') return defaultKlineStoredSettings()
    parsed = JSON.parse(raw)
  } catch {
    return defaultKlineStoredSettings()
  }
  if (!isRecord(parsed)) return defaultKlineStoredSettings()
  const defaults = defaultKlineStoredSettings()

  const rawIndicators = isRecord(parsed.indicators) ? parsed.indicators : {}
  const indicators = Object.fromEntries(
    Object.entries(defaults.indicators).map(([id, fallback]) => [
      id, typeof rawIndicators[id] === 'boolean' ? rawIndicators[id] : fallback
    ])
  ) as unknown as KlineIndicatorState

  const standardIndicators = Array.isArray(parsed.standardIndicators)
    ? [...new Set(parsed.standardIndicators.filter((id): id is string => typeof id === 'string' && CATALOG_IDS.has(id)))]
    : []

  const rawConfigs = isRecord(parsed.favoriteConfigs) ? parsed.favoriteConfigs : {}
  const favoriteConfigs = Object.fromEntries(
    (Object.keys(defaults.favoriteConfigs) as KlineIndicatorId[]).map(id => {
      const candidate = rawConfigs[id]
      const fallback = defaults.favoriteConfigs[id]
      return [id, isRecord(candidate) && candidate.kind === fallback.kind ? candidate : fallback]
    })
  ) as unknown as KlineFavoriteConfigs

  const standardInputs = (isRecord(parsed.standardInputs)
    ? Object.fromEntries(Object.entries(parsed.standardInputs).filter(([id, value]) => CATALOG_IDS.has(id) && isRecord(value)))
    : {}) as Readonly<Record<string, Readonly<Record<string, unknown>>>>
  const standardColors = (isRecord(parsed.standardColors)
    ? Object.fromEntries(Object.entries(parsed.standardColors).filter(([id, value]) => CATALOG_IDS.has(id) && isRecord(value)))
    : {}) as Readonly<Record<string, Readonly<Record<string, string>>>>
  const drawingStyles = (isRecord(parsed.drawingStyles)
    ? Object.fromEntries(Object.entries(parsed.drawingStyles).filter(([, value]) => isRecord(value)))
    : {}) as Readonly<Record<string, Partial<DrawingStyle>>>

  return { indicators, standardIndicators, favoriteConfigs, standardInputs, standardColors, drawingStyles }
}

export function saveKlineStoredSettings(storage: Storage | undefined, settings: KlineStoredSettings): void {
  if (storage === undefined) return
  try {
    storage.setItem(KLINE_SETTINGS_STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // 写不进本地存储时页面照常工作，只是下次打开没有这份设置。
  }
}

export function klineSettingsStorage(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage
  } catch {
    return undefined
  }
}
