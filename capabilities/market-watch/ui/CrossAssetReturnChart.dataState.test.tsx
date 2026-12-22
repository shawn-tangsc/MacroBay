// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { CrossAssetReturnChart } from '@capabilities/market-watch/ui'
import type { CrossAssetEventLine } from '@capabilities/market-watch/ui'
import { PageActivationProvider } from '@platform/ui/shell/PageActivationContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

/**
 * 真机崩溃回归（2026-12-10 20:10 情报首页）。
 *
 * 两条独立的毛病，各钉一条：
 * ① `useNearViewport` 被写在 `&&` 后面——页签一切走，它就不调用，hooks 顺序变了；React 报
 *    「change in the order of Hooks」，紧接着的渲染读到 undefined 的数组再崩（`reading 'length'`）。
 * ② 整段数据缺失时组件直接读 `curves.index`，不是三态。
 *
 * 判据：页签切换、缺一条事件、整段数据为 undefined 都不崩；「确实没有」与「读失败」两种数据
 * 在这块上分得开（空的画图框 vs 什么都不画，错误文案与重试归调用点）。
 */

const points = Array.from({ length: 12 }, (_, index) => ({
  at: new Date(Date.parse('2026-09-14T12:00:00.000Z') + index * 5 * 60_000).toISOString(),
  returnPercent: Math.round(Math.sin(index / 3) * 100) / 100
}))
const text = {
  chart: '收益率', assets: { index: '纳斯达克 100', btc: 'BTC', eth: 'ETH' },
  macroAssets: { dxy: '美元 DXY', gold: '黄金 XAU' }, noData: '无数据', forming: '实时未闭合', lineNoComparableData: '本段无数据',
  eventLine: '事件', eventsCollapsed: '已折叠 {count} 条',
  eventLineSeparator: '、',
  eventFamily: { 'us-cpi': 'CPI' },
  crossingLegend: '相对强弱换人', crossingLatest: '最近一次：{crossing}', crossingName: '{current} 超过 {previous} · {clock}',
  eventLineIdentityUnconfirmed: '同一分钟里官方日历也有一条发布，没能确认是同一条，两边的名字都保留'
} satisfies Parameters<typeof CrossAssetReturnChart>[0]['text']

/** 一条正常事件；`atMs` 传 NaN 就是「库里那一行没有时刻」。 */
const eventLine = (atMs: number, label: string): CrossAssetEventLine => ({
  atMs,
  events: [{
    eventKey: label, title: label, countryCode: 'US',
    eventType: 'economic-indicator', lifecycleState: 'released', source: 'official'
  }],
  published: true, label, memberTitles: [label], sources: 1, identityUnconfirmed: false
})

let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
  document.body.replaceChildren()
})

async function mount(active: boolean, props: Partial<Parameters<typeof CrossAssetReturnChart>[0]> = {}): Promise<void> {
  if (root === undefined) {
    host = document.createElement('div'); document.body.append(host)
    root = createRoot(host)
  }
  await act(async () => root!.render(
    <PageActivationProvider active={active}><ShellTimeZoneProvider timeZone="UTC">
      <CrossAssetReturnChart curves={{ index: points, btc: points, eth: points }} text={text} {...props} />
    </ShellTimeZoneProvider></PageActivationProvider>
  ))
}

describe('情报首页崩溃回归', () => {
  it('页签从活动切到隐藏再切回，hooks 顺序不变、不崩', async () => {
    await mount(true)
    expect(host!.querySelector('[data-cross-asset-plot]')).not.toBeNull()
    // 隐藏：以前 `useNearViewport` 被 `&&` 短路掉，hooks 少一个 → React 在这里抛。
    await mount(false)
    // 切回：hooks 又多一个，顺序再变一次。
    await mount(true)
    expect(host!.querySelector('[data-cross-asset-plot]')).not.toBeNull()
  })

  it('事件里有一条没有时刻：跳过它，其余照画，不崩', async () => {
    await mount(true, { events: [eventLine(points[5]!.at === undefined ? 0 : Date.parse(points[5]!.at), 'CPI'), eventLine(Number.NaN, '空时刻')] })
    const markers = [...host!.querySelectorAll('[data-event-marker]')].map(node => node.getAttribute('data-event-marker'))
    expect(markers).toEqual([String(Date.parse(points[5]!.at))])
  })

  it('整段数据为 undefined：空态画空图框、读失败不在这里画，两种分得开', async () => {
    // 「确实没有」：调用点告诉这块「这一窗就是空的」，它画出框与「本段无数据」，不崩。
    await mount(true, { curves: undefined, dataState: 'empty' })
    expect(host!.querySelector('[data-cross-asset-plot]')).not.toBeNull()
    expect(host!.querySelector('[data-chart-state="empty"]')).not.toBeNull()
    expect(host!.textContent).toContain('本段无数据')
  })

  it('读失败交给调用点：这块什么都不画，不冒充「没有数据」', async () => {
    await mount(true, { curves: undefined, dataState: 'unreadable' })
    expect(host!.querySelector('[data-cross-asset-plot]')).toBeNull()
    expect(host!.querySelector('[data-asset]')).toBeNull()
    expect(host!.textContent).not.toContain('无数据')
  })
})
