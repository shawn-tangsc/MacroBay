// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { productText } from '../../../shared/i18n/productText'
const artworkRaw = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/assets/perp-cockpit-v13-artwork.svg'), 'utf8')
import { CockpitCardSlot } from '@capabilities/derivatives/ui'
import { cockpitTestUi } from './cockpitTestUi'

/**
 * 卡面文字槽位一个都不许空（2026-12-08 真机：修闪烁之后「整张卡的字全没了」）。
 *
 * 那次事故的形状是「美术层注入了、写值那一步没跑到」：只剩三只表、tab 和那个从来没被清空过的
 * 费率示例值，其余全是空。所以这里不做抽查，**把每一个文本槽位列出来逐个断言非空**；
 * 顺带断言「写值跑完」的标记——它不在，说明写值整段没执行（比某个槽位恰好为空更早暴露）。
 */
const TEXT = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpit

/** 美术层里所有由数据写入文字的槽位。新增槽位要加进这张表，否则守卫看不见它。 */
const TEXT_SLOTS = [
  'lblTitle', 'lblFlow', 'lblRisk', 'lblRemain', 'lblFunding', 'lblRatio',
  'obsLine', 'fundVal', 'lv1', 'lv2', 'rv1', 'rv2', 'mv1', 'mv2', 'rleg'
] as const

/** 由代码生成、不在美术层里的两处：三条线（多空比轨迹）与价位尺（轨道 + 刻度 + 三面旗）。 */
const DRAWN_SLOTS = ['lsChart', 'bandB'] as const

describe('美术层自带文字（写值没跑也不许空白）', () => {
  it('美术层的 15 个槽位都写着定稿值：写值那一步死掉，卡面仍是完整的一张', () => {
    const svg = artworkRaw
    for (const id of TEXT_SLOTS) {
      const match = new RegExp(`<text[^>]*id="${id}"[^>]*>([\\s\\S]*?)</text>`).exec(svg)
      expect(match, `${id} 不在美术层里`).not.toBeNull()
      expect((match?.[1] ?? '').trim(), `${id} 在美术层里是空的`).not.toBe('')
    }
  })
})

describe('卡面文字槽位不许为空', () => {
  it('BTC：十五个文字槽位全部有值，曲线与价位尺都画出来了', async () => {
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
    await act(async () => {
      root.render(createElement(Host))
    })

    const card = host.querySelector('.mi-cockpit-card')
    expect(card?.getAttribute('data-cockpit-applied'), '写值那一步没跑').toBe('1')

    for (const id of TEXT_SLOTS) {
      const element = host.querySelector(`#${id}`)
      expect(element, `${id} 不在美术层里`).not.toBeNull()
      expect((element?.textContent ?? '').trim(), `${id} 是空的`).not.toBe('')
    }
    for (const id of DRAWN_SLOTS) {
      const element = host.querySelector(`#${id}`)
      expect(element, `${id} 不在美术层里`).not.toBeNull()
      expect(element?.childElementCount ?? 0, `${id} 没画出来`).toBeGreaterThan(0)
    }

    // 数值逐项对一遍：写值跑到了不等于写对了。
    expect(host.querySelector('#lv1')?.textContent).toBe('+0.45%')
    expect(host.querySelector('#rv1')?.textContent).toBe('$5.28B')
    expect(host.querySelector('#mv1')?.textContent).toBe('−0.30%')
    expect(host.querySelector('#mv2')?.textContent).toBe('+0.69%')
    expect(host.querySelector('#rleg')?.textContent).toContain('2.41')

    await act(async () => { root.unmount() })
  })

  it('ETH：同一批槽位也全部有值（切资产不许把字弄空）', async () => {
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
    await act(async () => {
      root.render(createElement(Host))
    })
    const ethTab = host.querySelector<SVGGElement>('#tabE')
    await act(async () => { ethTab?.dispatchEvent(new Event('click')) })

    for (const id of TEXT_SLOTS) {
      expect((host.querySelector(`#${id}`)?.textContent ?? '').trim(), `${id} 在 ETH 下是空的`).not.toBe('')
    }
    expect(host.querySelector('#lv1')?.textContent).toBe('+1.73%')
    expect(host.querySelector('#rv1')?.textContent).toBe('$3.76B')
    expect(host.querySelector('#mv1')?.textContent).toBe('清算位')
    expect(host.querySelector('#mv2')?.textContent).toBe('未接')

    await act(async () => { root.unmount() })
  })
})
