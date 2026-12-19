// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import type { PolicyPathSettlement } from '@capabilities/macro-research/browser'
import type { PolicyPathReading } from '../../../service/intelligence/policy-path/policyPathQueryService'
import { policyPathDay } from './policyPathMonth'
import { PolicyPathDrawer, PolicyPathTextProvider } from './PolicyPathDrawer'
import { resolveProductTextKey } from '../../shared/i18n/productTextKey'

const text = productText['zh-CN'].pages.intelligence.portal.dashboard.policyPath

const settlement: PolicyPathSettlement = {
  decidedMeetingDate: '2026-12-09',
  previousTargetRange: { lowerPercent: 3.75, upperPercent: 4 },
  actualOutcome: 'hike-25',
  priced: 0.38,
  pricedOutcome: 'no-change',
  pricingBasis: 'pre-decision',
  conclusion: { kind: 'relative', direction: 'hawkish', surprisePp: 62 },
  pricedDistribution: {
    'no-change': 0.59, 'hike-25': 0.38, 'hike-50-plus': 0.01, 'cut-25': 0.01, 'cut-50-plus': 0.01
  },
  nextMeeting: { meetingDate: '2027-01-27', daysUntil: 50 }
}

const reading: PolicyPathReading = {
  meetingDate: '2027-01-27', daysUntilMeeting: 50, hasProjectionMaterials: false,
  phase: { kind: 'settlement', minutesSinceDecision: 42 },
  settlement,
  targetRange: { lowerPercent: 4, upperPercent: 4.25 },
  lastDecision: {
    vote: { for: 9, against: 3 },
    statementUrl: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm'
  },
  staleness: 'unavailable'
}

let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
})

const render = async (candidate: PolicyPathReading) => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(createElement(PolicyPathTextProvider, {
    resolveText: (key: string, params?: Readonly<Record<string, string | number>>) => resolveProductTextKey('zh-CN', key, params),
    children: createElement(PolicyPathDrawer, { reading: candidate, text, onClose: () => {} })
  })))
  // 渲染容器挂在 body 上，查询根用 body：壳换成侧抽屉或平台弹窗时，这套查询都不用改。
  return document.body
}

describe('policy path drawer shell', () => {
  it('renders the product side drawer at the left edge, not the platform modal', async () => {
    // 2026-11-20 用户报「利率详情抽屉从左边弹、没那么宽，被改坏了」：0.4.4 把这里换成了平台
    // modal Drawer（右侧、占满、带遮罩）。产品里所有抽屉共用平台 `SideDrawer`：同宽、同左沿、
    // 同滑入，正好补日历抽屉之外那块。改回平台 Drawer 时这条会红。
    const rendered = await render(reading)
    const shell = rendered.querySelector('aside.side-drawer')
    expect(shell).not.toBeNull()
    expect(shell?.getAttribute('data-placement')).toBe('left')
    // 平台 modal 的三件套都不该出现：ant 抽屉、遮罩、以及被锁住的页面背景。
    expect(rendered.querySelector('.ant-drawer')).toBeNull()
    expect(rendered.querySelector('.ant-drawer-mask')).toBeNull()
    // 内容没有跟着换壳：标题与结算段都还在同一个壳里。
    expect(shell?.textContent).toContain(text.title)
    expect(shell?.querySelector('[data-settlement]')).not.toBeNull()
  })
})

describe('policy path drawer stacking', () => {
  it('mounts as a body-level overlay above the platform modal layer', async () => {
    // 真样式表注入后量**计算值**，不是只断言渲染了：政策层（--layer-modal-top）必须高于
    // 平台 drawer 的 1000（antd 默认，rc-dialog 内联写入，我们量不到它的样式表，所以拿 1000 比）。
    const read = (path: string) => readFileSync(`platform/ui/tokens/${path}`, 'utf8')
    const style = document.createElement('style')
    style.textContent = `${read('tokens.css')}\n${readFileSync('platform/ui/components/side-drawer/sideDrawer.css', 'utf8')}`
    document.head.append(style)
    try {
      const rendered = await render(reading)
      const shell = rendered.querySelector('aside.side-drawer--overlay')
      expect(shell).not.toBeNull()
      // portal：不在渲染容器里，挂在 body 上（DOM 顺序在日历抽屉之后，Tab 不会倒）。
      expect(host!.contains(shell)).toBe(false)
      const z = Number(getComputedStyle(shell as Element).zIndex)
      expect(z).toBeGreaterThan(1000)
    } finally {
      style.remove()
    }
  })
})

/** 红线第 4 条：抽屉里同样不许自己切日期、也不许把 ISO 切成 19 位再显示。 */
it('builds no date or clock string of its own', () => {
  const drawer = readFileSync('capabilities/macro-research/ui/policy-path/PolicyPathDrawer.tsx', 'utf8')
  expect(drawer).not.toMatch(/\.slice\(\s*5\b/u)
  expect(drawer).not.toMatch(/\.slice\(\s*0,\s*19\s*\)/u)
  expect(drawer).not.toMatch(/replace\('T', ' '\)/u)
})

describe('policy path drawer settlement', () => {
  it('adds the settlement section with the realised band, the price before it and the gap', async () => {
    const rendered = await render(reading)
    const section = rendered.querySelector('[data-settlement]')
    expect(section).not.toBeNull()
    expect(section?.textContent).toContain(text.settlementTitle)
    expect(section?.textContent).toContain(`${policyPathDay('2026-12-09', 'zh-CN')} · 加息 25bp`)
    expect(section?.textContent).toContain('9–3')
    // Leading band, realised band, and everything else as one number: no five-bucket ladder.
    expect(section?.textContent).toContain('维持利率 59.0% · 加息 25bp 38.0% · 其他 3.0%')
    expect(section?.textContent).toContain('相对定价偏鹰 +62pp（实际档当时只被定价 38.0%）')
    const statement = section?.querySelector('a')
    expect(statement?.getAttribute('href')).toBe(reading.lastDecision?.statementUrl)
    expect(statement?.textContent).toContain(text.settlementStatementLink)
    expect(section?.textContent).not.toContain('鹰派')
    expect(section?.textContent).not.toContain('鸽派')
  })

  it('names the missing price before the decision instead of inventing a conclusion', async () => {
    const rendered = await render({
      ...reading,
      settlement: {
        ...settlement,
        priced: undefined,
        pricedOutcome: undefined,
        pricedDistribution: undefined,
        conclusion: { kind: 'unavailable', reason: 'settlement-pricing-unavailable' }
      }
    })
    const section = rendered.querySelector('[data-settlement]')
    // The reason lives here, in the drawer - the card does not carry a strip that cannot answer.
    expect(section?.textContent).toContain(text.settlementConclusionMissing)
    // No pre-decision price row: the section says the conclusion is missing instead of quoting a baseline.
    expect(section?.textContent).not.toContain(text.settlementPricingBefore)
  })
})

describe('policy drawer distribution', () => {
  it('lists every bucket, not only the one the card leads with', async () => {
    const rendered = await render({
      ...reading,
      phase: { kind: 'normal' },
      settlement: undefined,
      probability: {
        venue: 'polymarket', asOf: '2026-10-31T05:39:50.406Z', outcome: 'hike-25', value: 0.69,
        distribution: { 'no-change': 0.285, 'hike-25': 0.69, 'hike-50-plus': 0.0155, 'cut-25': 0.008, 'cut-50-plus': 0.004 }
      }
    })
    // 口径那段不再常驻正文：标题旁有 ⓘ，点开才读到那句（用户 2026-11-25 要抽屉更小）。
    const basis = [...rendered.querySelectorAll('h3')].find(heading => heading.textContent?.includes(text.basis))!
    const info = basis.querySelector('button[aria-label]') as HTMLButtonElement
    expect(info.getAttribute('aria-label')).toBe(text.basisInfoLabel)
    expect(basis.textContent).not.toContain(text.basisNote)
    expect(rendered.textContent).not.toContain(text.basisNote)
    // 24h 那一行也收进这颗 ⓘ：正文的明细里不再有它（大数字旁已经写过一次），缺值原因只在浮层里。
    const detail = rendered.querySelector('.mi-policy-drawer__kv')!
    expect(detail.textContent).not.toContain(text.change24h)
    // 买卖与近 30 日也进了同一颗 ⓘ；正文只留三行（场所是外链、政策区间与截至要一眼看到）。
    expect(rendered.textContent).not.toContain(text.range30d)
    expect(rendered.textContent).toContain(text.venue)
    expect(rendered.textContent).not.toContain(text.change24hPending)
    await act(async () => { info.click() })
    expect(document.body.textContent).toContain(text.basisNote)
    expect(document.body.textContent).toContain(text.change24hPending)
    expect(document.body.textContent).toContain(text.range30d)
    expect(document.body.textContent).toContain(text.quote)
    // 图例那句（「—」不是 0）也已收进「当前分布」的 ⓘ，正文不留。
    expect(rendered.textContent).not.toContain(text.compareHint)
    const distribution = [...rendered.querySelectorAll('h3')]
      .find(heading => heading.textContent?.includes(text.distributionTitle))!
    const distributionInfo = distribution.querySelector('button[aria-label]') as HTMLButtonElement
    expect(distributionInfo.getAttribute('aria-label')).toBe(text.compareHintInfoLabel)
    await act(async () => { distributionInfo.click() })
    expect(document.body.textContent).toContain(text.compareHint)
    const rows = rendered.querySelectorAll('.mi-policy-drawer__distribution tbody tr')
    expect(rows).toHaveLength(5)
    expect(rendered.textContent).toContain('维持')
    expect(rendered.textContent).toContain('28.5%')
    expect(rendered.textContent).toContain('69.0%')
    // No observation a day or a week back yet: dashes, not zeros.
    expect(rows[3]?.textContent).toContain('—')
  })
})

/**
 * 一屏看完的四笔（用户 2026-11-25「怎么下面没有了？还要滚动条？」）：
 * 收进 ⓘ 的三处**不许再常驻正文**，但必须在对应 ⓘ 里读得到——判据是「不在正文、在浮层」，
 * 不是「删掉了」。几何（内容高、余量）归界面设计的无头探针，这里不钉声明值，也就不会假绿。
 */
describe('policy drawer keeps the one-screen cuts readable', () => {
  const withQuote = {
    ...reading,
    phase: { kind: 'normal' as const },
    settlement: undefined,
    probability: {
      venue: 'polymarket', asOf: '2026-10-31T05:39:50.406Z', outcome: 'hike-25' as const, value: 0.69,
      marketUrl: 'https://polymarket.com/event/fed-decision-in-december-2026',
      changeInPp24h: 0.1,
      distribution: { 'no-change': 0.285, 'hike-25': 0.69, 'hike-50-plus': 0.0155, 'cut-25': 0.008, 'cut-50-plus': 0.004 }
    }
  }

  it('keeps the 24h value out of the body detail list and inside the basis ⓘ', async () => {
    const rendered = await render(withQuote)
    const detail = rendered.querySelector('.mi-policy-drawer__kv')!
    expect(detail.textContent).not.toContain(text.change24h)
    // 场所留在正文，且它的外链仍然可点：浮层不吃指针事件，搬进 ⓘ 会变成死链。
    const venueLink = [...rendered.querySelectorAll('.mi-policy-drawer__kv a')]
      .find(link => link.getAttribute('href') === withQuote.probability.marketUrl)!
    expect(venueLink).toBeDefined()
    expect(detail.textContent).toContain(text.venue)
    const basis = [...rendered.querySelectorAll('h3')].find(heading => heading.textContent?.includes(text.basis))!
    await act(async () => { (basis.querySelector('button[aria-label]') as HTMLButtonElement).click() })
    expect(document.body.textContent).toContain('+0.1pp')
  })

  it('keeps the SEP reading out of the body and inside the SEP ⓘ, leaving the columns and the as-of line', async () => {
    const sepReading = {
      ...withQuote,
      sep: {
        asOf: '2026-09-16',
        medianPath: { y2026: 4.1, y2027: 4.1, y2028: 3.9, y2029: 3.6, longerRun: 3.2 },
        medianCurrentYear: 4.1,
        rangeCurrentYear: { low: 3.9, high: 4.4 },
        previousMedian: 3.8,
        stepsFromCurrent: 1,
        sourceUrl: 'https://www.federalreserve.gov/monetarypolicy/fomcprojtabl20260916.htm'
      }
    }
    const rendered = await render(sepReading)
    const sentence = text.sepSteps.replace('{steps}', '1').replace('{direction}', '↑')
    expect(rendered.textContent).not.toContain(sentence)
    // 五列数字与「截至/区间/上一季」这行是核对来源的硬信息，必须留在正文。
    const section = [...rendered.querySelectorAll('.mi-policy-drawer__section')]
      .find(node => node.textContent?.includes(text.sepPath))!
    expect(section.querySelector('.mi-policy-drawer__path')?.textContent).toContain('4.1')
    // 截至/区间/上一季也进了同一颗 ⓘ：9 月 16 日这个日期卡片上本来就有，正文不必常驻。
    expect(section.textContent).not.toContain(text.sepRange)
    await act(async () => {
      (section.querySelector('button[aria-label]') as HTMLButtonElement).click()
    })
    expect(document.body.textContent).toContain(sentence)
    expect(document.body.textContent).toContain(text.sepRange)
    expect(document.body.textContent).toContain(text.previous)
  })
})

describe('policy path drawer uncollected sections', () => {
  it('renders the shared empty state for each official section it has not collected yet', async () => {
    const rendered = await render({
      ...reading,
      phase: { kind: 'normal' },
      settlement: undefined,
      lastDecision: undefined,
      sep: undefined
    })
    // SEP and the previous decision are two sections that fill in independently; each one says "not yet"
    // through the shared surface instead of a paragraph the drawer wrote itself.
    expect(rendered.querySelectorAll('[data-state="empty"]')).toHaveLength(2)
    // No hand-written empty paragraph survives beside the shared component.
    expect(rendered.querySelector('.mi-policy-drawer__empty')).toBeNull()
  })
})

describe('policy drawer pending 24h change', () => {
  it('keeps the reason for the dash one click away, inside the basis ⓘ', async () => {
    const rendered = await render({
      ...reading,
      phase: { kind: 'normal' },
      settlement: undefined,
      probability: { venue: 'polymarket', asOf: '2026-10-31T05:39:50.406Z', outcome: 'hike-25', value: 0.69 }
    })
    // 这一行 2026-11-25 从正文收进了「盘口与口径」的 ⓘ（正文与 hero 是同一事实写两遍）。
    // 但「没有值」仍要能读到原因：不是把原因删掉，而是换到 ⓘ 里，且不靠 `title` 这种只有指针能拿到的写法。
    expect(rendered.querySelector('dd[title]')).toBeNull()
    expect(rendered.querySelector('dd[tabindex="0"]')).toBeNull()
    expect(rendered.textContent).not.toContain(text.change24hPending)
    const basis = [...rendered.querySelectorAll('h3')].find(heading => heading.textContent?.includes(text.basis))!
    await act(async () => { (basis.querySelector('button[aria-label]') as HTMLButtonElement).click() })
    expect(document.body.textContent).toContain(text.change24hPending)
    expect(document.body.textContent).toContain(text.change24h)
  })
})
