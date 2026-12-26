import type { KlineLanguage } from './klineModel'

export type KlineChartPalette = Readonly<{
  surface: string
  text: string
  muted: string
  grid: string
  up: string
  down: string
  indicator: readonly string[]
  fontFamily: string
  bodySize: number
  metaSize: number
}>

function computedStyleOf(element: Element | null): CSSStyleDeclaration | undefined {
  if (element === null) return undefined
  const readStyle = globalThis.getComputedStyle
  return readStyle === undefined ? undefined : readStyle.call(globalThis, element)
}

/**
 * 画布颜色与字号从宿主的 CSS 变量读（不存颜色字面量）；读不到返回空串，由调用方在
 * 非浏览环境跳过绘制。token 定义在 kline.css 的 `.mi-kline` 上。
 */
export function readKlineChartPalette(element: Element | null): KlineChartPalette {
  const style = computedStyleOf(element)
  const read = (name: string): string => style?.getPropertyValue(name).trim() ?? ''
  const readNumber = (name: string, fallback: number): number => {
    const parsed = Number.parseFloat(style?.getPropertyValue(name) ?? '')
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
  }
  return {
    surface: read('--mi-kline-surface'),
    text: read('--mi-kline-text'),
    muted: read('--mi-kline-muted'),
    grid: read('--mi-kline-grid'),
    up: read('--mi-kline-up') || read('--success'),
    down: read('--mi-kline-down') || read('--danger'),
    indicator: [
      read('--mi-kline-ind-1') || read('--accent'),
      read('--mi-kline-ind-2') || read('--caution'),
      read('--mi-kline-ind-3') || read('--info'),
      read('--mi-kline-ind-4') || read('--success'),
      read('--mi-kline-ind-5') || read('--danger'),
      read('--mi-kline-ind-6') || read('--muted')
    ],
    fontFamily: read('--mi-kline-font') || 'sans-serif',
    bodySize: readNumber('--font-body', 12),
    metaSize: readNumber('--font-meta', 11)
  }
}

export function klineNumberFormat(language: KlineLanguage): {
  formatNumber(value: number, digits: number, grouped: boolean): string
  formatPercent(value: number, digits: number): string
  formatVolume(value: number): string
} {
  return {
    formatNumber: (value, digits, grouped) => {
      try {
        return new Intl.NumberFormat(language === 'zh-CN' ? 'zh-CN' : 'en-US', {
          minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: grouped
        }).format(value)
      } catch { return String(value) }
    },
    formatPercent: (value, digits) => {
      try {
        return `${new Intl.NumberFormat(language === 'zh-CN' ? 'zh-CN' : 'en-US', {
          minimumFractionDigits: digits, maximumFractionDigits: digits
        }).format(value)}%`
      } catch { return `${value}%` }
    },
    formatVolume: (value) => {
      try {
        return new Intl.NumberFormat(language === 'zh-CN' ? 'zh-CN' : 'en-US', {
          notation: 'compact', maximumFractionDigits: 2
        }).format(value)
      } catch { return String(value) }
    }
  }
}
