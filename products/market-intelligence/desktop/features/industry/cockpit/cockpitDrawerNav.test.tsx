// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import { CockpitDrawerSections } from './CockpitDrawerSections'

/**
 * 抽屉第 4 阶段：锚点高亮 + 底部「口径与来源」（2026-12-09）。
 *
 * 判据：
 * - 五颗锚点，**同一时刻只有一颗**带 `aria-current="true"`（两颗同时亮＝读者不知道自己在哪）；
 * - 点一颗 → 高亮移到它，那一段拿到焦点（读屏与键盘跟着跳，不只有视觉位移）；
 * - 底部那块三句都在（标题 / 口径提醒 / 版本说明），它回答的是「这些数从哪来」。
 */
const DRAWER = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpitDrawer
const POSITIONING_TEXT = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning

const roots: ReturnType<typeof createRoot>[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
})

async function mount(): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
      text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined,
      positioningText: POSITIONING_TEXT
    }) }))
  })
  return host
}

const current = (host: HTMLElement): string[] =>
  [...host.querySelectorAll<HTMLElement>('.mi-cockpit-drawer__nav a[aria-current="true"]')]
    .map((node) => node.getAttribute('data-cockpit-anchor') ?? '')

describe('抽屉第 4 阶段 · 锚点高亮与底部口径', () => {
  it('十颗锚点按故事线排（先危险 → 被强平 → 钱流 → 谁在做 → 成本 → 巨鲸），同一时刻只有一颗点亮', async () => {
    const host = await mount()
    const links = host.querySelectorAll('.mi-cockpit-drawer__nav a')
    expect(links).toHaveLength(10)
    expect(current(host)).toEqual(['dials'])
    // 顺序＝故事线，不是数据类目：两张清算图紧跟三只表，钱流退到强平之后。
    expect([...host.querySelectorAll<HTMLElement>('.mi-cockpit-drawer__nav a')]
      .map((node) => node.getAttribute('data-cockpit-anchor'))).toEqual([
      'dials', 'map', 'heatmap', 'liquidation', 'liquidations', 'orders',
      'series', 'ratios', 'footprint', 'whales'
    ])
  })

  it('点第二颗：高亮移到它、且只留一颗；那一段拿到焦点', async () => {
    const host = await mount()
    const link = host.querySelector<HTMLAnchorElement>('.mi-cockpit-drawer__nav a[data-cockpit-anchor="series"]')
    expect(link).not.toBeNull()
    await act(async () => { link!.click() })

    expect(current(host)).toEqual(['series'])
    const section = host.querySelector<HTMLElement>('#cockpit-series')
    expect(section?.getAttribute('tabindex')).toBe('-1')
    expect(document.activeElement).toBe(section)
  })

  it('每一颗都能点到，且都停在唯一一颗上：不会累积出两颗亮的', async () => {
    const host = await mount()
    for (const id of ['ratios', 'footprint', 'liquidation', 'liquidations', 'orders', 'whales', 'heatmap', 'dials']) {
      const link = host.querySelector<HTMLAnchorElement>(`.mi-cockpit-drawer__nav a[data-cockpit-anchor="${id}"]`)
      await act(async () => { link!.click() })
      expect(current(host), id).toEqual([id])
    }
  })

  it('底部「口径与来源」：标题、数据来源、估算口径三句都在', async () => {
    const host = await mount()
    const block = host.querySelector<HTMLElement>('.mi-cockpit-drawer__source')
    expect(block).not.toBeNull()
    expect(block!.getAttribute('aria-label')).toBe(DRAWER.sourceTitle)
    expect(block!.textContent).toContain(DRAWER.sourceTitle)
    // 来源句在前、口径句在后：先说这一屏的数从哪来，再说哪两块是估算。
    expect(block!.textContent).toContain(DRAWER.sourceVenues)
    expect(block!.textContent).toContain(DRAWER.sourceBands)
    const paragraphs = [...block!.querySelectorAll('p')].map((node) => node.textContent)
    expect(paragraphs[0]).toBe(DRAWER.sourceVenues)
    expect(paragraphs[1]).toBe(DRAWER.sourceBands)
    // 估算只提两块（密集带里的清算层、清算地图），不许在这儿把「爆仓额」写成已估算。
    expect(DRAWER.sourceBands).not.toContain('爆仓额')
    expect(DRAWER.sourceVenues).not.toContain('爆仓额')
  })

  it('版本说明这类内部阶段话不许再出现（用户 2026-11-13 定）', async () => {
    const host = await mount()
    const block = host.querySelector<HTMLElement>('.mi-cockpit-drawer__source')
    expect(block!.textContent).not.toMatch(/本版|定稿示例|frozen sample/i)
  })
})
