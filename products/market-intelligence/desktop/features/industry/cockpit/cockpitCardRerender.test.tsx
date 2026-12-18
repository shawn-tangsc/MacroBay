// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'

import { productText } from '../../../shared/i18n/productText'
import { CockpitCardSlot } from '@capabilities/derivatives/ui'
import { cockpitTestUi } from './cockpitTestUi'

/**
 * 整卡不许被父级重渲染拆掉（2026-12-08 真机：关掉指针动效后仍「整卡在闪」）。
 *
 * 根因两条，都在这一条用例里钉死：
 * 1. `dangerouslySetInnerHTML` 传的是**每次渲染新建的对象**，React 会当成内容变了，重设整段 SVG；
 * 2. `render` 对象每次渲染都是新的，写 DOM 的 effect 跟着每轮重跑，把三条线与价位尺整块重画。
 *
 * 判据用**节点身份**：父级连渲染 5 次之后，美术层的节点如果还是原来那几个，就说明
 * innerHTML 没有被重设、图与尺没有被重画。反过来（换了节点）就是「整卡重建」又回来了。
 */
const TEXT = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpit

describe('驾驶舱卡面不被父级重渲染拆掉', () => {
  it('父级连渲染 5 次：美术层节点身份不变，读数仍能随资产切换更新', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    function Host(): React.JSX.Element {
      const [asset, setAsset] = useState<'btc' | 'eth'>('btc')
      return createElement(CockpitCardSlot, {
        ui: cockpitTestUi(),
        text: TEXT, asset, onAssetChange: setAsset, now: () => new Date('2026-12-08T08:00:00.000Z')
      })
    }
    let bump: (() => void) | null = null
    function Parent(): React.JSX.Element {
      const [tick, setTick] = useState(0)
      bump = () => { setTick((value) => value + 1) }
      return createElement(
        'div',
        { 'data-tick': tick },
        createElement(Host)
      )
    }

    await act(async () => { root.render(createElement(Parent)) })
    const svg = host.querySelector('svg')
    const rail = host.querySelector('#bandB rect')
    const oiCurve = host.querySelector('#lsChart path')
    const readout = host.querySelector('#lv1')
    expect(svg).not.toBeNull()
    expect(rail).not.toBeNull()
    expect(oiCurve).not.toBeNull()

    for (let index = 0; index < 5; index += 1) await act(async () => { bump!() })

    expect(host.querySelector('svg'), '整段 SVG 被重设了').toBe(svg)
    expect(host.querySelector('#bandB rect'), '价位尺被重画了').toBe(rail)
    expect(host.querySelector('#lsChart path'), '持仓曲线被重画了').toBe(oiCurve)
    expect(host.querySelector('#lv1'), '读数节点被换掉了').toBe(readout)

    // 静态阶段的读数：BTC 一套冻结值；切到 ETH 要真的换成另一套（守卫不能把更新也挡掉）。
    expect(readout?.textContent).toBe('+0.45%')
    const ethTab = host.querySelector<SVGGElement>('#tabE')
    await act(async () => { ethTab?.dispatchEvent(new Event('click')) })
    expect(host.querySelector('#lv1')?.textContent).toBe('+1.73%')

    await act(async () => { root.unmount() })
  })
})
