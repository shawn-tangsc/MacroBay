// @vitest-environment happy-dom
import { ProductFundsLedgerUiProvider } from './ProductFundsLedgerUiProvider'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import { fundsLedgerText } from '@capabilities/funds-ledger/browser'
import { CapitalConditionsPanel, type DashboardCapitalCellAvailability } from '@capabilities/funds-ledger/ui'
import type { DashboardCapitalConditionsState } from '@capabilities/funds-ledger/ui'

/**
 * 「整卡读不到」时的形态（用户 2026-11-11）：
 * **表格结构照常渲染，数据格空着，状态句 + 一颗动作放在表头下面的第一行**——
 * 不是把整张表拿掉换成一块状态面。用户的原话是「右边的图表可以继续显示，就是显示没数据的空表而已」。
 *
 * 判据全是 DOM 结构，不断言像素（本仓没有排版引擎，也不许各线自起应用量）：
 * 有数据态与空态渲染的是同一套骨架容器，谁把其中一张表换回状态面，这几条就红。
 */
const text = fundsLedgerText['zh-CN'].pages.intelligence.portal.dashboard.capitalConditions
const dataText = { ...productText['zh-CN'].pages.intelligence.portal.data, ...fundsLedgerText['zh-CN'].pages.intelligence.portal.data }

const available: DashboardCapitalConditionsState = {
  state: 'available',
  conclusion: 'partial',
  observedAt: '2026-08-18T07:00:00.000Z',
  currentUsd: '$1B',
  change1dUsd: '$0',
  change1dPercent: '0.00%',
  change7dUsd: '$0',
  change7dPercent: '0.00%',
  change30dUsd: '$0',
  change30dPercent: '0.00%',
  etfReading: { state: 'unreadable', comparison: { state: 'unaligned', reason: 'source-unreadable' }, coverage: [] }
}

function render(state: DashboardCapitalConditionsState, cells?: DashboardCapitalCellAvailability): string {
  return renderToStaticMarkup(createElement(ShellLanguageProvider, {
    language: 'zh-CN',
    children: createElement(ProductFundsLedgerUiProvider, { children: createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(CapitalConditionsPanel, {
        text, state, onRefresh: () => undefined,
        ...(cells === undefined ? {} : { cellAvailability: cells })
      })
    }) })}))
}

/** 有数据态的一整份读数：四态结构断言里「有数据」那一支用它。 */
function readableState(): Extract<DashboardCapitalConditionsState, { state: 'available' }> {
  return {
    state: 'available',
    conclusion: 'partial',
    observedAt: '2026-08-18T07:00:00.000Z',
    currentUsd: '$1B',
    stablecoinSeries: {
      totalUsd: '$1B',
      asOfDay: '2026-08-18',
      windows: [{ days: 1, flow: '+$1M', percent: '+0.1%' }]
    },
    flowHistory: { state: 'available', rows: [{ tradingDate: '2026-08-18', funds: 1_000_000 }] },
    etfReading: { state: 'available', comparison: { state: 'aligned' }, coverage: [] }
  }
}

const unavailable = render({ state: 'unavailable', reason: 'query-failed' })
const readable = render(available)

/** 一张表里表头那几列的文字（列名清单）。 */
function headerLabels(markup: string, tableClass: string): string[] {
  const table = new RegExp(`<table[^>]*${tableClass}[^>]*>[\\s\\S]*?<thead>([\\s\\S]*?)</thead>`).exec(markup)?.[1] ?? ''
  // 括号里是读数（有数据态才有），列名本身不变，所以比的是去掉括号之后的文字。
  return [...table.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)]
    .map((match) => (match[1] ?? '').replace(/<[^>]*>/g, '').replace(/\([^)]*\)/g, '').trim())
}

describe('the capital card keeps its tables when the whole card cannot read', () => {
  it('renders both tables with the same column labels as the readable card', () => {
    for (const tableClass of ['mi-capital-conditions__stable-table', 'mi-capital-conditions__etf-table']) {
      expect(headerLabels(unavailable, tableClass), `${tableClass} header must survive`).toEqual(headerLabels(readable, tableClass))
    }
    // 行名也留着：稳定币（含范围）、BTC、ETH。
    expect(unavailable).toContain(text.stablecoin)
    expect(unavailable).toContain(text.btc)
    expect(unavailable).toContain(text.eth)
  })

  it('renders the same layout containers as the readable card, so the card cannot shrink', () => {
    // 空态缩水的形态就是「没有 content-row / 没有 flow 块」——骨架容器相同，宽度才有同一套来源。
    for (const container of ['mi-capital-conditions__content-row', 'mi-capital-conditions__summary', 'mi-capital-conditions__etf-flow']) {
      expect(unavailable, `${container} must render`).toContain(container)
      expect(readable, `${container} must render`).toContain(container)
    }
    expect((unavailable.match(/<table\b/g) ?? [])).toEqual((readable.match(/<table\b/g) ?? []))
  })

  it('leaves the data cells empty instead of filling them with dashes or a status word each', () => {
    // 数据格留空：不写破折号（那是「确实没有」），也不逐格写状态词。
    expect(unavailable).not.toContain('—')
    const occurrences = unavailable.split(dataText.temporarilyUnavailable).length - 1
    expect(occurrences).toBe(1)
    // 稳定币那一行的数值格是空的。
    const stableRow = /<tr>\s*<th scope="row">[\s\S]*?<\/tr>/.exec(unavailable)?.[0] ?? ''
    expect(stableRow).toContain(text.stablecoin)
    const cells = [...stableRow.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((match) => (match[1] ?? '').trim())
    expect(cells.length).toBeGreaterThan(0)
    expect(cells.every((cell) => cell === '')).toBe(true)
  })

  it('puts one status sentence and one action in the first row under the header', () => {
    const row = /<tr[^>]*data-status-row="unavailable"[^>]*>([\s\S]*?)<\/tr>/.exec(unavailable)?.[0] ?? ''
    expect(row).not.toBe('')
    expect(/colSpan="5"|colspan="5"/.test(row)).toBe(true)
    expect(row).toContain(dataText.temporarilyUnavailable)
    expect((row.match(/<button\b/g) ?? [])).toHaveLength(1)
    expect(row).toContain(dataText.retry)
    // 它是表头下面的第一行：在 tbody 开头、状态行之前没有别的行。
    expect(unavailable.indexOf('data-status-row="unavailable"') < unavailable.indexOf('<th scope="row"')).toBe(true)
  })

  it('keeps the version/shape mismatch on its own action, without a retry', () => {
    const mismatch = render({ state: 'unavailable', reason: 'contract-mismatch' })
    expect(mismatch).toContain(text.contractMismatch)
    expect(mismatch).not.toContain(dataText.retry)
    expect(mismatch).toContain('data-status-row="unavailable"')
  })

  it('gives the wiring causes a re-collection action rather than a dead retry', () => {
    const clock = render({ state: 'unavailable', reason: 'invalid-clock' })
    expect(clock).toContain(text.refresh)
    expect(clock).not.toContain(dataText.retry)
  })
})

/**
 * 卡头横跨整卡（用户 2026-12-09：内容区的边距要跟上面的卡头对齐）。
 *
 * 判据全是 DOM 结构：四态（骨架 / 一格没启用 / 这一块读不到 / 有数据）都只有**一个**卡头，
 * 卡头在卡体之前且横跨整卡；卡名只在卡头出现一次（整卡唯一 h2），
 * 分区标题也只在卡头出现一次（唯一 h3）——正文里再长出一个标题就是四态分叉了。
 */
describe('the card header spans the card in every flow state', () => {
  const etfOff: DashboardCapitalCellAvailability = {
    etf: { sourceLabel: 'ETF', onOpenSources: () => undefined }
  }
  const unreadable = {
    ...readableState(),
    etfReading: { state: 'unreadable' as const, comparison: { state: 'unaligned' as const, reason: 'source-unreadable' as const }, coverage: [] },
    flowHistory: undefined
  }
  const states: Array<[string, string]> = [
    ['骨架', render({ state: 'unavailable', reason: 'query-failed' })],
    ['未启用', render(readableState(), etfOff)],
    ['读不到', render(unreadable)],
    ['有数据', render(readableState())]
  ]

  it.each(states)('%s: one card header, one card title, one flow title', (_name, markup) => {
    expect(markup).toContain('class="mi-capital-conditions__header"')
    expect(markup).toContain('class="mi-capital-conditions__header-lead"')
    expect(markup).toContain('class="mi-capital-conditions__header-slot"')
    // 卡头在卡体之前（DOM 顺序），并且是一整个 header 元素。
    expect(markup.indexOf('mi-capital-conditions__header"')).toBeLessThan(markup.indexOf('mi-capital-conditions__content-row'))
    const header = markup.slice(markup.indexOf('mi-capital-conditions__header"'), markup.indexOf('</header>'))
    expect(header).not.toBe('')
    // 整卡唯一 h2（卡名）与唯一 h3（分区标题）；h3 只在右列第一行，卡头里没有标题。
    expect(markup.match(/<h2\b/g) ?? []).toHaveLength(1)
    expect(markup.match(/<h3\b/g) ?? []).toHaveLength(1)
    expect(header).not.toContain('<h3')
    expect(header).not.toContain('mi-capital-conditions__flow-head')
    // 卡头里没有读数徽标 / 窗口 / 日表入口：它们属于右列数据区。
    expect(header).not.toContain('mi-capital-conditions__signal')
    expect(header).not.toContain('mi-capital-conditions__chart-window')
    expect(header).not.toContain('mi-capital-conditions__daily-button')
    const flowHead = markup.slice(markup.indexOf('mi-capital-conditions__flow-head'), markup.indexOf('</div>', markup.indexOf('mi-capital-conditions__flow-head')))
    expect(flowHead).toContain('<h3>')
  })
})
