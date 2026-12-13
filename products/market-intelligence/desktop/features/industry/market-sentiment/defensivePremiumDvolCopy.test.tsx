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
import type { DvolCardSection } from '../../../../contracts/intelligenceQueryContracts'

/**
 * DVOL 那一条（用户 2026-12-13 拍定 B：偏斜读数行下另起一行）。
 *
 * 四条守卫：
 * ① 两个指数同一天 → 一个「截至」；日期不同 → 各自带，绝不拿一个日期盖住两条；
 * ② 「未接 / 没有读数 / 暂时读不到」三句话分开，都不写 0；
 * ③ 偏斜那半没数时那行照样在（两条腿互相独立，不塌）；
 * ④ 中英两种语言都带自己的时点。
 */

const available = (index: 'BTC' | 'ETH', value: number, day: string): DvolCardSection & { state: 'connected' } => ({
  state: 'connected',
  btc: { state: 'available', index: 'BTC', value: index === 'BTC' ? value : 1, observedAt: `${day}T06:32:59.159Z`, day, unit: 'index', stale: false },
  eth: { state: 'available', index: 'ETH', value: index === 'ETH' ? value : 2, observedAt: `${day}T06:32:59.159Z`, day, unit: 'index', stale: false }
})

function state(dvol: DvolCardSection): DashboardSentimentOptionsState {
  return {
    state: 'available',
    result: {
      asOf: '2026-12-13T12:00:00.000Z', windowDays: 30, timeZone: 'UTC',
      fearGreed: {
        state: 'available', score: 7, bucket: 'extreme-fear', observedAt: '2026-12-13T00:00:00.000Z',
        latestDay: '2026-12-13', daysAgo: 0, stale: false, seriesStart: '2026-11-16',
        points: [
          { day: '2026-12-13', observedAt: '2026-12-13T00:00:00.000Z', score: 7, bucket: 'extreme-fear' },
          { day: '2026-12-12', observedAt: '2026-12-12T00:00:00.000Z', score: 7, bucket: 'extreme-fear' }
        ]
      },
      optionSkew: { state: 'empty' },
      vix: { state: 'empty' },
      dvol,
      price: { state: 'empty' }
    }
  }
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

function dvolLine(markup: string): string | undefined {
  return /<p class="mi-defensive-premium__dvol"[^>]*>([^<]*)<\/p>/.exec(markup)?.[1]
}

describe('DVOL 那一条', () => {
  it('shares one 截至 day when both indices were collected the same day', () => {
    const line = dvolLine(render('zh-CN', state({
      state: 'connected',
      btc: { state: 'available', index: 'BTC', value: 66.6, observedAt: '2026-12-13T06:32:59.159Z', day: '2026-12-13', unit: 'index', stale: false },
      eth: { state: 'available', index: 'ETH', value: 71.82, observedAt: '2026-12-13T06:32:59.159Z', day: '2026-12-13', unit: 'index', stale: false }
    })))
    expect(line).toBe('DVOL 66.6 / ETH 71.8 · 截至 2026-12-13')
  })

  it('gives each index its own day when the two were collected on different days', () => {
    const line = dvolLine(render('zh-CN', state({
      state: 'connected',
      btc: { state: 'available', index: 'BTC', value: 66.6, observedAt: '2026-12-13T06:32:59.159Z', day: '2026-12-13', unit: 'index', stale: false },
      eth: { state: 'available', index: 'ETH', value: 71.82, observedAt: '2026-12-12T06:32:59.159Z', day: '2026-12-12', unit: 'index', stale: true }
    })))
    expect(line).toBe('DVOL 66.6（2026-12-13） / ETH 71.8（2026-12-12）')
    expect(line).not.toContain('截至')
  })

  it('says 未接 / 没有读数 / 暂时读不到 as three different things, never zero', () => {
    expect(dvolLine(render('zh-CN', state({ state: 'not-connected' })))).toBe('DVOL 未接')
    expect(dvolLine(render('zh-CN', state({
      state: 'connected',
      btc: { state: 'empty' },
      eth: { state: 'unavailable', failureCode: 'dvol-query-unavailable' }
    })))).toBe('DVOL 暂无读数 / ETH 暂时读不到')
    // 任何一态都不许把「没数」写成 0。
    for (const missing of [{ state: 'not-connected' } as const, {
      state: 'connected',
      btc: { state: 'empty' },
      eth: { state: 'empty' }
    } as const]) {
      expect(dvolLine(render('zh-CN', state(missing))) ?? '').not.toMatch(/\b0(\.0)?\b/)
    }
  })

  it('keeps the line when the skew half itself has no reading', () => {
    // 上面每个用例的 optionSkew 都是 empty：那行照样在（两条腿互相独立，不塌）。
    const markup = render('zh-CN', state({
      state: 'connected',
      btc: { state: 'available', index: 'BTC', value: 66.6, observedAt: '2026-12-13T06:32:59.159Z', day: '2026-12-13', unit: 'index', stale: false },
      eth: { state: 'available', index: 'ETH', value: 71.82, observedAt: '2026-12-13T06:32:59.159Z', day: '2026-12-13', unit: 'index', stale: false }
    }))
    expect(markup).toContain('data-dvol-state="connected"')
    expect(markup).toContain('data-sentiment-state="empty"')
  })

  it('carries its own time in English too', () => {
    const line = dvolLine(render('en-US', state(available('BTC', 66.6, '2026-12-13'))))
    expect(line).toContain('DVOL 66.6')
    expect(line).toContain('through 2026-12-13')
  })
})
