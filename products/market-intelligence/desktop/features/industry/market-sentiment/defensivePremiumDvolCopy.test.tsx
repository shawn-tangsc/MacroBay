// @vitest-environment happy-dom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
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

/**
 * 把渲染结果里 DVOL 那一行拆回它现在的结构：读数一段、时刻一段。
 * 之所以按结构取而不是按整行文字取：时刻必须自己是一个 `<span>`（用户截图里「截至」被折成两行）。
 */
function dvolRow(markup: string): { state: string; readings: string; asOf?: string } | undefined {
  const row = /<p class="mi-defensive-premium__dvol" data-dvol-state="([^"]+)">([\s\S]*?)<\/p>/.exec(markup)
  if (row === null) return undefined
  const asOf = /<span class="mi-defensive-premium__dvol-asof">([^<]*)<\/span>/.exec(row[2]!)?.[1]
  return {
    state: row[1]!,
    readings: /<span class="mi-defensive-premium__dvol-readings">([^<]*)<\/span>/.exec(row[2]!)?.[1] ?? '',
    ...(asOf === undefined ? {} : { asOf })
  }
}

function host(markup: string): HTMLElement {
  const element = document.createElement('div')
  element.innerHTML = markup
  return element
}

describe('DVOL 那一条（收口后的四态）', () => {
  it('shares one 截至 day when both indices were collected the same day', () => {
    const row = dvolRow(render('zh-CN', state({
      state: 'connected',
      btc: { state: 'available', index: 'BTC', value: 66.6, observedAt: '2026-12-13T06:32:59.159Z', day: '2026-12-13', unit: 'index', stale: false },
      eth: { state: 'available', index: 'ETH', value: 71.82, observedAt: '2026-12-13T06:32:59.159Z', day: '2026-12-13', unit: 'index', stale: false }
    })))
    expect(row?.readings).toBe('DVOL 66.6 / ETH 71.8')
    expect(row?.asOf).toBe('截至 2026-12-13')
  })

  it('gives each index its own day when the two were collected on different days', () => {
    const row = dvolRow(render('zh-CN', state({
      state: 'connected',
      btc: { state: 'available', index: 'BTC', value: 66.6, observedAt: '2026-12-13T06:32:59.159Z', day: '2026-12-13', unit: 'index', stale: false },
      eth: { state: 'available', index: 'ETH', value: 71.82, observedAt: '2026-12-12T06:32:59.159Z', day: '2026-12-12', unit: 'index', stale: true }
    })))
    expect(row?.readings).toBe('DVOL 66.6（2026-12-13） / ETH 71.8（2026-12-12）')
    // 日期各带时不再出「截至」那一段：一个时刻盖不住两个日子。
    expect(row?.asOf).toBeUndefined()
  })

  it('draws no line at all when we are not connected, or when there is genuinely no reading', () => {
    // 「未接」是我们自己的进度词，「确实没有」是这条指数没有读数：两种都不上屏、不留空占位。
    for (const missing of [
      { state: 'not-connected' } as const,
      { state: 'connected', btc: { state: 'empty' }, eth: { state: 'empty' } } as const
    ]) {
      const markup = render('zh-CN', state(missing))
      expect(markup).not.toContain('data-dvol-state')
      expect(markup).not.toContain('DVOL 未接')
      expect(markup).not.toContain('暂无读数')
      expect(markup).not.toContain('暂时读不到')
    }
  })

  it('says only "暂时读不到" when both ends are unreadable, and never leaks the reason code', () => {
    const markup = render('zh-CN', state({
      state: 'connected',
      btc: { state: 'unavailable', failureCode: 'dvol-query-unavailable' },
      eth: { state: 'unavailable', failureCode: 'dvol-reading-invalid' }
    }))
    expect(dvolRow(markup)?.readings).toBe('DVOL · 暂时读不到')
    expect(dvolRow(markup)?.asOf).toBeUndefined()
    // 原因码属于卡级 ⓘ / 详情，不许出现在这一行。
    expect(markup).not.toContain('dvol-query-unavailable')
    expect(markup).not.toContain('dvol-reading-invalid')
  })

  it('keeps the readable end when the other end has nothing — and never hides a real value', () => {
    // 一端有值、一端确实没有：只画有值那端（不整行不画），日期照带。
    expect(dvolRow(render('zh-CN', state({
      state: 'connected',
      btc: { state: 'available', index: 'BTC', value: 66.6, observedAt: '2026-12-13T06:32:59.159Z', day: '2026-12-13', unit: 'index', stale: false },
      eth: { state: 'empty' }
    })))?.readings).toBe('DVOL 66.6（2026-12-13）')
    // 一端有值、一端读不到：读了半天那端照实写，不因为缺一端就把真值藏掉。
    expect(dvolRow(render('zh-CN', state({
      state: 'connected',
      btc: { state: 'available', index: 'BTC', value: 66.6, observedAt: '2026-12-13T06:32:59.159Z', day: '2026-12-13', unit: 'index', stale: false },
      eth: { state: 'unavailable', failureCode: 'dvol-query-unavailable' }
    })))?.readings).toBe('DVOL 66.6（2026-12-13） / ETH 暂时读不到')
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
    const row = dvolRow(render('en-US', state(available('BTC', 66.6, '2026-12-13'))))
    expect(row?.readings).toContain('DVOL 66.6')
    expect(row?.asOf).toBe('through 2026-12-13')
  })
})

/** 一张两端都有、同一天、且偏斜有读数的卡：结构守卫都用它。 */
function fullMarkup(): string {
  const base = state({
    state: 'connected',
    btc: { state: 'available', index: 'BTC', value: 66.6, observedAt: '2026-12-13T06:32:59.159Z', day: '2026-12-13', unit: 'index', stale: false },
    eth: { state: 'available', index: 'ETH', value: 71.82, observedAt: '2026-12-13T06:32:59.159Z', day: '2026-12-13', unit: 'index', stale: false }
  })
  if (base.state !== 'available') return ''
  const withSkew: DashboardSentimentOptionsState = {
    ...base,
    result: {
      ...base.result,
      optionSkew: {
        state: 'available',
        latest: { riskReversal: 13.8, observedAt: '2026-12-13T00:00:00.000Z', tenorDays: 30, putIv25: 60, callIv25: 55, expiries: ['2026-12-25', '2026-12-26'] },
        direction: { kind: 'flat' }, observedAt: '2026-12-13T00:00:00.000Z', latestDay: '2026-12-13',
        daysAgo: 0, stale: false, seriesStart: '2026-11-16',
        points: [
          { day: '2026-12-13', observedAt: '2026-12-13T00:00:00.000Z', riskReversal: 13.8 },
          { day: '2026-12-12', observedAt: '2026-12-12T00:00:00.000Z', riskReversal: 13.9 }
        ]
      }
    }
  }
  return render('zh-CN', withSkew)
}

describe('DVOL 那一行的结构（用户 2026-12-13 截图「怎么都这样了」之后）', () => {
  it('is its own row of the skew column — not a child of the readout flex row', () => {
    /* 反证：塞回 `col-foot`（`display:flex; min-height:22` 那一行）就红——用户截图里
       「13.8 百分点 · DVOL 66.3 / ETH 71.1 · 截至 …」挤成两行、截/至被拆开，就是那样来的。 */
    const element = host(fullMarkup())
    const row = element.querySelector('.mi-defensive-premium__dvol')
    expect(row).not.toBeNull()
    expect(row!.closest('.mi-defensive-premium__col-foot')).toBeNull()
    expect(row!.parentElement?.getAttribute('data-half')).toBe('skew')
    // 是列的直接子节点（栅格第 3 行），不是包在别人里面的第二层盒子。
    expect(row!.parentElement?.classList.contains('mi-defensive-premium__col')).toBe(true)
  })

  it('never joins the skew readout and DVOL into one sentence', () => {
    // 「一个读数两个尺子」：读数行里出现 DVOL 就说明又被串进去了。
    const element = host(fullMarkup())
    const readout = element.querySelector('[data-half-readout]')
    expect(readout?.textContent ?? '').toContain('百分点')
    expect(readout?.textContent ?? '').not.toContain('DVOL')
  })

  it('keeps the as-of in one unbreakable piece of its own', () => {
    /* 「截至」被折成「截」「至」是那次截图的第二处；结构上钉死：时刻是**独立一段、
       只有一个文本节点**，读数也是单独一段。整行任意断行（`overflow-wrap: anywhere`）已删。 */
    const element = host(fullMarkup())
    const asOf = element.querySelector('.mi-defensive-premium__dvol-asof')
    expect(asOf?.textContent).toBe('截至 2026-12-13')
    expect(asOf?.childNodes).toHaveLength(1)
    expect(asOf?.firstChild?.nodeType).toBe(3 /* TEXT_NODE */)
    expect(asOf?.previousElementSibling?.className).toBe('mi-defensive-premium__dvol-readings')
  })

  it('keeps the as-of from breaking: no arbitrary wrapping, and that segment is nowrap', () => {
    /* 结构断言看不出「行内还能断」，所以这一条直接钉样式文件里那两条**只作用于本行**的规则：
       整行不许 `overflow-wrap: anywhere`（上次「截 / 至」被拆开就是它），时刻那段必须 nowrap。
       拿掉其中任意一条这条就红——真机上再量一次是界面设计那一签的事。 */
    const css = readFileSync('products/market-intelligence/desktop/features/industry/market-sentiment/defensivePremiumDvol.css', 'utf8')
    const row = /\.mi-defensive-premium__dvol \{([\s\S]*?)\}/.exec(css)?.[1] ?? ''
    expect(row).not.toContain('overflow-wrap: anywhere')
    const asOf = /\.mi-defensive-premium__dvol-asof \{([\s\S]*?)\}/.exec(css)?.[1] ?? ''
    expect(asOf).toContain('white-space: nowrap')
  })
})
