// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { clearFuturesCrowdingReadGate } from '@capabilities/derivatives/ui'
import { useCockpitCardSources } from '@capabilities/derivatives/ui'

/**
 * 卡面中表那份清算读取（2026-12-09 用户拍板，Chief 定口径）。
 *
 * 判据是**请求次数**，不是「调用了」：
 * - 进页面读一次（面板默认关也要读，否则中表、价位尺、OBS 现价三处一起空）；
 * - 读者打开「清算层」开关**不再多发一次**（合并器按资产 + 小时桶合并，开关只管画不画那层带）；
 * - 切资产再读一次（换标的就是换一份数据）。
 *
 * 把 `enabled: true` 改回 `liquidationOn`、或者去掉合并器那一层，这里立刻红。
 * T2 起 hooks 直接 import 包内客户端，这里改 stub 平台 invoke（产品侧不再有注入口）。
 */
const queryLiquidationMapReference = vi.fn()

const roots: ReturnType<typeof createRoot>[] = []

beforeEach(() => {
  clearFuturesCrowdingReadGate()
  queryLiquidationMapReference.mockReset()
  queryLiquidationMapReference.mockImplementation(async (input: { asOf: string; asset: 'btc' | 'eth' }) => ({
    state: 'available',
    asOf: input.asOf,
    asset: input.asset,
    lastPrice: 45_900,
    rangeLow: 41_000,
    rangeHigh: 53_000,
    notionalUnit: 'usd',
    estimated: true,
    levels: [{ price: 45_500, notionalUsd: 8e8 }, { price: 47_900, notionalUsd: 6e8 }]
  }))
  const invoke = vi.fn(async (_product: string, method: string, payload: unknown) => {
    const input = payload as { asOf: string; asset: 'btc' | 'eth' }
    if (method === 'intelligence.queryLongShortRatio' || method === 'intelligence.queryFootprintDensity') {
      return { state: 'empty', asOf: input.asOf }
    }
    if (method === 'intelligence.queryLiquidationMapReference') return queryLiquidationMapReference(input)
    return { state: 'unavailable', failureCode: 'unexpected' }
  })
  ;(window as unknown as { platform: unknown }).platform = { products: { invoke } }
})

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
  clearFuturesCrowdingReadGate()
  Reflect.deleteProperty(window, 'platform')
})

async function mountSources(): Promise<{ current: () => ReturnType<typeof useCockpitCardSources> | null }> {
  let latest: ReturnType<typeof useCockpitCardSources> | null = null
  function Host(): React.JSX.Element {
    latest = useCockpitCardSources(true)
    return createElement('div')
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => { root.render(createElement(Host)) })
  return { current: () => latest }
}

describe('卡面中表的清算读取：常开、一次、切资产再读', () => {
  it('面板开关默认关也读一次；打开开关不再多发；切资产再读一次', async () => {
    const sources = await mountSources()
    expect(queryLiquidationMapReference).toHaveBeenCalledTimes(1)
    const first = queryLiquidationMapReference.mock.calls[0]![0] as { asset: string }
    expect(first.asset).toBe('btc')

    // 读者打开「清算层」：那只是画不画那层带，读取已经发生过了，不许再发一次。
    await act(async () => { sources.current()!.liquidation.setEnabled(true) })
    expect(queryLiquidationMapReference).toHaveBeenCalledTimes(1)

    await act(async () => { sources.current()!.liquidation.setEnabled(false) })
    expect(queryLiquidationMapReference).toHaveBeenCalledTimes(1)

    // 换标的：换的是一份数据，要再读一次。
    await act(async () => { sources.current()!.setAsset('eth') })
    expect(queryLiquidationMapReference).toHaveBeenCalledTimes(2)
    const second = queryLiquidationMapReference.mock.calls[1]![0] as { asset: string }
    expect(second.asset).toBe('eth')
  })

  it('卡面那份读到的就是中表要用的三样：现价、区间、档位', async () => {
    const sources = await mountSources()
    const state = sources.current()!.cardLiquidation.state
    expect(state.state).toBe('available')
    if (state.state !== 'available') return
    expect(state.result.lastPrice).toBe(45_900)
    expect(state.result.levels.length).toBeGreaterThan(0)
  })
})
