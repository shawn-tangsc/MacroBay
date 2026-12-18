// @vitest-environment happy-dom
import { ProductFundsLedgerUiProvider } from './ProductFundsLedgerUiProvider'
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import type { MacroSeriesReadingsResultDto } from '../../../../contracts/macro/macroSeriesReadingsContracts'
import type { IntelligenceMacroSeriesReadingsClient } from '../../../shared/ipc/intelligenceMacroSeriesReadingsClient'
import {macroMarketDailySeries } from '../../../../service/intelligence/macro-market/macroMarketSeries'
import { capitalLeadGroupsOf, type CapitalLeadGroups } from '@capabilities/funds-ledger/ui'
import { leadSeries, useCapitalLeadReadings } from '@capabilities/funds-ledger/ui'

/**
 * 读口序列键 vs 卡上行键（界面设计 2026-12-13 复核时点出的静默风险）。
 *
 * 日元在库里有两条：`usd-jpy`（盘中 15 分钟 bar）与 `usd-jpy-official`（FRED 日线）。
 * 读口只认注册过的那条，请求写回 `usd-jpy` 会返回 `unknown-series`，随后被模型判成
 * 「未接入」——屏幕上写着「没接」，而真库有 382 天。这条用例就是为了让下次改回去时变红。
 *
 * TGA（财政部账户）2026-12-13 走 DTS 日频接入：序列 id 与行键都是 `tga`。它以前是
 * **连请求都不发**、靠组件里硬写「未接入」；这两条守「真的发请求」与「读到就上屏」。
 */
let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

function Harness(props: Readonly<{ client: IntelligenceMacroSeriesReadingsClient }>): ReactElement {
  const groups = useCapitalLeadReadings({ client: props.client })
  return createElement('pre', null, JSON.stringify(groups ?? null))
}

async function mount(client: IntelligenceMacroSeriesReadingsClient): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => { root!.render(createElement(Harness, { client })) })
  await act(async () => { await Promise.resolve() })
  return container
}

const unavailable = (series: string): MacroSeriesReadingsResultDto =>
  ({ state: 'unavailable', series, reasonCode: 'no-readings' } as const)

describe('外部资金条件的序列键', () => {
  it('日元请求的是官方日线 usd-jpy-official，落到行键 usd-jpy', () => {
    const jpy = leadSeries.find(([, rowKey]) => rowKey === 'usd-jpy')
    expect(jpy?.[0]).toBe('usd-jpy-official')
    expect((leadSeries as readonly (readonly [string, string])[]).map(([series]) => series)).not.toContain('usd-jpy')
  })

  it('五条序列都在，行键与卡上的五行一一对应（TGA 的序列键与行键同名）', () => {
    expect([...leadSeries].map(([, rowKey]) => rowKey).sort())
      .toEqual(['credit-spread-hy', 'credit-spread-ig', 'reverse-repo', 'tga', 'usd-jpy'])
    expect(leadSeries.find(([, rowKey]) => rowKey === 'tga')?.[0]).toBe('tga')
  })

  it('库里真有 382 天日线时，行是「有数」而不是「未接入」（今天的故障形态）', () => {
    // 请求键必须等于登记表里 DEXJPUS 落库的那条序列；写回 `usd-jpy` 就回 unknown-series，
    // 屏幕上会变成「未接入」——而库里明明有 382 天。
    const request = leadSeries.find(([, rowKey]) => rowKey === 'usd-jpy')?.[0]
    expect(request).toBe(macroMarketDailySeries.DEXJPUS)
    const readings = Array.from({ length: 382 }, (_, index) => {
      const date = new Date(Date.parse('2026-12-04T00:00:00.000Z') - index * 86_400_000).toISOString().slice(0, 10)
      return { date, value: 157.84 - index * 0.01 }
    })
    const groups = capitalLeadGroupsOf({
      'usd-jpy': { state: 'available', series: String(request), readings }
    })
    const row = groups.usd.rows.find((candidate) => candidate.id === 'usd-jpy')
    expect(row?.state).toBe('value')
    if (row?.state !== 'value') throw new Error('unreachable')
    expect(row.observedAt).toBe('2026-12-04')
    // 自然日窗口：382 天里只有最后 90 天进窗。
    expect(row.window.length).toBeLessThanOrEqual(90)
    expect(row.window.length).toBeGreaterThan(80)
  })
})

describe('外部资金条件的取数', () => {
  it('TGA 也真的发请求，读到的原始美元值进「美元供给」组', async () => {
    const requested: string[] = []
    const client: IntelligenceMacroSeriesReadingsClient = {
      recent: async ({ series }) => {
        requested.push(series)
        if (series !== 'tga') return unavailable(series)
        return { state: 'available', series, readings: [{ date: '2026-12-11', value: 812_000_000_000 }] }
      }
    }
    const container = await mount(client)
    expect(requested).toContain('tga')
    // 请求键与登记表的落库名一致，不给 read port 回 unknown-series 的机会。
    expect([...requested].sort()).toEqual([...leadSeries.map(([series]) => series)].sort())
    const groups = JSON.parse(container.textContent ?? 'null') as CapitalLeadGroups
    const row = groups.usd.rows.find((candidate) => candidate.id === 'tga')
    expect(row?.state).toBe('value')
    if (row?.state !== 'value') throw new Error('unreachable')
    expect(row.observedAt).toBe('2026-12-11')
  })
})
