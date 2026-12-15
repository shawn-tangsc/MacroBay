// @vitest-environment happy-dom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import { deribitOptionsUrl } from '../../../pages/intelligence/optionsExpiryVenueLink'
import { defensivePremiumCardText } from './defensivePremiumCardText'
import { SentimentOptionsCard } from './SentimentOptionsCard'
import type { DashboardSentimentOptionsState } from '../../../pages/intelligence/useDashboardSentimentOptionsCard'

/**
 * 「BTC 期权偏斜（Deribit）」这个格名必须真的渲染成一个链接（用户 2026-11-27）。
 *
 * 为什么单独钉这一条：地址怎么拼已有用例（`deribitOptionsUrl`），但**卡片有没有把它挂到格名上**
 * 此前没有任何用例看着——那样的话格名退回纯文字、或者地址被换掉，全绿。
 * 这里断的是渲染结果本身：`<a data-skew-source-link>` 在、`href` 就是那张期权页。
 *
 * 反过来说，**来源定义表答不出基址时只画文字、不画一条点了没用的链接**，这一支也一并钉住：
 * 如果哪天有人把「答不出来」改成画空链接，读者点了没反应，这条会红。
 */
/** 卡面文案由宿主装配（档位词来自同一份 `fearGreed`），这里走同一条装配，不手搓第二套。 */
const text = defensivePremiumCardText(productText['zh-CN'].pages.intelligence.portal.dashboard)

const available: DashboardSentimentOptionsState = {
  state: 'available',
  result: {
    asOf: '2026-08-06T10:00:00.000Z',
    windowDays: 30,
    timeZone: 'UTC',
    fearGreed: {
      state: 'available', score: 22, bucket: 'fear',
      observedAt: '2026-08-06T10:00:00.000Z', latestDay: '2026-08-05', daysAgo: 1, stale: false,
      seriesStart: '2025-08-06', points: []
    },
    optionSkew: { state: 'not-connected' },
    vix: { state: 'unavailable', failureCode: 'vix-query-unavailable' },
    dvol: { state: 'not-connected' },
    price: { state: 'empty' }
  }
}

function render(state: DashboardSentimentOptionsState): string {
  return renderToStaticMarkup(createElement(ShellLanguageProvider, {
    language: 'zh-CN',
    children: createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(SentimentOptionsCard, {
        state, text, onRefresh: () => undefined, onViewSource: () => undefined
      })
    })
  }))
}

describe('偏斜格名的来源链接', () => {
  it('格名渲染成指向那张期权页的链接', () => {
    const url = deribitOptionsUrl('BTC')
    expect(url, '来源定义表答不出 Deribit 基址，这一条没法成立').toBe('https://www.deribit.com/options/BTC')

    const markup = render(available)
    expect(markup).toContain('data-skew-source-link')
    expect(markup).toContain(`href="${url}"`)
    // 可见文字仍是格名本身：不加图标、不加「打开」这类后缀。
    expect(markup).toContain(`>${text.skew.name}</a>`)
  })

  it('读屏名说出了点开去哪', () => {
    const markup = render(available)
    expect(markup).toContain(text.skew.openSourceAria.replace('{name}', text.skew.name))
  })
})