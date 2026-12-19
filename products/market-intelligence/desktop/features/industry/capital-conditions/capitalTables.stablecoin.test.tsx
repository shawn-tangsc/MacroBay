// @vitest-environment happy-dom
import { ProductFundsLedgerUiProvider } from './ProductFundsLedgerUiProvider'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { fundsLedgerText } from '@capabilities/funds-ledger/browser'
import { EtfTable, StablecoinTable, type AvailableState } from '@capabilities/funds-ledger/ui'

/**
 * 稳定币表与 ETF 表在**屏幕上**怎么说（用户 2026-11-25 的口径，判据 4/6/7）：
 *
 * - ④ 窗口天不够 → 那一格写「数据不足」，不拿少的几天凑；
 * - ⑥ 行名只说「稳定币」（用户 2026-11-26 去掉了名字后面的范围括号），截至日仍写在屏幕上；
 *      范围句换到图与表共用的那行口径说明里，由 `CapitalConditionsPanel` 那一侧钉「仍可见」；
 * - ⑦ 稳定币行与 BTC/ETH 行同一天时，两个「截至」是同一个日期；整张卡不许出现「今天 / 此刻」。
 */
const zhText = fundsLedgerText['zh-CN'].pages.intelligence.portal.dashboard.capitalConditions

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
  return renderToStaticMarkup(createElement(ShellLanguageProvider, { language: 'zh-CN', children: createElement(ProductFundsLedgerUiProvider, { children: createElement(StablecoinTable, { state, text: zhText }) })}))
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

  it('names the row 稳定币 alone and still prints the as-of day (criterion 6)', () => {
    const markup = stableTable(stateWith([1, 7, 30]))
    // 行名只说「稳定币」：范围不在名字后面重复（用户 2026-11-26——「稳定币」本身就说明范围）。
    // 只看**行名**那一段：盘中那一行按界面设计 2026-11-28 的形态写成「盘中 $X（11-25）」，括号属于它。
    const rowName = /<span class="mi-capital-conditions__asset-name">([\s\S]*?)<\/span>/.exec(markup)?.[1] ?? ''
    expect(rowName).not.toContain('（')
    expect(markup).not.toContain('mi-capital-conditions__asset-scope')
    // 截至：与图末柱同一天的日期，写在行名下。
    expect(markup).toContain('截至 11-24')
    // 反例钉住：不许把日期藏进 aria-label 里交差。
    expect(markup).not.toMatch(/aria-label="[^"]*截至/)
  })

  /**
   * 用户 2026-11-27：「这里稳定币的名字，BTC 和 ETF 的列表名字，都要支持点击，点击后打开原始的网站」。
   *
   * 三条行名各指一个来源页：稳定币 → DefiLlama 的稳定币页，BTC / ETH → Farside 各自的 ETF 页。
   * 外链怎么走沿用期权页那条：`target="_blank"` 让点击成为一次「开新窗口」请求，主窗
   * `setWindowOpenHandler` 一律 deny 并把 http(s) 交给宿主 `openExternal`；`rel="noreferrer"`
   * 不带来源信息出去。读屏名要说出**去哪**——「链接 BTC ETF」不说明目的地。
   */
  /**
   * 用户 2026-11-28：「只要数据能拿到，就显示」。盘中总供给单独一行、明写「未结算」——
   * 它不是那三个已结算格的一部分，也不参与「7 根柱 = 7D」。
   */
  it('puts the source note of the total supply behind an info icon in the header', () => {
    // 用户 2026-11-29：「对，用一个 icon」。表头那颗 ⓘ 里是「这份总量与官网首页那个总数不是同一份汇总」。
    const markup = stableTable(stateWith([1, 7, 30]))
    const header = new RegExp(`<th scope="col">${zhText.totalSupply}([\\s\\S]*?)</th>`).exec(markup)?.[1] ?? ''
    expect(header).toContain('<button')
    // 正文里不许出现那句说明。
    expect(markup.replace(/<[^>]*>/g, '')).not.toContain('公开 API')
  })

  it('gives the intraday total its own row, so it can be compared without hovering', () => {
    // 用户 2026-11-29：流入了 1314.4M、总供给却是少的那一天，就是因为今天的绝对数没露出来。
    const markup = stableTable({ ...stateWith([1, 7, 30]), todayTotalUsd: '$282.9B' })
    const row = /<tr data-live-row="true">([\s\S]*?)<\/tr>/.exec(markup)?.[1] ?? ''
    // 行名带日期（11-25 是夹具的采集日）。
    expect(row).toContain('11-25 盘中')
    // 中间三列合并留空：不画三个「—」（那是「源未启用＝确实没有」的意思，这里是不适用）。
    expect(row).toContain('colSpan="3"')
    expect(row).not.toContain('data-window-insufficient')
    // 值进总供给列，与上面已结算那一格同档。
    expect(row).toMatch(/class="mi-capital-conditions__stable-supply" data-live-supply="true">\$282\.9B/)
    // 已结算那一格不被盘中数掺进去；也不再另挂 ⓘ（数已经露出来了）。
    const supplyCell = /<td class="mi-capital-conditions__stable-supply">([\s\S]*?)<\/td>/.exec(markup)?.[1] ?? ''
    expect(supplyCell).not.toContain('282.9')
    expect(row).not.toContain('<button')
  })

  it('draws no intraday row when the source could not give the number', () => {
    expect(stableTable(stateWith([1, 7, 30]))).not.toContain('data-live-row')
  })

  it('puts the amount and its percentage on two lines, without brackets', () => {
    // 同一格两行（界面设计 2026-11-28）：金额一行、百分比一行小字；括号去掉，符号与颜色已表达方向。
    const markup = stableTable(stateWith([1, 7, 30]))
    expect(markup).toContain('<span class="mi-capital-conditions__flow-main">+$511.4M</span>')
    expect(markup).toContain('<span class="mi-capital-conditions__pct">+0.21%</span>')
    expect(markup).not.toContain('(+0.21%)')
  })

  it('links each row name to its source page', () => {
    const state = stateWith([1, 7, 30])
    const markup = renderToStaticMarkup(createElement(ShellLanguageProvider, {
      language: 'zh-CN',
      children: createElement(ProductFundsLedgerUiProvider, { children: createElement('div', {}, createElement(StablecoinTable, { state, text: zhText }), createElement(EtfTable, { reading: state.etfReading, text: zhText })) })}))

    for (const [name, href] of [
      [zhText.stablecoin, 'https://defillama.com/stablecoins'],
      [zhText.btc, 'https://farside.co.uk/btc/'],
      [zhText.eth, 'https://farside.co.uk/eth/']
    ] as const) {
      const link = new RegExp(`<a [^>]*href="${href.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>`).exec(markup)?.[0]
      expect(link, `${name} 的行名必须是链接`).toBeDefined()
      expect(link).toContain('target="_blank"')
      expect(link).toContain('rel="noreferrer"')
      // 读屏名说出目的地（模板由文案层给），可见文字仍是行名本身。
      expect(link).toContain('aria-label=')
      expect(link).toContain(name)
    }
  })

  it('uses the same day as the ETF rows and never says 今天 / 此刻 (criterion 7)', () => {
    const state = stateWith([1, 7, 30])
    const markup = renderToStaticMarkup(createElement(ShellLanguageProvider, {
      language: 'zh-CN',
      children: createElement(ProductFundsLedgerUiProvider, { children: createElement('div', {}, createElement(StablecoinTable, { state, text: zhText }), createElement(EtfTable, { reading: state.etfReading, text: zhText })) })}))

    expect(markup.match(/截至 11-24/g)).toHaveLength(3)
    expect(markup).not.toContain('今天')
    expect(markup).not.toContain('此刻')
  })
})