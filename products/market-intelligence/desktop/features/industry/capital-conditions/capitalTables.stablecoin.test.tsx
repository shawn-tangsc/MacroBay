// @vitest-environment happy-dom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { productText } from '../../../shared/i18n/productText'
import { EtfTable, StablecoinTable, type AvailableState } from './capitalTables'

/**
 * 稳定币表与 ETF 表在**屏幕上**怎么说（用户 2026-11-25 的口径，判据 4/6/7）：
 *
 * - ④ 窗口天不够 → 那一格写「数据不足」，不拿少的几天凑；
 * - ⑥ 范围（全部美元稳定币）与截至日各出现**至少一次**，而且是**屏幕上**的字——只在 aria-label 里
 *      不算（那是只对读屏可见，读者看不见）；
 * - ⑦ 稳定币行与 BTC/ETH 行同一天时，两个「截至」是同一个日期；整张卡不许出现「今天 / 此刻」。
 */
const zhText = productText['zh-CN'].pages.intelligence.portal.dashboard.capitalConditions

const series = (windows: readonly (1 | 7 | 30)[], asOfDay = '2026-11-24') => ({
  totalUsd: '$243.1B',
  asOfDay,
  windows: windows.map((days) => ({ days, flow: days === 1 ? '+$511.4M' : days === 7 ? '-$3196.7M' : '+$300M', percent: '+0.21%' }))
})

/** ETF 行也停在 11-24：判据 7 要的是「同一天」时两边都印这个日期。 */
const etfRows = (netFlowUsd: number) => [{ tradingDate: '2026-11-24', netFlowUsd, direction: netFlowUsd < 0 ? 'outflow' as const : 'inflow' as const, magnitudePercent: 10 }]

function stateWith(windows: readonly (1 | 7 | 30)[], asOfDay = '2026-11-24'): AvailableState {
  return {
    state: 'available', conclusion: 'partial', observedAt: '2026-11-25T12:07:18.000Z',
    currentUsd: '$243.1B', change1dUsd: '+$511.4M', change1dPercent: '+0.21%',
    change7dUsd: '-$3196.7M', change7dPercent: '-1.30%', change30dUsd: '+$300M', change30dPercent: '+0.12%',
    stablecoinSeries: series(windows, asOfDay),
    flowHistory: { state: 'not-yet', availableDays: 0 },
    etfReading: {
      state: 'available', comparison: { state: 'aligned' }, coverage: [], verifiedAt: '2026-11-25T12:07:18.000Z',
      btc: { asset: 'BTC', latestNetFlowUsd: '-$56.2M', observedAt: '2026-11-24T00:00:00.000Z', cumulative: [], rows: etfRows(-56_200_000) },
      eth: { asset: 'ETH', latestNetFlowUsd: '-$0.5M', observedAt: '2026-11-24T00:00:00.000Z', cumulative: [], rows: etfRows(-500_000) }
    }
  }
}

function stableTable(state: AvailableState): string {
  return renderToStaticMarkup(createElement(ShellLanguageProvider, { language: 'zh-CN', children: createElement(StablecoinTable, { state, text: zhText }) }))
}

describe('the stablecoin table shows the settled series', () => {
  it('writes 数据不足 for a window with too few complete days, and a number for the ones it has (criterion 4)', () => {
    const markup = stableTable(stateWith([1, 7]))
    expect(markup).toContain(zhText.stablecoinInsufficient)
    expect(markup.match(/data-window-insufficient="true"/g)).toHaveLength(1)
    // 有数的窗口照常出数，不是整行变成「数据不足」。
    expect(markup).toContain('+$511.4M')
    expect(markup).toContain('-$3196.7M')
  })

  it('prints the range and the as-of day on screen, not only in an aria-label (criterion 6)', () => {
    const markup = stableTable(stateWith([1, 7, 30]))
    // 范围：行名旁那一段文字是可见文本（不是 aria-label）。
    expect(markup).toContain('（全部美元稳定币）')
    // 截至：与图末柱同一天的日期，写在行名下。
    expect(markup).toContain('截至 11-24')
    // 反例钉住：不许把这两句藏进 aria-label 里交差。
    expect(markup).not.toMatch(/aria-label="[^"]*全部美元稳定币/)
    expect(markup).not.toMatch(/aria-label="[^"]*截至/)
  })

  it('uses the same day as the ETF rows and never says 今天 / 此刻 (criterion 7)', () => {
    const state = stateWith([1, 7, 30])
    const markup = renderToStaticMarkup(createElement(ShellLanguageProvider, {
      language: 'zh-CN',
      children: createElement('div', {}, createElement(StablecoinTable, { state, text: zhText }), createElement(EtfTable, { reading: state.etfReading, text: zhText }))
    }))

    expect(markup.match(/截至 11-24/g)).toHaveLength(3)
    expect(markup).not.toContain('今天')
    expect(markup).not.toContain('此刻')
  })
})