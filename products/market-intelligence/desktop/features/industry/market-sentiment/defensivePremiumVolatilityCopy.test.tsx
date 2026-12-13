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
  ['2026-12-07', 6], ['2026-12-08', 7], ['2026-12-09', 5], ['2026-12-10', 5],
  // 恐惧贪婪比 VIX 多读三天（CI 的真机情况）：图与卡底同情的末日仍停在 VIX 的 12-10。
  ['2026-12-11', 5], ['2026-12-12', 7], ['2026-12-13', 7]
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
      dvol: { state: 'not-connected' },
      price: {
        state: 'available',
        from: { value: 67987.3, observedAt: '2026-11-13T23:59:00.000Z', day: '2026-11-13' },
        to: { value: 46903.5, observedAt: '2026-12-10T23:59:00.000Z', day: '2026-12-10' },
        pct: -31, spanDays: 28
      },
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
    /* 天数由代码从窗口算（11-13 → 12-10 = 28 天），不写死 30；也不再有「跌得多/涨得多」那句
       方向断言——价格符号与 VIX 符号各算各的，一句话说不准两边（用户 2026-12-13）。 */
    expect(markup).toContain('价格近 28 天 −31.0%，VIX 同期 +35.9%。')
    expect(markup).not.toContain('跌得多')
    // 图例与卡底同一天「截至」：恐惧贪婪多出的 12-11…12-13 不进来。
    expect(markup).toContain('截至 2026-12-10')
    expect(markup).not.toContain('截至 2026-12-13')
  })

  it('describes the normalized chart to screen readers instead of the 0–100 index wording', () => {
    const withOverlay = render('zh-CN', state('available'))
    // 叠线时轴是倍数轴：再念「纵轴是 0 到 100 的指数值」就是错的（用户 2026-12-13 真机）。
    expect(withOverlay).toContain('归一化走势')
    expect(withOverlay).toContain('11-13 至 2026-12-13')
    expect(withOverlay).not.toContain('纵轴是 0 到 100 的指数值')
    // VIX 缺时退回原来那句指数描述（那张图真的就是 0–100）。
    const withoutOverlay = render('zh-CN', state('empty'))
    expect(withoutOverlay).toContain('纵轴是 0 到 100 的指数值')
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
