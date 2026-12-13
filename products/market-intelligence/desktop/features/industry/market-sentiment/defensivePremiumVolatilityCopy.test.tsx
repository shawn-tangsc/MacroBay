// @vitest-environment happy-dom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import type { DashboardSentimentOptionsState } from '../../../pages/intelligence/useDashboardSentimentOptionsCard'
import { defensivePremiumCardText } from './defensivePremiumCardText'
import { SentimentOptionsCard } from './SentimentOptionsCard'

/**
 * 叠线的图例与限定句（用户 2026-12-13）：三条守卫的第二、三条——
 * ① VIX 缺时整块不画（没有图例、没有限定句、没有第二条线）；
 * ② 图例在两种语言下都必须带「截至 <日期>」与「起值 → 终值（涨跌幅）」。
 */

const WINDOW = [
  ['2026-11-13', 20], ['2026-11-16', 22], ['2026-11-17', 25],
  ['2026-12-03', 13], ['2026-12-04', 6], ['2026-12-05', 6], ['2026-12-06', 6],
  ['2026-12-07', 6], ['2026-12-08', 7], ['2026-12-09', 5], ['2026-12-10', 5]
] as const

const VIX = [
  ['2026-11-13', 19.3], ['2026-11-16', 22.91], ['2026-11-17', 25.46],
  ['2026-12-03', 18.46], ['2026-12-04', 21.67], ['2026-12-07', 23.26],
  ['2026-12-08', 21.83], ['2026-12-09', 20.73], ['2026-12-10', 26.23]
] as const

function state(vix: 'available' | 'empty' | 'unavailable'): DashboardSentimentOptionsState {
  const points = [...WINDOW].reverse().map(([day, score]) => ({
    day, observedAt: `${day}T00:00:00.000Z`, score, bucket: 'extreme-fear' as const
  }))
  const vixSection = vix === 'available'
    ? {
      state: 'available' as const, unit: 'index' as const, latestDay: '2026-12-10',
      readings: [...VIX].reverse().map(([day, value]) => ({ day, value }))
    }
    : vix === 'empty' ? { state: 'empty' as const } : { state: 'unavailable' as const, failureCode: 'vix-query-unavailable' as const }
  return {
    state: 'available',
    result: {
      asOf: '2026-12-13T00:00:00.000Z', windowDays: 30, timeZone: 'UTC',
      fearGreed: {
        state: 'available', score: 5, bucket: 'extreme-fear', observedAt: '2026-12-10T00:00:00.000Z',
        latestDay: '2026-12-10', daysAgo: 3, stale: false, seriesStart: '2026-11-13', points
      },
      optionSkew: { state: 'empty' },
      price: { state: 'available', from: { value: 67987.3, observedAt: '2026-11-13T23:59:00.000Z', day: '2026-11-13' }, to: { value: 46903.5, observedAt: '2026-12-10T23:59:00.000Z', day: '2026-12-10' }, pct: -31 },
      vix: vixSection
    }
  }
}

function renderWith(value: DashboardSentimentOptionsState): string {
  return renderToStaticMarkup(createElement(ShellLanguageProvider, {
    language: 'zh-CN',
    children: createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(SentimentOptionsCard, {
        state: value,
        text: defensivePremiumCardText(productText['zh-CN'].pages.intelligence.portal.dashboard),
        onRefresh: () => undefined,
        onViewSource: () => undefined
      })
    })
  }))
}

function render(language: 'zh-CN' | 'en-US', value: DashboardSentimentOptionsState): string {
  return renderToStaticMarkup(createElement(ShellLanguageProvider, {
    language,
    children: createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(SentimentOptionsCard, {
        state: value,
        text: defensivePremiumCardText(productText[language].pages.intelligence.portal.dashboard),
        onRefresh: () => undefined,
        onViewSource: () => undefined
      })
    })
  }))
}

describe('叠线的图例与限定句', () => {
  it('keeps the absolute values and the as-of day in both languages', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      const markup = render(language, state('available'))
      // 30 天窗口的基点 = 11-13（19.3），最新 12-10（26.23）→ +36%
      expect(markup).toContain('19.3 → 26.23')
      expect(markup).toContain('+35.9%')
      expect(markup).toContain('2026-12-10')
      expect(markup).toContain(language === 'zh-CN' ? '截至' : 'through')
    }
  })

  it('draws no legend, no note and no second series when VIX has no reading', () => {
    for (const missing of ['empty', 'unavailable'] as const) {
      const markup = render('zh-CN', state(missing))
      expect(markup).not.toContain('data-volatility-legend')
      expect(markup).not.toContain('VIX · 美股恐慌指数')
      expect(markup).not.toContain('VIX 属美股')
    }
  })

  it('puts the price line and the legend on the same window, read from the same overlay', () => {
    const markup = render('zh-CN', state('available'))
    // 图例首值与卡底句都来自 overlay.days[0]；价格 pct 与 VIX 涨跌幅原样搬自读数。
    expect(markup).toContain('价格 30 天 −31.0%，VIX 同期 +35.9%：跌得多，恐慌抬得少。')
  })

  it('draws no price line when the price reading is missing', () => {
    const broken = state('available')
    const { result, ...rest } = broken as Extract<DashboardSentimentOptionsState, { state: 'available' }>
    const markup = renderWith({ ...rest, result: { ...result, price: { state: 'empty' } } } as DashboardSentimentOptionsState)
    expect(markup).not.toContain('data-volatility-line')
    // 图例照画：VIX 有读数，只是价格缺。
    expect(markup).toContain('data-volatility-legend')
  })

  it('keeps the qualifier to exactly one sentence', () => {
    const markup = render('zh-CN', state('available'))
    const note = markup.match(/<p class="mi-defensive-premium__volatility-note">([^<]*)<\/p>/)
    expect(note?.[1]).toBe('VIX 属美股，只看走势方向，不比高低。')
  })
})
