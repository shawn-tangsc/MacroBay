// @vitest-environment happy-dom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { SignalDetail } from './SignalDetail'
import { derivativesText, resolveDerivativesText } from '@capabilities/derivatives/ui'
import { marketWatchText } from '@capabilities/market-watch/ui'

const zh = derivativesText['zh-CN'].positioning
const resolvePackageKey = (key: string): string => resolveDerivativesText('zh-CN', key)
const base = {
  id: 'mi-signal-detail-test',
  titleKey: 'positioning.signalDetailsTitle',
  resolveText: resolvePackageKey
}

describe('the shared chip detail', () => {
  it('renders the module text verbatim: the component formats nothing', () => {
    const markup = renderToStaticMarkup(createElement(SignalDetail, {
      ...base,
      rows: [
        { labelKey: 'positioning.signalDetailsRule', value: zh.signalDetailsRuleName },
        { labelKey: 'positioning.signalDetailsVolume', value: '3.84×' }
      ],
      noteKey: 'positioning.signalDetailsNote'
    }))
    // The region is named by its title; the labels are keys resolved at render.
    expect(markup).toContain(`aria-label="${zh.signalDetailsTitle}"`)
    expect(markup).toContain(zh.signalDetailsRuleName)
    expect(markup).toContain('3.84×')
    expect(markup).toContain(zh.signalDetailsNote)
    expect(markup).toContain('role="region"')
  })

  it('groups rows under their own labels, for a chip whose readings are one list per leg', () => {
    const markup = renderToStaticMarkup(createElement(SignalDetail, {
      ...base,
      resolveText: undefined,
      groups: [
        { labelKey: 'pages.intelligence.portal.dashboard.divergence.legs.stablecoin', rows: [{ labelKey: 'pages.intelligence.portal.dashboard.divergence.chipFreshLabel', value: '在新鲜期内' }] },
        { labelKey: 'pages.intelligence.portal.dashboard.divergence.legs.open-interest', rows: [{ labelKey: 'pages.intelligence.portal.dashboard.divergence.chipFreshLabel', value: '在新鲜期内' }] }
      ]
    }))
    expect(markup).toContain(marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.divergence.legs['open-interest'])
    expect(markup.match(/在新鲜期内/g)).toHaveLength(2)
  })

  it('omits the note when the module has nothing to add', () => {
    const markup = renderToStaticMarkup(createElement(SignalDetail, {
      ...base,
      rows: [{ labelKey: 'positioning.signalDetailsRule', value: '持仓骤降' }]
    }))
    expect(markup).not.toContain('<p')
  })
})
